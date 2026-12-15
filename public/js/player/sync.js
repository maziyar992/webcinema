// ============================================================
// موتور همگام‌سازی پلیر — دقیق‌ترین بخش پروژه
//
// اصول طراحی (همان منطق نسخه اصلی، ماژولار شده):
//  ۱) سرور فقط «لنگر» مطلق (isPlaying + currentTime) رله می‌کند.
//  ۲) کلاینتِ گیرنده، لنگر را با سنِ پیام «برون‌یابی» می‌کند تا
//     عضوی که چند ثانیه تأخیر داشته عقب ننشیند.
//  ۳) هر اثری که خودِ سینک روی ویدئو می‌گذارد در pendingRemote
//     علامت می‌خورد تا رویدادهای رسانه‌ای حاصل از آن (اکو) دوباره
//     به اتاق منتشر نشود — همان باگ قدیمی «پینگ‌پنگ» پخش/توقف.
//  ۴) همگراییِ مجدد (syncRetry) فقط تا ۴ ثانیه پس از لنگر تازه
//     انجام می‌شود؛ لنگر یخ‌زده است و نباید تماشای طبیعی را برای
//     همیشه به عقب بکشد (نوسان 52:31 → 52:28).
// ============================================================

import { store } from "../store.js";
import { connection } from "../net/socket.js";
import { $, setText } from "../utils/dom.js";
import { fileKind } from "../utils/url.js";

const video = $("videoPlayer");

// نشانگرهای اکو — «این تغییر پخش را خودِ ما اعمال کردیم»
const pendingRemote = { seek: null, seekAt: 0, playUntil: 0, pauseUntil: 0 };
let seekDragging = false;      // کاربر همین الان نوار زمان را می‌کشد
let seekCommitTimer = null;    // ادغام seek های پشت‌سرهم
let syncRetryTimer = null;     // تایمر همگرایی مجدد
let playGateNeeded = false;    // مرورگر پخش خودکار را بلاک کرده

// ============================================================
// ۱) درخواست پخش از طرف کاربر → انتشار لنگر به اتاق
// ============================================================

export function publishPlayback(isPlaying) {
  if (!store.roomData) return;
  const seq = ++store.playbackSeq;
  const ok = connection.send({
    t: "playback",
    isPlaying,
    currentTime: video.currentTime,
    seq,
  });
  if (ok) {
    store.myLastPublished = { isPlaying: Boolean(isPlaying), currentTime: video.currentTime };
    store.myLastPublishedAt = Date.now();
  } else {
    setText("playerStatus", "ارسال وضعیت پخش به اتاق ناموفق بود.");
  }
}

// ============================================================
// ۲) اعمال وضعیت پخش اتاق روی ویدئوی خودمان
// ============================================================

/** لنگر دریافتی از سرور را (در صورت نیاز با بارگذاری مجدد) اعمال می‌کند. */
export function applyRemoteVideoState(data) {
  store.remoteState = data;
  store.remoteStateAt = Date.now();
  if (!data.videoUrl) return;

  if (store.currentVideoUrl !== data.videoUrl) {
    store.currentVideoUrl = data.videoUrl;
    const kind = fileKind(data.videoUrl);
    video.onerror = () => {
      const empty = $("videoEmpty");
      empty.classList.remove("hidden");
      empty.innerHTML = `<span class="empty-play">!</span><strong>${kind === ".mkv" ? "این فایل MKV توسط مرورگر شما پشتیبانی نمی‌شود." : "پخش این ویدئو ممکن نیست."}</strong><small>لطفاً از فایل MP4 یا WebM سازگار استفاده کنید یا لینک را بررسی کنید.</small>`;
      setText("playerStatus", "خطا در بارگذاری ویدئو. ممکن است فرمت، کدک یا دسترسی لینک مشکل داشته باشد.");
    };
    $("videoEmpty").classList.remove("hidden");
    video.src = data.videoUrl;
    video.load();
  }

  if (video.readyState >= 1) syncVideo(data);
  else scheduleSyncRetry(600);
}

