// ============================================================
// فهرست‌های IMDb — ۲۵۰ فیلم و ۲۵۰ سریال برتر
// داده از سرویس بیرونی TOP_API خوانده می‌شود (مستقل از سرور اتاق).
// پوسترها از طریق پروکسی تصویر wsrv.nl بارگذاری می‌شوند و در صورت
// خطا، آدرس اصلی MetaHub مستقیم امتحان می‌شود.
// ============================================================

import { CLIENT_CONFIG } from "../config.js";
import { $, escapeHTML } from "../utils/dom.js";

let movieItems = [];
let seriesItems = [];

// ---------- رندر ----------
function ratingLabel(value) {
  return value === null || value === undefined || value === "" ? "—" : Number(value).toFixed(1);
}

function posterMarkup(item, compact = false) {
  const title = escapeHTML(item.title);
  const rank = Number(item.rank) || "—";
  const imdbId = String(item.id || item.imdb_id || "").trim();
  const validId = /^tt\d+$/i.test(imdbId);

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
  if (!items.length) {
    target.innerHTML = `<div class="empty-state">فعلاً اطلاعاتی برای نمایش دریافت نشد.</div>`;
    return;
  }
  target.innerHTML = items.slice(0, 20).map((item) => `
    <article class="movie-card" title="${escapeHTML(item.title)}">
      ${posterMarkup(item)}
      <div class="movie-info">
        <h3>${escapeHTML(item.title)}</h3>
        <p><span>${escapeHTML(item.year || "—")}</span><span class="rating">★ ${ratingLabel(item.rating)}</span></p>
      </div>
    </article>`).join("");
}

function renderRankList(type) {
  const isMovie = type === "movie";
  const items = isMovie ? movieItems : seriesItems;
  const search = $(isMovie ? "movieSearch" : "seriesSearch").value.trim().toLocaleLowerCase();
  const sort = $(isMovie ? "movieSort" : "seriesSort").value;
  const grid = $(isMovie ? "movieRankGrid" : "seriesRankGrid");
  const meta = $(isMovie ? "movieMeta" : "seriesMeta");

  const filtered = items.filter((item) => String(item.title).toLocaleLowerCase().includes(search));
  filtered.sort((a, b) => {
    if (sort === "rating") return (Number(b.rating) || 0) - (Number(a.rating) || 0);
    if (sort === "year") return (Number(b.year) || 0) - (Number(a.year) || 0);
    if (sort === "title") return String(a.title).localeCompare(String(b.title));
    return (Number(a.rank) || 999) - (Number(b.rank) || 999);
  });

  meta.textContent = `${filtered.length} عنوان از ${items.length} عنوان`;
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state">نتیجه‌ای با این نام پیدا نشد.</div>`;
    return;
  }
  grid.innerHTML = filtered.map((item) => `
    <article class="rank-card">
      <div class="rank-number">${Number(item.rank) || "—"}</div>
      ${posterMarkup(item, true)}
      <div class="rank-copy">
        <h3>${escapeHTML(item.title)}</h3>
        <p>${escapeHTML(item.year || "—")} · <span class="rating">★ ${ratingLabel(item.rating)}</span></p>
        <a href="${escapeHTML(item.url || `https://www.imdb.com/title/${item.id}/`)}" target="_blank" rel="noopener noreferrer">مشاهده در IMDb ↗</a>
      </div>
    </article>`).join("");
}

// ---------- دریافت داده ----------
async function loadChart(path) {
  const response = await fetch(`${CLIENT_CONFIG.TOP_API}/${path}`, {
    headers: { Accept: "application/json" },
    cache: "no-cache",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json();
  return {
    items: Array.isArray(result) ? result : (result.data || []),
    updatedAt: result.updatedAt || null,
    stale: Boolean(result.stale),
  };
}

export async function loadIMDbLists() {
  try {
    const [movies, shows] = await Promise.all([loadChart("top250"), loadChart("toptv")]);
    movieItems = movies.items;
    seriesItems = shows.items;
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
    ["homeMovieGrid", "homeSeriesGrid", "movieRankGrid", "seriesRankGrid"].forEach((id) => { $(id).innerHTML = message; });
    $("movieMeta").textContent = "اطلاعات در دسترس نیست";
    $("seriesMeta").textContent = "اطلاعات در دسترس نیست";
  }
}

// ---------- سیم‌کشی جست‌وجو و مرتب‌سازی ----------
export function initIMDb() {
  $("movieSearch").addEventListener("input", () => renderRankList("movie"));
  $("seriesSearch").addEventListener("input", () => renderRankList("series"));
  $("movieSort").addEventListener("change", () => renderRankList("movie"));
  $("seriesSort").addEventListener("change", () => renderRankList("series"));
}
