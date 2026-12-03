/* FRAME — frontend + Firebase Realtime Database */
const firebaseConfig = {
  apiKey: "AIzaSyDVEUfqRCG2q0EM10RoUWkYeYs2M39ferE",
  authDomain: "watch-togetherprivate.firebaseapp.com",
  databaseURL: "https://watch-togetherprivate-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "watch-togetherprivate",
  storageBucket: "watch-togetherprivate.firebasestorage.app",
  messagingSenderId: "9261139288",
  appId: "1:9261139288:web:685d85e0984b20952f912d"
};

const TOP_API = "https://imdb-top250.mmdju.workers.dev";
const MAX_MEMBERS = 10;
const $ = (id) => document.getElementById(id);

// ---------- Navigation ----------
const pages = [...document.querySelectorAll("[data-page]")];
const navLinks = [...document.querySelectorAll("[data-route]")];
function navigate(route) {
  const valid = ["home", "watch", "movies", "series", "help"];
  if (!valid.includes(route)) route = "home";
  pages.forEach(page => page.classList.toggle("active", page.dataset.page === route));
  navLinks.forEach(link => link.classList.toggle("active", link.dataset.route === route));
  document.querySelector(".main-nav")?.classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (location.hash !== `#${route}`) history.replaceState(null, "", `#${route}`);
}
window.addEventListener("hashchange", () => navigate(location.hash.slice(1)));
$("mobileMenu").addEventListener("click", () => document.querySelector(".main-nav").classList.toggle("open"));
navLinks.forEach(link => link.addEventListener("click", () => navigate(link.dataset.route)));

