// ============================================================
// ناوبری SPA — تغییر صفحات با hash (بدون رفرش)
// صفحات: home / watch / movies / series / help
// ============================================================

import { $ } from "../utils/dom.js";

const VALID_ROUTES = ["home", "watch", "movies", "series", "help"];
const pages = [...document.querySelectorAll("[data-page]")];
const navLinks = [...document.querySelectorAll("[data-route]")];

/** رفتن به مسیر داده‌شده + به‌روزرسانی hash بدون رفرش. */
export function navigate(route) {
  if (!VALID_ROUTES.includes(route)) route = "home";
  pages.forEach((page) => page.classList.toggle("active", page.dataset.page === route));
  navLinks.forEach((link) => link.classList.toggle("active", link.dataset.route === route));
  document.querySelector(".main-nav")?.classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (location.hash !== `#${route}`) history.replaceState(null, "", `#${route}`);
}

export function initNavigation() {
  window.addEventListener("hashchange", () => navigate(location.hash.slice(1)));
  $("mobileMenu").addEventListener("click", () =>
    document.querySelector(".main-nav").classList.toggle("open")
  );
  navLinks.forEach((link) => link.addEventListener("click", () => navigate(link.dataset.route)));
}
