// ============================================================
// روتر پیام‌های سرور + منطق وضعیت اتاق
// هر پیام سرور از اینجا عبور می‌کند: state / playbackAck / chat /
// closed / error. گاردِ rev جلوی اعمال پیام‌های کهنه را می‌گیرد و
// گاردِ rosterOnly جلوی «پرش به عقب» هنگام به‌روزرسانی‌های عضوی.
// ============================================================

import { store } from "../store.js";
import { setFormStatus, setText } from "../utils/dom.js";
import { renderChat } from "./chat.js";
import { applyRemoteVideoState } from "../player/sync.js";
import { renderMembers, showPlayer, showRoom, cleanupLocalRoom, restoreWatchForm } from "./lobby.js";
import { navigate } from "../ui/navigation.js";

/** روتر اصلی: هر پیام JSON سرور به این تابع می‌رسد. */
export function handleServerMessage(msg) {
  if (msg.t === "state") onRoomState(msg.room, msg);
  else if (msg.t === "playbackAck") {
    // سرور تأیید می‌کند نسخه پخش ما ثبت شد؛ پیام‌های کهنه‌تر از این rev نادیده گرفته می‌شوند.
    const rev = Number(msg.rev);
    if (Number.isFinite(rev)) store.lastAppliedPlaybackRev = Math.max(store.lastAppliedPlaybackRev, rev);
  } else if (msg.t === "chat") {
    store.roomMessages.push(msg.msg);
    store.roomMessages = store.roomMessages.slice(-30);
    renderChat(store.roomMessages);
  } else if (msg.t === "closed") {
    const wasHost = store.roomData?.owner === store.myUid;
    cleanupLocalRoom();
    restoreWatchForm();
    if (!wasHost) {
      setFormStatus("roomStatus", "میزبان اتاق را بست.");
      navigate("watch");
    }
  } else if (msg.t === "error") {
    setFormStatus("roomStatus", msg.message || "خطا");
    setText("playerStatus", msg.message || "خطا");
  }
}

/**
 * اعمال وضعیت اتاق:
 *  - نسخه (rev) کهنه‌تر از آخرین نسخه اعمال‌شده → کلاً نادیده.
 *  - تغییر state (lobby↔playing) → تعویض نمای فعال.
 *  - لنگر پخش فقط وقتی اعمال می‌شود که از دیگری آمده باشد و
 *    «فقط-عضویتی» نباشد (به‌روزرسانی‌های عضوی، آخرین لنگر خودِ ما را
 *    تکرار می‌کنند و اعمال دوباره‌اش تماشای جاری را به عقب می‌کشد).
 */
export function onRoomState(room, meta) {
  const incomingRev = Number(meta?.rev ?? room?.playbackRev ?? 0);
  if (Number.isFinite(incomingRev) && incomingRev < store.lastAppliedPlaybackRev) return;
  if (Number.isFinite(incomingRev)) store.lastAppliedPlaybackRev = Math.max(store.lastAppliedPlaybackRev, incomingRev);

  store.roomData = room;
  renderMembers(room);

  const stateChanged = store.lastShownState !== room.state;
  if (stateChanged) {
    store.lastShownState = room.state;
    if (room.state === "playing") showPlayer();
    else showRoom();
  }

  if (room.state === "playing") {
    const mine = meta && meta.kind === "playback" && meta.by === store.myUid;
    // به‌روزرسانی‌های «فقط-عضویتی» (ورود/خروج/آماده) آخرین لنگرِ خودِ ما را
    // تکرار می‌کنند؛ اعمال دوباره‌اش یعنی کشیدن به عقبِ کسی که دارد تماشا می‌کند.
    const rosterOnly =
      meta &&
      meta.kind !== "playback" &&
      store.myLastPublished &&
      room.isPlaying === store.myLastPublished.isPlaying &&
      Math.abs((Number(room.currentTime) || 0) - store.myLastPublished.currentTime) < 1.2;
    if (!mine && !rosterOnly) applyRemoteVideoState(room);
    else if (rosterOnly) store.remoteState = room; // لنگر تازه بماند بدون اعمال
  }
}
