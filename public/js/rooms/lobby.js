// ============================================================
// لابی اتاق — ساخت/ورود، فهرست اعضا، آماده/شروع، خروج و بستن
// این ماژول «لایه UI اتاق» است: فرم‌ها را به WebSocket وصل می‌کند،
// وضعیت اتاق را رندر می‌کند و تعویض نما (لابی ↔ پلیر) را انجام می‌دهد.
// منطق همگام‌سازی پخش اینجا نیست؛ آن در player/sync.js قرار دارد.
// ============================================================

import { store, resetRoomState } from "../store.js";
import { connection } from "../net/socket.js";
import { CLIENT_CONFIG } from "../config.js";
import { $, setFormStatus, setText, escapeHTML } from "../utils/dom.js";
import { cleanName, safeUrl, makeRoomId } from "../utils/url.js";
import { renderChat, clearChat } from "./chat.js";
import { onRoomState } from "./state.js";
import { navigate } from "../ui/navigation.js";
import { resetPlayer } from "../player/sync.js";

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const toFa = (value) => String(value).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);

/** عضویت خودمان در snapshot سرور */
function meOf(room) {
  return room?.members?.[store.myUid] || null;
}

function isOwnerOf(room) {
  return Boolean(room) && room.owner === store.myUid;
}

function countReady(room) {
  let n = 0;
  for (const m of Object.values(room?.members || {})) if (m.online && m.ready) n += 1;
  return n;
}

// ============================================================
// ۱) نمایش/پنهان‌سازی نماها
// ============================================================

export function showRoom() {
  $("playerPanel").classList.add("hidden");
  $("roomPanel").classList.remove("hidden");
}

export function showPlayer() {
  $("roomPanel").classList.add("hidden");
  $("playerPanel").classList.remove("hidden");
}

/** پاک‌سازی کامل وضعیت محلی وقتی از اتاق خارج می‌شویم یا اتاق می‌میرد. */
export function cleanupLocalRoom() {
  connection.close();
  resetRoomState();
  clearChat();
  resetPlayer();
}

/** برگرداندن فرم‌های صفحه «تماشای گروهی» به حالت اوليه. */
export function restoreWatchForm() {
  document.querySelector(".watch-layout")?.classList.remove("hidden");
  $("roomPanel").classList.add("hidden");
  $("playerPanel").classList.add("hidden");
  setText("roomStatus", "");
  setText("createStatus", "");
  setText("joinStatus", "");
  const startBtn = $("startRoomBtn");
  if (startBtn) startBtn.disabled = true;
}

// ============================================================
// ۲) رندر اتاق (فهرست اعضا + کنترل‌ها) — هر پیام roster صداش می‌زند
// ============================================================

