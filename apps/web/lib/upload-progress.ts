/**
 * Upload progress maths: percentages, speed from recent samples, time left and
 * stalls. Pure (no database, no clock of its own) so the server, the client and
 * the tests share it. The server side lives in lib/upload-status.ts.
 */

/** No chunk for this long and an upload counts as paused (lost signal, Wi-Fi-only setting). */
export const STALL_SEC = 120;
/** Speed is averaged over at most this many recent samples from this window. */
export const SPEED_WINDOW_MS = 120_000;
export const SPEED_SAMPLES = 8;
/**
 * With no chunk for this long (or for twice the usual gap between chunks, on a
 * slow link where an 8 MB chunk takes longer) the speed is unknown, though not yet a stall.
 */
export const SPEED_STALE_MS = 20_000;

/** One reading of a file's `received` byte count at a moment (ms since the epoch). */
export interface Sample {
  t: number;
  bytes: number;
}

/**
 * Bytes per second over the recent samples, or null when it can't be told:
 * fewer than two samples in the window, the newest one too old, or no time between them.
 */
export function speedFrom(samples: readonly Sample[], nowMs: number): number | null {
  const recent = samples.filter((s) => s.t >= nowMs - SPEED_WINDOW_MS && s.t <= nowMs).slice(-SPEED_SAMPLES);
  if (recent.length < 2) return null;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const span = last.t - first.t;
  const gap = span / (recent.length - 1);
  if (nowMs - last.t > Math.max(SPEED_STALE_MS, 2 * gap)) return null;
  const bytes = last.bytes - first.bytes;
  if (span <= 0 || bytes < 0) return null;
  return bytes / (span / 1000);
}

/** Whole per cent, never 100 until every byte is in, never below 0. */
export function pct(received: number, size: number): number {
  if (size <= 0) return 100;
  if (received >= size) return 100;
  return Math.max(0, Math.min(99, Math.floor((received / size) * 100)));
}

/** Seconds left at this speed, or null without one. */
export function etaSec(remaining: number, speed: number | null): number | null {
  if (remaining <= 0) return 0;
  if (!speed || speed <= 0) return null;
  return Math.ceil(remaining / speed);
}

export interface FileInput {
  kind: string;
  name: string;
  size: number;
  received: number;
  /** Unix seconds of the last chunk (or of the upload's start when none came yet). */
  lastAt: number | null;
  samples: readonly Sample[];
}

export interface FileProgress {
  kind: string;
  name: string;
  size: number;
  received: number;
  pct: number;
  done: boolean;
  /** Bytes per second, null when unknown. */
  speed: number | null;
  eta: number | null;
  lastAt: number | null;
  /** Seconds since the last chunk. */
  idle: number | null;
  paused: boolean;
}

export interface UploadProgress {
  id: string;
  title: string;
  size: number;
  received: number;
  pct: number;
  speed: number | null;
  eta: number | null;
  lastAt: number | null;
  idle: number | null;
  /** Something is still missing and nothing has arrived for STALL_SEC. */
  paused: boolean;
  /** Every byte is in; the phone has yet to call complete. */
  done: boolean;
  files: FileProgress[];
}

/** GET /api/uploads. */
export interface UploadsBody {
  /** Server time, unix seconds. */
  now: number;
  /** Settings → auto-render, for the "what happens next" note. */
  autoRender: boolean;
  uploads: UploadProgress[];
}

const KIND_ORDER = ["csv", "sim", "video", "tad", "txt"];

export function fileProgress(f: FileInput, nowSec: number): FileProgress {
  const done = f.size > 0 ? f.received >= f.size : true;
  const idle = f.lastAt == null ? null : Math.max(0, nowSec - f.lastAt);
  const speed = done ? null : speedFrom(f.samples, nowSec * 1000);
  return {
    kind: f.kind,
    name: f.name,
    size: f.size,
    received: Math.min(f.received, f.size),
    pct: pct(f.received, f.size),
    done,
    speed,
    eta: done ? 0 : etaSec(f.size - f.received, speed),
    lastAt: f.lastAt,
    idle,
    paused: !done && idle != null && idle > STALL_SEC,
  };
}

