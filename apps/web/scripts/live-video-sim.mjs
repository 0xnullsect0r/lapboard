#!/usr/bin/env node
/**
 * Live video simulator (docs/spec/live.md, "Live video and audio"): pushes a fragmented MP4 to
 * POST /api/device/live/:id/media the way the phone does (init first, then ~1 s fragments in
 * order, at real-time pace), so the website's live player can be tried without a phone.
 *
 *   node scripts/live-video-sim.mjs --token lbd_… --id Log-YYYYMMDD-HHMMSS
 *        [--url http://localhost:3000] [--quality 720p30] [--size 1280x720] [--fps 30]
 *        [--seconds 120] [--no-audio] [--telemetry] [--file stream.mp4] [--loop]
 *        [--switch-at 20 --switch-quality 480p30 --switch-size 848x480]
 *
 * Default: ffmpeg's testsrc2 + a 440 Hz sine, H.264 (keyframe every second, no B-frames) + AAC,
 * `-movflags frag_keyframe+empty_moov+default_base_moof`. --file pushes an existing fMP4 instead
 * (for example the Kotlin muxer's test output: ./gradlew :core:test -Pfmp4Out=/tmp/k.mp4).
 * --switch-at restarts the encoder at another quality mid-stream (a new epoch and init), like
 * the phone's ladder does. --telemetry also posts empty telemetry batches so the live session
 * exists on its own; otherwise run scripts/live-sim.mjs with the same --id alongside.
 */
import { spawn } from "node:child_process";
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
const ID = flag("id", null);
const SECONDS = Number(flag("seconds", 120));
const FILE = flag("file", null);
if (!TOKEN || !ID) {
  console.error("Need --token <device token> and --id <live id>.");
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- boxes */

const u32 = (b, p) => b.readUInt32BE(p);
const type = (b, p) => b.toString("latin1", p + 4, p + 8);
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "moof", "traf", "mvex"]);

/** Depth-first search for box `t` inside [from, to). Returns its start or -1. */
function find(b, t, from = 0, to = b.length) {
  let p = from;
  while (p + 8 <= to) {
    const size = u32(b, p);
    if (size < 8) return -1;
    const k = type(b, p);
    if (k === t) return p;
    if (CONTAINERS.has(k)) {
      const r = find(b, t, p + 8, p + size);
      if (r >= 0) return r;
    }
    p += size;
  }
  return -1;
}

/** Codec string for MediaSource from an init segment (avcC profile bytes, mp4a object type 2). */
function codecsOf(init) {
  const out = [];
  const avcC = init.indexOf("avcC", 0, "latin1");
  if (avcC > 0) out.push("avc1." + [1, 2, 3].map((i) => init[avcC + 4 + i].toString(16).padStart(2, "0")).join(""));
  if (init.indexOf("mp4a", 0, "latin1") > 0) out.push("mp4a.40.2");
  return out.join(", ");
}

/** The first track's timescale (mdhd) from an init segment. */
function timescaleOf(init) {
  const p = find(init, "mdhd");
  return init[p + 8] === 1 ? u32(init, p + 8 + 4 + 16) : u32(init, p + 8 + 4 + 8);
}

/** The first traf's base media decode time. */
function tfdtOf(frag) {
  const p = find(frag, "tfdt");
  if (p < 0) return 0;
  return frag[p + 8] === 1 ? Number(frag.readBigUInt64BE(p + 12)) : u32(frag, p + 12);
}

/** Splits a growing byte stream into top-level boxes. */
class BoxSplitter {
  buf = Buffer.alloc(0);
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= 8) {
      const size = u32(this.buf, 0);
      if (size < 8) throw new Error("bad box");
      if (this.buf.length < size) break;
      out.push(this.buf.subarray(0, size));
      this.buf = this.buf.subarray(size);
    }
    return out;
  }
}

/* ---------------------------------------------------------------- posting */