export function renderMembers(room) {
  if (!room) return;
  const members = Object.entries(room.members || {});
  const me = meOf(room);
  const owner = isOwnerOf(room);
  const readyCount = countReady(room);
  const hasVideo = Boolean(room.videoUrl);

  setText("roomCount", `${toFa(members.length)} / ${toFa(CLIENT_CONFIG.MAX_MEMBERS)} نفر`);
  setText("roomCodeDisplay", room.id || "------");

  // ردیف اعضای اتاق (مرتب بر اساس ترتیب پیوستن)
  const list = $("memberList");
  if (list) {
    list.innerHTML = members
      .sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0))
      .map(([uid, m]) => {
        const initial = escapeHTML([...(m.name || "؟")][0] || "؟");
        const nameLine = uid === store.myUid
          ? `${escapeHTML(m.name)} <span class="member-role">(تو)</span>`
          : escapeHTML(m.name);
        const role = room.owner === uid ? `<div class="member-role">میزبان</div>` : "";
        const readyClass = m.ready ? "ready" : "";
        const readyText = !m.online ? "آفلاین" : m.ready ? "آماده ✓" : "آماده نشده";
        const dim = m.online ? "" : ' style="opacity:.45"';
        return `<div class="member-item"${dim}>
          <div class="member-left"><span class="avatar">${initial}</span><div>${nameLine}${role}</div></div>
          <span class="ready-state ${readyClass}">${readyText}</span>
        </div>`;
      })
      .join("");
  }

  // نام ویدئوی انتخاب‌شده + پیش‌پر کردن ورودی‌های میزبان
  const videoLabel = $("selectedVideoName");
  if (videoLabel) {
    if (hasVideo) {
      let tail = room.videoUrl;
      try { tail = decodeURIComponent(new URL(room.videoUrl).pathname.split("/").pop() || room.videoUrl); } catch { /* نمایش خام */ }
      videoLabel.textContent = tail.slice(0, 60) || room.videoUrl;
      videoLabel.title = room.videoUrl;
    } else {
      videoLabel.textContent = "هنوز لینکی ثبت نشده";
      videoLabel.removeAttribute("title");
    }
  }
  if (owner) {
    for (const inputId of ["lobbyVideoUrl", "playerVideoUrl"]) {
      const input = $(inputId);
      if (input && document.activeElement !== input && input.value !== room.videoUrl) {
        input.value = room.videoUrl || "";
      }
    }
  }

  // دکمه‌ها و راهنما
  const startBtn = $("startRoomBtn");
  if (startBtn) startBtn.disabled = !(owner && hasVideo && readyCount >= 2);

  const readyBtn = $("readyBtn");
  if (readyBtn) readyBtn.textContent = me?.ready ? "لغو آمادگی ✕" : "آماده‌ام ✓";

  for (const id of ["lobbyHostTools", "playerHostTools"]) {
    const box = $(id);
    if (box) box.classList.toggle("hidden", !owner);
  }
  for (const id of ["closeLobbyRoomBtn", "closePlayerRoomBtn"]) {
    const btn = $(id);
    if (btn) btn.classList.toggle("hidden", !owner);
  }

  const hint = $("lobbyHint");
  if (hint) {
    if (!hasVideo) hint.textContent = "اولین قدم: میزبان باید لینک مستقیم ویدئو را ثبت کند.";
    else if (readyCount < 2) hint.textContent = `برای شروع حداقل دو نفر باید آماده باشند؛ فعلاً ${toFa(readyCount)} نفر آماده‌اند.`;
    else if (owner) hint.textContent = "همه آماده‌اند؛ «شروع تماشا» را بزن.";
    else hint.textContent = "منتظر میزبان برای شروع پخش…";
  }
}

// ============================================================
// ۳) ورود به اتاق (create/join) و رسیدگی به خطاها
// ============================================================

async function tryConnect(mode, id, name, videoHref) {
  return connection.connectRoom(id, mode, name, videoHref);
}

function afterJoin(id, joined, mode) {
  store.currentRoomId = id;
  const me = joined.room?.members?.[store.myUid];
  store.currentUserName = me?.name || "";
  store.currentVideoUrl = joined.room?.videoUrl || "";
  store.roomMessages = Array.isArray(joined.messages) ? joined.messages : [];
  renderChat(store.roomMessages);
  setText("roomCodeDisplay", id);
  store.lastShownState = null;
  onRoomState(joined.room, null); // نمای درست (لابی/پلیر) + اولین رندر
  if (mode === "create") {
    setFormStatus("createStatus", `اتاق «${id}» ساخته شد؛ کد دعوت را برای دوستانت بفرست.`, true);
  } else {
    setFormStatus("joinStatus", `به اتاق «${id}» وصل شدی.`, true);
  }
}

