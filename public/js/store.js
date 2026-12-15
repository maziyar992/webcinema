// ============================================================
// وضعیت مشترک کلاینت (Store)
// جایگزین متغیرهای سراسری نسخه قدیمی: همه ماژول‌ها وضعیت اتاق را
// از همین آبجکت می‌خوانند تا وابستگی‌ها شفاف بماند.
// ============================================================

export const store = {
  // هویت (per-TAB؛ دو تبِ یک مرورگر دو عضو جدا هستند)
  myUid: "",
  myToken: "",

  // وضعیت اتاق جاری
  roomData: null,
  roomMessages: [],
  currentRoomId: null,
  currentUserName: "",
  currentVideoUrl: "",

  // موتور همگام‌سازی پلیر
  remoteState: null,        // آخرین لنگر پخش دریافتی از سرور
  remoteStateAt: 0,         // زمان دریافت آن لنگر
  myLastPublished: null,    // آخرین وضعیتی که خودمان منتشر کردیم
  myLastPublishedAt: 0,     // زمان انتشار آن
  lastAppliedPlaybackRev: 0,
  playbackSeq: 0,
  lastShownState: null,     // برای تشخیص تغییر lobby/playing و تعویض نمای UI
};

/** شناسه و توکن تصادفی تولید می‌کند (هگز). */
export function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * هویت هر تب را در sessionStorage می‌سازد/بازیابی می‌کند.
 * عمداً localStorage نیست: دو تب یک مرورگر باید دو عضو جدا حساب شوند،
 * وگرنه سرور هر دو را یک نفر می‌شمارد و همگام‌سازی گروهی می‌شکند.
 */
export function initIdentity() {
  try {
    store.myUid = sessionStorage.getItem("wc_uid") || "";
    store.myToken = sessionStorage.getItem("wc_token") || "";
  } catch { /* حالت خاص مرورگر */ }
  if (!/^[a-f0-9]{16}$/.test(store.myUid) || store.myToken.length < 32) {
    store.myUid = randomHex(8);
    store.myToken = randomHex(24);
    try {
      sessionStorage.setItem("wc_uid", store.myUid);
      sessionStorage.setItem("wc_token", store.myToken);
    } catch { /* حالت خاص مرورگر */ }
  }
}

/** بازنشانی کامل وضعیت اتاق (هنگام خروج/بسته‌شدن اتاق). */
export function resetRoomState() {
  store.roomData = null;
  store.roomMessages = [];
  store.currentRoomId = null;
  store.currentUserName = "";
  store.currentVideoUrl = "";
  store.remoteState = null;
  store.remoteStateAt = 0;
  store.myLastPublished = null;
  store.myLastPublishedAt = 0;
  store.lastAppliedPlaybackRev = 0;
  store.playbackSeq = 0;
  store.lastShownState = null;
}
