// ============================================================
// کنترل‌های پلیر — نوار زمان، صدا، تمام‌صفحه، نمایش زمان
// این کنترل‌ها «محلی» اند؛ فقط پخش/توقف/جابه‌جایی به اتاق
// منتشر می‌شود (از مسیر رویدادهای رسانه‌ای در sync.js) و صدا
// برای هر عضو شخصی است.
// ============================================================

import { store } from "../store.js";
import { $, setText, fmtTime } from "../utils/dom.js";
import { setSeekDragging, scheduleSeekCommit } from "./sync.js";

const video = $("videoPlayer");
const seekBar = $("seekBar");

// ---------- نوار پیشرفت مشترک ----------
// هنگام کشیدن، seek ریموت با آن نمی‌جنگد؛ فقط موقعیت نهایی منتشر می‌شود.
seekBar.addEventListener("pointerdown", () => setSeekDragging(true));
["pointerup", "pointercancel", "change"].forEach((evName) => {
  seekBar.addEventListener(evName, () => {
    setSeekDragging(false);
    scheduleSeekCommit();
  });
});
seekBar.addEventListener("input", () => {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const target = (Number(seekBar.value) / 1000) * video.duration;
  video.currentTime = target;
});

// ---------- صدا (شخصی — هرگز همگام نمی‌شود) ----------
$("volumeBar").addEventListener("input", () => { video.volume = Number($("volumeBar").value); });
video.volume = 1;

// ---------- نمایش زمان و همگام‌سازی بصری نوار ----------
video.addEventListener("timeupdate", () => {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    seekBar.value = String(Math.round((video.currentTime / video.duration) * 1000));
  }
  $("videoTime").textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
});

// ---------- دکمه‌ها ----------
$("back10Btn").addEventListener("click", () => {
  video.currentTime = Math.max(0, video.currentTime - 10);
});
$("forward10Btn").addEventListener("click", () => {
  video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
});
$("playPauseBtn").addEventListener("click", () => {
  if (video.paused) {
    video.play().catch(() => setText("playerStatus", "برای پخش، یک بار دیگر روی Play بزن."));
  } else {
    video.pause();
  }
});
$("fullscreenBtn").addEventListener("click", async () => {
  const shell = document.querySelector(".video-shell");
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await shell.requestFullscreen();
  } catch {
    setText("playerStatus", "تمام‌صفحه در این مرورگر در دسترس نیست.");
  }
});

// در حالت تمام‌صفحه، چت مخفی می‌شود و پدینگ کنترل‌ها زیاد می‌شود.
document.addEventListener("fullscreenchange", () => {
  $("videoShell").classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
});
