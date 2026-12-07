import { DurableObject } from "cloudflare:workers";

const FIREBASE_DATABASE = "https://watch-togetherprivate-default-rtdb.europe-west1.firebasedatabase.app";
const FIREBASE_AUTH = "https://identitytoolkit.googleapis.com";
const ALLOWED_ORIGINS = new Set([
  "https://maziyar992.github.io",
  "http://localhost",
  "http://127.0.0.1"
]);

function getCors(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin || "");
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://maziyar992.github.io",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Accept,If-Match,X-Firebase-ETag",
    "Access-Control-Expose-Headers": "ETag",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors }
  });
}

function isAllowedOrigin(origin) {
  return ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");
}

async function proxy(request, targetUrl, cors) {
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("origin");
  headers.delete("cf-connecting-ip");
  headers.delete("cf-ipcountry");
  headers.delete("cf-ray");

  const init = {
    method: request.method,
    headers,
    redirect: "follow"
  };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

  const upstream = await fetch(new Request(targetUrl, init));
  const responseHeaders = new Headers(upstream.headers);
  for (const [key, value] of Object.entries(cors)) responseHeaders.set(key, value);
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("Access-Control-Expose-Headers", "ETag");
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = getCors(origin);

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin)) return json({ error: "Origin not allowed" }, 403, cors);
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      if (origin && !isAllowedOrigin(origin)) return json({ error: "Origin not allowed" }, 403, cors);
      return json({ ok: true, service: "firebase-pass-through-proxy" }, 200, cors);
    }

    if (!isAllowedOrigin(origin)) return json({ error: "Origin not allowed" }, 403, cors);

    const allowedMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
    if (!allowedMethods.has(request.method)) return json({ error: "Method not allowed" }, 405, cors);

    if (url.pathname.startsWith("/auth/")) {
      if (request.method !== "POST") return json({ error: "Auth method not allowed" }, 405, cors);
      const authPath = url.pathname.slice("/auth".length);
      if (authPath !== "/v1/accounts:signUp" && authPath !== "/v1/token") {
        return json({ error: "Auth endpoint not allowed" }, 404, cors);
      }
      const target = new URL(authPath + url.search, FIREBASE_AUTH);
      try {
        return await proxy(request, target, cors);
      } catch (error) {
        return json({ error: String(error && error.message || error) }, 502, cors);
      }
    }

    if (url.pathname.startsWith("/db/")) {
      if (!/^\/db\/rooms(?:\/[A-Za-z0-9_-]+)*\.json$/.test(url.pathname)) {
        return json({ error: "Database path not allowed" }, 404, cors);
      }
      const dbPath = url.pathname.slice("/db".length);
      const target = new URL(dbPath + url.search, FIREBASE_DATABASE);
      try {
        return await proxy(request, target, cors);
      } catch (error) {
        return json({ error: String(error && error.message || error) }, 502, cors);
      }
    }

    return json({ error: "Not found" }, 404, cors);
  }
};

// Retained only because the existing Wrangler configuration may still contain
// the old ROOMS binding/migration. The proxy never calls or stores data here.
export class Room extends DurableObject {}
export class RoomDurableObject extends DurableObject {}
