import { NextResponse, type NextRequest } from "next/server";
import { viaProxy } from "@/lib/forwarded";
import { SESSION_COOKIE, verifySession } from "@/lib/jwt";

/**
 * The gate: every page and API route needs the session JWT, except the
 * logged-out pages (sign in, sign up, verify, setup, forgot/reset, terms,
 * privacy, /app, /test, /delete-account) and /api/auth/* (whose handlers enforce their own rules). Which
 * user it is, and whether the cookie's epoch is still current, is checked in
 * the handlers and pages (requireUser / pageUser), since that needs the
 * database; every query there is scoped to that user (docs/spec/accounts.md).
 *
 * Lapboard adds two token-only API areas whose handlers check a Bearer token
 * themselves: /api/device/* (the phone app) and /api/worker/* (the renderer).
 * The epoch check (signed out by a password change) runs in the handlers and
 * pages, since it needs the database.
 *
 * A live-session share link (docs/spec/live.md) is one way in without a
 * login: GET /live/:id?share=… and its streams /api/live/:id/stream?share=…
 * (telemetry SSE) and /api/live/:id/media?share=… (live video) pass through here, and the page and route check the token against that one
 * live session. Share links (docs/spec/accounts.md, "Sharing") are the other: /s/<token>/… and
 * /api/s/<token>/… pass through (GET only) and resolve the token in the page or route, which
 * serves only what that link covers. "/" is open too: signed out it is the landing page.
 *
 * Every response also gets a per-request nonce CSP.
 */
const OPEN_PREFIXES = ["/api/auth/", "/api/device/", "/api/worker/"];
/**
 * Share links (docs/spec/accounts.md, "Sharing"): /s/<token>/... pages and /api/s/<token>/...
 * resolve the token themselves and serve only what it covers, under its owner's uid.
 * GET only.
 */
const SHARE_PREFIXES = ["/s/", "/api/s/"];
const OPEN_EXACT = new Set([
  "/api/health", "/.well-known/webauthn", "/admin-view", "/manifest.webmanifest", "/icon.svg", "/favicon.svg", "/favicon.ico",
  "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/pow-worker.js",
]);
/**
 * Logged-out pages. The sign-in ones send a signed-in user on to the app; /terms, /privacy, /app
 * and /delete-account are the same for everyone.
 */
const PUBLIC_PAGES = new Set(["/login", "/signup", "/verify", "/setup", "/forgot", "/reset", "/confirm-email", "/terms", "/privacy", "/app", "/test", "/delete-account"]);
/** GETs a view-as session may not make: whole-account data exports. */
const VIEW_AS_BLOCKED = new Set(["/api/export", "/api/account/export"]);
/** A view-as session (lib/view-as.ts) looks and never changes anything: every write except signing out, and the exports, are refused. */
const viewAsRefused = (req: NextRequest) =>
  (req.method !== "GET" && req.method !== "HEAD" && req.nextUrl.pathname !== "/api/auth/logout") || VIEW_AS_BLOCKED.has(req.nextUrl.pathname);
const viewAsRefusal = () =>
  NextResponse.json({ error: "This is a view-as session: it can look, but not change or export anything.", code: "view_as_read_only" }, { status: 403 });
const SHARE_PATHS = [/^\/live\/[^/]+$/, /^\/api\/live\/[^/]+\/(stream|media)$/];

/** A share-link view: checked by the page / stream route itself. */
const shareView = (req: NextRequest) =>
  req.method === "GET" && req.nextUrl.searchParams.has("share") && SHARE_PATHS.some((r) => r.test(req.nextUrl.pathname));

