#!/usr/bin/env node
/**
 * Fills a fresh local instance with demo data through its own HTTP API, the way the phone and
 * the worker would: an admin account (/setup), a second, unconfirmed account, nine sessions on
 * two tracks (uploaded, then "analysed" by posting the synthetic loop's analysis as the worker),
 * two rendered overlays (a real ffmpeg test clip), a failed render, a car, a paired phone, a
 * short live session and a few share links. Used for the screenshot sets in docs/restyle/.
 *
 *   DATA_DIR=/tmp/lb pnpm start &   (or pnpm dev; WORKER_TOKEN must match)
 *   node scripts/seed-demo.mjs [--url http://127.0.0.1:3999]
 *
 * Env: WORKER_TOKEN (required), SEED_EMAIL, SEED_PASSWORD. Prints what it made as JSON.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loopAnalysis } from "../test/fixtures/loop.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1];
};
const BASE = String(arg("url", "http://127.0.0.1:3999")).replace(/\/$/, "");
const WORKER = process.env.WORKER_TOKEN;
const EMAIL = process.env.SEED_EMAIL ?? "ari@example.com";
const PASSWORD = process.env.SEED_PASSWORD ?? "correct horse battery staple";
if (!WORKER) {
  console.error("WORKER_TOKEN must be set (the server's).");
  process.exit(2);
}

let cookie = "";
async function call(method, p, body, o = {}) {
  const headers = { origin: BASE, ...(o.headers ?? {}) };
  if (o.auth) headers.authorization = `Bearer ${o.auth}`;
  else if (cookie) headers.cookie = cookie;
  let payload = body;
  if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== "string") {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const r = await fetch(BASE + p, { method, headers, body: payload, redirect: "manual" });
  const set = r.headers.getSetCookie?.() ?? [];
  const session = set.find((c) => c.startsWith("lb_session="));
  if (session && !o.auth && !o.keepCookie) cookie = session.split(";")[0];
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}
const worker = (method, p, body) => call(method, p, body, { auth: WORKER });

const pad = (n) => String(n).padStart(2, "0");
const logName = (d) => `Log-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;

/** A short real H.264 clip, standing in for a rendered overlay. */
function testClip() {
  const dir = mkdtempSync(path.join(tmpdir(), "lb-seed-"));
  const out = path.join(dir, "overlay.mp4");
  const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=8", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-movflags", "+faststart", out]);
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
  return new Uint8Array(readFileSync(out));
}

async function uploadSession({ when, track, pace, key, video }) {
  const name = `${logName(when)} ${track}`;
  const csv = `# TrackAddict demo\nTime,Latitude,Longitude,Speed (MPH)\n0,45.1,-123.4,0\n`;
  const files = [{ name: `${name}.csv`, size: csv.length }];
  if (video) files.push({ name: `${name}.mp4`, size: video.length });
  const start = await call("POST", "/api/device/uploads", { name, files });
  await call("PUT", `/api/device/uploads/${encodeURIComponent(start.session)}/csv?offset=0`, csv);
  if (video) await call("PUT", `/api/device/uploads/${encodeURIComponent(start.session)}/video?offset=0`, video);
  await call("POST", `/api/device/uploads/${encodeURIComponent(start.session)}/complete`, {});
  const claimed = await worker("POST", "/api/worker/claim", { worker: "seed", kinds: ["analyze"] });
  if (!claimed.job) throw new Error("no analyze job");
  const analysis = loopAnalysis({ pace, track, key, startedAt: Math.floor(when.getTime() / 1000) });
  await worker("POST", `/api/worker/jobs/${claimed.job.id}/analysis`, analysis);
  return claimed.session.id;
}

