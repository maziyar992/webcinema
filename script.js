/* FRAME — frontend + Cloudflare Worker (CFW) realtime rooms */
// Address of your Cloudflare Worker (shown after "wrangler deploy"). No slash at the end.
const CFW_URL = "https://watch-cinema-cfw.foranythingfake99.workers.dev";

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

// ---------- CFW and group watch ----------
let ws = null;
let cfwReady = false;
let myUid = "";
let myToken = "";
let roomData = null;
let roomMessages = [];
let currentRoomId = null;
let currentUserName = "";
let currentVideoUrl = "";
let seekDragging = false;       // user is dragging the shared seek bar right now
let syncRetryTimer = null;      // converge-again timer for dropped/interrupted remote states
let myLastPublished = null;      // { isPlaying, currentTime } last state WE published
let myLastPublishedAt = 0;       // when WE last published (user intent supersedes stale room anchor)
let remoteStateAt = 0;           // when the newest remote playback state arrived
const pendingRemote = { seek: null, seekAt: 0, playUntil: 0, pauseUntil: 0 }; // remote-intent markers (echo cancellation)
let remoteState = null;
let lastShownState = null;
let pingTimer = null;
let reconnectTimer = null;
let reconnectTries = 0;
let intentionalClose = false;
let seekCommitTimer = null;
let playbackSeq = 0;
let lastAppliedPlaybackRev = 0;

function randomHex(bytes) {
  const arr = new Uint8Array(bytes); crypto.getRandomValues(arr);
  return [...arr].map(b => b.toString(16).padStart(2, "0")).join("");
}
function loadIdentity() {
  // Identity is per-TAB (sessionStorage), not per-browser (localStorage).
  // Two tabs of one browser must act as two separate members, otherwise the
  // server counts them as one person (same uid) and group sync breaks.
  try {
    myUid = sessionStorage.getItem("wc_uid") || ""; myToken = sessionStorage.getItem("wc_token") || "";
  } catch {}
  if (!/^[a-f0-9]{16}$/.test(myUid) || myToken.length < 32) {
    myUid = randomHex(8); myToken = randomHex(24);
    try { sessionStorage.setItem("wc_uid", myUid); sessionStorage.setItem("wc_token", myToken); } catch {}
  }
}
loadIdentity();

// ---------- Firebase REST transport through Cloudflare proxy ----------
const FIREBASE_API_KEY = "AIzaSyDVEUfqRCG2q0EM10RoUWkYeYs2M39ferE";
let firebaseIdToken = "";
let firebaseRefreshToken = "";
let firebaseTokenExpiry = 0;

