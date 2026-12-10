// Screenshots of every page, phone (390) and desktop (1440), for docs/restyle/<set>/.
// Local only (not CI): run against a server seeded with scripts/seed-demo.mjs.
//   B=http://127.0.0.1:3999 OUT=../../docs/restyle/after node e2e/restyle-shots.mjs [--fresh]
// --fresh shoots only the pages of an instance nobody has set up yet (/setup).
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const B = process.env.B ?? "http://127.0.0.1:3999";
const OUT = process.env.OUT;
const EMAIL = process.env.SEED_EMAIL ?? "ari@example.com";
const PASSWORD = process.env.SEED_PASSWORD ?? "correct horse battery staple";
if (!OUT) throw new Error("OUT=<folder> is required");
mkdirSync(OUT, { recursive: true });
const fresh = process.argv.includes("--fresh");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" });
const errors = [];
const sizes = [
  ["phone", { width: 390, height: 844 }],
  ["desktop", { width: 1440, height: 900 }],
];

async function shoot(page, size, name, path, wait = 900) {
  await page.goto(B + path, { waitUntil: "networkidle" }).catch(() => page.goto(B + path, { waitUntil: "load" }));
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${OUT}/${name}-${size}.png`, fullPage: true });
}

for (const [size, viewport] of sizes) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(`${size} ${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${size} ${page.url()}: ${e.message}`));

  if (fresh) {
    await shoot(page, size, "auth-setup", "/setup");
    await ctx.close();
    continue;
  }

  // Signed out.
  const out = [
    ["public-home", "/"],
    ["public-app", "/app"],
    ["public-test", "/test"],
    ["public-privacy", "/privacy"],
    ["public-terms", "/terms"],
    ["public-delete-account", "/delete-account"],
    ["auth-login", "/login"],
    ["auth-signup", "/signup"],
    ["auth-forgot", "/forgot"],
    ["auth-reset", "/reset?token=demo"],
    ["auth-verify", "/verify?token=demo"],
    ["auth-confirm-email", "/confirm-email?token=demo"],
  ];
  for (const [name, path] of out) await shoot(page, size, name, path);

  // Shared links (no sign-in).
  const seed = JSON.parse(process.env.SEED_JSON ?? "{}");
  for (const [i, p] of (seed.shares ?? []).entries()) await shoot(page, size, `share-${i + 1}`, p, 1500);

  // Signed in.
  await page.goto(B + "/login");
  await page.fill("input[name=email]", EMAIL);
  await page.fill("input[name=password]", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const api = async (p) => (await page.request.get(B + p)).json();
  const tracks = (await api("/api/tracks")).tracks ?? [];
  const live = (await api("/api/live")).live ?? [];
  const sessions = seed.sessions ?? [];
  const inside = [
    ["app-board", "/", 1600],
    ["app-live", "/live"],
    ["app-tracks", "/tracks"],
    ["app-sessions", "/sessions"],
    ["app-upload", "/upload"],
    ["app-shares", "/shares"],
    ["app-account", "/account"],
    ["app-settings", "/settings"],
    ["app-tracks-new", "/tracks/new", 1500],
    ["admin-users", "/admin"],
    ["admin-health", "/admin/health"],
    ["admin-audit", "/admin/audit"],
    ["admin-user", "/admin/users/2"],
    ["admin-view-sessions", "/admin/users/1/view"],
    ["admin-view-tracks", "/admin/users/1/view/tracks"],
  ];
  if (tracks[0]) {
    inside.push(["app-track", `/tracks/${tracks[0].id}`, 1800], ["app-track-edit", `/tracks/${tracks[0].id}/edit`, 1800], ["app-track-settings", `/tracks/${tracks[0].id}/settings`]);
    inside.push(["admin-view-track", `/admin/users/1/view/tracks/${tracks[0].id}`, 1500]);
  }
  if (sessions.length) {
    inside.push(["app-session", `/sessions/${encodeURIComponent(sessions.at(-1))}`, 2200], ["app-session-queued", `/sessions/${encodeURIComponent(sessions[3])}`, 1500]);
    inside.push(["admin-view-session", `/admin/users/1/view/sessions/${encodeURIComponent(sessions.at(-1))}`, 1500]);
  }
  const liveId = live[0]?.liveId;
  if (liveId) inside.push(["app-live-session", `/live/${encodeURIComponent(liveId)}`, 2000]);
  for (const [name, path, wait] of inside) await shoot(page, size, name, path, wait);

  // The closed-test form, sent (needs a tester API behind ARI_API_INTERNAL).
  if (process.env.SHOOT_TESTER === "1") {
    await page.goto(B + "/test", { waitUntil: "networkidle" });
    await page.fill("#tester-email", `tester-${size}@example.com`);
    await page.fill("#tester-name", "Pat");
    await page.waitForTimeout(3200); // the form's time check
    await page.click("button[type=submit]");
    await page.waitForSelector("[role=status].form-done", { timeout: 8000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${OUT}/public-test-sent-${size}.png`, fullPage: true });
  }

  // A view-as session from the unified admin (needs LAPBOARD_ADMIN_TOKEN, the server's).
  if (process.env.LAPBOARD_ADMIN_TOKEN) {
    const r = await fetch(B + "/internal/admin/users/1/view-as", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.LAPBOARD_ADMIN_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ actor: { id: 7, email: "staff@aricummings.com" } }),
    });
    const { url } = await r.json();
    const u = new URL(url);
    await page.goto(B + u.pathname + u.search, { waitUntil: "networkidle" });
    await page.click("button[type=submit]");
    await page.waitForURL(B + "/");
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/app-view-as-${size}.png`, fullPage: true });
    await shoot(page, size, "app-view-as-refused", u.pathname + u.search);
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no console errors");
