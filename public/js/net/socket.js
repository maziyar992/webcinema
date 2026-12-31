// ============================================================
// RoomSocket — اتصال به اتاق + پینگ/تلاش مجدد
// دو نوع انتقال دارد:
//   • "poll" (پیش‌فرض): HTTP long-poll روی /api/room/<ID>
//     بعضی شبکه‌ها (از جمله برخی اپراتورهای ایران به Render) اتصال
//     WebSocket را چند ثانیه بعد بی‌صدا قطع می‌کنند در حالی که HTTP
//     سالم است؛ این مسیر همان پروتکل اتاق را روی HTTP معمولی اجرا
//     می‌کند و پایدارترین گزینه است.
//   • "ws": WebSocket کلاسیک روی /ws/<ID> (برای ?transport=ws)
//
// تمام پیچیدگی شبکه (تایم‌اوت، پینگ دوره‌ای، backoff تصادفی) اینجاست؛
// ماژول‌های دیگر فقط فرمان می‌فرستند و پیام دریافت می‌کنند.
//
// رویدادها (توسط main.js سیم‌کشی می‌شوند):
//   onMessage(msg)        — هر پیام JSON سرور
//   onReconnect(joined)   — اتصال دوباره بعد از قطعی موفق بود
//   onLost()              — اتصال قطع شد (در حال تلاش مجدد)
//   onRoomGone()          — اتاق دیگر وجود ندارد (not_found در اتصال مجدد)
// ============================================================

import { CLIENT_CONFIG } from "../config.js";
import { store } from "../store.js";

