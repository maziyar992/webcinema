// ============================================================
// پیکربندی کلاینت
// پیش‌فرض: سرور همگام‌سازی روی «همان مبدا»ی صفحه است (سایت و سرور
// روی یک دامنه). اگر سایت استاتیک روی یک میزبان جدا است و بک‌اند
// روی دامنه‌ی دیگر، فقط DEFAULT_SERVER را پر کنید؛ همه‌ی اتصال‌ها
// (از جمله لینک‌های دعوت) خودکار به همان آدرس می‌روند.
// برای توسعه محلی می‌توان با ?server=http://localhost:3000 تغییرش داد.
// ============================================================

const params = new URLSearchParams(location.search);

function normalizeBase(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

// توجه: در ماژول‌های ES در سطح بالا `this` تعریف نشده است؛ پس مقدارها را
// بیرون از آبجکت و بدون this حساب می‌کنیم (وگرنه کل ماژول خطا می‌دهد).
const DEFAULT_SERVER = "https://webcinema-bkcf.onrender.com";
const SERVER_OVERRIDE = normalizeBase(params.get("server")) || DEFAULT_SERVER;
const TRANSPORT = (params.get("transport") || "poll").toLowerCase() === "ws" ? "ws" : "poll";

export const CLIENT_CONFIG = {
  // آدرس بک‌اند هنگام جدا بودن سایت از سرور؛ خالی یعنی همان مبدا.
  // سایت اصلی روی GitHub Pages استاتیک است؛ هماهنگی اتاق‌ها روی این سرور
  // (Render، فرانکفورت) انجام می‌شود. از خود Render هم همین آدرس درست است.
  DEFAULT_SERVER,

  // آدرس فعال سرور (از ?server=... یا DEFAULT_SERVER)
  serverOverride: SERVER_OVERRIDE,

  // نوع انتقال: "poll" = HTTP long-poll (پیش‌فرض و پایدار در ایران)،
  // "ws" = WebSocket کلاسیک. با ?transport=ws قابل تغییر است.
  transport: TRANSPORT,

  get wsBase() {
    if (this.serverOverride) return this.serverOverride.replace(/^http/i, "ws");
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}`;
  },

  get httpBase() {
    // روی GitHub Pages آدرس بک‌اند کامل است؛ روی خود Render خالی (هم‌مبدا).
    if (!this.serverOverride) return "";
    try {
      if (new URL(this.serverOverride).origin === location.origin) return "";
    } catch { /* آدرس نامعتبر */ }
    return this.serverOverride;
  },

  // سرویس فهرست IMDb (مستقل از سرور اتاق‌ها)
  TOP_API: "https://imdb-top250.mmdju.workers.dev",

  MAX_MEMBERS: 10,

  // آدرس کامل دعوت: ?room=CODE
  // اگر بک‌اند روی دامنه دیگری است (DEFAULT_SERVER پر باشد)، لینک دعوت
  // همیشه به آدرس همان سرور اشاره می‌کند، نه صفحه‌ای که کاربر باز کرده.
  inviteLink(roomId) {
    const base = this.serverOverride ? `${this.serverOverride}/` : `${location.origin}${location.pathname}`;
    return `${base}?room=${encodeURIComponent(roomId)}`;
  },
};
