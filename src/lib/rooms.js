// ============================================================
// مدیریت اتاق‌ها — قلب بک‌اند
// هر اتاق به‌صورت یک آبجکت در حافظه نگهداری می‌شود؛ سرور هیچ ویدئویی
// رله نمی‌کند و فقط پیام‌های کنترلی سبک (play/pause/seek/chat) را بین
// اعضا همگام می‌کند. ویدئو مستقیماً از منبع به مرورگر هر کاربر می‌رود.
// ============================================================

import { serverConfig as cfg } from "../config.js";

/** خطای قابل انتظار با کد مشخص؛ کد به کلاینت هم ارسال می‌شود. */
export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const ROOM_ID_RE = /^[A-Z0-9]{6}$/;
const UID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const TOKEN_RE = /^.{16,128}$/;

function cleanName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
}

function validateVideoUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    return url.href;
  } catch {
    throw new RoomError("bad_video_url", "لینک ویدئو باید آدرس معتبر http یا https باشد.");
  }
}

function validateIdentity({ uid, token, name }) {
  if (!UID_RE.test(String(uid ?? ""))) throw new RoomError("bad_uid", "شناسه کاربر نامعتبر است.");
  if (!TOKEN_RE.test(String(token ?? ""))) throw new RoomError("bad_token", "توکن نامعتبر است.");
  const clean = cleanName(name);
  if (!clean) throw new RoomError("name_required", "لطفاً نام نمایشی را وارد کن.");
  return clean;
}

export class RoomManager {
  constructor() {
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    this._sweeper = setInterval(() => this.sweep(), cfg.sweepIntervalMs);
    this._sweeper.unref?.();
  }

  // ---------- چرخه حیات اتاق ----------

  create({ id, uid, token, name, videoUrl }) {
    const roomId = String(id ?? "").toUpperCase();
    if (!ROOM_ID_RE.test(roomId)) throw new RoomError("bad_room", "کد اتاق باید دقیقاً ۶ حرف یا عدد باشد.");
    if (this.rooms.has(roomId)) throw new RoomError("exists", "اتاقی با این کد وجود دارد؛ دوباره تلاش کن.");
    const clean = validateIdentity({ uid, token, name });
    const video = validateVideoUrl(videoUrl);
    const now = Date.now();
    /** @type {Room} */
    const room = {
      id: roomId,
      owner: uid,
      videoUrl: video,
      state: "lobby",        // lobby | playing
      isPlaying: false,
      currentTime: 0,        // لنگرِ زمانِ آخرین وضعیت پخش (ثانیه)
      playbackRev: 0,        // شماره نسخه تک‌زاینده برای جلوگیری از اعمال پیام‌های کهنه
      createdAt: now,
      lastActivityAt: now,
      allOfflineSince: null,
      ownerOfflineSince: null,
      /** @type {Map<string, Member>} */
      members: new Map(),
      messages: [],
    };
    room.members.set(uid, this._newMember(uid, token, clean, now));
    this.rooms.set(roomId, room);
    return room;
  }

  join({ id, uid, token, name }) {
    const roomId = String(id ?? "").toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError("not_found", "اتاقی با این کد پیدا نشد یا بسته شده است.");
    const clean = validateIdentity({ uid, token, name });
    const existing = room.members.get(uid);
    if (existing) {
      // اتصال مجددِ همان مرورگر/تب: توکن باید بخورد و وضعیت «آماده» حفظ می‌شود.
      if (existing.token !== token) throw new RoomError("unauthorized", "این هویت در اتاق فعال است.");
      existing.name = clean;
      return room;
    }
    if (room.members.size >= cfg.maxMembers) throw new RoomError("full", "اتاق پر است.");
    room.members.set(uid, this._newMember(uid, token, clean, Date.now()));
    room.lastActivityAt = Date.now();
    return room;
  }

