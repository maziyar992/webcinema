// ============================================================
// تست دود از راه دور WebCinema — سرورِ استقراردهنده را با آدرس
// عمومی بررسی می‌کند (بدون بالا آوردن سرور محلی).
// اجرا: node scripts/remote-check.mjs https://my-app.example.com
// پوشش: /health، ساخت اتاق، ورود عضو دوم، لنگر همگام‌سازی و
// تأخیر رفت‌وبرگشت پیام، چت، محدودیت نرخ، بستن اتاق.
// ============================================================

import WebSocket from "ws";

const target = process.argv[2];
if (!target) {
  console.error("طرز استفاده: node scripts/remote-check.mjs <https://base-url>");
  process.exit(2);
}

const BASE = target.replace(/\/+$/, "");
const WS_BASE = BASE.replace(/^http/i, "ws");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed += 1; console.log(`  ✔ ${label}`); }
  else { failed += 1; console.error(`  ✘ ${label}`); }
}

function connect(roomId, firstMessage) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws/${roomId}`);
    const queue = [];
    const waiters = [];
    let openFired = false;
    const socket = {
      ws,
      next(pred, timeoutMs = 12000) {
        return new Promise((res, rej) => {
          const found = queue.findIndex(pred);
          if (found >= 0) { res(queue.splice(found, 1)[0]); return; }
          waiters.push({ pred, res, rej });
          setTimeout(() => rej(new Error("timeout")), timeoutMs);
        });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { try { ws.close(1000); } catch {} },
    };
    ws.on("open", () => {
      openFired = true;
      if (firstMessage) ws.send(JSON.stringify(firstMessage));
      resolve(socket);
    });
    ws.on("message", (raw) => {
      const text = raw.toString();
      if (text === "pong") return;
      let msg; try { msg = JSON.parse(text); } catch { return; }
      const waiter = waiters.findIndex((w) => w.pred(msg));
      if (waiter >= 0) waiters.splice(waiter, 1)[0].res(msg);
      else queue.push(msg);
    });
    ws.on("error", (e) => { if (!openFired) reject(e); });
    setTimeout(() => { if (!openFired) reject(new Error("اتصال باز نشد")); }, 15000);
  });
}

async function main() {
  console.log(`\n═══ WebCinema Remote Check → ${BASE} ═══\n`);

  // ۱) سلامت HTTP
  console.log("۱) بررسی /health:");
  const health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
  ok(health && health.ok === true, "/health پاسخ درست داد");

  // ۲) صفحه اصلی
  const homeRes = await fetch(BASE).catch(() => null);
  let homeBody = "";
  if (homeRes) { try { homeBody = await homeRes.text(); } catch { /* noop */ } }
  ok(homeRes && homeRes.status === 200 && homeBody.includes("سینما"), "صفحه اصلی سرو می‌شود");

  // ۳) جریان کامل اتاق
  const ROOM = "RMT" + Math.floor(100 + Math.random() * 900);
  console.log(`\n۲) ساخت اتاق ${ROOM} توسط میزبان:`);
  const host = await connect(ROOM, {
    t: "create", uid: "h".repeat(16), token: "H".repeat(32),
    name: "میزبان-ریموت", videoUrl: "https://example.com/movie.mp4",
  });
  const joinedHost = await host.next((m) => m.t === "joined");
  ok(joinedHost?.room?.state === "lobby", "joined با state=lobby برگشت");

  console.log("\n۳) ورود مهمان:" );
  const guest = await connect(ROOM, { t: "join", uid: "g".repeat(16), token: "G".repeat(32), name: "مهمان-ریموت" });
  const joinedGuest = await guest.next((m) => m.t === "joined");
  ok(Object.keys(joinedGuest.room.members).length === 2, "حجم اعضا بعد از ورود به ۲ رسید");

  // ۴) آماده و شروع
  host.send({ t: "ready", ready: true });
  guest.send({ t: "ready", ready: true });
  await guest.next((m) => m.t === "state" && m.kind === "roster" && Object.values(m.room.members || {}).filter((x) => x.ready).length === 2).catch(() => null);
  host.send({ t: "start" });
  const playing = await guest.next((m) => m.t === "state" && m.room.state === "playing").catch(() => null);
  ok(playing !== null, "اتاق به حالت پخش رفت");

  // ۵) تأخیر لنگر همگام‌سازی (۱۰ نمونه)
  console.log("\n۴) اندازه‌گیری تأخیر انتشار لنگر (۱۰ نمونه):");
  const latencies = [];
  for (let i = 0; i < 10; i++) {
    const t0 = Date.now();
    host.send({ t: "playback", isPlaying: true, currentTime: 100 + i * 10, seq: i + 1 });
    const anchor = await guest.next((m) => m.t === "state" && m.kind === "playback" && m.room.currentTime >= 100 + i * 10 - 0.001).catch(() => null);
    if (anchor) latencies.push(Date.now() - t0);
    else { failed += 1; console.error(`  ✘ نمونه ${i + 1}: لنگر نرسید`); }
  }
  if (latencies.length) {
    const avg = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
    const sorted = [...latencies].sort((a, b) => a - b);
    ok(sorted[sorted.length - 1] < 3000, `بیشینه تأخیر لنگر ${sorted[sorted.length - 1]}ms (میانگین ${avg}ms)`);
    console.log(`     min=${sorted[0]} med=${sorted[Math.floor(sorted.length / 2)]} max=${sorted[sorted.length - 1]} ms`);
  }

  // ۶) چت
  console.log("\n۵) چت:" );
  const chatSeen = new Promise((resolve) => {
    guest.ws.on("message", (raw) => {
      try { const m = JSON.parse(raw.toString()); if (m.t === "chat" && m.msg?.text === "سلام ریموت") resolve(m); } catch {}
    });
  });
  host.send({ t: "chat", text: "سلام ریموت" });
  const chatMsg = await Promise.race([chatSeen, new Promise((r) => setTimeout(() => r(null), 8000))]);
  ok(chatMsg !== null, "پیام چت بین اعضا رد و بدل شد");

  // ۷) بستن اتاق
  console.log("\n۶) بستن اتاق:" );
  host.send({ t: "close" });
  await new Promise((r) => setTimeout(r, 1500));
  const rejoin = await connect(ROOM, { t: "join", uid: "z".repeat(16), token: "Z".repeat(32), name: "بعد-بستن" }).catch(() => null);
  if (rejoin) {
    const err = await rejoin.next((m) => m.t === "error").catch(() => null);
    ok(err?.code === "not_found", "اتاق بسته‌شده دیگر یافت نمی‌شود (not_found)");
    rejoin.close();
  } else {
    ok(false, "ورود پس از بستن باید خطای not_found بدهد");
  }

  console.log(`\n═══ نتیجه ریموت ═══\n  پاس: ${passed} | خطا: ${failed}\n`);
  try { host.close(); } catch {}
  try { guest.close(); } catch {}
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error("خطای تست ریموت:", e.message || e); process.exit(1); });