async function main() {
  // 1. The first account, on /setup.
  await call("POST", "/api/auth/setup", { email: EMAIL, name: "Ari", password: PASSWORD });

  // 2. Sessions: seven on the test loop over three weeks, two on a second track.
  const day = 86400_000;
  const t0 = Date.UTC(2026, 10, 14, 17, 30, 0);
  const plan = [
    { d: 0, track: "Test Loop", pace: [0.9, 0.93, 0.95, 0.94] },
    { d: 2, track: "Test Loop", pace: [0.93, 0.96, 0.97, 0.95, 0.96] },
    { d: 6, track: "Test Loop", pace: [0.95, 0.98, 0.97] },
    { d: 9, track: "Club Circuit", pace: [0.88, 0.92, 0.94], key: "club" },
    { d: 13, track: "Test Loop", pace: [0.96, 0.99, 1.0, 0.98, 0.97] },
    { d: 16, track: "Club Circuit", pace: [0.93, 0.96, 0.95, 0.97], key: "club" },
    { d: 18, track: "Test Loop", pace: [0.97, 1.01, 0.99, 1.02] },
    { d: 20, track: "Test Loop", pace: [0.98, 1.0, 1.03, 1.01, 0.99] },
    { d: 22, track: "Test Loop", pace: [0.99, 1.02, 1.04, 1.03] },
  ];
  const clip = testClip();
  const sessions = [];
  for (const [i, p] of plan.entries()) {
    // The last three come with a phone video, so they get overlay renders.
    const video = i >= plan.length - 3 ? clip : undefined;
    sessions.push(await uploadSession({ when: new Date(t0 + p.d * day), track: p.track, pace: p.pace, key: p.key ?? "loop", video }));
  }

  // 3. Renders: the first two get a real clip, the third fails.
  for (let i = 0; i < 3; i++) {
    const c = await worker("POST", "/api/worker/claim", { worker: "seed", kinds: ["render"] });
    if (!c.job) break;
    if (i < 2) {
      await worker("PUT", `/api/worker/upload/${c.job.id}?offset=0&final=1`, clip);
      await worker("POST", `/api/worker/jobs/${c.job.id}/done`, {});
    } else {
      await worker("POST", `/api/worker/jobs/${c.job.id}`, { failed: "ffmpeg exited with status 1 (demo failure)" });
    }
  }

  // 4. A car, notes, a phone, a live session, share links.
  await call("POST", "/api/cars", { name: "Miata NB", notes: "Stock suspension, RS4 tyres" });
  const tracks = (await call("GET", "/api/tracks")).tracks ?? [];
  const loop = tracks.find((t) => t.name === "Test Loop");
  const newest = sessions.at(-1);
  await call("PATCH", `/api/sessions/${encodeURIComponent(newest)}`, { notes: "Later braking into turn 3; two tenths found in sector 2." }).catch(() => {});
  const pair = await call("POST", "/api/devices", { name: "Pixel 9" });
  const device = await call("POST", "/api/device/pair", { code: pair.code }, { keepCookie: true });
  const shares = [];
  shares.push(await call("POST", "/api/shares", { kind: "session", target: newest, label: "Best session so far" }));
  if (loop) shares.push(await call("POST", "/api/shares", { kind: "track", target: loop.id, label: "Test Loop times" }));
  shares.push(await call("POST", "/api/shares", { kind: "profile", target: "" }));

  // A live session: the simulator, sped up, one lap, then it ends.
  execFileSync(process.execPath, [path.join(here, "live-sim.mjs"), "--token", device.token, "--url", BASE, "--laps", "1", "--speed", "40", "--hz", "4"], { stdio: "ignore", timeout: 120_000 });

  // 5. A second account (unconfirmed; its confirmation link goes to the server log).
  const keep = cookie;
  cookie = "";
  await call("POST", "/api/auth/signup", { email: "sam@example.com", name: "Sam", password: "another long passphrase" }).catch((e) => console.error(String(e)));
  cookie = keep;

  console.log(JSON.stringify({ email: EMAIL, password: PASSWORD, sessions, tracks: tracks.map((t) => t.id), shares: shares.map((s) => s.path), deviceToken: device.token }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
