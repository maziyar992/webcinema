// ============================================================
// ابزارهای DOM — کوچک، بدون وابستگی
// ============================================================

/** document.getElementById کوتاه */
export const $ = (id) => document.getElementById(id);

/** تنظیم textContent با حذف خطر XSS (textContent امن است) */
export function setText(id, message) {
  const node = $(id);
  if (node) node.textContent = message;
}

/** نمایش پیام وضعیت زیر فرم‌ها (سبز=موفق، قرمز=خطا) */
export function setFormStatus(id, message, success = false) {
  const node = $(id);
  if (!node) return;
  node.textContent = message;
  node.style.color = success ? "var(--accent)" : "var(--danger)";
}

/** فرار دادن کاراکترهای خطرناک HTML برای درج امن در innerHTML */
export function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

/** قالب‌بندی ثانیه به mm:ss (یا h:mm:ss برای ویدئوهای بلند) */
export function fmtTime(value) {
  if (!Number.isFinite(value)) return "00:00";
  const sec = Math.max(0, Math.floor(value));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