// ---------- IMDb charts ----------
let movieItems = [];
let seriesItems = [];
let movieChartMeta = null;
let seriesChartMeta = null;
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
}
function ratingLabel(value) { return value === null || value === undefined || value === "" ? "—" : Number(value).toFixed(1); }
function posterMarkup(item, compact = false) {
  const title = escapeHTML(item.title);
  const rank = Number(item.rank) || "—";
  const imdbId = String(item.id || item.imdb_id || "").trim();
  const validId = /^tt\d+$/i.test(imdbId);

  // The image proxy fetches the public MetaHub image server-side.
  // If it fails, the browser tries the original MetaHub URL directly.
  const directUrl = validId
    ? `https://images.metahub.space/poster/medium/${encodeURIComponent(imdbId)}/img`
    : "";
  const proxyUrl = validId
    ? `https://wsrv.nl/?url=${encodeURIComponent(directUrl)}&w=420&output=webp`
    : "";

  const posterClass = compact ? "rank-poster" : "poster";
  const image = validId
    ? `<img class="poster-art" src="${proxyUrl}" data-fallback="${directUrl}" alt="پوستر ${title}" loading="lazy" decoding="async" onerror="if(this.dataset.fallback){const fallback=this.dataset.fallback;this.dataset.fallback='';this.src=fallback;}else{this.classList.add('poster-art-failed');this.remove();}">`
    : "";

  return `<div class="${posterClass}">${image}${compact ? "" : `<span class="poster-rank">#${rank}</span>`}</div>`;
}
function renderHomeGrid(items, targetId) {
  const target = $(targetId);
  if (!items.length) { target.innerHTML = `<div class="empty-state">فعلاً اطلاعاتی برای نمایش دریافت نشد.</div>`; return; }
  target.innerHTML = items.slice(0, 20).map(item => `
    <article class="movie-card" title="${escapeHTML(item.title)}">
      ${posterMarkup(item)}
      <div class="movie-info"><h3>${escapeHTML(item.title)}</h3><p><span>${escapeHTML(item.year || "—")}</span><span class="rating">★ ${ratingLabel(item.rating)}</span></p></div>
    </article>`).join("");
}
function renderRankList(type) {
  const isMovie = type === "movie";
  const items = isMovie ? movieItems : seriesItems;
  const search = $(isMovie ? "movieSearch" : "seriesSearch").value.trim().toLocaleLowerCase();
  const sort = $(isMovie ? "movieSort" : "seriesSort").value;
  const grid = $(isMovie ? "movieRankGrid" : "seriesRankGrid");
  const meta = $(isMovie ? "movieMeta" : "seriesMeta");
  const filtered = items.filter(item => String(item.title).toLocaleLowerCase().includes(search));
  filtered.sort((a,b) => {
    if (sort === "rating") return (Number(b.rating)||0) - (Number(a.rating)||0);
    if (sort === "year") return (Number(b.year)||0) - (Number(a.year)||0);
    if (sort === "title") return String(a.title).localeCompare(String(b.title));
    return (Number(a.rank)||999) - (Number(b.rank)||999);
  });
  meta.textContent = `${filtered.length} عنوان از ${items.length} عنوان`;
  if (!filtered.length) { grid.innerHTML = `<div class="empty-state">نتیجه‌ای با این نام پیدا نشد.</div>`; return; }
  grid.innerHTML = filtered.map(item => `<article class="rank-card"><div class="rank-number">${Number(item.rank)||"—"}</div>${posterMarkup(item,true)}<div class="rank-copy"><h3>${escapeHTML(item.title)}</h3><p>${escapeHTML(item.year || "—")} · <span class="rating">★ ${ratingLabel(item.rating)}</span></p><a href="${escapeHTML(item.url || `https://www.imdb.com/title/${item.id}/`)}" target="_blank" rel="noopener noreferrer">مشاهده در IMDb ↗</a></div></article>`).join("");
}
async function loadChart(path) {
  const response = await fetch(`${TOP_API}/${path}`, { headers: { "Accept": "application/json" }, cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json();
  return { items: Array.isArray(result) ? result : (result.data || []), updatedAt: result.updatedAt || null, stale: Boolean(result.stale), source: result.source || "" };
}
async function loadIMDbLists() {
  try {
    const [movies, shows] = await Promise.all([loadChart("top250"), loadChart("toptv")]);
    movieItems = movies.items;
    seriesItems = shows.items;
    movieChartMeta = movies;
    seriesChartMeta = shows;
    renderHomeGrid(movieItems, "homeMovieGrid");
    renderHomeGrid(seriesItems, "homeSeriesGrid");
    renderRankList("movie");
    renderRankList("series");
    if (movies.stale || shows.stale) {
      const dateText = movies.updatedAt ? new Date(movies.updatedAt).toLocaleDateString("fa-IR") : "نامشخص";
      $("movieMeta").textContent += ` · داده ذخیره‌شده؛ آخرین به‌روزرسانی: ${dateText}`;
      const tvDateText = shows.updatedAt ? new Date(shows.updatedAt).toLocaleDateString("fa-IR") : "نامشخص";
      $("seriesMeta").textContent += ` · داده ذخیره‌شده؛ آخرین به‌روزرسانی: ${tvDateText}`;
    }
  } catch (error) {
    console.warn("IMDb chart service unavailable:", error);
    const message = `<div class="empty-state">دریافت فهرست IMDb ناموفق بود. اتصال اینترنت یا سرویس اطلاعات را بررسی کن و صفحه را دوباره بارگذاری کن.</div>`;
    ["homeMovieGrid","homeSeriesGrid","movieRankGrid","seriesRankGrid"].forEach(id => $(id).innerHTML = message);
    $("movieMeta").textContent = "اطلاعات در دسترس نیست";
    $("seriesMeta").textContent = "اطلاعات در دسترس نیست";
  }
}
$("movieSearch").addEventListener("input", () => renderRankList("movie"));
$("seriesSearch").addEventListener("input", () => renderRankList("series"));
$("movieSort").addEventListener("change", () => renderRankList("movie"));
$("seriesSort").addEventListener("change", () => renderRankList("series"));

// ---------- Firebase and group watch ----------
let auth = null;
let db = null;
let currentRoomRef = null;
let currentRoomId = null;
let currentUserName = "";
let currentVideoUrl = "";
let isApplyingRemote = false;
let remoteState = null;
let lastTimeWrite = 0;
let disconnectRef = null;
let roomListener = null;

const video = $("videoPlayer");
const supportedExtensions = [".mp4", ".webm", ".mkv"];
function setText(id, message) { $(id).textContent = message; }
function setFormStatus(id, message, success = false) {
  const node = $(id); node.textContent = message; node.style.color = success ? "var(--accent)" : "var(--danger)";
}
function cleanName(value) { return String(value || "").trim().replace(/\s+/g, " ").slice(0,24); }
function makeRoomId() { return Math.random().toString(36).slice(2,8).toUpperCase(); }
function safeUrl(value) {
  try { const url = new URL(value); return ["http:","https:"].includes(url.protocol) ? url : null; }
  catch { return null; }
}
function fileKind(url) {
  const path = new URL(url).pathname.toLowerCase();
  return supportedExtensions.find(ext => path.endsWith(ext)) || "unknown";
}
function showRoom() {
  $("createPanel").classList.add("hidden");
  document.querySelector(".join-panel").classList.add("hidden");
  document.querySelector(".or-divider").classList.add("hidden");
  $("roomPanel").classList.remove("hidden");
  $("playerPanel").classList.add("hidden");
}
function showPlayer() {
  $("roomPanel").classList.add("hidden");
  $("playerPanel").classList.remove("hidden");
}
function showLobby() {
  $("playerPanel").classList.add("hidden");
  $("roomPanel").classList.remove("hidden");
}
function restoreWatchForm() {
  $("createPanel").classList.remove("hidden");
  document.querySelector(".join-panel").classList.remove("hidden");
  document.querySelector(".or-divider").classList.remove("hidden");
  $("roomPanel").classList.add("hidden");
  $("playerPanel").classList.add("hidden");
}
function memberCount(members) { return Object.values(members || {}).filter(member => member && member.online !== false).length; }
function readyCount(members) { return Object.values(members || {}).filter(member => member && member.online !== false && member.ready === true).length; }
function renderMembers(data) {
  const members = Object.entries(data.members || {}).filter(([,m]) => m && m.online !== false);
  $("roomCount").textContent = `${members.length} / ${MAX_MEMBERS} نفر`;
  $("memberList").innerHTML = members.map(([uid, member]) => `
    <div class="member-item"><div class="member-left"><span class="avatar">${escapeHTML((member.name || "؟").slice(0,1))}</span><div><div class="member-name">${escapeHTML(member.name || "مهمان")}${uid === data.owner ? " · میزبان" : ""}</div><div class="member-role">${uid === auth.currentUser.uid ? "شما" : "عضو اتاق"}</div></div></div><span class="ready-state ${member.ready ? "ready" : ""}">${member.ready ? "آماده ✓" : "در انتظار"}</span></div>`).join("") || `<div class="empty-state">هنوز کسی در اتاق نیست.</div>`;
  const isHost = data.owner === auth.currentUser.uid;
  $("lobbyHostTools").classList.toggle("hidden", !isHost);
  $("closeLobbyRoomBtn").classList.toggle("hidden", !isHost);
  $("playerHostTools").classList.toggle("hidden", !isHost);
  $("closePlayerRoomBtn").classList.toggle("hidden", !isHost);
  $("lobbyVideoUrl").value = data.videoUrl || "";
  $("playerVideoUrl").value = data.videoUrl || "";
  const isReady = data.members?.[auth.currentUser.uid]?.ready === true;
  $("readyBtn").textContent = isReady ? "لغو آمادگی" : "آماده‌ام ✓";
  $("readyBtn").classList.toggle("button-primary", isReady);
  $("readyBtn").classList.toggle("button-secondary", !isReady);
  const canStart = data.owner === auth.currentUser.uid && readyCount(data.members) >= 2 && Boolean(data.videoUrl);
  $("startRoomBtn").disabled = !canStart;
  setText("lobbyHint", data.owner === auth.currentUser.uid
    ? (readyCount(data.members) < 2 ? "برای شروع، حداقل دو نفر باید آماده باشند." : "همه‌چیز آماده است؛ می‌توانی پخش را شروع کنی.")
    : "منتظر میزبان بمان تا پخش را شروع کند.");
  setText("selectedVideoName", data.videoUrl ? (decodeURIComponent(new URL(data.videoUrl).pathname.split("/").pop() || "ویدئوی انتخاب‌شده")) : "هنوز لینکی ثبت نشده");
}
async function joinRoomMembership(id, name) {
  const roomRef = db.ref(`rooms/${id}`);
  const user = auth.currentUser;
  const result = await roomRef.transaction(room => {
    if (room === null) return room; // first pass may be null; return null so Firebase retries with real server data
    room.members = room.members || {};
    const existing = room.members[user.uid];
    const online = Object.values(room.members).filter(m => m && m.online !== false).length;
    if (!existing && online >= MAX_MEMBERS) return; // room full: abort
    room.members[user.uid] = { name, ready: existing ? Boolean(existing.ready) : false, online: true, joinedAt: existing?.joinedAt || Date.now() };
    return room;
  }, undefined, false);
  if (!result.committed || !result.snapshot.exists()) throw new Error("ظرفیت اتاق تکمیل شده یا اتاق دیگر وجود ندارد.");
  return roomRef;
}
async function enterRoom(id, name) {
  if (currentRoomRef && roomListener) currentRoomRef.off("value", roomListener);
  currentRoomId = id;
  currentUserName = name;
  currentRoomRef = await joinRoomMembership(id, name);
  disconnectRef = currentRoomRef.child(`members/${auth.currentUser.uid}`);
  await disconnectRef.onDisconnect().update({ online: false, ready: false });
  $("roomCodeDisplay").textContent = id;
  $("copyInviteBtn").onclick = async () => {
    try { await navigator.clipboard.writeText(id); setFormStatus("roomStatus", "کد اتاق کپی شد.", true); }
    catch { setFormStatus("roomStatus", `کد اتاق: ${id}`, true); }
  };
  roomListener = snapshot => {
    const data = snapshot.val();
    if (!data) { setFormStatus("roomStatus", "این اتاق دیگر در دسترس نیست."); restoreWatchForm(); return; }
    renderMembers(data);
    renderChat(data.messages || {});
    if (data.owner !== auth.currentUser.uid && data.members?.[data.owner]?.online === false) {
      transferHostOrScheduleCleanup().catch(console.warn);
    }
    if (activeMembers(data.members).length === 0) scheduleEmptyRoomCleanup();
    if (data.closed === true) { setFormStatus("roomStatus", "میزبان اتاق را بست."); cleanupLocalRoom(); restoreWatchForm(); navigate("watch"); return; }
    if (data.state === "playing") {
      showPlayer();
      applyRemoteVideoState(data);
    } else showRoom();
  };
  currentRoomRef.on("value", roomListener);
  attachChatListener();
  showRoom();
  navigate("watch");
}

// ---------- Room ownership, leaving, cleanup and chat ----------
let chatListener = null;
let emptyRoomTimer = null;
let lastSeekWrite = 0;
function activeMembers(members) {
  return Object.entries(members || {}).filter(([, m]) => m && m.online !== false)
    .sort((a,b) => (Number(a[1].joinedAt)||0) - (Number(b[1].joinedAt)||0));
}
async function transferHostOrScheduleCleanup() {
  if (!currentRoomRef || !auth?.currentUser) return;
  await currentRoomRef.transaction(room => {
    if (!room) return room;
    const active = activeMembers(room.members);
    if (!active.length) {
      room.emptySince = Date.now();
      return room;
    }
    room.emptySince = null;
    if (room.owner === auth.currentUser.uid || !room.members?.[room.owner] || room.members[room.owner].online === false) {
      room.owner = active[0][0];
    }
    return room;
  });
  scheduleEmptyRoomCleanup();
}
function scheduleEmptyRoomCleanup() {
  if (emptyRoomTimer) clearTimeout(emptyRoomTimer);
  const ref = currentRoomRef;
  if (!ref) return;
  emptyRoomTimer = setTimeout(async () => {
    try {
      await ref.transaction(room => {
        if (!room) return room;
        const active = activeMembers(room.members);
        if (!active.length && room.emptySince && Date.now() - Number(room.emptySince) >= 59000) return null;
        return room;
      });
    } catch (e) { console.warn("Room cleanup deferred:", e); }
  }, 60000);
}
function cleanupLocalRoom() {
  if (emptyRoomTimer) clearTimeout(emptyRoomTimer);
  emptyRoomTimer = null;
  if (currentRoomRef && roomListener) currentRoomRef.off("value", roomListener);
  if (currentRoomRef && chatListener) currentRoomRef.child("messages").off("value", chatListener);
  currentRoomRef = null; currentRoomId = null; roomListener = null; chatListener = null;
  currentVideoUrl = ""; remoteState = null;
  video.pause(); video.removeAttribute("src"); video.load();
  $("chatMessages").innerHTML = "";
}
async function leaveRoom() {
  if (!currentRoomRef || !auth?.currentUser) { cleanupLocalRoom(); restoreWatchForm(); navigate("watch"); return; }
  const ref = currentRoomRef;
  const uid = auth.currentUser.uid;
  try {
    await ref.child(`members/${uid}`).update({ online: false, ready: false, leftAt: Date.now() });
    await transferHostOrScheduleCleanup();
    const latest = await ref.once("value");
    const roomData = latest.val();
    if (roomData && activeMembers(roomData.members).length === 0) {
      const emptySince = Number(roomData.emptySince) || Date.now();
      setTimeout(async () => {
        try {
          await ref.transaction(room => {
            if (!room) return room;
            return activeMembers(room.members).length === 0 && Date.now() - emptySince >= 59000 ? null : room;
          });
        } catch (e) { console.warn("Room cleanup deferred:", e); }
      }, 60000);
    }
  } catch (e) { console.warn("Leaving room:", e); }
  cleanupLocalRoom(); restoreWatchForm(); navigate("watch");
}
async function closeRoom() {
  if (!currentRoomRef || !auth?.currentUser) return;
  const snap = await currentRoomRef.once("value");
  if (snap.val()?.owner !== auth.currentUser.uid) return;
  if (!confirm("مطمئنی می‌خواهی اتاق را ببندی؟ همه اعضا به صفحه اصلی برمی‌گردند.")) return;
  const ref = currentRoomRef;
  await ref.update({ closed: true, state: "closed", closedAt: Date.now() });
  setTimeout(() => ref.remove().catch(console.warn), 2500);
  cleanupLocalRoom(); restoreWatchForm(); navigate("home");
}
async function updateVideoUrl(inputId) {
  if (!currentRoomRef) return;
  const snap = await currentRoomRef.once("value");
  const room = snap.val();
  if (room?.owner !== auth.currentUser.uid) { alert("فقط میزبان می‌تواند لینک ویدیو را تغییر دهد."); return; }
  const parsed = safeUrl($(inputId).value.trim());
  if (!parsed) { alert("یک لینک معتبر با http یا https وارد کن."); return; }
  await currentRoomRef.update({ videoUrl: parsed.href, currentTime: 0, isPlaying: false });
  setText("playerStatus", "لینک ویدیو تغییر کرد.");
}
function renderChat(messages) {
  const box = $("chatMessages");
  const rows = Object.entries(messages || {}).sort((a,b) => (Number(a[1]?.createdAt)||0) - (Number(b[1]?.createdAt)||0)).slice(-30);
  box.innerHTML = rows.map(([,m]) => `<div class="chat-message"><b>${escapeHTML(m.name || "مهمان")}</b><span>${escapeHTML(m.text || "")}</span></div>`).join("");
  box.scrollTop = box.scrollHeight;
}
async function sendChatMessage(event) {
  event.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text || !currentRoomRef) return;
  const snap = await currentRoomRef.once("value");
  if (!snap.exists() || snap.val()?.closed) return;
  const messagesRef = currentRoomRef.child("messages");
  await messagesRef.push({ uid: auth.currentUser.uid, name: currentUserName, text: text.slice(0,300), createdAt: firebase.database.ServerValue.TIMESTAMP });
  const all = await messagesRef.orderByChild("createdAt").once("value");
  const entries = [];
  all.forEach(child => entries.push(child.key));
  if (entries.length > 30) await Promise.all(entries.slice(0, entries.length - 30).map(key => messagesRef.child(key).remove()));
  $("chatInput").value = "";
}
function attachChatListener() {
  if (!currentRoomRef) return;
  chatListener = snap => renderChat(snap.val() || {});
  currentRoomRef.child("messages").on("value", chatListener);
}

async function createRoom() {
  if (!auth?.currentUser) { setFormStatus("createStatus", "اتصال به Firebase هنوز آماده نیست."); return; }
  const name = cleanName($("creatorName").value);
  const rawUrl = $("creatorVideoUrl").value.trim();
  const parsed = safeUrl(rawUrl);
  if (!name) { setFormStatus("createStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  if (!rawUrl) { setFormStatus("createStatus", "لینک را وارد کنید."); return; }
  if (!parsed) { setFormStatus("createStatus", "لینک باید با http یا https شروع شود."); return; }
  $("createRoomBtn").disabled = true;
  try {
    let id = makeRoomId();
    let ref = db.ref(`rooms/${id}`);
    for (let tries = 0; tries < 5; tries++) {
      const snap = await ref.once("value");
      if (!snap.exists()) break;
      id = makeRoomId(); ref = db.ref(`rooms/${id}`);
    }
    await ref.set({ owner: auth.currentUser.uid, videoUrl: parsed.href, state: "lobby", isPlaying: false, currentTime: 0, createdAt: Date.now(), members: { [auth.currentUser.uid]: { name, ready: false, online: true, joinedAt: Date.now() } } });
    await enterRoom(id, name);
  } catch (error) { setFormStatus("createStatus", error.message || "ساخت اتاق ناموفق بود."); }
  finally { $("createRoomBtn").disabled = false; }
}
async function joinRoom() {
  if (!auth?.currentUser) { setFormStatus("joinStatus", "اتصال به Firebase هنوز آماده نیست."); return; }
  const name = cleanName($("joinName").value);
  const id = $("joinCode").value.trim().toUpperCase();
  if (!name) { setFormStatus("joinStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  if (!id) { setFormStatus("joinStatus", "کد اتاق را وارد کن."); return; }
  $("joinRoomBtn").disabled = true;
  try { await enterRoom(id, name); }
  catch (error) { setFormStatus("joinStatus", error.message || "ورود به اتاق ناموفق بود."); }
  finally { $("joinRoomBtn").disabled = false; }
}
async function toggleReady() {
  if (!currentRoomRef) return;
  const ref = currentRoomRef.child(`members/${auth.currentUser.uid}`);
  await ref.transaction(member => member ? { ...member, ready: !member.ready } : member);
}
async function startRoom() {
  if (!currentRoomRef) return;
  try {
    const snap = await currentRoomRef.once("value");
    const data = snap.val();
    if (data.owner !== auth.currentUser.uid) return;
    if (readyCount(data.members) < 2) { setFormStatus("roomStatus", "حداقل دو نفر باید آماده باشند."); return; }
    if (!data.videoUrl) { setFormStatus("roomStatus", "ابتدا لینک ویدئو را ثبت کن."); return; }
    await currentRoomRef.update({ state: "playing", isPlaying: false, currentTime: 0 });
  } catch (error) { setFormStatus("roomStatus", "شروع اتاق ناموفق بود."); }
}
function applyRemoteVideoState(data) {
  remoteState = data;
  if (!data.videoUrl) return;
  if (currentVideoUrl !== data.videoUrl) {
    currentVideoUrl = data.videoUrl;
    const kind = fileKind(data.videoUrl);
    video.onerror = () => {
      $("videoEmpty").classList.remove("hidden");
      setText("videoEmpty", "");
      $("videoEmpty").innerHTML = `<span class="empty-play">!</span><strong>${kind === ".mkv" ? "این فایل MKV توسط مرورگر شما پشتیبانی نمی‌شود." : "پخش این ویدئو ممکن نیست."}</strong><small>لطفاً از فایل MP4 یا WebM سازگار استفاده کنید یا لینک را بررسی کن.</small>`;
      setText("playerStatus", "خطا در بارگذاری ویدئو. ممکن است فرمت، کدک یا دسترسی لینک مشکل داشته باشد.");
    };
    $("videoEmpty").classList.remove("hidden");
    video.src = data.videoUrl;
    video.load();
  }
  if (video.readyState >= 1) syncVideo(data);
}
function syncVideo(data) {
  if (isApplyingRemote) return;
  isApplyingRemote = true;
  if (Math.abs(video.currentTime - (Number(data.currentTime) || 0)) > 1.8) {
    try { video.currentTime = Number(data.currentTime) || 0; } catch {}
  }
  if (data.isPlaying && video.paused) video.play().catch(() => setText("playerStatus", "برای شروع پخش، دکمه Play را بزن."));
  if (!data.isPlaying && !video.paused) video.pause();
  setTimeout(() => { isApplyingRemote = false; }, 350);
}
video.addEventListener("loadedmetadata", () => {
  $("videoEmpty").classList.add("hidden");
  if (remoteState) syncVideo(remoteState);
});
video.addEventListener("canplay", () => $("videoEmpty").classList.add("hidden"));
video.addEventListener("error", () => {
  if (!currentVideoUrl) return;
  const isMkv = fileKind(currentVideoUrl) === ".mkv";
  $("videoEmpty").classList.remove("hidden");
  $("videoEmpty").innerHTML = `<span class="empty-play">!</span><strong>${isMkv ? "این فایل MKV توسط مرورگر شما پشتیبانی نمی‌شود." : "ویدئو بارگذاری نشد."}</strong><small>لطفاً از فرمت MP4 یا WebM سازگار استفاده کنید یا لینک را بررسی کن.</small>`;
  setText("playerStatus", "ممکن است لینک مستقیم نباشد یا کدک ویدئو با مرورگر سازگار نباشد.");
});
async function publishPlayback(isPlaying) {
  if (!currentRoomRef || isApplyingRemote) return;
  try { await currentRoomRef.update({ isPlaying, currentTime: video.currentTime }); }
  catch { setText("playerStatus", "ارسال وضعیت پخش به اتاق ناموفق بود."); }
}
video.addEventListener("play", () => publishPlayback(true));
video.addEventListener("pause", () => publishPlayback(false));
video.addEventListener("seeked", () => { if (!isApplyingRemote) publishPlayback(!video.paused); });
$("seekBar").addEventListener("input", () => {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const target = (Number($("seekBar").value) / 1000) * video.duration;
  video.currentTime = target;
  const now = Date.now();
  if (now - lastSeekWrite > 180) { lastSeekWrite = now; publishPlayback(!video.paused); }
});
$("volumeBar").addEventListener("input", () => { video.volume = Number($("volumeBar").value); });
video.volume = 1;
function fmtTime(value) {
  if (!Number.isFinite(value)) return "00:00";
  const sec = Math.max(0, Math.floor(value));
  return `${String(Math.floor(sec/60)).padStart(2,"0")}:${String(sec%60).padStart(2,"0")}`;
}
video.addEventListener("timeupdate", () => {
  if (Number.isFinite(video.duration) && video.duration > 0) $("seekBar").value = String(Math.round(video.currentTime / video.duration * 1000));
  $("videoTime").textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
});
video.addEventListener("timeupdate", () => {
  if (!currentRoomRef || isApplyingRemote || video.paused) return;
  const now = Date.now();
  if (now - lastTimeWrite > 3000) { lastTimeWrite = now; currentRoomRef.update({ currentTime: video.currentTime, isPlaying: true }).catch(() => {}); }
});
$("back10Btn").addEventListener("click", () => { video.currentTime = Math.max(0, video.currentTime - 10); });
$("forward10Btn").addEventListener("click", () => { video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10); });
$("playPauseBtn").addEventListener("click", () => video.paused ? video.play().catch(() => setText("playerStatus", "برای پخش، یک بار دیگر روی Play بزن.")) : video.pause());
$("fullscreenBtn").addEventListener("click", async () => {
  const shell = document.querySelector(".video-shell");
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await shell.requestFullscreen(); }
  catch { setText("playerStatus", "تمام‌صفحه در این مرورگر در دسترس نیست."); }
});
$("backToLobbyBtn").addEventListener("click", showLobby);
$("leaveLobbyBtn").addEventListener("click", leaveRoom);
$("leavePlayerBtn").addEventListener("click", leaveRoom);
$("closeLobbyRoomBtn").addEventListener("click", closeRoom);
$("closePlayerRoomBtn").addEventListener("click", closeRoom);
$("saveLobbyVideoBtn").addEventListener("click", () => updateVideoUrl("lobbyVideoUrl").catch(e => setFormStatus("roomStatus", e.message || "تغییر لینک ناموفق بود.")));
$("savePlayerVideoBtn").addEventListener("click", () => updateVideoUrl("playerVideoUrl").catch(e => setText("playerStatus", e.message || "تغییر لینک ناموفق بود.")));
$("chatForm").addEventListener("submit", sendChatMessage);
document.addEventListener("fullscreenchange", () => {
  $("videoShell").classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
});
$("createRoomBtn").addEventListener("click", createRoom);
$("joinRoomBtn").addEventListener("click", joinRoom);
$("readyBtn").addEventListener("click", () => toggleReady().catch(() => setFormStatus("roomStatus", "تغییر وضعیت آمادگی انجام نشد.")));
$("startRoomBtn").addEventListener("click", startRoom);

// ---------- Startup ----------
async function initFirebase() {
  try {
    if (!window.firebase) throw new Error("کتابخانه Firebase بارگذاری نشد.");
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    auth = firebase.auth(); db = firebase.database();
    await auth.signInAnonymously();
    const params = new URLSearchParams(location.search);
    const inviteRoom = params.get("room");
    if (inviteRoom) {
      navigate("watch");
      $("joinCode").value = inviteRoom;
      setFormStatus("joinStatus", "نام نمایشی را وارد کن و وارد اتاق شو.", true);
    } else {
      setFormStatus("createStatus", "اتصال به Firebase برقرار شد.", true);
    }
  } catch (error) {
    console.error("Firebase initialization error:", error);
    setFormStatus("createStatus", "اتصال به Firebase برقرار نشد. اینترنت و تنظیمات Firebase را بررسی کن.");
    setFormStatus("joinStatus", "اتصال به Firebase برقرار نشد.");
  }
}
window.addEventListener("beforeunload", () => {
  if (currentRoomRef && auth?.currentUser) {
    currentRoomRef.child(`members/${auth.currentUser.uid}`).update({ online: false, ready: false, leftAt: Date.now() }).catch(() => {});
  }
});

loadIMDbLists();
initFirebase();
navigate(location.hash.slice(1) || "home");