  /** اتصال سوکت به عضو؛ هویت یکتا را از طریق uid+token حفظ می‌کند. */
  bind(room, uid, socket) {
    const member = room.members.get(uid);
    if (!member) throw new RoomError("not_found", "عضویت یافت نشد.");
    // اگر سوکت قبلیِ همین عضو باز باشد، بسته می‌شود (تب تکراری/اتصال قدیمی).
    if (member.socket && member.socket !== socket) {
      try { member.socket.close(4000, "replaced"); } catch {}
    }
    member.socket = socket;
    member.online = true;
    member.lastSeenAt = Date.now();
    room.lastActivityAt = Date.now();
    return { room, member };
  }

  close(room, member) {
    if (room.owner !== member.uid) throw new RoomError("forbidden", "فقط میزبان می‌تواند اتاق را ببندد.");
    this.rooms.delete(room.id);
    return room; // ws.js قبل از بستن سوکت‌ها پیام closed را پخش می‌کند
  }

  leave(room, member) {
    room.members.delete(member.uid);
    room.lastActivityAt = Date.now();
    if (room.owner === member.uid && room.members.size > 0) this.migrateOwner(room);
    if (room.members.size === 0) this.rooms.delete(room.id);
  }

  // ---------- فرمان‌های داخل اتاق ----------

  setReady(room, member, ready) {
    member.ready = Boolean(ready);
    room.lastActivityAt = Date.now();
  }

  start(room, member) {
    if (room.owner !== member.uid) throw new RoomError("forbidden", "فقط میزبان می‌تواند پخش را شروع کند.");
    if (this.readyCount(room) < 2) throw new RoomError("not_enough_ready", "حداقل دو نفر باید آماده باشند.");
    if (!room.videoUrl) throw new RoomError("no_video", "ابتدا لینک ویدئو را ثبت کن.");
    room.state = "playing";
    room.isPlaying = true;
    room.currentTime = 0;
    room.playbackRev += 1;
    room.lastActivityAt = Date.now();
  }

  setVideo(room, member, url) {
    if (room.owner !== member.uid) throw new RoomError("forbidden", "فقط میزبان می‌تواند لینک ویدئو را تغییر دهد.");
    room.videoUrl = validateVideoUrl(url);
    room.isPlaying = false;
    room.currentTime = 0;
    room.playbackRev += 1; // تغییر ویدئو هم نسخه پخش را جلو می‌برد تا کلاینت‌های کهنه نادیده گرفته شوند
    room.lastActivityAt = Date.now();
  }

  /**
   * نقطه عطف همگام‌سازی: فرستنده، «لنگر» مطلق (isPlaying + currentTime)
   * منتشر می‌کند؛ هر کلاینت آن را با سنِ پیام برون‌یابی می‌کند.
   */
  playback(room, member, { isPlaying, currentTime }) {
    if (room.state !== "playing") return room.playbackRev; // در لابی پخشی در کار نیست
    room.isPlaying = Boolean(isPlaying);
    const time = Number(currentTime);
    room.currentTime = Number.isFinite(time) ? Math.max(0, Math.min(time, 100 * 3600)) : 0;
    room.playbackRev += 1;
    room.lastActivityAt = Date.now();
    return room.playbackRev;
  }

  chat(room, member, text) {
    const now = Date.now();
    // محدودیت نرخ: بیش از cfg.chatRateMax پیام در پنجره زمانی → خطا
    member.chatTokens = member.chatTokens.filter((t) => now - t < cfg.chatRateWindowMs);
    if (member.chatTokens.length >= cfg.chatRateMax) {
      throw new RoomError("rate_limited", "تعداد پیام‌ها زیاد است؛ کمی صبر کن.");
    }
    member.chatTokens.push(now);
    const message = { name: member.name, text: String(text ?? "").trim().slice(0, cfg.maxChatLength), at: now };
    if (!message.text) throw new RoomError("empty_chat", "پیام خالی است.");
    room.messages.push(message);
    if (room.messages.length > cfg.maxChatHistory) room.messages.splice(0, room.messages.length - cfg.maxChatHistory);
    room.lastActivityAt = now;
    return message;
  }

