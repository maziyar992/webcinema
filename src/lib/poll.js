// ============================================================
// لایه HTTP long-poll — مسیر جایگزین WebSocket برای هماهنگی اتاق‌ها
// بعضی شبکه‌ها (از جمله برخی اپراتورهای ایران به Render) اتصال
// WebSocket را بعد از چند ثانیه بی‌صدا قطع می‌کنند در حالی که HTTP
// سالم است. این لایه همان قرارداد دقیق اتاق را روی درخواست‌های
// HTTP معمولی پیاده می‌کند تا کلاینت بدون تفاوت، همان پیام‌ها را
// بگیرد:
//
//   POST   /api/room/:roomId            بدنه: { sid, ...پیام }
//   GET    /api/room/:roomId/events     ?sid=...&since=<cursor>&wait=<ms>
//   DELETE /api/room/:roomId/events     ?sid=...   (بستن عمدی نشست)
//
// هر نشست (sid) یک «سوکت مجازی» دارد که رویدادهای خروجی را با
// شماره ترتیبی (seq) نگه می‌دارد. کلاینت با since آخرین seq دریافتی
// poll می‌کند؛ پس اگر یک پاسخ در مسیر گم شود، رویدادها در poll بعدی
// دوباره تحویل داده می‌شوند (تحویل at-least-once + شماره ترتیب).
// ============================================================

import { EventEmitter } from "node:events";
import express from "express";
import { handleRoomConnection } from "./ws.js";

const ROOM_ID_RE = /^[A-Z0-9]{6}$/;
const SID_RE = /^[A-Za-z0-9_-]{16,64}$/;

const MAX_EVENTS = 500;            // رویدادهای نگهداری‌شده برای هر نشست
const MAX_SESSIONS = 500;          // سقف نشست‌های هم‌زمان (محافظت از حافظه)
const MAX_WAIT_MS = 20_000;        // سقف نگه‌داشتن درخواست poll
const IDLE_TTL_MS = 45_000;        // نشستی که هیچ درخواستی ندارد → سوکت بسته می‌شود
const CLOSED_TTL_MS = 60_000;      // نگهداری رویدادهای نشست بسته‌شده برای تحویل نهایی

/** سوکت مجازی با همان قرارداد لازم برای handleRoomConnection. */
export class PollSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1; // 1 = OPEN (مثل WebSocket.OPEN)
    this.events = [];
    this.seq = 0;
    this.closed = false;
    this.closeCode = null;
    this.closedAt = null;
    /** @type {Set<() => void>} */
    this.waiters = new Set();
  }

  send(data) {
    if (this.closed) return;
    const text = typeof data === "string" ? data : String(data);
    this.events.push({ seq: ++this.seq, data: text });
    this._trim();
    this._wake();
  }

  close(code = 1000) {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3; // CLOSED
    this.closeCode = code;
    this.closedAt = Date.now();
    this.events.push({ seq: ++this.seq, close: code });
    this._trim();
    this._wake();
    this.emit("close", code);
  }

  terminate() { this.close(1006); }

  _trim() {
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  _wake() {
    for (const wake of [...this.waiters]) wake();
  }

  /** رویدادهای بعد از since + تشخیص شکاف (رویدادهای هرس‌شده). */
  drain(since) {
    const pending = this.events.filter((e) => e.seq > since);
    let gap = false;
    if (since > this.seq) gap = true;
    else if (pending.length === 0) gap = this.seq > since;
    else if (pending[0].seq > since + 1) gap = true;
    const events = pending.map((e) =>
      e.close !== undefined ? { seq: e.seq, close: e.close } : { seq: e.seq, data: e.data }
    );
    return { events, cursor: this.seq, closed: this.closed, gap };
  }
}

/** @type {Map<string, {sid: string, roomId: string, socket: PollSocket, lastActivityAt: number}>} */
const sessions = new Map();

// پاک‌ساز دوره‌ای نشست‌های رهاشده
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) {
    if (s.socket.closed) {
      if (now - (s.socket.closedAt || 0) > CLOSED_TTL_MS) sessions.delete(sid);
    } else if (now - s.lastActivityAt > IDLE_TTL_MS) {
      // کلاینت مدت‌هاست هیچ درخواستی نداده؛ مثل قطع اتصال رفتار می‌کنیم.
      try { s.socket.close(4000); } catch { /* noop */ }
    }
  }
}, 10_000);
sweeper.unref?.();

function activeSessionCount() {
  let n = 0;
  for (const s of sessions.values()) if (!s.socket.closed) n += 1;
  return n;
}

