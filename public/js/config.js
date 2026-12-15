// ============================================================
// پیکربندی کلاینت
// آدرس سرور همگام‌سازی به‌صورت خودکار از «همان مبدا» صفحه تشخیص
// داده می‌شود؛ یعنی سایت و سرور روی یک دامنه‌اند و دیگر نیازی به
// آدرس جداگانه (مثل Worker کلادفلر نسخه قبل) نیست.
// برای توسعه محلی می‌توان با ?server=http://localhost:3000 تغییرش داد.
// ============================================================

const params = new URLSearchParams(location.search);

function normalizeBase(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

export const CLIENT_CONFIG = {
  // اگر تنظیم شده باشد، همه اتصال‌ها به این آدرس می‌رود (توسعه/دیباگ)
  serverOverride: normalizeBase(params.get("server")),

  get wsBase() {
    if (this.serverOverride) return this.serverOverride.replace(/^http/i, "ws");
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}`;
  },

  get httpBase() {
    return this.serverOverride || "";
  },

  // سرویس فهرست IMDb (مستقل از سرور اتاق‌ها)
  TOP_API: "https://imdb-top250.mmdju.workers.dev",

  MAX_MEMBERS: 10,

  // آدرس کامل دعوت: ?room=CODE
  inviteLink(roomId) {
    return `${location.origin}${location.pathname}?room=${encodeURIComponent(roomId)}`;
  },
};
