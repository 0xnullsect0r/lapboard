#!/usr/bin/env node
/**
 * Live telemetry simulator: posts batches to POST /api/device/live the way the
 * phone does (docs/spec/live.md), once a second, so the live pages can be
 * tried without a car. Use it against a dev server with a scratch DATA_DIR.
 *
 *   node scripts/live-sim.mjs --token lbd_… [--url http://localhost:3000]
 *        [--mode circuit|segment|drag|trail] [--speed 4] [--laps 3] [--hz 10]
 *        [--no-track] [--id Log-YYYYMMDD-HHMMSS] [--csv path/to/TrackAddict.csv]
 *
 * Default: a synthetic 2.1 km loop with three splits; the track (with timing
 * points) is created through the device API first so the map can draw them.
 * --csv replays a TrackAddict CSV instead (Time, Latitude, Longitude,
 * Speed (MPH|KPH), Heading, Lap, Sector columns). --speed runs the clock faster
 * than real time, so a lap takes less waiting.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
};
const URL_ = String(flag("url", "http://localhost:3000")).replace(/\/$/, "");
const TOKEN = flag("token", process.env.LAPBOARD_DEVICE_TOKEN);
const MODE = flag("mode", "circuit");
const SPEED = Number(flag("speed", 1));
const LAPS = Number(flag("laps", 3));
const HZ = Number(flag("hz", 10));
const CSV = flag("csv", null);
if (!TOKEN) {
  console.error("Need --token <device token> (or LAPBOARD_DEVICE_TOKEN).");
  process.exit(2);
}
const pad = (n) => String(n).padStart(2, "0");
const d0 = new Date();
const ID = flag("id", `Log-${d0.getFullYear()}${pad(d0.getMonth() + 1)}${pad(d0.getDate())}-${pad(d0.getHours())}${pad(d0.getMinutes())}${pad(d0.getSeconds())}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, body) {
  const r = await fetch(URL_ + path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${text}`);
  return JSON.parse(text);
}

/* ---------------------------------------------------------------- the course */

const R = 6371000;
const toLL = (x, y, lat0, lon0) => [lat0 + (y / R) * (180 / Math.PI), lon0 + (x / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI)];

/** A synthetic loop: a lumpy oval with a chicane, sampled every metre. Somewhere generic in the Central Valley. */
function syntheticLoop() {
  const lat0 = 39.5412;
  const lon0 = -122.3305;
  const pts = [];
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI;
    const r = 300 + 60 * Math.sin(3 * a) + 25 * Math.cos(5 * a);
    pts.push([r * Math.cos(a) * 1.35, r * Math.sin(a)]);
  }
  // resample to ~1 m spacing with cumulative distance
  const out = [];
  let dist = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (i) dist += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
    out.push({ x, y, d: dist });
  }
  const len = dist + Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]);
  // target speed from curvature: slower in the tight bits
  for (let i = 0; i < out.length; i++) {
    const a = out[(i - 15 + out.length) % out.length];
    const b = out[(i + 15) % out.length];
    const h1 = Math.atan2(out[i].y - a.y, out[i].x - a.x);
    const h2 = Math.atan2(b.y - out[i].y, b.x - out[i].x);
    let dh = Math.abs(h2 - h1);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    out[i].v = Math.max(14, 42 - dh * 140);
  }
  const at = (d) => {
    d = ((d % len) + len) % len;
    let lo = 0;
    let hi = out.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (out[m].d <= d) lo = m;
      else hi = m - 1;
    }
    const p = out[lo];
    const q = out[(lo + 1) % out.length];
    const [lat, lon] = toLL(p.x, p.y, lat0, lon0);
    const heading = ((Math.atan2(q.x - p.x, q.y - p.y) * 180) / Math.PI + 360) % 360;
    return { lat, lon, v: p.v, heading };
  };
  return { len, at };
}

/* ---------------------------------------------------------------- timing (as the phone would) */

function timer() {
  const bestSector = new Map();
  const sectorTimes = new Map();
  let bestLap = null;
  let lastLap = null;
  let bestLapSectors = null;
  const colour = (s, t) => {
    const prev = sectorTimes.get(s) ?? [];
    let c = "none";
    if (prev.length) {
      const sorted = [...prev].sort((a, b) => a - b);
      const med = sorted[sorted.length >> 1];
      c = t < bestSector.get(s) ? "pb" : t <= med * 1.03 ? "green" : "yellow";
    }
    prev.push(t);
    sectorTimes.set(s, prev);
    if (!bestSector.has(s) || t < bestSector.get(s)) bestSector.set(s, t);
    return c;
  };
  return {
    sector(lap, s, t) {
      return { type: "sector", lap, sector: s, timeS: +t.toFixed(3), colour: colour(s, t) };
    },
    lap(lap, t, sectors) {
      const best = bestLap == null || t < bestLap;
      if (best) {
        bestLap = t;
        bestLapSectors = sectors;
      }
      lastLap = t;
      return { type: "lap", lap, timeS: +t.toFixed(3), best };
    },
    get bestLap() {
      return bestLap;
    },
    get lastLap() {
      return lastLap;
    },
    /** Best lap's split time to the end of sector s (cumulative), for deltas. */
    bestTo(s) {
      if (!bestLapSectors) return null;
      return bestLapSectors.slice(0, s).reduce((a, b) => a + b, 0);
    },
  };
}