function evictOne() {
  // اول قدیمی‌ترین نشست بسته‌شده، بعد قدیمی‌ترین نشست بی‌تحرک
  let oldestClosed = null;
  let oldestIdle = null;
  for (const s of sessions.values()) {
    if (s.socket.closed) {
      if (!oldestClosed || (s.socket.closedAt || 0) < (oldestClosed.socket.closedAt || 0)) oldestClosed = s;
    } else if (!oldestIdle || s.lastActivityAt < oldestIdle.lastActivityAt) {
      oldestIdle = s;
    }
  }
  const victim = oldestClosed || oldestIdle;
  if (!victim) return false;
  if (!victim.socket.closed) { try { victim.socket.close(1013); } catch { /* noop */ } }
  sessions.delete(victim.sid);
  return true;
}

/**
 * مسیرهای HTTP را روی اپ Express سوار می‌کند. باید قبل از هندلر ۴۰۴ ثبت شود.
 * @param {import("express").Express} app
 */
export function attachPollTransport(app) {
  const router = express.Router();

  // ---------- CORS: سایت استاتیک GitHub Pages باید بتواند به این سرور وصل شود ----------
  router.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });
  router.use(express.json({ limit: "16kb" }));

  // ---------- ارسال پیام (hello یا فرمان) ----------
  router.post("/room/:roomId", (req, res) => {
    const roomId = String(req.params.roomId || "").toUpperCase();
    if (!ROOM_ID_RE.test(roomId)) return res.status(400).json({ error: "bad_room" });
    const msg = req.body;
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return res.status(400).json({ error: "bad_body" });
    const sid = String(msg.sid || "");
    if (!SID_RE.test(sid)) return res.status(400).json({ error: "bad_sid" });

    let session = sessions.get(sid);
    if (session) {
      if (session.roomId !== roomId) return res.status(409).json({ error: "room_mismatch" });
      if (session.socket.closed) return res.status(410).json({ error: "session_expired" });
    } else {
      while (sessions.size >= MAX_SESSIONS && evictOne()) { /* فضا آزاد شد */ }
      if (activeSessionCount() >= MAX_SESSIONS) return res.status(503).json({ error: "busy" });
      const socket = new PollSocket();
      session = { sid, roomId, socket, lastActivityAt: Date.now() };
      sessions.set(sid, session);
      handleRoomConnection(roomId, socket);
    }
    session.lastActivityAt = Date.now();
    const { sid: _sid, ...rest } = msg;
    session.socket.emit("message", JSON.stringify(rest), false);
    res.json({ ok: true, cursor: session.socket.seq, closed: session.socket.closed });
  });

  // ---------- دریافت رویدادها (long-poll) ----------
  router.get("/room/:roomId/events", (req, res) => {
    const roomId = String(req.params.roomId || "").toUpperCase();
    const sid = String(req.query.sid || "");
    if (!ROOM_ID_RE.test(roomId) || !SID_RE.test(sid)) return res.status(400).json({ error: "bad_request" });
    const session = sessions.get(sid);
    if (!session || session.roomId !== roomId) return res.status(410).json({ error: "session_expired" });

    const socket = session.socket;
    const since = Math.max(0, Math.floor(Number(req.query.since) || 0));
    const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, Math.floor(Number(req.query.wait) || MAX_WAIT_MS)));
    session.lastActivityAt = Date.now();

    let done = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      socket.waiters.delete(check);
    };
    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
      session.lastActivityAt = Date.now();
      if (res.writableEnded || res.destroyed) return;
      res.setHeader("Cache-Control", "no-store");
      res.json(socket.drain(since));
    };
    const check = () => {
      if (socket.closed) { finish(); return; }
      const last = socket.events[socket.events.length - 1];
      if (last && last.seq > since) finish();
    };

    // ابتدا پاسخ فوری اگر رویدادی موجود است
    check();
    if (done) return;

    if (waitMs === 0) { finish(); return; }

    socket.waiters.add(check);
    timer = setTimeout(finish, waitMs);
    // اگر کلاینت وسط انتظار اتصال را ببست، فقط منتظر را بردار (نشست می‌ماند)
    res.on("close", () => {
      if (done) return;
      done = true;
      cleanup();
    });
  });

  // ---------- بستن عمدی نشست (خروج/پاک‌سازی سمت کلاینت) ----------
  router.delete("/room/:roomId/events", (req, res) => {
    const roomId = String(req.params.roomId || "").toUpperCase();
    const sid = String(req.query.sid || "");
    const session = sessions.get(sid);
    if (session && session.roomId === roomId && !session.socket.closed) {
      try { session.socket.close(1000); } catch { /* noop */ }
    }
    res.status(204).end();
  });

  router.use((_req, res) => res.status(404).json({ error: "not_found" }));
  app.use("/api", router);
}

/** فقط برای تست/پایش: تعداد نشست‌های فعال */
export function pollStats() {
  return { sessions: sessions.size, active: activeSessionCount() };
}