  // ---------- حضور، قطع‌شدگی و مهاجرت میزبان ----------

  touch(room, member) {
    member.lastSeenAt = Date.now();
    room.lastActivityAt = Date.now();
    if (!member.online) {
      member.online = true;
      if (room.owner === member.uid) room.ownerOfflineSince = null;
      return true; // تغییر وضعیت → پخش رoster لازم است
    }
    return false;
  }

  markOffline(room, member) {
    if (!room.members.has(member.uid)) return false;
    member.online = false;
    member.socket = null;
    member.lastSeenAt = Date.now();
    if (room.owner === member.uid) room.ownerOfflineSince ??= Date.now();
    if (this.onlineCount(room) === 0) room.allOfflineSince ??= Date.now();
    return true; // → پخش roster
  }

  migrateOwner(room) {
    const next = [...room.members.values()]
      .filter((m) => m.online)
      .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (!next) return false;
    room.owner = next.uid;
    room.ownerOfflineSince = null;
    room.messages.push({ name: "سیستم", text: `میزبان قبلی قطع شد؛ «${next.name}» میزبان جدید است.`, at: Date.now() });
    return true; // → پخش roster
  }

  // ---------- پاک‌ساز دوره‌ای ----------

  sweep() {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      // ۱) اعضایی که مدت‌ها پیامی نداده‌اند آفلاین اعلام می‌شوند.
      let rosterChanged = false;
      for (const member of room.members.values()) {
        const socketDead = !member.socket || member.socket.readyState > 1; // CLOSED/CLOSING
        if (member.online && (socketDead || now - member.lastSeenAt > cfg.memberOfflineMs)) {
          this.markOffline(room, member);
          rosterChanged = true;
        }
      }
      // ۲) میزبان آفلاین طولانی → میزبانی به اولین عضو آنلاین می‌رسد.
      if (
        room.ownerOfflineSince &&
        now - room.ownerOfflineSince > cfg.ownerOfflineMs &&
        this.onlineCount(room) > 0
      ) {
        if (this.migrateOwner(room)) rosterChanged = true;
      }
      // ۳) حذف اتاق‌های متروک/کهنه.
      const everyoneOffline = this.onlineCount(room) === 0;
      if (everyoneOffline) {
        room.allOfflineSince ??= room.lastActivityAt;
        if (now - room.allOfflineSince > cfg.emptyRoomTtlMs || now - room.createdAt > cfg.maxRoomAgeMs) {
          this.rooms.delete(room.id);
          continue;
        }
      } else {
        room.allOfflineSince = null;
      }
      if (now - room.createdAt > cfg.maxRoomAgeMs) {
        this.rooms.delete(room.id);
        continue;
      }
      if (rosterChanged) this._onRosterChange?.(room);
    }
  }

  // ---------- نمای قابل ارسال به کلاینت ----------

  snapshot(room) {
    const members = {};
    for (const [uid, m] of room.members) {
      members[uid] = { name: m.name, ready: Boolean(m.ready), online: Boolean(m.online), joinedAt: m.joinedAt };
    }
    return {
      id: room.id,
      owner: room.owner,
      videoUrl: room.videoUrl,
      state: room.state,
      isPlaying: Boolean(room.isPlaying),
      currentTime: Number(room.currentTime) || 0,
      playbackRev: room.playbackRev,
      members,
    };
  }

  readyCount(room) {
    let count = 0;
    for (const m of room.members.values()) if (m.online && m.ready) count += 1;
    return count;
  }

  onlineCount(room) {
    let count = 0;
    for (const m of room.members.values()) if (m.online) count += 1;
    return count;
  }

  _newMember(uid, token, name, now) {
    return { uid, token, name, ready: false, online: true, joinedAt: now, lastSeenAt: now, socket: null, chatTokens: [] };
  }
}

/** نمونه واحد مدیریت‌کننده اتاق‌های کل سرور */
export const roomManager = new RoomManager();
