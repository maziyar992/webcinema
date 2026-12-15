// ============================================================
// چت اتاق — نمایش و ارسال (محدودیت نرخ در سرور اعمال می‌شود)
// ============================================================

import { store } from "../store.js";
import { connection } from "../net/socket.js";
import { $, setText, escapeHTML } from "../utils/dom.js";

/** رندر حداکثر ۳۰ پیام آخر + اسکرول به پایین. */
export function renderChat(messages) {
  const box = $("chatMessages");
  const rows = (messages || []).slice(-30);
  box.innerHTML = rows
    .map((m) => `<div class="chat-message"><b>${escapeHTML(m.name || "مهمان")}</b><span>${escapeHTML(m.text || "")}</span></div>`)
    .join("");
  box.scrollTop = box.scrollHeight;
}

/** پاک کردن چت هنگام خروج از اتاق. */
export function clearChat() {
  $("chatMessages").innerHTML = "";
}

/** ارسال پیام (فرم چت). */
export function sendChatMessage(event) {
  event.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text || !store.roomData) return;
  if (connection.send({ t: "chat", text: text.slice(0, 300) })) {
    $("chatInput").value = "";
  } else {
    setText("playerStatus", "اتصال به سرور برقرار نیست.");
  }
}

export function initChat() {
  $("chatForm").addEventListener("submit", sendChatMessage);
}
