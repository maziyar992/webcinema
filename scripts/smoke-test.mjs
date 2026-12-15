// ============================================================
// تست دود WebCinema — کل قرارداد سرور را در چند ثانیه بررسی می‌کند
// اجرا:  npm test   (یا node scripts/smoke-test.mjs)
// سرور روی پورت تصادفی بالا می‌آید، دو کاربر شبیه‌سازی می‌شوند و
// جریان کامل ساخت/ورود/آماده/شروع/همگام‌سازی/چت/بستن تست می‌شود.
// ============================================================

import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3123 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
let failed = 0;
function ok(condition, label) {
  if (condition) { passed += 1; console.log(`  ✔ ${label}`); }
  else { failed += 1; console.error(`  ✘ ${label}`); }
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    }).on("error", reject);
  });
}

function connect(roomId, firstMessage) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/${roomId}`);
    const queue = [];
    const waiters = [];
    const socket = {
      ws,
      messages: queue,
      next(pred, timeoutMs = 4000) {
        return new Promise((res, rej) => {
          const found = queue.findIndex(pred);
          if (found >= 0) { res(queue.splice(found, 1)[0]); return; }
          waiters.push({ pred, res, rej });
          setTimeout(() => rej(new Error("timeout waiting for message")), timeoutMs);
        });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { try { ws.close(1000); } catch {} },
    };
    ws.on("open", () => { if (firstMessage) ws.send(JSON.stringify(firstMessage)); resolve(socket); });
    ws.on("message", (raw) => {
      const text = raw.toString();
      if (text === "pong") return;
      let msg; try { msg = JSON.parse(text); } catch { return; }
      const waiter = waiters.findIndex((w) => w.pred(msg));
      if (waiter >= 0) waiters.splice(waiter, 1)[0].res(msg);
      else queue.push(msg);
    });
    ws.on("error", reject);
  });
}

async function main() {
  console.log("\n═══ WebCinema Smoke Test ═══\n");

  // ---------- بالا آوردن سرور ----------
  console.log("۱) راه‌اندازی سرور…");
  const server = spawn(process.execPath, [path.join(__dirname, "..", "src", "server.js")], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  // انتظار برای بالا آمدن
  let up = false;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await httpGet(`${BASE}/health`);
      if (res.status === 200) { up = true; break; }
    } catch { /* هنوز بالا نیامده */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  ok(up, "سرور بالا آمد و /health پاسخ ۲۰۰ داد");
  if (!up) {
    console.error("خروجی سرور:\n" + serverLog);
    server.kill();
    process.exit(1);
  }

  // ---------- تست‌های HTTP ----------
  console.log("\n۲) تست‌های HTTP:");
  const health = await httpGet(`${BASE}/health`);
  const healthJson = JSON.parse(health.body);
  ok(healthJson.ok === true && healthJson.service === "webcinema", "/health محتوای درست دارد");
  const home = await httpGet(`${BASE}/`);
  ok(home.status === 200 && home.body.includes("سینما با دوستان"), "صفحه اصلی سرو می‌شود");
  const module = await httpGet(`${BASE}/js/main.js`);
  ok(module.status === 200, "ماژول‌های JS از مسیر جدید سرو می‌شوند");
  const secret = await httpGet(`${BASE}/src/server.js`);
  ok(secret.status === 404, "کد سرور (src/) از وب قابل دسترسی نیست");

  // ---------- جریان کامل اتاق ----------
  console.log("\n۳) ساخت اتاق توسط میزبان:");
  const ROOM = "T3ST01";
  const host = await connect(ROOM, {
    t: "create", uid: "a".repeat(16), token: "h".repeat(32),
    name: "میزبان", videoUrl: "https://example.com/movie.mp4",
  });
  const joinedHost = await host.next((m) => m.t === "joined");
  ok(joinedHost.room && joinedHost.room.state === "lobby", "joined با state=lobby برگشت");
  ok(joinedHost.room.owner === "a".repeat(16), "سازنده، میزبان اعلام شد");
  ok(joinedHost.room.videoUrl === "https://example.com/movie.mp4", "لینک ویدئو ثبت شد");
  ok(Array.isArray(joinedHost.messages), "تاریخچه پیام‌ها (خالی) ارسال شد");

  console.log("\n۴) ساخت اتاق تکراری رد می‌شود:");
  const dup = await connect(ROOM, { t: "create", uid: "b".repeat(16), token: "x".repeat(32), name: "دومی", videoUrl: "https://x.example/v.mp4" });
  const dupErr = await dup.next((m) => m.t === "error");
  ok(dupErr.code === "exists", `کد خطا exists است (دریافت: ${dupErr.code})`);
  dup.close();

  console.log("\n۵) ورود مهمان:");
  const guest = await connect(ROOM, { t: "join", uid: "c".repeat(16), token: "g".repeat(32), name: "مهمان" });
  const joinedGuest = await guest.next((m) => m.t === "joined");
  ok(Object.keys(joinedGuest.room.members).length === 2, "مهمان اتاق دو نفره را دید");
  const rosterToHost = await host.next((m) => m.t === "state" && m.kind === "roster");
  ok(Object.keys(rosterToHost.room.members).length === 2, "میزبان از ورود مهمان باخبر شد");

  console.log("\n۶) ورود به اتاق ناموجود:");
  const ghost = await connect("ZZZZ99", { t: "join", uid: "d".repeat(16), token: "z".repeat(32), name: "شبح" });
  const ghostErr = await ghost.next((m) => m.t === "error");
  ok(ghostErr.code === "not_found", `کد خطا not_found است (دریافت: ${ghostErr.code})`);
  ghost.close();

  console.log("\n۷) آماده‌سازی و شروع:");
  host.send({ t: "ready", ready: true });
  await host.next((m) => m.t === "state" && m.room.members?.["a".repeat(16)]?.ready === true);
  ok(true, "میزبان آماده شد");
  guest.send({ t: "ready", ready: true });
  await guest.next((m) => m.t === "state" && m.room.members?.["c".repeat(16)]?.ready === true);
  ok(true, "مهمان آماده شد");

  host.send({ t: "start" });
  const startState = await guest.next((m) => m.t === "state" && m.room.state === "playing");
  ok(startState.room.isPlaying === true && startState.room.currentTime === 0, "پخش برای هر دو عضو شروع شد");

  console.log("\n۸) همگام‌سازی پخش (لنگر مطلق):");
  host.send({ t: "playback", isPlaying: true, currentTime: 1830.5, seq: 1 });
  const anchorAtGuest = await guest.next((m) => m.t === "state" && m.kind === "playback");
  ok(Math.abs(anchorAtGuest.room.currentTime - 1830.5) < 0.001, `لنگر currentTime با دقت رسید (${anchorAtGuest.room.currentTime})`);
  ok(anchorAtGuest.room.playbackRev > startState.room.playbackRev, "playbackRev جلو رفت");
  ok(anchorAtGuest.by === "a".repeat(16), "فرستنده لنگر مشخص است (by)");
  const ack = await host.next((m) => m.t === "playbackAck");
  ok(typeof ack.rev === "number", "فرستنده playbackAck گرفت");

  host.send({ t: "playback", isPlaying: false, currentTime: 1841.2, seq: 2 });
  const pauseAtGuest = await guest.next((m) => m.t === "state" && m.kind === "playback" && m.room.isPlaying === false);
  ok(Math.abs(pauseAtGuest.room.currentTime - 1841.2) < 0.001, "توقف در لحظه دقیق منتشر شد");

  console.log("\n۹) چت و محدودیت نرخ:");
  const chatMsgs = [];
  const chatDone = new Promise((resolve) => {
    let count = 0;
    guest.ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.t === "chat") { chatMsgs.push(msg.msg); count += 1; if (count >= 3) resolve(); }
      } catch { /* ping/pong */ }
    });
  });
  guest.send({ t: "chat", text: "سلام" });
  guest.send({ t: "chat", text: "خوبی؟" });
  guest.send({ t: "chat", text: "فیلم خوبه" });
  await chatDone;
  ok(chatMsgs.length === 3 && chatMsgs[0].text === "سلام", "سه پیام اول رسید");
  guest.send({ t: "chat", text: "پیام چهارم" });
  const rateErr = await guest.next((m) => m.t === "error" && m.code === "rate_limited", 3000).catch(() => null);
  ok(rateErr !== null, "پیام چهارم به‌خاطر محدودیت نرخ رد شد (rate_limited)");

  console.log("\n۱۰) تغییر لینک توسط غیرمیزبان رد می‌شود:");
  guest.send({ t: "setVideo", url: "https://evil.example/x.mp4" });
  const forbidErr = await guest.next((m) => m.t === "error" && m.code === "forbidden", 3000).catch(() => null);
  ok(forbidErr !== null, "فقط میزبان می‌تواند لینک عوض کند (forbidden)");

  console.log("\n۱۱) قطع مهمان → آفلاین شدن در فهرست اعضا:");
  guest.close();
  const offlineState = await host.next((m) => m.t === "state" && m.room.members?.["c".repeat(16)]?.online === false, 5000).catch(() => null);
  ok(offlineState !== null, "میزبان آفلاین‌شدن مهمان را دید");

  console.log("\n۱۲) بستن اتاق:");
  host.send({ t: "close" });
  // مهمان سوکتش بسته است؛ میزبان باید پیام closed را نگیرد (خودش بست)
  const closedMsg = await host.next((m) => m.t === "closed", 1500).catch(() => null);
  ok(closedMsg === null, "به بستنِ اتاق، خودِ میزبان پیام closed نمی‌گیرد");
  const healthAfter = JSON.parse((await httpGet(`${BASE}/health`)).body);
  ok(healthAfter.rooms === 0, "اتاق از حافظه سرور حذف شد");

  // ---------- جمع‌بندی ----------
  console.log("\n═══ نتیجه ═══");
  console.log(`  پاس: ${passed}  |  خطا: ${failed}`);
  server.kill();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error("خطای تست:", error);
  process.exit(1);
});
