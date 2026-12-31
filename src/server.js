// ============================================================
// WebCinema — نقطه ورود سرور
// یک فرآیند Node.js که هم فایل‌های سایت را سرو می‌کند و هم
// اتصال‌های WebSocket همگام‌سازی اتاق‌ها را روی همان پورت می‌پذیرد.
// مناسب استقرار روی هر هاست Node.js، پلتفرم ابری یا VPS.
// ============================================================

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { serverConfig as cfg } from "./config.js";
import { attachWebSocket } from "./lib/ws.js";
import { attachPollTransport, pollStats } from "./lib/poll.js";
import { roomManager } from "./lib/rooms.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, "..");
const publicDir = path.join(rootDir, "public");

const app = express();
app.disable("x-powered-by");

// ---------- سلامت سرویس (برای مانیتورینگ پلتفرم و کلاینت) ----------
app.get(["/health", "/api/health"], (_req, res) => {
  // سایت استاتیک GitHub Pages هم این مسیر را از دامنه دیگر صدا می‌زند
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.json({
    ok: true,
    service: "webcinema",
    rooms: roomManager.rooms.size,
    pollSessions: pollStats().active,
    uptimeSeconds: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

// ---------- هماهنگی اتاق‌ها روی HTTP long-poll (مسیر جایگزین WebSocket) ----------
// باید قبل از فایل‌های استاتیک و هندلر ۴۰۴ ثبت شود.
attachPollTransport(app);

// ---------- فایل‌های استاتیک سایت ----------
app.use(
  express.static(publicDir, {
    index: "index.html",
    maxAge: "1h",
    setHeaders(res, filePath) {
      // HTML/JS/CSS همیشه تازه سرو شوند تا انتشار نسخه جدید بی‌درنگ دیده شود
      // (کلاینت‌های قدیمی با کش‌شدهٔ لایهٔ WebSocket گیر نکنند).
      if (/\.(html|js|mjs|css)$/i.test(filePath)) res.setHeader("Cache-Control", "no-cache");
    },
  })
);

// ---------- آیکون‌ها (در ریشه مخزن مانده‌اند؛ فقط همین فهرست سرو می‌شود) ----------
for (const icon of cfg.rootIcons) {
  app.get("/" + icon, (_req, res) => res.sendFile(path.join(rootDir, icon)));
}

// ---------- 404 ----------
app.use((_req, res) => {
  res.status(404).type("text/plain").send("404 — صفحه پیدا نشد");
});

// ---------- ساخت سرور و اتصال WebSocket ----------
const server = http.createServer(app);
attachWebSocket(server);

server.listen(cfg.port, cfg.host, () => {
  console.log(`[WebCinema] سرور روی http://${cfg.host}:${cfg.port} بالا آمد.`);
  console.log(`[WebCinema] مسیر WebSocket: ws://${cfg.host}:${cfg.port}/ws/<ROOM_ID>`);
});

// ---------- خاموشی تمیز ----------
function shutdown(signal) {
  console.log(`[WebCinema] دریافت ${signal}؛ در حال بستن سرور…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