async function proxyAuth(path, options) {
  const response = await fetch(CFW_URL + path, {
    ...options,
    headers: { "Accept": "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
    cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || data.error || ("Firebase Auth HTTP " + response.status));
  return data;
}
async function firebaseSignIn() {
  const data = await proxyAuth("/auth/v1/accounts:signUp?key=" + encodeURIComponent(FIREBASE_API_KEY), {
    method: "POST", body: JSON.stringify({ returnSecureToken: true })
  });
  myUid = data.localId;
  myToken = data.idToken;
  firebaseIdToken = data.idToken;
  firebaseRefreshToken = data.refreshToken;
  firebaseTokenExpiry = Date.now() + (Number(data.expiresIn) || 3600) * 1000;
  try {
    sessionStorage.setItem("wc_firebase_uid", myUid);
    sessionStorage.setItem("wc_firebase_refresh", firebaseRefreshToken);
    sessionStorage.setItem("wc_firebase_expiry", String(firebaseTokenExpiry));
  } catch {}
}
async function firebaseRefresh() {
  if (!firebaseRefreshToken) return firebaseSignIn();
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: firebaseRefreshToken });
  const response = await fetch(CFW_URL + "/auth/v1/token?key=" + encodeURIComponent(FIREBASE_API_KEY), {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
    body, cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return firebaseSignIn();
  firebaseIdToken = data.id_token;
  firebaseRefreshToken = data.refresh_token || firebaseRefreshToken;
  myUid = data.user_id || myUid;
  myToken = firebaseIdToken;
  firebaseTokenExpiry = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  try {
    sessionStorage.setItem("wc_firebase_uid", myUid);
    sessionStorage.setItem("wc_firebase_refresh", firebaseRefreshToken);
    sessionStorage.setItem("wc_firebase_expiry", String(firebaseTokenExpiry));
  } catch {}
}
async function ensureFirebaseAuth() {
  if (!firebaseIdToken) {
    try {
      myUid = sessionStorage.getItem("wc_firebase_uid") || myUid;
      firebaseRefreshToken = sessionStorage.getItem("wc_firebase_refresh") || "";
      firebaseTokenExpiry = Number(sessionStorage.getItem("wc_firebase_expiry")) || 0;
    } catch {}
    if (firebaseRefreshToken && firebaseTokenExpiry > Date.now() + 60000) {
      await firebaseRefresh();
    } else {
      await firebaseSignIn();
    }
  } else if (Date.now() > firebaseTokenExpiry - 60000) {
    await firebaseRefresh();
  }
}
async function firebaseDb(path, options, retry) {
  await ensureFirebaseAuth();
  const url = CFW_URL + "/db/" + path + ".json?auth=" + encodeURIComponent(firebaseIdToken);
  const headers = { "Accept": "application/json", ...((options && options.headers) || {}) };
  if (options && options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url, {
    method: (options && options.method) || "GET",
    headers,
    body: options && options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store"
  });
  if (response.status === 401 && !retry) {
    await firebaseRefresh();
    return firebaseDb(path, options, true);
  }
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const error = new Error(data && data.error ? data.error : ("Firebase Database HTTP " + response.status));
    error.status = response.status;
    throw error;
  }
  return { data, etag: response.headers.get("ETag") };
}
async function firebaseTransaction(path, updater, attempts) {
  const maxAttempts = attempts || 8;
  for (let i = 0; i < maxAttempts; i++) {
    const current = await firebaseDb(path, { headers: { "X-Firebase-ETag": "true" } });
    const next = updater(current.data);
    if (next === undefined) return { committed: false, data: current.data };
    const response = await fetch(CFW_URL + "/db/" + path + ".json?auth=" + encodeURIComponent(firebaseIdToken), {
      method: "PUT",
      headers: { "Content-Type": "application/json", "If-Match": current.etag || "null_etag", "Accept": "application/json" },
      body: JSON.stringify(next), cache: "no-store"
    });
    if (response.status === 401) { await firebaseRefresh(); continue; }
    if (response.status === 412) continue;
    const raw = await response.text();
    let data = null; try { data = raw ? JSON.parse(raw) : null; } catch {}
    if (!response.ok) throw new Error(data && data.error ? data.error : ("Firebase write HTTP " + response.status));
    return { committed: true, data };
  }
  throw new Error("تغییر هم‌زمان اطلاعات اتاق زیاد بود؛ دوباره امتحان کن.");
}
function setFirebasePath(target, path, value) {
  const parts = String(path || "").split("/").filter(Boolean);
  if (!parts.length) return value;
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!node[parts[i]] || typeof node[parts[i]] !== "object") node[parts[i]] = {};
    node = node[parts[i]];
  }
  if (value === null) delete node[parts[parts.length - 1]];
  else node[parts[parts.length - 1]] = value;
  return target;
}
function firebaseMessageRows(messages) {
  return Array.isArray(messages) ? messages : Object.values(messages || {});
}
async function maintainFirebaseRoom(id, uid) {
  const now = Date.now();
  try {
    await firebaseTransaction("rooms/" + id, room => {
      if (!room || !room.members || !room.members[uid]) return undefined;
      room.members[uid].online = true;
      room.members[uid].lastSeen = now;
      Object.values(room.members).forEach(member => {
        if (member && member.online !== false && member.lastSeen && now - member.lastSeen > 50000) {
          member.online = false; member.ready = false; member.offlineAt = now;
        }
      });
      const online = Object.entries(room.members).filter(entry => entry[1] && entry[1].online !== false)
        .sort((a,b) => (Number(a[1].joinedAt)||0) - (Number(b[1].joinedAt)||0));
      if (room.owner && room.members[room.owner] && room.members[room.owner].online === false) {
        const owner = room.members[room.owner];
        if (!owner.offlineAt || now - owner.offlineAt >= 15000) {
          const next = online.find(entry => entry[0] !== room.owner) || online[0];
          if (next) room.owner = next[0];
        }
      }
      if (!online.length) {
        room.emptySince = room.emptySince || now;
        if (now - room.emptySince >= 60000) return null;
      } else room.emptySince = null;
      Object.entries(room.members).forEach(([memberId, member]) => {
        if (member && member.online === false && member.offlineAt && now - member.offlineAt > 60000 && memberId !== room.owner) {
          delete room.members[memberId];
        }
      });
      return room;
    });
  } catch (error) {
    console.warn("[WebCinema] Firebase room maintenance failed:", error);
  }
}