/** هسته همگام‌سازی: ویدئوی محلی را به لنگر اتاق می‌چسباند. */
export function syncVideo(data) {
  store.remoteState = data;
  const anchor = Number(data.currentTime) || 0;

  // لنگر در لحظه انتشار عکس گرفته شده؛ اگر اتاق در حال پخش است،
  // موقعیت مورد انتظار به‌مرور جلو می‌رود. با سنِ لنگر برون‌یابی
  // می‌کنیم تا اعمالِ دیرهنگام، کسی را که درست تماشا می‌کرد عقب نبرد.
  let target = anchor;
  if (data.isPlaying && store.remoteStateAt) {
    target = anchor + (Date.now() - store.remoteStateAt) / 1000;
    if (Number.isFinite(video.duration) && video.duration > 0 && target > video.duration - 0.3) {
      target = Math.max(anchor, video.duration - 0.3);
    }
  }

  if (!seekDragging && Math.abs(video.currentTime - target) > 1.2) {
    pendingRemote.seek = target;
    pendingRemote.seekAt = Date.now();
    try { video.currentTime = target; } catch { /* هنوز متادیتا نیست */ }
  }

  if (data.isPlaying && video.paused) {
    pendingRemote.playUntil = Date.now() + 3000;
    video.play().catch(() => {
      pendingRemote.playUntil = 0;
      showPlayGate();
    });
  } else if (!data.isPlaying && !video.paused) {
    pendingRemote.pauseUntil = Date.now() + 3000;
    video.pause();
  }

  scheduleSyncRetry(500);
}

/**
 * همگراییِ یک‌باره (نه مرجعیت پیوسته): فقط تا ۴ ثانیه پس از لنگرِ
 * تازه تلاش می‌کند و هرگز نیتِ جدیدترِ کاربرِ محلی را له نمی‌کند.
 */
function scheduleSyncRetry(ms = 500) {
  if (syncRetryTimer) return;
  syncRetryTimer = setTimeout(() => {
    syncRetryTimer = null;
    const { roomData, remoteState, currentVideoUrl, myLastPublishedAt, remoteStateAt } = store;
    if (!remoteState || !roomData || roomData.state !== "playing" || !currentVideoUrl) return;
    // فرستنده اکوی خودش را نمی‌گیرد؛ لنگرِ او کهنه‌تر از نیت خودش است.
    if (myLastPublishedAt > remoteStateAt) return;
    // فقط تا وقتی لنگر تازه است (۴ ثانیه) همگرایی معنا دارد.
    if (Date.now() - remoteStateAt > 4000) return;
    syncVideo(remoteState);
  }, ms);
}

// ============================================================
// ۳) گِیتِ پخش خودکار (autoplay gate)
// مرورگرهای موبایل/تب‌های خوابیده پخش خودکار را بلاک می‌کنند؛
// به‌جای متن کوچک، یک کلیک آشکار برای اتصال به پخش می‌دهیم.
// ============================================================

function showPlayGate() {
  playGateNeeded = true;
  const empty = $("videoEmpty");
  empty.classList.remove("hidden");
  empty.innerHTML = `<span class="empty-play">▶</span><strong>برای شروع پخش همگام، اینجا کلیک کن</strong><small>مرورگر پخش خودکار را موقتاً مسدود کرده؛ با همین یک کلیک وصل می‌شوی.</small>`;
}

/** بازنشانی کامل پلیر هنگام خروج از اتاق. */
export function resetPlayer() {
  pendingRemote.seek = null;
  pendingRemote.playUntil = 0;
  pendingRemote.pauseUntil = 0;
  seekDragging = false;
  playGateNeeded = false;
  if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = null; }
  if (seekCommitTimer) { clearTimeout(seekCommitTimer); seekCommitTimer = null; }
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.onerror = null;
}

/** برای ماژول کنترل‌ها: آیا کاربر نوار زمان را می‌کشد؟ */
export function setSeekDragging(value) { seekDragging = value; }
export function isSeekDragging() { return seekDragging; }
export function scheduleSeekCommit() {
  if (seekCommitTimer) clearTimeout(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    seekCommitTimer = null;
    publishPlayback(!video.paused);
  }, 120);
}

// ============================================================
// ۴) رویدادهای رسانه‌ای: انتشار «نیت کاربر»، حذف اکوها
// ============================================================

video.addEventListener("play", () => {
  if (Date.now() < pendingRemote.playUntil) { pendingRemote.playUntil = 0; return; } // اکو
  publishPlayback(true);
});