/* ---------------------------------------------------------------- run */

async function synthetic() {
  const loop = syntheticLoop();
  const nSec = 4;
  const gateD = [0.25, 0.5, 0.75].map((f) => f * loop.len);
  let trackId = null;
  const trackName = `Sim Loop ${ID.slice(-6)}`;
  if (!flag("no-track", false) && (MODE === "circuit" || MODE === "segment")) {
    const g = (d) => {
      const p = loop.at(d);
      return { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), radius: 20, heading: Math.round(p.heading) % 360 };
    };
    const definition = { mode: "circuit", start: null, finish: g(0), splits: gateD.map(g) };
    const t = await api("/api/device/tracks", { name: trackName, definition });
    trackId = t.id;
    console.log(`track ${trackId} "${trackName}" created`);
  }

  const tm = timer();
  const startedAt = Date.now();
  let seq = 0;
  let d = -0.06 * loop.len; // start a little before the line (out lap)
  let lap = 0;
  let sector = 1;
  let lapStart = null;
  let secStart = null;
  let lapSectors = [];
  let simT = startedAt;
  // lap-to-lap variation so colours change
  let pace = 1;
  const events = [];
  let pending = [];
  let roll = 0;
  let ended = false;
  let dragRun = 0;
  let dragT0 = null;
  const dragKeys = [
    ["60ft", 18.288],
    ["330ft", 100.584],
    ["eighth", 201.168],
    ["1000ft", 304.8],
    ["quarter", 402.336],
  ];
  let dragNext = 0;

  console.log(`live id ${ID}: watch ${URL_}/live/${encodeURIComponent(ID)}`);
  for (;;) {
    const dt = 1 / HZ;
    const p = loop.at(d);
    const v = p.v * pace;
    const prevD = d;
    d += v * dt;
    simT += (dt * 1000);
    roll = Math.max(-40, Math.min(40, 0.85 * roll + 0.15 * ((v * v) / 200) * Math.sign(Math.sin(d / 120))));
    pending.push([Math.round(simT), +p.lat.toFixed(7), +p.lon.toFixed(7), +v.toFixed(2), Math.round(p.heading), +roll.toFixed(1)]);

    if (MODE === "circuit" || MODE === "segment") {
      const lapD = (x) => Math.floor(x / loop.len);
      if (lapD(d) > lapD(prevD) || (prevD < 0 && d >= 0)) {
        // crossed the line
        const t = (simT - lapStart) / 1000;
        if (lapStart != null && lap > 0) {
          const st = (simT - secStart) / 1000;
          events.push(tm.sector(lap, nSec, st));
          lapSectors.push(st);
          events.push(tm.lap(lap, t, lapSectors));
        }
        lap += 1;
        sector = 1;
        lapStart = simT;
        secStart = simT;
        lapSectors = [];
        pace = 0.94 + Math.random() * 0.1;
        if (lap > LAPS) ended = true;
      } else if (lap > 0) {
        const pos = d - Math.floor(d / loop.len) * loop.len;
        const prevPos = prevD - Math.floor(prevD / loop.len) * loop.len;
        gateD.forEach((g, i) => {
          if (prevPos < g && pos >= g) {
            const st = (simT - secStart) / 1000;
            events.push(tm.sector(lap, i + 1, st));
            lapSectors.push(st);
            secStart = simT;
            sector = i + 2;
          }
        });
      }
    } else if (MODE === "drag") {
      if (dragT0 == null) {
        dragRun += 1;
        dragT0 = simT;
        dragNext = 0;
        d = 0;
      }
      const run = (simT - dragT0) / 1000;
      const dist = 0.5 * 7.5 * run * run; // a brisk launch
      while (dragNext < dragKeys.length && dist >= dragKeys[dragNext][1]) {
        const [key, m] = dragKeys[dragNext];
        const t = Math.sqrt((2 * m) / 7.5);
        events.push({ type: "drag", run: dragRun, key, timeS: +t.toFixed(3), speedMps: +(7.5 * t).toFixed(2) });
        dragNext++;
      }
      pending.at(-1)[3] = +(7.5 * run).toFixed(2);
      if (dragNext >= dragKeys.length) {
        dragT0 = null;
        if (dragRun >= LAPS) ended = true;
      }
    } else if (MODE === "trail" && simT - startedAt > LAPS * 60_000) ended = true;

    // once a second (of sim time / speed), post a batch
    const due = pending.length >= HZ;
    if (due || ended) {
      const now = Date.now();
      const lapElapsedS = lapStart != null ? (simT - lapStart) / 1000 : null;
      const bestTo = tm.bestTo(sector - 1);
      const sectorDeltaS = bestTo != null && lapElapsedS != null && sector > 1 ? +((lapSectors.reduce((a, b) => a + b, 0) - bestTo)).toFixed(2) : null;
      const predictedS = tm.bestLap != null && sectorDeltaS != null ? +(tm.bestLap + sectorDeltaS).toFixed(2) : tm.bestLap;
      const body = {
        liveId: ID,
        seq: ++seq,
        startedAt,
        mode: MODE,
        trackId,
        trackName: MODE === "drag" ? "Drag strip" : MODE === "trail" ? "Ridge trail" : trackName,
        points: pending.slice(-25),
        state: {
          lap: MODE === "circuit" || MODE === "segment" ? Math.max(lap, 0) : null,
          sector,
          lapElapsedS: lapElapsedS != null ? +lapElapsedS.toFixed(2) : null,
          lastLapS: tm.lastLap,
          bestLapS: tm.bestLap,
          predictedS,
          deltaS: predictedS != null && tm.bestLap != null ? +(predictedS - tm.bestLap).toFixed(2) : null,
          sectorDeltaS,
          ...(MODE === "trail" ? { pitchDeg: +(8 * Math.sin(simT / 9000)).toFixed(1) } : {}),
          events: events.splice(0),
        },
        ended,
      };
      pending = [];
      try {
        await api("/api/device/live", body);
        process.stdout.write(`\rseq ${seq} lap ${lap} sector ${sector} ${body.points.length} fixes   `);
      } catch (e) {
        console.error(`\n${e.message}`);
      }
      if (ended) break;
      await sleep(Math.max(0, 1000 / SPEED - (Date.now() - now)));
    }
  }
  console.log("\nended");
}

