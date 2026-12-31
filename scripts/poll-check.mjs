// ============================================================
// تست کامل مسیر HTTP long-poll (انتقال پیش‌فرض کلاینت)
// اجرا:
//   node scripts/poll-check.mjs                    ← سرور محلی (خودکار)
//   node scripts/poll-check.mjs https://host       ← سرور زنده
// پوشش: سلامت، ساخت/ورود، roster، آماده/شروع، ۱۰ لنگر پخش و تأخیر،
// چت و محدودیت نرخ، خروج و آفلاین‌شدن، بستن اتاق، و تحویل دوباره
// رویدادها وقتی یک poll وسط راه قطع می‌شود (at-least-once).
// ============================================================

import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed += 1; console.log(`  ✔ ${label}`); }
  else { failed += 1; console.error(`  ✘ ${label}`); }
}

function makeSid() {
  let s = "";
  for (let i = 0; i < 40; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
  return s;
}

/** کلاینت HTTP long-poll با همان قرارداد RoomSocket. */
class PollClient {
  constructor(base) {
    this.base = base.replace(/\/+$/, "");
    this.sid = makeSid();
    this.cursor = 0;
    this.queue = [];
    this.waiters = [];
    this.stopped = false;
    this.closed = false;
    this.lastPollStartedAt = 0;
    this.pollDelay = 15000;
  }

  async post(obj) {
    const res = await fetch(`${this.base}/api/room/${this.roomId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...obj, sid: this.sid }),
      cache: "no-store",
    });
    return res;
  }

  async connect(roomId, firstMessage) {
    this.roomId = roomId;
    const res = await this.post(firstMessage);
    if (!res.ok) throw new Error("POST hello failed: HTTP " + res.status);
    this.loop = this._pollLoop();
    return this;
  }

  async _pollLoop() {
    while (!this.stopped) {
      const since = this.cursor;
      let payload;
      try {
        const res = await fetch(
          `${this.base}/api/room/${this.roomId}/events?sid=${this.sid}&since=${since}&wait=${this.pollDelay}`,
          { cache: "no-store" }
        );
        if (this.stopped) return;
        if (res.status === 410) { this.closed = true; this._notifyClosed(); return; }
        if (!res.ok) throw new Error("HTTP " + res.status);
        payload = await res.json();
      } catch (e) {
        if (this.stopped) return;
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      if (this.stopped) return;
      if (payload.cursor > this.cursor) this.cursor = payload.cursor;
      for (const ev of payload.events || []) {
        if (ev.close !== undefined) { this.closed = true; this._notifyClosed(); return; }
        const text = ev.data;
        if (text === "pong") continue;
        let msg; try { msg = JSON.parse(text); } catch { continue; }
        const i = this.waiters.findIndex((w) => w.pred(msg));
        if (i >= 0) this.waiters.splice(i, 1)[0].res(msg);
        else this.queue.push(msg);
      }
      if (payload.closed) { this.closed = true; this._notifyClosed(); return; }
    }
  }

  _notifyClosed() {
    for (const w of this.waiters.splice(0)) w.rej(new Error("connection closed"));
  }

  send(obj) { return this.post(obj).catch(() => null); }

  next(pred, timeoutMs = 12000) {
    const found = this.queue.findIndex(pred);
    if (found >= 0) return Promise.resolve(this.queue.splice(found, 1)[0]);
    return new Promise((res, rej) => {
      const w = { pred, res, rej };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) { this.waiters.splice(i, 1); rej(new Error("timeout")); }
      }, timeoutMs);
    });
  }

  async close(notifyServer = false) {
    this.stopped = true;
    if (notifyServer) {
      // خروج یا بستن اتاق از طریق همان فرمان‌های پروتکل
      await this._delete();
    }
  }

  async _delete() {
    await fetch(`${this.base}/api/room/${this.roomId}/events?sid=${this.sid}`, { method: "DELETE" }).catch(() => {});
  }
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.setTimeout(40000, () => req.destroy(new Error("timeout")));
  });
}

async function run(base) {
  console.log(`\n═══ WebCinema Poll Check → ${base} ═══\n`);

  // ۱) سلامت
  console.log("۱) بررسی /health:");
  const health = await fetch(`${base}/health`).then((r) => r.json()).catch(() => null);
  ok(health && health.ok === true, "/health پاسخ درست داد");

  // ۲) CORS برای GitHub Pages
  const opt = await fetch(`${base}/api/room/ABCDEF`, { method: "OPTIONS" }).catch(() => null);
  ok(opt && opt.status === 204 && opt.headers.get("access-control-allow-origin") === "*", "پیش‌پرواز CORS برای سایت استاتیک درست است");

  // ۳) ساخت اتاق توسط میزبان
  const ROOM = "PLC" + Math.floor(100 + Math.random() * 900);
  console.log(`\n۲) ساخت اتاق ${ROOM} توسط میزبان:`);
  const host = await new PollClient(base).connect(ROOM, {
    t: "create", uid: "h".repeat(16), token: "H".repeat(32),
    name: "میزبان-پول", videoUrl: "https://example.com/movie.mp4",
  });
  const joinedHost = await host.next((m) => m.t === "joined");
  ok(joinedHost?.room?.state === "lobby", "joined با state=lobby برگشت");

  // ۴) ساخت تکراری
  const dup = await new PollClient(base).connect(ROOM, {
    t: "create", uid: "q".repeat(16), token: "Q".repeat(32), name: "تکراری", videoUrl: "https://example.com/x.mp4",
  });
  const dupErr = await dup.next((m) => m.t === "error").catch(() => null);
  ok(dupErr?.code === "exists", `ساخت تکراری کد exists داد (${dupErr?.code})`);
  dup.stopped = true;

  // ۵) ورود مهمان
  console.log("\n۳) ورود مهمان:");
  const guest = await new PollClient(base).connect(ROOM, { t: "join", uid: "g".repeat(16), token: "G".repeat(32), name: "مهمان-پول" });
  const joinedGuest = await guest.next((m) => m.t === "joined");
  ok(Object.keys(joinedGuest.room.members).length === 2, "حجم اعضا بعد از ورود به ۲ رسید");
  const rosterToHost = await host.next((m) => m.t === "state" && m.kind === "roster" && Object.keys(m.room.members).length === 2).catch(() => null);
  ok(rosterToHost !== null, "میزبان از ورود مهمان باخبر شد");

  // ۶) ورود به اتاق ناموجود (خطا از طریق همان جریان poll)
  const ghost = await new PollClient(base).connect("ZZZZ99", { t: "join", uid: "z".repeat(16), token: "Z".repeat(32), name: "شبح" });
  const ghostErr = await ghost.next((m) => m.t === "error").catch(() => null);
  ok(ghostErr?.code === "not_found", `ورود به اتاق ناموجود not_found داد (${ghostErr?.code})`);
  ghost.stopped = true;

  // ۷) آماده و شروع
  console.log("\n۴) آماده‌سازی و شروع:");
  host.send({ t: "ready", ready: true });
  guest.send({ t: "ready", ready: true });
  await guest.next((m) => m.t === "state" && m.kind === "roster" && Object.values(m.room.members || {}).filter((x) => x.ready).length === 2).catch(() => null);
  host.send({ t: "start" });
  const playing = await guest.next((m) => m.t === "state" && m.room.state === "playing").catch(() => null);
  ok(playing !== null, "اتاق به حالت پخش رفت");

  // ۸) ۱۰ لنگر پخش
  console.log("\n۵) اندازه‌گیری تأخیر انتشار لنگر (۱۰ نمونه):");
  const latencies = [];
  for (let i = 0; i < 10; i++) {
    const t0 = Date.now();
    host.send({ t: "playback", isPlaying: true, currentTime: 100 + i * 10, seq: i + 1 });
    const anchor = await guest.next((m) => m.t === "state" && m.kind === "playback" && m.room.currentTime >= 100 + i * 10 - 0.001).catch(() => null);
    if (anchor) latencies.push(Date.now() - t0);
    else { failed += 1; console.error(`  ✘ نمونه ${i + 1}: لنگر نرسید`); }
  }
  if (latencies.length) {
    const sorted = [...latencies].sort((a, b) => a - b);
    const avg = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
    ok(sorted[sorted.length - 1] < 3000, `بیشینه تأخیر لنگر ${sorted[sorted.length - 1]}ms (میانگین ${avg}ms)`);
    console.log(`     min=${sorted[0]} med=${sorted[Math.floor(sorted.length / 2)]} max=${sorted[sorted.length - 1]} ms`);
  }

  // ۹) چت
  console.log("\n۶) چت:");
  host.send({ t: "chat", text: "سلام پول" });
  const chatMsg = await guest.next((m) => m.t === "chat" && m.msg?.text === "سلام پول").catch(() => null);
  ok(chatMsg !== null, "پیام چت بین اعضا رد و بدل شد");

  // ۱۰) تحویل دوباره: پاسخ یک poll «گم» می‌شود و کلاینت با همان since قبلی برمی‌گردد
  console.log("\n۷) بازیابی رویداد پس از گم‌شدن یک پاسخ poll:");
  guest.stopped = true; // حلقه عادی مهمان را متوقف کن
  await new Promise((r) => setTimeout(r, 250));
  const savedCursor = guest.cursor;
  await host.post({ t: "chat", text: "پیام در حال گم‌شدن" });
  const raw = await fetch(`${base}/api/room/${ROOM}/events?sid=${guest.sid}&since=${savedCursor}&wait=5000`).then((r) => r.json());
  const seenInRaw = (raw.events || []).some((ev) => {
    try { const m = JSON.parse(ev.data); return m.t === "chat" && m.msg?.text === "پیام در حال گم‌شدن"; } catch { return false; }
  });
  ok(seenInRaw, "رویداد با since قبلی در دسترس است (پاسخ گم‌شده قابل بازیابی)");
  // حالا حلقه مهمان را با همان cursor قبلی دوباره راه بینداز: باید همان رویداد را تحویل بگیرد
  guest.stopped = false;
  guest.loop = guest._pollLoop();
  const recovered = await guest.next((m) => m.t === "chat" && m.msg?.text === "پیام در حال گم‌شدن", 8000).catch(() => null);
  ok(recovered !== null, "رویداد گم‌شده در poll بعدی دوباره تحویل داده شد");

  // ۱۱) خروج مهمان → آفلاین شدن
  console.log("\n۸) خروج مهمان و آفلاین‌شدن:");
  await guest.close(true);
  const offlineState = await host.next((m) => m.t === "state" && m.room.members?.["g".repeat(16)]?.online === false, 8000).catch(() => null);
  ok(offlineState !== null, "میزبان آفلاین‌شدن مهمان را دید");

  // ۱۲) بستن اتاق
  console.log("\n۹) بستن اتاق:");
  await host.post({ t: "close" });
  await new Promise((r) => setTimeout(r, 800));
  host.stopped = true;
  const h2 = await fetch(`${base}/health`).then((r) => r.json()).catch(() => null);
  ok(h2 && h2.rooms === 0, "اتاق از حافظه سرور حذف شد");
  const rejoin = await new PollClient(base).connect(ROOM, { t: "join", uid: "j".repeat(16), token: "J".repeat(32), name: "بعد-بستن" });
  const rejoinErr = await rejoin.next((m) => m.t === "error").catch(() => null);
  ok(rejoinErr?.code === "not_found", "اتاق بسته‌شده دیگر یافت نمی‌شود (not_found)");
  rejoin.stopped = true;

  console.log(`\n═══ نتیجه پول ═══\n  پاس: ${passed} | خطا: ${failed}\n`);
}

const argBase = process.argv[2];
let child = null;
let base = argBase;

try {
  if (!base) {
    const PORT = 3723 + Math.floor(Math.random() * 500);
    base = `http://127.0.0.1:${PORT}`;
    child = spawn(process.execPath, [path.join(__dirname, "..", "src", "server.js")], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: ["ignore", "ignore", "inherit"],
    });
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { const r = await httpGet(`${base}/health`); if (r.status === 200) { up = true; break; } } catch { /* صبر */ }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!up) throw new Error("سرور محلی بالا نیامد");
  }
  base = base.replace(/\/+$/, "");
  await run(base);
} catch (error) {
  console.error("خطای تست پول:", error.message || error);
  failed += 1;
} finally {
  if (child) child.kill();
}
process.exit(failed > 0 ? 1 : 0);