video.addEventListener("pause", () => {
  if (Date.now() < pendingRemote.pauseUntil) { pendingRemote.pauseUntil = 0; return; } // اکو
  publishPlayback(false);
});

video.addEventListener("seeked", () => {
  if (seekDragging) return; // میان‌مرحله‌های کشیدن نوار
  if (
    pendingRemote.seek !== null &&
    Date.now() - pendingRemote.seekAt < 5000 &&
    Math.abs(video.currentTime - pendingRemote.seek) < 0.7
  ) {
    pendingRemote.seek = null; // اکوی اعمال ریموت
    return;
  }
  // seek های پشت‌سرهم (مثلاً کلیک‌های ±۱۰ ثانیه) در یک انتشار ادغام می‌شوند.
  if (seekCommitTimer) clearTimeout(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    seekCommitTimer = null;
    publishPlayback(!video.paused);
  }, 140);
});

video.addEventListener("loadedmetadata", () => {
  if (!playGateNeeded) $("videoEmpty").classList.add("hidden");
  if (store.remoteState) syncVideo(store.remoteState);
});

video.addEventListener("canplay", () => {
  if (!playGateNeeded) $("videoEmpty").classList.add("hidden");
});

video.addEventListener("error", () => {
  if (!store.currentVideoUrl) return;
  const isMkv = fileKind(store.currentVideoUrl) === ".mkv";
  const empty = $("videoEmpty");
  empty.classList.remove("hidden");
  empty.innerHTML = `<span class="empty-play">!</span><strong>${isMkv ? "این فایل MKV توسط مرورگر شما پشتیبانی نمی‌شود." : "ویدئو بارگذاری نشد."}</strong><small>لطفاً از فرمت MP4 یا WebM سازگار استفاده کنید یا لینک را بررسی کنید.</small>`;
  setText("playerStatus", "ممکن است لینک مستقیم نباشد یا کدک ویدئو با مرورگر سازگار نباشد.");
});

// یک کلیک روی گِیت، پخش را شروع می‌کند (ژست واقعی کاربر همیشه مجاز است)
// بدون انتشار نویز به اتاق — رویداد play از مسیر اکو می‌گذرد؟ نه؛ اینجا
// کاربر واقعاً خواسته پس منتشر شود، ولی چون لنگر اتاق همان است هیچ
// تغییری در وضعیت اتاق نمی‌افتد (currentTime تغییری نکرده).
$("videoEmpty").addEventListener("click", () => {
  if (!store.currentVideoUrl) return;
  playGateNeeded = false;
  $("videoEmpty").classList.add("hidden");
  video.play().catch(() => { /* دوباره بلاک شد؛ گیت می‌ماند */ });
});

// هر ژست واقعی کاربر بیرون از کنترل‌های پلیر (چت، دکمه‌ها، بدنه صفحه)
// فرصتی برای بازیابی پخشِ بلاک‌شده است — بدون جنگیدن با دکمه‌های پخش/توقف.
document.addEventListener("click", (event) => {
  if (event.target.closest && event.target.closest(".custom-video-controls, .video-shell, #videoEmpty")) return;
  const { roomData, currentVideoUrl, myLastPublished, myLastPublishedAt, remoteStateAt } = store;
  if (roomData && roomData.state === "playing" && roomData.isPlaying && video.paused && currentVideoUrl) {
    // با توقفِ محلیِ تازه، پرچم کهنه اتاق را له نکن.
    if (myLastPublished && !myLastPublished.isPlaying && myLastPublishedAt > remoteStateAt) return;
    pendingRemote.playUntil = Date.now() + 3000;
    video.play().catch(() => showPlayGate());
  }
});

// بازگشت به تب فعال: مرورگر ویدئو را هنگام مخفی‌بودن متوقف کرده؛
// دوباره به پخش بپیوند — ولی کسی که خودش درست تماشا می‌کرد عقب نروید.
document.addEventListener("visibilitychange", () => {
  const { roomData, remoteState, myLastPublishedAt, remoteStateAt } = store;
  if (!document.hidden && roomData && roomData.state === "playing" && remoteState && video.paused && myLastPublishedAt <= remoteStateAt) {
    syncVideo(remoteState);
  }
});