class FirebaseRoomSocket {
  constructor(roomId) {
    this.roomId = roomId;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    this.stream = null;
    this.heartbeat = null;
    this.lastRoom = null;
    this.seenMessages = new Set();
    this.closedIntentionally = false;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.onopen) this.onopen();
    });
  }
  emit(data) {
    if (this.readyState === 1 && this.onmessage) this.onmessage({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  fail(error, code) {
    this.emit({ t: "error", code: code || "firebase_error", message: error.message || "ارتباط با Firebase ناموفق بود." });
  }
  send(raw) {
    if (this.readyState !== 1) return;
    if (raw === "ping") { this.emit("pong"); return; }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    this.process(msg).catch(error => {
      console.warn("[WebCinema] Firebase room request failed:", error);
      this.fail(error, error.code);
    });
  }
  async process(msg) {
    await ensureFirebaseAuth();
    const id = this.roomId;
    const uid = myUid;
    const now = Date.now();
    if (msg.t === "create") {
      const room = {
        owner: uid, videoUrl: msg.videoUrl, state: "lobby", isPlaying: false, currentTime: 0,
        updatedAt: now, createdAt: now, playbackRev: 0, playbackBy: uid, emptySince: null,
        members: { [uid]: { name: cleanName(msg.name), ready: false, online: true, joinedAt: now, lastSeen: now } },
        messages: []
      };
      const result = await firebaseTransaction("rooms/" + id, current => current === null ? room : undefined);
      if (!result.committed) { const error = new Error("این کد قبلاً استفاده شده است."); error.code = "exists"; throw error; }
    } else if (msg.t === "join") {
      const result = await firebaseTransaction("rooms/" + id, room => {
        if (!room) return undefined;
        const onlineNow = Object.values(room.members || {}).filter(member => member && member.online !== false).length;
        if (!onlineNow && room.emptySince && now - Number(room.emptySince) >= 60000) return null;
        room.members = room.members || {};
        const existing = room.members[uid];
        const count = Object.values(room.members).filter(member => member && member.online !== false).length;
        if (!existing && count >= MAX_MEMBERS) { const error = new Error("ظرفیت اتاق تکمیل شده است."); error.code = "full"; throw error; }
        room.members[uid] = {
          name: cleanName(msg.name), ready: existing && existing.online ? Boolean(existing.ready) : false,
          online: true, joinedAt: existing && existing.joinedAt ? existing.joinedAt : now, lastSeen: now, offlineAt: null
        };
        room.emptySince = null;
        return room;
      });
      if (!result.committed) { const error = new Error("این اتاق وجود ندارد یا بسته شده است."); error.code = "not_found"; throw error; }
    } else if (msg.t !== "join" && msg.t !== "create") {
      return this.processCommand(msg);
    }
    const snapshot = await firebaseDb("rooms/" + id);
    if (!snapshot.data) { const error = new Error("اتاق پیدا نشد."); error.code = "not_found"; throw error; }
    this.lastRoom = snapshot.data;
    const messages = firebaseMessageRows(snapshot.data.messages);
    messages.forEach(item => item && item.id && this.seenMessages.add(item.id));
    this.emit({ t: "joined", uid, room: snapshot.data, messages, now });
    this.openStream();
    this.heartbeat = setInterval(() => maintainFirebaseRoom(id, uid), 15000);
  }
  openStream() {
    if (this.stream) this.stream.close();
    const url = CFW_URL + "/db/rooms/" + encodeURIComponent(this.roomId) + ".json?auth=" + encodeURIComponent(firebaseIdToken);
    const stream = new EventSource(url);
    this.stream = stream;
    const consume = event => {
      if (this.readyState !== 1 || stream !== this.stream) return;
      try {
        const payload = JSON.parse(event.data);
        const old = this.lastRoom ? JSON.parse(JSON.stringify(this.lastRoom)) : null;
        let next = this.lastRoom;
        if (event.type === "put" && payload.path === "/") next = payload.data;
        else if (!next) next = {};
        else if (event.type === "put") next = setFirebasePath(next, payload.path, payload.data);
        else if (event.type === "patch" && payload.data) {
          Object.entries(payload.data).forEach(([key, value]) => { next = setFirebasePath(next, payload.path + "/" + key, value); });
        }
        this.lastRoom = next;
        if (!next) { this.emit({ t: "closed" }); this.close(); return; }
        const oldRev = Number(old && old.playbackRev) || 0;
        const rev = Number(next.playbackRev) || 0;
        this.emit({ t: "state", room: next, now: Date.now(), kind: rev !== oldRev && old && old.state === next.state && old.videoUrl === next.videoUrl ? "playback" : "members", by: next.playbackBy || null, rev });
        const messages = firebaseMessageRows(next.messages);
        for (const message of messages) {
          if (message && message.id && !this.seenMessages.has(message.id)) {
            this.seenMessages.add(message.id);
            this.emit({ t: "chat", msg: message });
          }
        }
      } catch (error) { console.warn("[WebCinema] Firebase stream event error:", error); }
    };
    stream.addEventListener("put", consume);
    stream.addEventListener("patch", consume);
    stream.addEventListener("cancel", () => this.fail(new Error("دسترسی به اتاق از طرف Firebase رد شد."), "permission_denied"));
    stream.addEventListener("auth_revoked", async () => {
      try { await firebaseRefresh(); this.openStream(); }
      catch (error) { this.fail(error); }
    });
    stream.onerror = () => {
      if (!this.closedIntentionally) console.warn("[WebCinema] Firebase SSE reconnecting.");
    };
  }
  async processCommand(msg) {
    const id = this.roomId;
    const uid = myUid;
    const now = Date.now();
    if (msg.t === "playback") {
      const result = await firebaseTransaction("rooms/" + id, room => {
        if (!room || !room.members || !room.members[uid]) return undefined;
        room.isPlaying = Boolean(msg.isPlaying);
        room.currentTime = Math.max(0, Number(msg.currentTime) || 0);
        room.updatedAt = now; room.playbackRev = (Number(room.playbackRev) || 0) + 1; room.playbackBy = uid;
        return room;
      });
      if (result.committed) this.emit({ t: "playbackAck", rev: result.data.playbackRev, seq: Number.isSafeInteger(msg.seq) ? msg.seq : null, now });
    } else if (msg.t === "ready") {
      await firebaseTransaction("rooms/" + id + "/members/" + uid, member => member ? { ...member, ready: Boolean(msg.ready), lastSeen: now } : undefined);
    } else if (msg.t === "start") {
      await firebaseTransaction("rooms/" + id, room => {
        if (!room || room.owner !== uid) return undefined;
        if (readyCount(room.members) < 2 || !room.videoUrl) throw new Error("حداقل دو نفر باید آماده باشند و لینک ویدئو ثبت شده باشد.");
        room.state = "playing"; room.isPlaying = false; room.currentTime = 0;
        room.updatedAt = now; room.playbackRev = (Number(room.playbackRev) || 0) + 1; room.playbackBy = uid;
        return room;
      });
    } else if (msg.t === "setVideo") {
      await firebaseTransaction("rooms/" + id, room => {
        if (!room || room.owner !== uid) throw new Error("فقط میزبان می‌تواند لینک ویدیو را تغییر دهد.");
        room.videoUrl = msg.url; room.isPlaying = false; room.currentTime = 0;
        room.updatedAt = now; room.playbackRev = (Number(room.playbackRev) || 0) + 1; room.playbackBy = uid;
        return room;
      });
    } else if (msg.t === "chat") {
      await firebaseTransaction("rooms/" + id + "/messages", current => {
        const messages = firebaseMessageRows(current);
        messages.push({ id: crypto.randomUUID().slice(0,8), uid, name: currentUserName, text: String(msg.text || "").slice(0,300), createdAt: now });
        return messages.slice(-30);
      });
    } else if (msg.t === "leave") {
      const result = await firebaseTransaction("rooms/" + id, room => {
        if (!room) return undefined;
        if (room.members && room.members[uid]) {
          room.members[uid].online = false; room.members[uid].ready = false; room.members[uid].offlineAt = now;
        }
        const online = Object.entries(room.members || {}).filter(entry => entry[1] && entry[1].online !== false)
          .sort((a,b) => (Number(a[1].joinedAt)||0) - (Number(b[1].joinedAt)||0));
        if (!online.length) room.emptySince = room.emptySince || now;
        else if (room.owner === uid) room.owner = online[0][0];
        return room;
      });
      if (result.committed && result.data && activeMembers(result.data.members).length === 0) {
        const emptySince = Number(result.data.emptySince) || now;
        setTimeout(() => {
          firebaseTransaction("rooms/" + id, room => {
            if (!room || activeMembers(room.members).length) return undefined;
            if (Date.now() - (Number(room.emptySince) || emptySince) < 60000) return undefined;
            return null;
          }).catch(error => console.warn("[WebCinema] Delayed room cleanup failed:", error));
        }, Math.max(1000, 60000 - (Date.now() - emptySince)));
      }
    } else if (msg.t === "close") {
      await firebaseTransaction("rooms/" + id, room => room && room.owner === uid ? null : undefined);
    }
  }
  close() {
    if (this.readyState === 3) return;
    this.closedIntentionally = true;
    this.readyState = 3;
    if (this.stream) this.stream.close();
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.onclose) this.onclose({ code: 1000, reason: "closed", wasClean: true });
  }
}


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
    <div class="member-item"><div class="member-left"><span class="avatar">${escapeHTML((member.name || "؟").slice(0,1))}</span><div><div class="member-name">${escapeHTML(member.name || "مهمان")}${uid === data.owner ? " · میزبان" : ""}</div><div class="member-role">${uid === myUid ? "شما" : "عضو اتاق"}</div></div></div><span class="ready-state ${member.ready ? "ready" : ""}">${member.ready ? "آماده ✓" : "در انتظار"}</span></div>`).join("") || `<div class="empty-state">هنوز کسی در اتاق نیست.</div>`;
  const isHost = data.owner === myUid;
  $("lobbyHostTools").classList.toggle("hidden", !isHost);
  $("closeLobbyRoomBtn").classList.toggle("hidden", !isHost);
  $("playerHostTools").classList.toggle("hidden", !isHost);
  $("closePlayerRoomBtn").classList.toggle("hidden", !isHost);
  $("lobbyVideoUrl").value = data.videoUrl || "";
  $("playerVideoUrl").value = data.videoUrl || "";
  const isReady = data.members?.[myUid]?.ready === true;
  $("readyBtn").textContent = isReady ? "لغو آمادگی" : "آماده‌ام ✓";
  $("readyBtn").classList.toggle("button-primary", isReady);
  $("readyBtn").classList.toggle("button-secondary", !isReady);
  const canStart = data.owner === myUid && readyCount(data.members) >= 2 && Boolean(data.videoUrl);
  $("startRoomBtn").disabled = !canStart;
  setText("lobbyHint", data.owner === myUid
    ? (readyCount(data.members) < 2 ? "برای شروع، حداقل دو نفر باید آماده باشند." : "همه‌چیز آماده است؛ می‌توانی پخش را شروع کنی.")
    : "منتظر میزبان بمان تا پخش را شروع کند.");
  setText("selectedVideoName", data.videoUrl ? (decodeURIComponent(new URL(data.videoUrl).pathname.split("/").pop() || "ویدئوی انتخاب‌شده")) : "هنوز لینکی ثبت نشده");
}
function activeMembers(members) {
  return Object.entries(members || {}).filter(([, m]) => m && m.online !== false)
    .sort((a,b) => (Number(a[1].joinedAt)||0) - (Number(b[1].joinedAt)||0));
}
function wsUrl(id) { return CFW_URL.replace(/^http/i, "ws") + "/ws/" + encodeURIComponent(id); }
function sendWS(obj) { if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(obj)); return true; } return false; }
function stopTimers() {
  if (pingTimer) clearInterval(pingTimer); pingTimer = null;
  if (reconnectTimer) clearTimeout(reconnectTimer); reconnectTimer = null;
  if (seekCommitTimer) clearTimeout(seekCommitTimer); seekCommitTimer = null;
}
function closeSocket() {
  intentionalClose = true; stopTimers();
  if (ws) { try { ws.close(1000); } catch {} }
  ws = null;
}
function cleanupLocalRoom() {
  closeSocket();
  playbackSeq = 0; lastAppliedPlaybackRev = 0;
  currentRoomId = null; roomData = null; roomMessages = []; remoteState = null; lastShownState = null;
  currentVideoUrl = ""; reconnectTries = 0; myLastPublished = null; myLastPublishedAt = 0; remoteStateAt = 0;
  if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = null; }
  pendingRemote.seek = null; pendingRemote.playUntil = 0; pendingRemote.pauseUntil = 0; seekDragging = false; playGateNeeded = false;
  video.pause(); video.removeAttribute("src"); video.load();
  $("chatMessages").innerHTML = "";
}
// Opens a WebSocket to the room and resolves when the server confirms the join.
function connectRoom(id, mode, name, videoUrl) {
  return new Promise((resolve, reject) => {
    if (CFW_URL.includes("YOUR-SUBDOMAIN")) { reject(new Error("آدرس CFW هنوز در script.js تنظیم نشده است.")); return; }
    closeSocket(); intentionalClose = false;
    let settled = false;
    let socket;
    let socketLastPongAt = Date.now();
    try { socket = new FirebaseRoomSocket(id); } catch { reject(new Error("اتصال به CFW برقرار نشد.")); return; }
    ws = socket;
    const timeout = setTimeout(() => { if (!settled) { settled = true; try { socket.close(); } catch {} reject(new Error("اتصال به CFW برقرار نشد. اینترنت را بررسی کن.")); } }, 12000);
    socket.onopen = () => {
      socket.send(JSON.stringify({ t: mode, uid: myUid, token: myToken, name, videoUrl }));
      socketLastPongAt = Date.now();
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (socket !== ws || socket.readyState !== WebSocket.OPEN) return;
        try { socket.send("ping"); }
        catch (error) { console.warn("[WebCinema] WebSocket ping failed:", error); }
        // Allow background tabs and temporarily throttled timers more breathing room.
        if (Date.now() - socketLastPongAt > 120000) {
          console.warn("[WebCinema] WebSocket heartbeat timed out; reconnecting.");
          try { socket.close(4000, "heartbeat timeout"); } catch {}
        }
      }, 20000);
    };
    socket.onmessage = (event) => {
      if (socket !== ws) return;
      if (event.data === "pong") { socketLastPongAt = Date.now(); return; }
      let msg; try { msg = JSON.parse(event.data); } catch { return; }
      if (!settled && msg.t === "joined") { settled = true; clearTimeout(timeout); resolve(msg); return; }
      if (!settled && msg.t === "error") { settled = true; clearTimeout(timeout); intentionalClose = true; try { socket.close(); } catch {} reject(Object.assign(new Error(msg.message || "ورود به اتاق ناموفق بود."), { code: msg.code })); return; }
      if (settled) handleServerMessage(msg);
    };
    socket.onerror = (event) => {
      console.warn("[WebCinema] WebSocket error:", event);
    };
    socket.onclose = (event) => {
      console.warn("[WebCinema] WebSocket closed:", {
        code: event.code, reason: event.reason, wasClean: event.wasClean,
        room: id, settled
      });
      if (!settled) { settled = true; clearTimeout(timeout); reject(new Error("اتصال به CFW برقرار نشد. اینترنت را بررسی کن.")); return; }
      if (socket !== ws || intentionalClose) return;
      scheduleReconnect();
    };
  });
}
function scheduleReconnect() {
  if (!currentRoomId || reconnectTimer || intentionalClose) return;
  reconnectTries++;
  setFormStatus("roomStatus", "اتصال قطع شد؛ در حال تلاش برای اتصال مجدد…");
  setText("playerStatus", "اتصال قطع شد؛ در حال تلاش برای اتصال مجدد…");
  // Keep retrying with capped exponential backoff; a brief network outage
  // must not permanently strand the room after a fixed number of attempts.
  const baseDelay = Math.min(1000 * (2 ** Math.min(reconnectTries - 1, 5)), 30000);
  const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    if (!currentRoomId || intentionalClose) return;
    try {
      const joined = await connectRoom(currentRoomId, "join", currentUserName);
      reconnectTries = 0;
      roomMessages = joined.messages || [];
      renderChat(roomMessages);
      onRoomState(joined.room, null);
      setFormStatus("roomStatus", "اتصال دوباره برقرار شد.", true);
    } catch (e) {
      if (e.code === "not_found") {
        setFormStatus("roomStatus", "این اتاق دیگر در دسترس نیست.");
        cleanupLocalRoom(); restoreWatchForm(); navigate("watch");
      } else {
        console.warn("[WebCinema] Reconnect attempt failed:", e);
        scheduleReconnect();
      }
    }
  }, delay);
}
function handleServerMessage(msg) {
  if (msg.t === "state") onRoomState(msg.room, msg);
  else if (msg.t === "playbackAck") {
    const rev = Number(msg.rev);
    if (Number.isFinite(rev)) lastAppliedPlaybackRev = Math.max(lastAppliedPlaybackRev, rev);
  }
  else if (msg.t === "chat") { roomMessages.push(msg.msg); roomMessages = roomMessages.slice(-30); renderChat(roomMessages); }
  else if (msg.t === "closed") {
    const wasHost = roomData?.owner === myUid;
    cleanupLocalRoom(); restoreWatchForm();
    if (!wasHost) { setFormStatus("roomStatus", "میزبان اتاق را بست."); navigate("watch"); }
  }
  else if (msg.t === "error") { setFormStatus("roomStatus", msg.message || "خطا"); setText("playerStatus", msg.message || "خطا"); }
}
function onRoomState(room, meta) {
  const incomingRev = Number(meta?.rev ?? room?.playbackRev ?? 0);
  if (Number.isFinite(incomingRev) && incomingRev < lastAppliedPlaybackRev) return;
  if (Number.isFinite(incomingRev)) lastAppliedPlaybackRev = Math.max(lastAppliedPlaybackRev, incomingRev);
  roomData = room;
  renderMembers(room);
  const stateChanged = lastShownState !== room.state;
  if (stateChanged) {
    lastShownState = room.state;
    if (room.state === "playing") showPlayer(); else showRoom();
  }
  if (room.state === "playing") {
    const mine = meta && meta.kind === "playback" && meta.by === myUid;
    // Roster-only updates (join/leave/ready) repeat OUR OWN last published playback
    // anchor; re-applying it would yank an actively-watching member backwards.
    const rosterOnly = meta && meta.kind !== "playback" && myLastPublished &&
      room.isPlaying === myLastPublished.isPlaying &&
      Math.abs((Number(room.currentTime) || 0) - myLastPublished.currentTime) < 1.2;
    if (!mine && !rosterOnly) applyRemoteVideoState(room);
    else if (rosterOnly) remoteState = room; // keep anchor fresh without applying
  }
}
function enterRoomUI(id, name, joined) {
  currentRoomId = id; currentUserName = name; reconnectTries = 0;
  playbackSeq = 0;
  lastAppliedPlaybackRev = Number(joined.room?.playbackRev) || 0;
  roomMessages = joined.messages || [];
  $("roomCodeDisplay").textContent = id;
  $("copyInviteBtn").onclick = async () => {
    try { await navigator.clipboard.writeText(id); setFormStatus("roomStatus", "کد اتاق کپی شد.", true); }
    catch { setFormStatus("roomStatus", `کد اتاق: ${id}`, true); }
  };
  renderChat(roomMessages);
  lastShownState = null;
  onRoomState(joined.room, null);
  navigate("watch");
}
async function leaveRoom() {
  sendWS({ t: "leave" });
  cleanupLocalRoom(); restoreWatchForm(); navigate("watch");
}
async function closeRoom() {
  if (!roomData || roomData.owner !== myUid) return;
  if (!confirm("مطمئنی می‌خواهی اتاق را ببندی؟ همه اعضا به صفحه اصلی برمی‌گردند.")) return;
  sendWS({ t: "close" });
  cleanupLocalRoom(); restoreWatchForm(); navigate("home");
}
async function updateVideoUrl(inputId) {
  if (!roomData) return;
  if (roomData.owner !== myUid) { alert("فقط میزبان می‌تواند لینک ویدیو را تغییر دهد."); return; }
  const parsed = safeUrl($(inputId).value.trim());
  if (!parsed) { alert("یک لینک معتبر با http یا https وارد کن."); return; }
  currentVideoUrl = "";
  sendWS({ t: "setVideo", url: parsed.href });
  setText("playerStatus", "لینک ویدیو تغییر کرد.");
}
function renderChat(messages) {
  const box = $("chatMessages");
  const rows = (messages || []).slice(-30);
  box.innerHTML = rows.map(m => `<div class="chat-message"><b>${escapeHTML(m.name || "مهمان")}</b><span>${escapeHTML(m.text || "")}</span></div>`).join("");
  box.scrollTop = box.scrollHeight;
}
async function sendChatMessage(event) {
  event.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text || !roomData) return;
  if (sendWS({ t: "chat", text: text.slice(0, 300) })) $("chatInput").value = "";
  else setText("playerStatus", "اتصال با CFW برقرار نیست.");
}
async function createRoom() {
  const name = cleanName($("creatorName").value);
  const rawUrl = $("creatorVideoUrl").value.trim();
  const parsed = safeUrl(rawUrl);
  if (!name) { setFormStatus("createStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  if (!rawUrl) { setFormStatus("createStatus", "لینک را وارد کنید."); return; }
  if (!parsed) { setFormStatus("createStatus", "لینک باید با http یا https شروع شود."); return; }
  $("createRoomBtn").disabled = true;
  try {
    let joined = null, id = "";
    for (let tries = 0; tries < 6 && !joined; tries++) {
      id = makeRoomId();
      try { joined = await connectRoom(id, "create", name, parsed.href); }
      catch (e) { if (e.code !== "exists") throw e; }
    }
    if (!joined) throw new Error("ساخت اتاق ناموفق بود. دوباره امتحان کن.");
    enterRoomUI(id, name, joined);
  } catch (error) { setFormStatus("createStatus", error.message || "ساخت اتاق ناموفق بود."); }
  finally { $("createRoomBtn").disabled = false; }
}
async function joinRoom() {
  const name = cleanName($("joinName").value);
  const id = $("joinCode").value.trim().toUpperCase();
  if (!name) { setFormStatus("joinStatus", "لطفاً نام نمایشی را وارد کن."); return; }
  if (!/^[A-Z0-9]{6}$/.test(id)) { setFormStatus("joinStatus", "کد اتاق باید ۶ حرف یا عدد باشد."); return; }
  $("joinRoomBtn").disabled = true;
  try { const joined = await connectRoom(id, "join", name); enterRoomUI(id, name, joined); }
  catch (error) { setFormStatus("joinStatus", error.message || "ورود به اتاق ناموفق بود."); }
  finally { $("joinRoomBtn").disabled = false; }
}
async function toggleReady() {
  const mine = roomData?.members?.[myUid];
  if (!mine) return;
  sendWS({ t: "ready", ready: !mine.ready });
}
function startRoom() {
  if (!roomData || roomData.owner !== myUid) return;
  if (readyCount(roomData.members) < 2) { setFormStatus("roomStatus", "حداقل دو نفر باید آماده باشند."); return; }
  if (!roomData.videoUrl) { setFormStatus("roomStatus", "ابتدا لینک ویدئو را ثبت کن."); return; }
  sendWS({ t: "start" });
}
// Autoplay-blocked gate must survive the async "canplay" event: while the
// video is still blocked the browser keeps delivering data events that used to
// hide the gate, leaving the member with a paused video and no obvious button.
let playGateNeeded = false;
function showPlayGate() {
  // Autoplay was blocked by the browser (very common on mobile / after tab sleep).
  // Give the member ONE obvious click to join playback instead of a tiny hint text.
  playGateNeeded = true;
  $("videoEmpty").classList.remove("hidden");
  $("videoEmpty").innerHTML = `<span class="empty-play">▶</span><strong>برای شروع پخش همگام، اینجا کلیک کن</strong><small>مرورگر پخش خودکار را موقتاً مسدود کرده؛ با همین یک کلیک وصل می‌شوی.</small>`;
}
function scheduleSyncRetry(ms = 500) {
  if (syncRetryTimer) return;
  syncRetryTimer = setTimeout(() => {
    syncRetryTimer = null;
    if (!remoteState || !roomData || roomData.state !== "playing" || !currentVideoUrl) return;
    // The retry must never override a NEWER local user action: a sender does not
    // receive its own playback echo, so its remote anchor stays older than its intent.
    if (myLastPublishedAt > remoteStateAt) return;
    // One-shot CONVERGENCE, not a live room authority: the anchor freezes at the
    // moment it was published (no periodic time broadcasts by design), so
    // re-applying it forever would rewind members every time natural playback
    // drifts past the tolerance — the seek "goes to 52:31 then snaps back to
    // 52:28" oscillation. Retry only while the anchor is fresh.
    if (Date.now() - remoteStateAt > 4000) return;
    syncVideo(remoteState);
  }, ms);
}
function applyRemoteVideoState(data) {
  remoteState = data;
  remoteStateAt = Date.now();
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
  else scheduleSyncRetry(600);
}
// Applies the given room playback state to OUR video. Every effect we trigger here
// is marked in pendingRemote so the resulting media events are recognized as remote
// echoes and are NOT re-published to the room (the old ping-pong bug).
function syncVideo(data) {
  remoteState = data;
  const anchor = Number(data.currentTime) || 0;
  // The anchor is a snapshot taken when the sender published it; while the room
  // keeps playing, the expected position keeps moving. Extrapolate the target
  // by the anchor's age so a delayed apply (slow loading, retry convergence)
  // never rewinds a member who has been watching normally for a few seconds.
  let target = anchor;
  if (data.isPlaying && remoteStateAt) {
    target = anchor + (Date.now() - remoteStateAt) / 1000;
    if (Number.isFinite(video.duration) && video.duration > 0 && target > video.duration - 0.3) {
      target = Math.max(anchor, video.duration - 0.3);
    }
  }
  if (!seekDragging && Math.abs(video.currentTime - target) > 1.2) {
    pendingRemote.seek = target;
    pendingRemote.seekAt = Date.now();
    try { video.currentTime = target; } catch {}
  }
  if (data.isPlaying && video.paused) {
    pendingRemote.playUntil = Date.now() + 3000;
    video.play().catch(() => { pendingRemote.playUntil = 0; showPlayGate(); });
  } else if (!data.isPlaying && !video.paused) {
    pendingRemote.pauseUntil = Date.now() + 3000;
    video.pause();
  }
  scheduleSyncRetry(500);
}
video.addEventListener("loadedmetadata", () => {
  if (!playGateNeeded) $("videoEmpty").classList.add("hidden");
  if (remoteState) syncVideo(remoteState);
});
video.addEventListener("canplay", () => { if (!playGateNeeded) $("videoEmpty").classList.add("hidden"); });
video.addEventListener("error", () => {
  if (!currentVideoUrl) return;
  const isMkv = fileKind(currentVideoUrl) === ".mkv";
  $("videoEmpty").classList.remove("hidden");
  $("videoEmpty").innerHTML = `<span class="empty-play">!</span><strong>${isMkv ? "این فایل MKV توسط مرورگر شما پشتیبانی نمی‌شود." : "ویدئو بارگذاری نشد."}</strong><small>لطفاً از فرمت MP4 یا WebM سازگار استفاده کنید یا لینک را بررسی کن.</small>`;
  setText("playerStatus", "ممکن است لینک مستقیم نباشد یا کدک ویدئو با مرورگر سازگار نباشد.");
});
function publishPlayback(isPlaying) {
  if (!roomData) return;
  const seq = ++playbackSeq;
  if (sendWS({ t: "playback", isPlaying, currentTime: video.currentTime, seq })) {
    myLastPublished = { isPlaying: Boolean(isPlaying), currentTime: video.currentTime };
    myLastPublishedAt = Date.now();
  } else {
    setText("playerStatus", "ارسال وضعیت پخش به اتاق ناموفق بود.");
  }
}
// Publish only USER intents: media events that were merely the echo of a remote
// apply (matched against pendingRemote markers) must stay silent, otherwise a
// buffering-delayed "seeked"/"play"/"pause" re-broadcasts stale local state
// and drags/pauses the whole room (the ping-pong bug).
video.addEventListener("play", () => {
  if (Date.now() < pendingRemote.playUntil) { pendingRemote.playUntil = 0; return; }
  publishPlayback(true);
});
video.addEventListener("pause", () => {
  if (Date.now() < pendingRemote.pauseUntil) { pendingRemote.pauseUntil = 0; return; }
  publishPlayback(false);
});
video.addEventListener("seeked", () => {
  // Ignore intermediate seek events while the user is dragging the seek bar.
  if (seekDragging) return;
  if (pendingRemote.seek !== null && Date.now() - pendingRemote.seekAt < 5000 &&
      Math.abs(video.currentTime - pendingRemote.seek) < 0.7) {
    pendingRemote.seek = null;
    return;
  }
  // Coalesce clustered seeked events (e.g. repeated +/-10s clicks) into the
  // final position. Play/pause intents remain immediate and ordered by server.
  if (seekCommitTimer) clearTimeout(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    seekCommitTimer = null;
    publishPlayback(!video.paused);
  }, 140);
});
// One click on the "join playback" gate starts the video (a real user gesture
// always satisfies the autoplay policy) without re-broadcasting noise.
$("videoEmpty").addEventListener("click", () => {
  if (!currentVideoUrl) return;
  playGateNeeded = false;
  $("videoEmpty").classList.add("hidden");
  video.play().catch(() => {});
});
// Any real user gesture OUTSIDE the player controls (chat, buttons, page body)
// is a chance to recover autoplay-blocked playback: join playback without ever
// fighting the play/pause buttons (those drive their own state).
document.addEventListener("click", (event) => {
  if (event.target.closest && event.target.closest(".custom-video-controls, .video-shell, #videoEmpty")) return;
  if (roomData && roomData.state === "playing" && roomData.isPlaying && video.paused && currentVideoUrl) {
    // Do not fight a fresh local pause with a stale room flag.
    if (myLastPublished && !myLastPublished.isPlaying && myLastPublishedAt > remoteStateAt) return;
    pendingRemote.playUntil = Date.now() + 3000;
    video.play().catch(() => showPlayGate());
  }
});
// Returning to a background/mobile tab: the browser paused our video while hidden;
// re-join playback — but never rewind someone who kept watching fine on their own.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && roomData && roomData.state === "playing" && remoteState && video.paused && myLastPublishedAt <= remoteStateAt) {
    syncVideo(remoteState);
  }
});
// While the user drags the seek bar, remote seeks must not fight the drag.
// Publish only the final position after release, not every intermediate slider step.
function commitSeekBar() {
  seekDragging = false;
  if (seekCommitTimer) clearTimeout(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    seekCommitTimer = null;
    publishPlayback(!video.paused);
  }, 120);
}
$("seekBar").addEventListener("pointerdown", () => { seekDragging = true; });
["pointerup", "pointercancel", "change"].forEach(evName => {
  $("seekBar").addEventListener(evName, commitSeekBar);
});
$("seekBar").addEventListener("input", () => {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const target = (Number($("seekBar").value) / 1000) * video.duration;
  video.currentTime = target;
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
async function initCFW() {
  const params = new URLSearchParams(location.search);
  const inviteRoom = params.get("room");
  if (inviteRoom) {
    navigate("watch");
    $("joinCode").value = inviteRoom.toUpperCase();
    setFormStatus("joinStatus", "نام نمایشی را وارد کن و وارد اتاق شو.", true);
  }
  try {
    if (CFW_URL.includes("YOUR-SUBDOMAIN")) throw new Error("CFW URL not configured");
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(CFW_URL + "/health", { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(t);
    if (!res.ok) throw new Error("HTTP " + res.status);
    cfwReady = true;
    await ensureFirebaseAuth();
    if (!inviteRoom) setFormStatus("createStatus", "اتصال به CFW برقرار شد.", true);
  } catch (error) {
    console.error("CFW initialization error:", error);
    setFormStatus("createStatus", "اتصال به CFW برقرار نشد. اینترنت و تنظیمات CFW را بررسی کن.");
    setFormStatus("joinStatus", "اتصال به CFW برقرار نشد.");
  }
}

window.addEventListener("beforeunload", () => {
  if (!currentRoomId || !myUid || !firebaseIdToken) return;
  const now = Date.now();
  const url = CFW_URL + "/db/rooms/" + encodeURIComponent(currentRoomId) + "/members/" + encodeURIComponent(myUid) + ".json?auth=" + encodeURIComponent(firebaseIdToken);
  fetch(url, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ online: false, ready: false, offlineAt: now }), keepalive: true
  }).catch(() => {});
  if (memberCount(roomData && roomData.members) <= 1) {
    fetch(CFW_URL + "/db/rooms/" + encodeURIComponent(currentRoomId) + ".json?auth=" + encodeURIComponent(firebaseIdToken), {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emptySince: now }), keepalive: true
    }).catch(() => {});
  }
});
loadIMDbLists();
initCFW();
navigate(location.hash.slice(1) || "home");
