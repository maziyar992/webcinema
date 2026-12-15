// ============================================================
// WebCinema — نقطه شروع کلاینت
// ماژول‌ها را به‌ترتیب راه می‌اندازد و رویدادهای شبکه را به
// ماژول‌های مربوطه وصل می‌کند (جایگزین متغیرهای سراسری قدیمی).
// ============================================================

import { initIdentity, store } from "./store.js";
import { CLIENT_CONFIG } from "./config.js";
import { $, setFormStatus } from "./utils/dom.js";
import { connection } from "./net/socket.js";
import { initNavigation, navigate } from "./ui/navigation.js";
import { initIMDb, loadIMDbLists } from "./data/imdb.js";
import { initLobby, cleanupLocalRoom, restoreWatchForm } from "./rooms/lobby.js";
import { initChat, renderChat } from "./rooms/chat.js";
import { handleServerMessage, onRoomState } from "./rooms/state.js";
import "./player/sync.js";    // رویدادهای رسانه‌ای و موتور همگام‌سازی
import "./player/controls.js"; // کنترل‌های پلیر

// ---------- سیم‌کشی رویدادهای اتصال ----------
connection.configure({
  // هر پیام JSON سرور → روتر مرکزی
  onMessage: (msg) => handleServerMessage(msg),

  // اتصال دوباره بعد از قطعی برقرار شد
  onReconnect: (joined) => {
    store.roomMessages = joined.messages || [];
    renderChat(store.roomMessages);
    onRoomState(joined.room, null);
    setFormStatus("roomStatus", "اتصال دوباره برقرار شد.", true);
    setTextPlayerStatus("اتصال دوباره برقرار شد.");
  },

  // اتصال قطع شد؛ socket خودش با backoff تلاش مجدد می‌کند
  onLost: () => {
    setFormStatus("roomStatus", "اتصال قطع شد؛ در حال تلاش برای اتصال مجدد…");
    setTextPlayerStatus("اتصال قطع شد؛ در حال تلاش برای اتصال مجدد…");
  },

  // اتاق در حین اتصال مجدد دیگر وجود نداشت
  onRoomGone: () => {
    setFormStatus("roomStatus", "این اتاق دیگر در دسترس نیست.");
    cleanupLocalRoom();
    restoreWatchForm();
    navigate("watch");
  },
});

function setTextPlayerStatus(message) {
  const node = $("playerStatus");
  if (node) node.textContent = message;
}

// ---------- بررسی سلامت سرور همگام‌سازی ----------
async function checkServerHealth() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(CLIENT_CONFIG.httpBase + "/health", {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error("HTTP " + res.status);
    setFormStatus("createStatus", "سرور همگام‌سازی متصل است.", true);
  } catch (error) {
    console.error("خطای بررسی سلامت سرور:", error);
    setFormStatus("createStatus", "اتصال به سرور برقرار نشد. اینترنت را بررسی کن.");
    setFormStatus("joinStatus", "اتصال به سرور برقرار نشد.");
  }
}

// ---------- شروع ----------
function boot() {
  initIdentity();

  // لینک دعوت: ?room=CODE → فرم ورود از قبل پر می‌شود
  const params = new URLSearchParams(location.search);
  const inviteRoom = params.get("room");
  if (inviteRoom) {
    navigate("watch");
    $("joinCode").value = inviteRoom.toUpperCase();
    setFormStatus("joinStatus", "نام نمایشی را وارد کن و وارد اتاق شو.", true);
  }

  initNavigation();
  initIMDb();
  initLobby();
  initChat();

  loadIMDbLists();
  checkServerHealth();
  navigate(location.hash.slice(1) || "home");
}

boot();