async function onCreateClick() {
  const name = cleanName($("creatorName").value);
  if (!name) { setFormStatus("createStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  const url = safeUrl($("creatorVideoUrl").value);
  if (!url) { setFormStatus("createStatus", "لینک ویدئو باید آدرس معتبر http یا https باشد."); return; }

  const btn = $("createRoomBtn");
  btn.disabled = true;
  btn.textContent = "در حال ساخت اتاق…";
  try {
    // کد تصادفی می‌سازیم؛ اگر تداخل بود چند بار تلاش مجدد (خطای exists)
    let joined = null;
    let lastError = null;
    for (let attempt = 0; attempt < 6 && !joined; attempt += 1) {
      try {
        joined = await tryConnect("create", makeRoomId(), name, url.href);
      } catch (error) {
        lastError = error;
        if (error.code !== "exists") break;
      }
    }
    if (joined) afterJoin(joined.room.id, joined, "create");
    else setFormStatus("createStatus", lastError?.message || "ساخت اتاق ناموفق بود؛ دوباره تلاش کن.", false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'ساخت اتاق <span>↗</span>';
  }
}

async function onJoinClick() {
  const name = cleanName($("joinName").value);
  if (!name) { setFormStatus("joinStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  const code = ($("joinCode").value || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) { setFormStatus("joinStatus", "کد اتاق باید دقیقاً ۶ حرف یا عدد باشد."); return; }

  const btn = $("joinRoomBtn");
  btn.disabled = true;
  btn.textContent = "در حال ورود…";
  try {
    const joined = await tryConnect("join", code, name);
    afterJoin(code, joined, "join");
  } catch (error) {
    setFormStatus("joinStatus", error.code === "not_found"
      ? "اتاقی با این کد پیدا نشد یا بسته شده است."
      : (error.message || "ورود به اتاق ناموفق بود."), false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'ورود به اتاق <span>↗</span>';
  }
}

// ============================================================
// ۴) فرمان‌های داخل لابی/پلیر
// ============================================================

function exitRoomLocal(route) {
  cleanupLocalRoom();
  restoreWatchForm();
  navigate(route);
}

function onReadyClick() {
  const me = meOf(store.roomData);
  if (!me) return;
  connection.send({ t: "ready", ready: !me.ready });
}

function onStartClick() {
  connection.send({ t: "start" });
}

function onCloseClick() {
  if (!window.confirm("اتاق بسته می‌شود و همه اعضا خارج خواهند شد. مطمئنی؟")) return;
  connection.send({ t: "close" });
  // به خودِ میزبان پیام closed پخش نمی‌شود؛ پاک‌سازی محلی فوراً انجام می‌شود.
  exitRoomLocal("home");
}

function onLeaveClick() {
  connection.send({ t: "leave" });
  exitRoomLocal("watch");
}

function onSaveVideoClick(inputId, statusTarget) {
  const input = $(inputId);
  if (!input || !store.roomData) return;
  const url = safeUrl(input.value);
  if (!url) {
    if (statusTarget === "playerStatus") setText(statusTarget, "لینک ویدئو باید آدرس معتبر http یا https باشد.");
    else setFormStatus(statusTarget, "لینک ویدئو باید آدرس معتبر http یا https باشد.", false);
    return;
  }
  if (connection.send({ t: "setVideo", url: url.href })) {
    input.value = url.href;
    if (statusTarget === "playerStatus") setText(statusTarget, "لینک جدید ثبت شد و برای همه به‌روز شد.");
    else setFormStatus(statusTarget, "لینک جدید ثبت شد و برای همه به‌روز شد.", true);
  } else if (statusTarget === "playerStatus") {
    setText(statusTarget, "اتصال به سرور برقرار نیست.");
  } else {
    setFormStatus(statusTarget, "اتصال به سرور برقرار نیست.", false);
  }
}

async function onCopyInviteClick() {
  if (!store.currentRoomId) return;
  const link = CLIENT_CONFIG.inviteLink(store.currentRoomId);
  const btn = $("copyInviteBtn");
  const original = btn ? btn.textContent : "";
  let ok = false;
  try {
    await navigator.clipboard.writeText(link);
    ok = true;
  } catch {
    // مسیر جایگزین برای مرورگرهای قدیمی/بدون دسترسی clipboard
    try {
      const ta = document.createElement("textarea");
      ta.value = link;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand("copy");
      ta.remove();
    } catch { /* noop */ }
  }
  if (btn) {
    btn.textContent = ok ? "کپی شد ✓" : "کپی ناموفق";
    setTimeout(() => { btn.textContent = original; }, 1500);
  }
}

// ============================================================
// ۵) سیم‌کشی رویدادها
// ============================================================

export function initLobby() {
  $("createRoomBtn").addEventListener("click", onCreateClick);
  $("joinRoomBtn").addEventListener("click", onJoinClick);
  $("readyBtn").addEventListener("click", onReadyClick);
  $("startRoomBtn").addEventListener("click", onStartClick);
  $("closeLobbyRoomBtn").addEventListener("click", onCloseClick);
  $("closePlayerRoomBtn").addEventListener("click", onCloseClick);
  $("leaveLobbyBtn").addEventListener("click", onLeaveClick);
  $("leavePlayerBtn").addEventListener("click", onLeaveClick);
  $("saveLobbyVideoBtn").addEventListener("click", () => onSaveVideoClick("lobbyVideoUrl", "roomStatus"));
  $("savePlayerVideoBtn").addEventListener("click", () => onSaveVideoClick("playerVideoUrl", "playerStatus"));
  $("copyInviteBtn").addEventListener("click", onCopyInviteClick);
  $("backToLobbyBtn").addEventListener("click", () => {
    // فقط تعویض نما؛ پخش در پس‌زمینه ادامه دارد تا تماشای بقیه قطع نشود.
    showRoom();
    setText("playerStatus", "بازگشت به نمای لابی؛ پخش در پس‌زمینه ادامه دارد.");
  });
}
