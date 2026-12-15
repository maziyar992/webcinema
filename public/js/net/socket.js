// ============================================================
// RoomSocket — اتصال WebSocket به اتاق + پینگ + اتصال مجدد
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

export class RoomSocket {
  constructor() {
    this.ws = null;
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

  /** ارسال آبجکت JSON؛ اگر اتصال باز نیست false برمی‌گرداند. */
  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  /** بستن عمدی (خروج از اتاق) — اتصال مجدد را متوقف می‌کند. */
  close() {
    this.intentionalClose = true;
    this._stopTimers();
    if (this.ws) {
      try { this.ws.close(1000); } catch { /* بسته شده */ }
    }
    this.ws = null;
  }

  _stopTimers() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  /**
   * اتصال به اتاق؛ Promise با پیام «joined» سرور resolve می‌شود و با
   * خطا (شامل e.code سرور) reject. روی قطعیِ غیرعمدی، اتصال مجدد
   * خودکار با backoff نماییِ سقف‌دار شروع می‌شود.
   * @param {string} mode "create" | "join"
   */
  connectRoom(id, mode, name, videoUrl) {
    return new Promise((resolve, reject) => {
      this.close();
      this.intentionalClose = false;
      let settled = false;
      let socket;
      let socketLastPongAt = Date.now();

      try {
        socket = new WebSocket(this.wsUrl(id));
      } catch {
        reject(new Error("اتصال به سرور برقرار نشد."));
        return;
      }
      this.ws = socket;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { socket.close(); } catch { /* noop */ }
          reject(new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن."));
        }
      }, 12000);

      socket.onopen = () => {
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
        if (socket !== this.ws) return;
        if (event.data === "pong") { socketLastPongAt = Date.now(); return; }
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (!settled && msg.t === "joined") {
          settled = true;
          clearTimeout(timeout);
          resolve(msg);
          return;
        }
        if (!settled && msg.t === "error") {
          settled = true;
          clearTimeout(timeout);
          this.intentionalClose = true;
          try { socket.close(); } catch { /* noop */ }
          reject(Object.assign(new Error(msg.message || "ورود به اتاق ناموفق بود."), { code: msg.code }));
          return;
        }
        if (settled) this.callbacks.onMessage?.(msg);
      };

      socket.onerror = (event) => {
        console.warn("[WebCinema] خطای WebSocket:", event);
      };

      socket.onclose = (event) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("اتصال به سرور برقرار نشد. اینترنت را بررسی کن."));
          return;
        }
        if (socket !== this.ws || this.intentionalClose) return;
        this.scheduleReconnect();
      };
    });
  }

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