let epoch = 0;
async function post(qs, body) {
  const t0 = Date.now();
  const r = await fetch(`${URL_}/api/device/live/${encodeURIComponent(ID)}/media?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream", authorization: `Bearer ${TOKEN}` },
    body,
    signal: AbortSignal.timeout(5000),
  });
  const text = await r.text();
  if (!r.ok) console.warn(`  ${qs.split("&")[0]}: HTTP ${r.status} ${text}`);
  return { ok: r.ok, status: r.status, ms: Date.now() - t0 };
}

/** Feeds one fMP4 stream (a sequence of top-level boxes) to the server as one epoch. */
function epochFeeder(quality) {
  epoch++;
  const myEpoch = epoch;
  let ftyp = null;
  let init = null;
  let moof = null;
  let seq = 0;
  let ts = 90000;
  let lastT = null;
  let initQs = "";
  return async (box) => {
    const k = type(box, 0);
    if (k === "ftyp") ftyp = box;
    else if (k === "moov") {
      init = Buffer.concat([ftyp ?? Buffer.alloc(0), box]);
      ts = timescaleOf(init);
      const codecs = codecsOf(init);
      initQs = `kind=init&epoch=${myEpoch}&codecs=${encodeURIComponent(codecs)}&quality=${encodeURIComponent(codecs.includes("avc1") ? quality : "audio")}`;
      const r = await post(initQs, init);
      console.log(`epoch ${myEpoch}: init ${init.length} B, ${codecs}, ${quality} → ${r.status}`);
    } else if (k === "moof") moof = box;
    else if (k === "mdat" && moof && init) {
      const frag = Buffer.concat([moof, box]);
      const t = tfdtOf(moof);
      const durMs = lastT == null ? 1000 : Math.max(1, Math.round(((t - lastT) / ts) * 1000));
      lastT = t;
      seq++;
      const r = await post(`kind=frag&epoch=${myEpoch}&seq=${seq}&dur=${durMs}`, frag);
      if (r.status === 409) await post(initQs, init); // server restarted: init again
      console.log(`  frag ${seq}: ${(frag.length / 1024).toFixed(0)} KB, ${durMs} ms → ${r.status} in ${r.ms} ms`);
      moof = null;
    }
  };
}

/* ---------------------------------------------------------------- sources */

function ffmpegArgs(size, fps, seconds, audio) {
  return [
    "-hide_banner", "-loglevel", "error", "-re",
    "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${fps}`,
    ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []),
    "-t", String(seconds),
    "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-g", String(fps), "-keyint_min", String(fps), "-sc_threshold", "0", "-bf", "0", "-b:v", "2500k",
    ...(audio ? ["-c:a", "aac", "-ac", "1", "-b:a", "80k"] : []),
    "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1",
  ];
}

async function runFfmpeg(quality, size, fps, seconds, audio) {
  const feed = epochFeeder(quality);
  const ff = spawn("ffmpeg", ffmpegArgs(size, fps, seconds, audio), { stdio: ["ignore", "pipe", "inherit"] });
  const split = new BoxSplitter();
  let chain = Promise.resolve();
  ff.stdout.on("data", (c) => {
    for (const b of split.push(c)) chain = chain.then(() => feed(b)).catch((e) => console.warn("  post failed:", e.message));
  });
  await new Promise((r) => ff.on("close", r));
  await chain;
}

async function runFile(path, quality, loop) {
  const boxes = new BoxSplitter().push(readFileSync(path));
  do {
    const feed = epochFeeder(quality);
    let start = Date.now();
    let pushedMs = 0;
    for (const b of boxes) {
      if (type(b, 0) === "mdat") {
        // real-time pace: wait until this fragment's time has passed
        const wait = start + pushedMs - Date.now();
        if (wait > 0) await sleep(wait);
        pushedMs += 1000;
      }
      await feed(b);
    }
  } while (loop);
}

/* ---------------------------------------------------------------- telemetry keep-alive */

let telSeq = 0;
async function telemetry(ended = false) {
  await fetch(`${URL_}/api/device/live`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ liveId: ID, seq: ++telSeq, startedAt: Date.now(), mode: "raw", trackId: null, trackName: "Video test", points: [], state: { events: [] }, ended }),
  }).catch(() => {});
}

const tel = flag("telemetry", false) ? setInterval(() => telemetry(), 1000) : null;
if (tel) await telemetry();

const audio = !flag("no-audio", false);
if (FILE) await runFile(FILE, String(flag("quality", "720p30")), !!flag("loop", false));
else {
  const switchAt = Number(flag("switch-at", 0));
  const first = switchAt > 0 ? Math.min(switchAt, SECONDS) : SECONDS;
  await runFfmpeg(String(flag("quality", "720p30")), String(flag("size", "1280x720")), Number(flag("fps", 30)), first, audio);
  if (switchAt > 0 && SECONDS > switchAt)
    await runFfmpeg(String(flag("switch-quality", "480p30")), String(flag("switch-size", "848x480")), Number(flag("switch-fps", 30)), SECONDS - switchAt, audio);
}
if (tel) {
  clearInterval(tel);
  await telemetry(true);
}
console.log("done");