async function replay(path) {
  const raw = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  const head = raw[0].split(",").map((s) => s.trim());
  const ix = (n) => head.indexOf(n);
  const [iT, iLat, iLon, iH, iLap, iSec, iGps] = ["Time", "Latitude", "Longitude", "Heading", "Lap", "Sector", "GPS_Update"].map(ix);
  const iMph = ix("Speed (MPH)");
  const iKph = ix("Speed (KPH)");
  const iRoll = head.findIndex((h) => /lean|roll/i.test(h));
  if (iT < 0 || iLat < 0 || iLon < 0) throw new Error("CSV needs Time, Latitude and Longitude columns");
  const rows = raw.slice(1).map((l) => l.split(",").map(Number)).filter((r) => r.length === head.length && (iGps < 0 || r[iGps] === 1));
  const tm = timer();
  const startedAt = Date.now();
  const t0 = rows[0][iT];
  let seq = 0;
  let lap = rows[0][iLap] ?? 0;
  let sec = rows[0][iSec] ?? 1;
  let lapStart = t0;
  let secStart = t0;
  let lapSectors = [];
  let i = 0;
  console.log(`live id ${ID}: watch ${URL_}/live/${encodeURIComponent(ID)} (${rows.length} fixes)`);
  while (i < rows.length) {
    const tEnd = rows[i][iT] + 1;
    const pts = [];
    const events = [];
    for (; i < rows.length && rows[i][iT] < tEnd; i++) {
      const r = rows[i];
      const v = iMph >= 0 ? r[iMph] * 0.44704 : iKph >= 0 ? r[iKph] / 3.6 : 0;
      pts.push([Math.round(startedAt + (r[iT] - t0) * 1000), r[iLat], r[iLon], +v.toFixed(2), iH >= 0 ? r[iH] : null, iRoll >= 0 ? r[iRoll] : null]);
      if (iLap >= 0 && r[iLap] !== lap) {
        const st = r[iT] - secStart;
        events.push(tm.sector(lap, sec, st));
        lapSectors.push(st);
        if (lap > 0) events.push(tm.lap(lap, r[iT] - lapStart, lapSectors));
        lap = r[iLap];
        sec = 1;
        lapStart = secStart = r[iT];
        lapSectors = [];
      } else if (iSec >= 0 && r[iSec] !== sec) {
        const st = r[iT] - secStart;
        if (lap > 0) events.push(tm.sector(lap, sec, st));
        lapSectors.push(st);
        sec = r[iSec];
        secStart = r[iT];
      }
    }
    const ended = i >= rows.length;
    const cur = rows[Math.min(i, rows.length - 1)][iT];
    await api("/api/device/live", {
      liveId: ID,
      seq: ++seq,
      startedAt,
      mode: "circuit",
      trackId: null,
      trackName: String(flag("name", "Replay")),
      points: pts.slice(-25),
      state: { lap, sector: sec, lapElapsedS: +(cur - lapStart).toFixed(2), lastLapS: tm.lastLap, bestLapS: tm.bestLap, predictedS: null, deltaS: null, sectorDeltaS: null, events },
      ended,
    }).catch((e) => console.error(`\n${e.message}`));
    process.stdout.write(`\rseq ${seq} lap ${lap} sector ${sec}   `);
    await sleep(1000 / SPEED);
  }
  console.log("\nended");
}

(CSV ? replay(CSV) : synthetic()).catch((e) => {
  console.error(e);
  process.exit(1);
});