const CONNECT_TIMEOUT_MS = 30000;   // سقف انتظار برای joined (شامل بیدار شدن سرور)
// اندازه‌گیری از شبکه ایران روی Render: بعضی مسیرها اتصال‌های طول‌عمر را بعد از
// چند ثانیه بی‌صدا رها می‌کنند. پس هر poll را کوتاه نگه می‌داریم (۴ ثانیه) تا اگر
// پاسخی نرسید سریع با since قبلی روی درخواست تازه دوباره گرفته شود.
const POLL_HOLD_MAX_MS = 4000;
const POLL_HOLD_MIN_MS = 1000;
const POLL_EXTRA_TIMEOUT_MS = 2500; // اگر پاسخ poll دیرتر از این آمد، اتصال مشکوک است

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeSid() {
  const bytes = new Uint8Array(24);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class RoomSocket {
  constructor() {
    this.ws = null;
    this.transport = "poll";
    this.roomId = null;
    this.sid = null;
    this.cursor = 0;
    this.gen = 0;              // شماره نسخه اتصال؛ با هر قطع/اتصال مجدد جلو می‌رود
    this.connected = false;
    this._pending = null;      // { gen, resolve, reject } تا رسیدن joined/error
    this.postChain = Promise.resolve(); // صف ارسال POSTها (حفظ ترتیب پیام‌ها)
    this.pollAbort = null;
    this.pollHold = POLL_HOLD_MAX_MS;
    this.pollFailures = 0;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.reconnectTries = 0;
    this.intentionalClose = false;
    this.callbacks = {}; // توسط main تزریق می‌شود
  }

  configure(callbacks) {
    this.callbacks = callbacks;
  }

  wsUrl(id) {
    return `${CLIENT_CONFIG.wsBase}/ws/${encodeURIComponent(id)}`;
  }

  /** ارسال آبجکت JSON؛ اگر اتصال برقرار نیست false برمی‌گرداند. */
  send(obj) {
    if (!this.connected || !this.sid && this.transport === "poll") return false;
    if (this.transport === "ws") {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
        return true;
      }
      return false;
    }
    const roomId = this.roomId;
    const sid = this.sid;
    const gen = this.gen;
    this._enqueue(roomId, sid, gen, { ...obj, sid });
    return true;
  }

  /** بستن عمدی (خروج از اتاق) — اتصال مجدد را متوقف می‌کند. */
  close() {
    this.intentionalClose = true;
    this.gen += 1;
    this._stopTimers();
    if (this.ws) {
      try { this.ws.close(1000); } catch { /* بسته شده */ }
    }
    this.ws = null;
    if (this.pollAbort) {
      try { this.pollAbort.abort(); } catch { /* noop */ }
      this.pollAbort = null;
    }
    this.connected = false;
    const pending = this._pending;
    this._pending = null;
    if (pending) pending.reject(Object.assign(new Error("اتصال بسته شد."), { code: "closed" }));
    const sid = this.sid;
    const roomId = this.roomId;
    this.sid = null;
    if (sid && this.transport === "poll") {
      // بعد از تحویل پیام‌های در صف (مثل leave/close)، نشست HTTP را ببند
      this.postChain = this.postChain.catch(() => {}).then(() => this._deleteSession(roomId, sid));
    }
  }

  _stopTimers() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  _deleteSession(roomId, sid) {
    if (!roomId || !sid) return Promise.resolve();
    return fetch(`${CLIENT_CONFIG.httpBase}/api/room/${encodeURIComponent(roomId)}/events?sid=${encodeURIComponent(sid)}`, {
      method: "DELETE",
      cache: "no-store",
      keepalive: true,
    }).catch(() => {});
  }

  /**
   * اتصال به اتاق؛ Promise با پیام «joined» سرور resolve می‌شود و با
   * خطا (شامل e.code سرور) reject. روی قطعیِ غیرعمدی، اتصال مجدد
   * خودکار با backoff نماییِ سقف‌دار شروع می‌شود.
   * @param {string} mode "create" | "join"
   */
  connectRoom(id, mode, name, videoUrl) {
    this.close();
    this.intentionalClose = false;
    const gen = ++this.gen;
    this.roomId = id;
    this.transport = CLIENT_CONFIG.transport === "ws" ? "ws" : "poll";
    if (this.transport === "ws") return this._connectWs(gen, id, mode, name, videoUrl);
    return this._connectPoll(gen, id, mode, name, videoUrl);
  }

  // ==========================================================
  // انتقال HTTP long-poll
  // ==========================================================

  _connectPoll(gen, id, mode, name, videoUrl) {
    return new Promise((resolve, reject) => {
      const sid = makeSid();
      this.sid = sid;
      this.cursor = 0;
      this.connected = false;
      this.pollHold = POLL_HOLD_MAX_MS;
      this.pollFailures = 0;

      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        this._pending = null;
        this.intentionalClose = true;
        this._teardown(gen);
        reject(new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن."));
      }, CONNECT_TIMEOUT_MS);

      this._pending = {
        gen,
        resolve: (joined) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this._pending = null;
          this.connected = true;
          resolve(joined);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          reject(err);
        },
      };

      const hello = { sid, t: mode, uid: store.myUid, token: store.myToken, name, videoUrl };
      (async () => {
        await this.postChain.catch(() => {});
        if (this.gen !== gen) return;
        let res = null;
        try {
          res = await this._post(id, hello, 25000);
        } catch { res = null; }
        if (this.gen !== gen) return;
        if (!res || !res.ok) {
          let code = null;
          let message = null;
          if (res) {
            try { const j = await res.json(); code = j.error || null; message = j.message || null; } catch { /* noop */ }
          }
          const error = Object.assign(
            new Error(message || "اتصال به سرور برقرار نشد. اینترنت را بررسی کن."),
            code ? { code } : {}
          );
          this.intentionalClose = true;
          const pending = this._pending;
          this._pending = null;
          this._teardown(gen);
          pending?.reject(error);
          return;
        }
        this._pollLoop(gen, id, sid);
      })();
    });
  }

  async _post(roomId, payload, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(`${CLIENT_CONFIG.httpBase}/api/room/${encodeURIComponent(roomId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  _enqueue(roomId, sid, gen, payload) {
    this.postChain = this.postChain.catch(() => {}).then(async () => {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await sleep(400);
        try {
          const res = await this._post(roomId, payload, 8000);
          // 410 یعنی نشست سمت سرور منقضی شده؛ 400/409 خطای پیام است نه اتصال
          if (res.status === 410 && this.gen === gen) this._sessionLost(gen);
          return;
        } catch (error) {
          lastError = error;
        }
      }
      console.warn("[WebCinema] ارسال پیام ناموفق:", lastError);
      if (this.gen === gen) this._sessionLost(gen);
    });
  }

  async _pollLoop(gen, roomId, sid) {
    let goodTimeouts = 0;
    while (this.gen === gen && !this.intentionalClose) {
      const since = this.cursor;
      const hold = this.pollHold;
      const controller = new AbortController();
      this.pollAbort = controller;
      const startedAt = Date.now();
      const timer = setTimeout(() => controller.abort(), hold + POLL_EXTRA_TIMEOUT_MS);
      let payload = null;
      let failure = null;
      try {
        const res = await fetch(
          `${CLIENT_CONFIG.httpBase}/api/room/${encodeURIComponent(roomId)}/events?sid=${encodeURIComponent(sid)}&since=${since}&wait=${hold}`,
          { signal: controller.signal, cache: "no-store", headers: { Accept: "application/json" } }
        );
        if (this.gen !== gen) return;
        if (res.status === 410) { clearTimeout(timer); this.pollAbort = null; this._sessionLost(gen); return; }
        if (!res.ok) throw new Error("HTTP " + res.status);
        payload = await res.json();
      } catch (error) {
        failure = error || new Error("poll failed");
      } finally {
        clearTimeout(timer);
      }
      if (this.gen !== gen) return;
      this.pollAbort = null;

      if (failure) {
        if (this.intentionalClose) return;
        // شبکه/پروکسی پاسخ را نرسانده: مدت نگه‌داری را سریع کم می‌کنیم تا
        // رویدادها با تأخیر کمتری تحویل شوند و بعداً دوباره بالا می‌بریم.
        this.pollHold = Math.max(POLL_HOLD_MIN_MS, Math.min(4000, Math.floor(this.pollHold / 3)));
        this.pollFailures += 1;
        if (this.pollFailures >= 2) this.callbacks.onLost?.();
        await sleep(Math.min(2000, 250 * this.pollFailures));
        continue;
      }

      this.pollFailures = 0;
      const elapsed = Date.now() - startedAt;
      const events = Array.isArray(payload.events) ? payload.events : [];

      if (payload.gap) {
        // رویدادهایی از دست رفته؛ با join مجدد وضعیت کامل را می‌گیریم
        this._sessionLost(gen);
        return;
      }

      if (events.length === 0 && elapsed >= hold - 300) {
        goodTimeouts += 1;
        if (goodTimeouts >= 3 && this.pollHold < POLL_HOLD_MAX_MS) {
          this.pollHold = Math.min(POLL_HOLD_MAX_MS, this.pollHold * 2);
          goodTimeouts = 0;
        }
      } else {
        goodTimeouts = 0;
      }

      if (payload.cursor > this.cursor) this.cursor = payload.cursor;

      for (const ev of events) {
        if (this.gen !== gen) return;
        if (ev.close !== undefined) { this._sessionLost(gen); return; }
        this._deliver(ev.data, gen);
      }
      if (payload.closed && this.gen === gen) { this._sessionLost(gen); return; }
    }
  }

  _deliver(text, gen) {
    if (this.gen !== gen) return;
    if (text === "pong") return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    const pending = this._pending;
    if (pending && pending.gen === gen) {
      if (msg.t === "joined") { pending.resolve(msg); return; }
      if (msg.t === "error") {
        const error = Object.assign(new Error(msg.message || "ورود به اتاق ناموفق بود."), { code: msg.code });
        this._pending = null;
        pending.reject(error);
        this.intentionalClose = true;
        this._teardown(gen);
        return;
      }
      return;
    }
    this.callbacks.onMessage?.(msg);
  }

  /** پایان اتصال فعلی بدون شروع تلاش مجدد (gen را جلو می‌برد). */
  _teardown(gen) {
    if (this.gen !== gen) return;
    this.gen += 1;
    this._stopTimers();
    if (this.pollAbort) {
      try { this.pollAbort.abort(); } catch { /* noop */ }
      this.pollAbort = null;
    }
    if (this.ws) { try { this.ws.close(1000); } catch { /* noop */ } this.ws = null; }
    this.connected = false;
    const sid = this.sid;
    const roomId = this.roomId;
    this.sid = null;
    if (sid && this.transport === "poll") {
      this.postChain = this.postChain.catch(() => {}).then(() => this._deleteSession(roomId, sid));
    }
  }

  /** قطعی غیرمنتظرهٔ اتصال: یا خطای اتصال اولیه، یا شروع اتصال مجدد. */
  _sessionLost(gen) {
    if (this.gen !== gen) return;
    const pending = this._pending && this._pending.gen === gen ? this._pending : null;
    if (pending) {
      const error = new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن.");
      this.intentionalClose = true;
      this._teardown(gen);
      pending.reject(error);
      return;
    }
    if (this.intentionalClose) return;
    this._teardown(gen);
    this.scheduleReconnect();
  }

  // ==========================================================
  // انتقال WebSocket کلاسیک (اختیاری: ?transport=ws)
  // ==========================================================

  _connectWs(gen, id, mode, name, videoUrl) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      let socketLastPongAt = Date.now();
      const fail = (error) => {
        if (settled) return;
        settled = true;
        this._pending = null;
        reject(error);
      };

      const timeout = setTimeout(() => {
        if (settled) return;
        try { socket.close(); } catch { /* noop */ }
        fail(new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن."));
      }, CONNECT_TIMEOUT_MS);

      this._pending = {
        gen,
        resolve: (joined) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this._pending = null;
          this.connected = true;
          resolve(joined);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this._pending = null;
          reject(err);
        },
      };

      try {
        socket = new WebSocket(this.wsUrl(id));
      } catch {
        fail(new Error("اتصال به سرور برقرار نشد."));
        return;
      }
      this.ws = socket;

      socket.onopen = () => {
        if (this.gen !== gen) { try { socket.close(); } catch { /* noop */ } return; }
        socket.send(JSON.stringify({ t: mode, uid: store.myUid, token: store.myToken, name, videoUrl }));
        socketLastPongAt = Date.now();
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (socket !== this.ws || socket.readyState !== WebSocket.OPEN) return;
          try { socket.send("ping"); } catch (error) { console.warn("[WebCinema] پینگ ناموفق:", error); }
          // تب‌های پس‌زمینه تایمر کندی دارند؛ پنجره بخشش بزرگ‌تر است.
          if (Date.now() - socketLastPongAt > 120000) {
            console.warn("[WebCinema] پینگ بی‌پاسخ؛ اتصال مجدد.");
            try { socket.close(4000, "heartbeat timeout"); } catch { /* noop */ }
          }
        }, 20000);
      };

      socket.onmessage = (event) => {
        if (socket !== this.ws || this.gen !== gen) return;
        if (event.data === "pong") { socketLastPongAt = Date.now(); return; }
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        const pending = this._pending;
        if (pending && pending.gen === gen) {
          if (msg.t === "joined") { pending.resolve(msg); return; }
          if (msg.t === "error") {
            this.intentionalClose = true;
            try { socket.close(); } catch { /* noop */ }
            pending.reject(Object.assign(new Error(msg.message || "ورود به اتاق ناموفق بود."), { code: msg.code }));
            return;
          }
        }
        if (this.connected) this.callbacks.onMessage?.(msg);
      };

      socket.onerror = (event) => {
        console.warn("[WebCinema] خطای WebSocket:", event);
      };

      socket.onclose = () => {
        if (this.gen !== gen) return;
        this.connected = false;
        this.ws = null;
        const pending = this._pending;
        if (pending && pending.gen === gen) {
          this.intentionalClose = true;
          const error = new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن.");
          this._pending = null;
          pending.reject(error);
          return;
        }
        if (this.intentionalClose) return;
        this.gen += 1;
        this._stopTimers();
        this.scheduleReconnect();
      };
    });
  }

  // ==========================================================
  // اتصال مجدد مشترک (هر دو انتقال)
  // ==========================================================

  /**
   * اتصال مجدد با backoff نمایی سقف‌دار + jitter تصادفی.
   * قطعیِ کوتاه اینترنت نباید عضو را برای همیشه از اتاق خارج کند،
   * پس تعداد تلاش‌ها نامحدود اما فاصله‌ها حداکثر ۳۰ ثانیه است.
   */
  scheduleReconnect() {
    if (!store.currentRoomId || this.reconnectTimer || this.intentionalClose) return;
    this.reconnectTries += 1;
    this.callbacks.onLost?.();
    const baseDelay = Math.min(1000 * 2 ** Math.min(this.reconnectTries - 1, 5), 30000);
    const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!store.currentRoomId || this.intentionalClose) return;
      try {
        const joined = await this.connectRoom(store.currentRoomId, "join", store.currentUserName);
        this.reconnectTries = 0;
        this.callbacks.onReconnect?.(joined);
      } catch (error) {
        if (error.code === "not_found") {
          this.callbacks.onRoomGone?.();
        } else {
          console.warn("[WebCinema] تلاش اتصال مجدد ناموفق:", error);
          this.scheduleReconnect();
        }
      }
    }, delay);
  }
}

/** نمونه واحد اتصال اتاق برای کل صفحه */
export const connection = new RoomSocket();
