// ============================================================
// لایه WebSocket — اتصال، احراز هویت و مسیریابی فرمان‌ها
// مسیر اتصال:  wss://<host>/ws/<ROOM_ID>
// پروتکل: JSON متنی + پینگ متنی ("ping" → "pong") — عیناً همان
// قراردادی که کلاینت اصلی WebCinema انتظار دارد.
// ============================================================

import { WebSocketServer, WebSocket } from "ws";
import { roomManager, RoomError } from "./rooms.js";
import { serverConfig as cfg } from "../config.js";

const ROOM_PATH_RE = /^\/ws\/([A-Za-z0-9]{1,16})$/;

export function attachWebSocket(httpServer) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: cfg.maxPayloadBytes,
    perMessageDeflate: false, // پیام‌ها کوچک‌اند؛ فشرده‌سازی فقط CPU مصرف می‌کند
  });

  // ---------- ارتقای اتصال HTTP به WebSocket ----------
  httpServer.on("upgrade", (req, socket, head) => {
    let roomId = "";
    try {
      const { pathname } = new URL(req.url, "http://localhost");
      const match = pathname.match(ROOM_PATH_RE);
      if (match) roomId = match[1].toUpperCase();
    } catch { /* مسیر نامعتبر */ }
    if (!/^[A-Z0-9]{6}$/.test(roomId)) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, roomId));
  });

  // ---------- محدودیت کل اتصال‌ها ----------
  const guard = setInterval(() => {
    if (wss.clients.size > cfg.maxSockets) {
      // قدیمی‌ترین اتصال‌ها را می‌بندیم تا سرویس برای بقیه زنده بماند.
      const extra = [...wss.clients].slice(0, wss.clients.size - cfg.maxSockets);
      for (const client of extra) client.close(1013, "overload");
    }
  }, 15_000);
  guard.unref?.();

  wss.on("connection", (ws, roomId) => {
    /** @type {{room: any, member: any} | null} */
    let ctx = null;
    console.log(`[ws] open room=${roomId} at=${new Date().toISOString()}`);

    const send = (obj) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };
    const sendError = (code, message) => send({ t: "error", code, message });

    ws.on("message", (raw, isBinary) => {
      if (isBinary) { sendError("bad_message", "پیام باید متنی باشد."); return; }
      let text = "";
      try { text = raw.toString("utf8"); } catch { return; }
      if (text === "ping") {
        if (ctx) roomManager.touch(ctx.room, ctx.member);
        ws.send("pong");
        return;
      }
      let msg;
      try { msg = JSON.parse(text); } catch { sendError("bad_message", "پیام JSON نامعتبر است."); return; }
      if (!msg || typeof msg !== "object" || typeof msg.t !== "string") {
        sendError("bad_message", "ساختار پیام نامعتبر است.");
        return;
      }
      if (!ctx) hello(msg);
      else command(msg);
    });

    ws.on("close", (code, reason) => {
      console.log(`[ws] close room=${roomId} uid=${ctx ? ctx.member.uid.slice(0, 4) : "none"} code=${code} reason=${String(reason || "").slice(0, 40)}`);
      if (ctx) {
        const { room, member } = ctx;
        ctx = null;
        if (roomManager.markOffline(room, member)) broadcastRoster(room, member.uid, ws);
      }
    });
    ws.on("error", (error) => { console.log(`[ws] error room=${roomId} ${String(error && error.message || error).slice(0, 80)}`); try { ws.terminate(); } catch {} });

    // ---------- گام اول: create یا join ----------
    function hello(msg) {
      try {
        let room;
        if (msg.t === "create") {
          room = roomManager.create({ id: roomId, uid: msg.uid, token: msg.token, name: msg.name, videoUrl: msg.videoUrl });
        } else if (msg.t === "join") {
          room = roomManager.join({ id: roomId, uid: msg.uid, token: msg.token, name: msg.name });
        } else {
          sendError("bad_hello", "ابتدا باید create یا join ارسال شود.");
          return;
        }
        ctx = roomManager.bind(room, msg.uid, ws);
        broadcastRoster(room, msg.uid, ws); // بقیه از ورود عضو جدید باخبر شوند
        send({ t: "joined", room: roomManager.snapshot(room), messages: room.messages.slice(-cfg.maxChatHistory) });
      } catch (error) {
        handleError(error, sendError, ws);
      }
    }

    // ---------- گام دوم: فرمان‌های داخل اتاق ----------
    function command(msg) {
      try {
        const { room, member } = ctx;
        console.log(`[ws] cmd room=${roomId} uid=${member.uid.slice(0, 4)} t=${msg.t} state=${room.state}`);
        const rosterChanged = roomManager.touch(room, member);
        switch (msg.t) {
          case "ready":
            roomManager.setReady(room, member, msg.ready);
            broadcastRoster(room, member.uid);
            break;
          case "start":
            roomManager.start(room, member);
            broadcastRoster(room, member.uid);
            break;
          case "setVideo":
            roomManager.setVideo(room, member, msg.url);
            broadcastRoster(room, member.uid);
            break;
          case "playback": {
            const rev = roomManager.playback(room, member, msg);
            // وضعیت پخش به «همه» (حتی خود فرستنده) می‌رسد؛ کلاینت خودش
            // اکوی خودش را تشخیص می‌دهد و دوباره اعمال نمی‌کند.
            broadcast(room, { t: "state", room: roomManager.snapshot(room), kind: "playback", by: member.uid, rev });
            send({ t: "playbackAck", rev });
            break;
          }
          case "chat": {
            const message = roomManager.chat(room, member, msg.text);
            broadcast(room, { t: "chat", msg: message });
            break;
          }
          case "leave": {
            ctx = null;
            roomManager.leave(room, member);
            broadcastRoster(room, member.uid, ws);
            try { ws.close(1000); } catch {}
            break;
          }
          case "close": {
            if (room.owner !== member.uid) throw new RoomError("forbidden", "فقط میزبان می‌تواند اتاق را ببندد.");
            ctx = null;
            roomManager.close(room, member);
            // به همه «جز خود میزبان» اطلاع می‌دهیم (کلاینتِ میزبان خودش رفته خانه)
            broadcast(room, { t: "closed" }, ws);
            for (const m of room.members.values()) {
              if (m.socket && m.socket !== ws) { try { m.socket.close(1000); } catch {} }
            }
            try { ws.close(1000); } catch {}
            break;
          }
          default:
            sendError("bad_command", "دستور ناشناخته.");
        }
        if (rosterChanged) broadcastRoster(room, member.uid, ws);
      } catch (error) {
        handleError(error, sendError, ws);
      }
    }
  });

  // ---------- ابزارهای پخش پیام ----------
  function broadcast(room, payload, exceptSocket) {
    for (const member of room.members.values()) {
      const socket = member.socket;
      if (!socket || socket === exceptSocket || socket.readyState !== WebSocket.OPEN) continue;
      socket.send(JSON.stringify(payload));
    }
  }

  function broadcastRoster(room, byUid, exceptSocket) {
    broadcast(
      room,
      { t: "state", room: roomManager.snapshot(room), kind: "roster", by: byUid, rev: room.playbackRev },
      exceptSocket
    );
  }
}

function handleError(error, sendError, ws) {
  if (error instanceof RoomError) {
    sendError(error.code, error.message);
    return;
  }
  console.error("[WebCinema] خطای غیرمنتظره:", error);
  sendError("internal", "خطای داخلی سرور.");
  try { ws.close(1011); } catch {}
}