/**
 * A session's upload from its files. Phones send one file at a time, so the
 * session's speed is the sum of whatever is moving and its time left covers
 * every byte still missing.
 */
export function uploadProgress(id: string, title: string, files: FileInput[], nowSec: number): UploadProgress {
  const rows = files
    .map((f) => fileProgress(f, nowSec))
    .sort((a, b) => (KIND_ORDER.indexOf(a.kind) + 1 || 99) - (KIND_ORDER.indexOf(b.kind) + 1 || 99));
  const size = rows.reduce((a, f) => a + f.size, 0);
  const received = rows.reduce((a, f) => a + f.received, 0);
  const speeds = rows.map((f) => f.speed).filter((s): s is number => s != null);
  const speed = speeds.length ? speeds.reduce((a, b) => a + b, 0) : null;
  const lasts = rows.map((f) => f.lastAt).filter((t): t is number => t != null);
  const lastAt = lasts.length ? Math.max(...lasts) : null;
  const idle = lastAt == null ? null : Math.max(0, nowSec - lastAt);
  const done = rows.every((f) => f.done);
  return {
    id,
    title,
    size,
    received,
    pct: pct(received, size),
    speed,
    eta: done ? 0 : etaSec(size - received, speed),
    lastAt,
    idle,
    paused: !done && idle != null && idle > STALL_SEC,
    done,
    files: rows,
  };
}

/* ---------------------------------------------------------------- words */

const UNITS = ["B", "KB", "MB", "GB", "TB"];
const unitOf = (n: number) => {
  let i = 0;
  while (n >= 1024 && i < UNITS.length - 1) {
    n /= 1024;
    i++;
  }
  return i;
};
const inUnit = (n: number, i: number) => {
  const x = n / 1024 ** i;
  return i === 0 ? String(Math.round(x)) : x.toFixed(x < 10 ? 1 : 0);
};

/** "1.6 of 3.8 GB"; "12 MB of 3.8 GB" when the two need different units. */
export function fmtBytesOf(done: number, total: number): string {
  const ti = unitOf(total);
  const di = unitOf(done);
  if (di === ti || done === 0) return `${inUnit(done, ti)} of ${inUnit(total, ti)} ${UNITS[ti]}`;
  return `${inUnit(done, di)} ${UNITS[di]} of ${inUnit(total, ti)} ${UNITS[ti]}`;
}

export const fmtSpeed = (bps: number) => {
  const i = unitOf(bps);
  return `${inUnit(bps, i)} ${UNITS[i]}/s`;
};

/** "40 s left", "9 min left", "1 h 20 min left". */
export function fmtEta(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s left`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min left`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min left` : `${h} h left`;
}

/** "just now", "45 s ago", "14 min ago", "3 h ago", "2 days ago". */
export function fmtAgo(sec: number): string {
  if (sec < 5) return "just now";
  if (sec < 60) return `${Math.round(sec)} s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`;
  const d = Math.floor(sec / 86400);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/**
 * The one-line summary used in the sessions list and on each file row:
 * "Uploading · 43% · 1.6 of 3.8 GB · 2.4 MB/s · 9 min left",
 * "Paused · last data 14 min ago · 43% · 1.6 of 3.8 GB".
 */
export function progressLine(p: { pct: number; received: number; size: number; speed: number | null; eta: number | null; idle: number | null; paused: boolean; done: boolean }, lead = "Uploading"): string {
  const bytes = fmtBytesOf(p.received, p.size);
  if (p.done) return `All ${inUnit(p.size, unitOf(p.size))} ${UNITS[unitOf(p.size)]} in · finishing`;
  if (p.paused) return `Paused · last data ${fmtAgo(p.idle ?? 0)} · ${p.pct}% · ${bytes}`;
  const parts = [lead, `${p.pct}%`, bytes];
  if (p.speed != null) parts.push(fmtSpeed(p.speed));
  if (p.eta != null && p.speed != null) parts.push(fmtEta(p.eta));
  else if (p.idle != null && p.idle >= 30) parts.push(`last data ${fmtAgo(p.idle)}`);
  return parts.filter(Boolean).join(" · ");
}