function csp(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // React style={{}} attributes need inline styles; no script can run from them.
    "style-src 'self' 'unsafe-inline'",
    // Map tiles for the track editor: Esri World Imagery and OpenStreetMap only.
    "img-src 'self' data: blob: https://server.arcgisonline.com https://*.tile.openstreetmap.org",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Cookie-authenticated writes must come from this site's own pages. */
function crossSiteWrite(req: NextRequest): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const nonce = btoa(crypto.randomUUID());
  const policy = csp(nonce);

  const pass = () => {
    const headers = new Headers(req.headers);
    headers.set("x-nonce", nonce);
    // The path (never the host) for the page's <link rel="canonical"> (app/layout.tsx).
    headers.set("x-lb-path", pathname);
    headers.set("content-security-policy", policy);
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("content-security-policy", policy);
    return res;
  };
  // Redirects never carry the request's Host. Next 16.5 rejects a relative Location from the proxy
  // ("Invalid URL": a 500 for every signed-out visit to a page), so they go to PUBLIC_URL (the
  // canonical address, like every link); in development without it, to the dev server's own origin.
  // Only with neither (unit tests) is the Location a bare path.
  const pub = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  const base = pub && /^https?:\/\/[^/]+$/.test(pub) ? pub : process.env.NODE_ENV === "development" ? req.nextUrl.origin : null;
  const to = (path: string, status = 307) => {
    if (base) return NextResponse.redirect(new URL(path, base), status);
    const res = NextResponse.redirect(new URL(path, "http://localhost"), status);
    res.headers.set("Location", path);
    return res;
  };
  const isApi = pathname.startsWith("/api/");

  // The unified admin's API: its handlers check the token. Anything that came through a proxy
  // (the public port) is refused here already, as if the area didn't exist.
  if (pathname.startsWith("/internal/")) {
    if (viaProxy(req.headers)) return NextResponse.json({ error: "not found", code: "not_found" }, { status: 404 });
    return pass();
  }
  // Lapboard's own admin pages hand over to the unified admin when it is configured.
  const adminRedirect = process.env.LAPBOARD_ADMIN_REDIRECT?.trim();
  if (adminRedirect && (pathname === "/admin" || pathname.startsWith("/admin/"))) return to(adminRedirect, 302);
  if (OPEN_EXACT.has(pathname)) return pass();
  // The closed-test sign-up (/test, /app): open to everyone, from this site's own pages only.
  if (pathname === "/api/testers") return crossSiteWrite(req) ? NextResponse.json({ error: "cross-site request refused" }, { status: 403 }) : pass();
  if (OPEN_PREFIXES.some((p) => pathname.startsWith(p))) {
    if (pathname.startsWith("/api/auth/") && crossSiteWrite(req)) {
      return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
    }
    if (pathname.startsWith("/api/auth/") && (await verifySession(req.cookies.get(SESSION_COOKIE)?.value))?.va && viewAsRefused(req)) return viewAsRefusal();
    return pass();
  }

  if (PUBLIC_PAGES.has(pathname)) return pass();
  if (SHARE_PREFIXES.some((p) => pathname.startsWith(p))) {
    if (req.method !== "GET" && req.method !== "HEAD") return NextResponse.json({ error: "method not allowed" }, { status: 405 });
    const res = pass();
    res.headers.set("x-robots-tag", "noindex, nofollow");
    return res;
  }
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  // "/" signed out is the landing page (its server component shows the app to a signed-in user).
  if (!session && pathname === "/") return pass();
  if (!session) {
    if (shareView(req)) return pass();
    if (isApi) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    return to(`/login?${new URLSearchParams({ next: pathname + search })}`);
  }
  // Admin areas: the cookie's role claim here, and the role in the database again in each handler.
  if ((pathname === "/admin" || pathname.startsWith("/admin/") || pathname.startsWith("/api/admin/")) && !session.adm) {
    return isApi ? NextResponse.json({ error: "not found" }, { status: 404 }) : to("/");
  }
  if (pathname === "/first-run") return to("/");
  // A view-as session (unified-admin staff, lib/view-as.ts) looks and never changes anything:
  // every write is refused except signing out, and so are the data exports.
  if (session.va && viewAsRefused(req)) return viewAsRefusal();
  if (isApi && crossSiteWrite(req)) return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
  return pass();
}

export const config = {
  // Uploads stream straight to their handler: the proxy would otherwise
  // buffer (and cap) each request body.
  matcher: ["/((?!_next/static|_next/image|api/device/uploads|api/worker/upload).*)"],
};
