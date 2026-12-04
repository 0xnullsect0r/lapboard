import "server-only";
import { statfsSync } from "node:fs";
import { all, dataDir, now, one, run } from "@/lib/db";
import { queueMail, type Mail } from "@/lib/mail";
import { kindOf } from "@/lib/names";
import { rawPath, removeTree } from "@/lib/storage";

/**
 * Storage, quota and retention (docs/spec/accounts.md, "Storage, quota and retention").
 *
 * A user's bytes = raw files received (CSV, video, …, not counting ones the server
 * dropped) + overlay renders + exports. Exports are streamed, never stored, so they
 * count 0 today. The sum is cached in users.storage_used and recomputed after an
 * upload chunk, a finished render, a dropped video and a deleted session.
 */

export const GB = 1024 ** 3;
export const DEFAULT_QUOTA = 50 * GB;
/** Video is refused while the data disk would have less than this left after it. */
export const DISK_RESERVE = 10 * GB;
/** Admin health turns red below this much free space. */
export const DISK_RED = 20 * GB;
export const DAY = 86400;
/** Raw video is deleted this long after its overlay render is ready… */
export const RAW_AFTER_RENDER = 4 * DAY;
/** …or this long after it arrived when there's no successful render. */
export const RAW_NO_RENDER = 14 * DAY;
/** From here on the session page warns that the unrendered original is going. */
export const RAW_WARN = 10 * DAY;
export const WARN_FRACTION = 0.9;

export type DropReason = "retention" | "user" | "settings" | "quota" | "disk" | "partial";
/** Drops the phone must treat as final (never re-send the video): the server deleted a complete original. */
export const REMOVED_REASONS: ReadonlySet<string> = new Set(["retention", "user", "settings"]);

export interface Usage {
  video: number;
  render: number;
  telemetry: number;
  exports: number;
  total: number;
}

/** Bytes per kind for user `uid`, straight from the files table. */
export function computeUsage(uid: number): Usage {
  const rows = all<{ kind: string; n: number | null }>(
    `SELECT f.kind, SUM(CASE WHEN f.kind = 'render' THEN f.size ELSE f.received END) AS n
     FROM files f JOIN sessions s ON s.id = f.session_id WHERE s.user_id = ? AND f.deleted_at IS NULL GROUP BY f.kind`,
    uid,
  );
  const u: Usage = { video: 0, render: 0, telemetry: 0, exports: 0, total: 0 };
  for (const r of rows) {
    const n = Number(r.n ?? 0);
    if (r.kind === "video") u.video += n;
    else if (r.kind === "render") u.render += n;
    else u.telemetry += n;
  }
  u.total = u.video + u.render + u.telemetry + u.exports;
  return u;
}

export const quotaOf = (uid: number) => one<{ q: number }>("SELECT quota_bytes AS q FROM users WHERE id = ?", uid)?.q ?? DEFAULT_QUOTA;

/** Cached bytes used (recomputed when the cache is empty). */
export function usedBytes(uid: number): number {
  const r = one<{ used: number | null }>("SELECT storage_used AS used FROM users WHERE id = ?", uid);
  if (!r) return 0;
  return r.used ?? recomputeUsage(uid);
}

/**
 * Recomputes and caches the user's bytes. Crossing 90 % of the quota (upwards)
 * queues one mail; falling back under 90 % re-arms it.
 */
export function recomputeUsage(uid: number): number {
  const total = computeUsage(uid).total;
  const u = one<{ email: string; quota_bytes: number; storage_warned_at: number | null }>("SELECT email, quota_bytes, storage_warned_at FROM users WHERE id = ?", uid);
  if (!u) return total;
  run("UPDATE users SET storage_used = ? WHERE id = ?", total, uid);
  const over = u.quota_bytes > 0 && total >= u.quota_bytes * WARN_FRACTION;
  if (over && u.storage_warned_at == null) {
    // The UPDATE's condition is the claim: two chunks at once send one mail.
    if (Number(run("UPDATE users SET storage_warned_at = ? WHERE id = ? AND storage_warned_at IS NULL", now(), uid).changes) === 1) {
      queueMail(storageMail(u.email, total, u.quota_bytes));
    }
  } else if (!over && u.storage_warned_at != null) {
    run("UPDATE users SET storage_warned_at = NULL WHERE id = ?", uid);
  }
  return total;
}

export function recomputeForSession(sid: string) {
  const o = one<{ user_id: number }>("SELECT user_id FROM sessions WHERE id = ?", sid);
  if (o) recomputeUsage(o.user_id);
}

/** "50 GB" (binary GB, whole when it is whole). */
export function fmtGB(n: number): string {
  const g = n / GB;
  return `${Number.isInteger(g) ? g : g.toFixed(1)} GB`;
}

export function storageMail(to: string, used: number, quota: number): Mail {
  const pct = Math.round((used / quota) * 100);
  return {
    to,
    subject: `Your Lapboard storage is ${pct}% full`,
    text: `You're using ${fmtGB(used)} of your ${fmtGB(quota)} on Lapboard (${pct}%).\n\nOriginal phone videos are removed automatically 4 days after their overlay video is ready, which frees space by itself. To make room now, delete old sessions or their original videos on the website.\n\nOnce it's full, new videos aren't uploaded (your phone keeps them); telemetry still is, up to 1 GB past the limit.`,
  };
}

/* ---------------------------------------------------------------- disk */

type DiskProbe = () => { total: number; free: number };
declare global {
  var __lapDiskProbe: DiskProbe | null | undefined;
}

/** For tests: pretend the data disk has this much space (null = the real disk). */
export function setDiskProbe(p: DiskProbe | null) {
  globalThis.__lapDiskProbe = p;
}

/** Total and free (available to us) bytes on the data volume. */
export function disk(): { total: number; free: number } {
  if (globalThis.__lapDiskProbe) return globalThis.__lapDiskProbe();
  try {
    const s = statfsSync(dataDir());
    return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
  } catch {
    return { total: 0, free: Number.MAX_SAFE_INTEGER };
  }
}

/* ---------------------------------------------------------------- upload checks */

export interface Refusal {
  status: 507 | 429;
  body: { error: string; code: "quota" | "disk" | "uploads"; quota?: { usedBytes: number; quotaBytes: number } };
}

/**
 * Telemetry (CSV, .tad, .txt) may go this far past the quota before it too is refused:
 * the phone contract keeps telemetry flowing when video can't, but not without end.
 */
export const TELEMETRY_GRACE = GB;
/** Uploads a user may have open (started, not finished, touched in the last day) at once. */
export const MAX_OPEN_UPLOADS = 5;
/** An unfinished upload stops holding (reserving) its declared bytes after this long without a chunk. */
export const RESERVE_TTL = DAY;

export const quotaMessage = (quota: number) =>
  `Your ${fmtGB(quota)} of storage is full. Delete old sessions or videos on the website to make room; your phone keeps this video.`;
export const telemetryQuotaMessage = (quota: number) =>
  `Your ${fmtGB(quota)} of storage is full, and so is the extra room kept for telemetry. Delete old sessions or videos on the website to make room; your phone keeps this recording.`;
export const DISK_MESSAGE = "The server is short of space right now, so this upload can't be stored. Your phone keeps it; try again later.";
export const openUploadsMessage = (n: number) =>
  `You have ${n} uploads still in progress. Let them finish (or delete the stuck ones on the website) before starting another.`;

const diskRefusal = (): Refusal => ({ status: 507, body: { error: DISK_MESSAGE, code: "disk" } });
function quotaRefusal(used: number, quota: number, telemetry = false): Refusal {
  return { status: 507, body: { error: telemetry ? telemetryQuotaMessage(quota) : quotaMessage(quota), code: "quota", quota: { usedBytes: used, quotaBytes: quota } } };
}

const isVideo = (kind: string | null) => kind === "video";

/**
 * Bytes the user's unfinished uploads have declared but not sent yet (a reservation), so
 * parallel uploads can't each see the same free room. Uploads quiet for RESERVE_TTL stop
 * counting. `exceptSid` leaves one session out (the one being started or resumed).
 */
export function reservedBytes(uid: number, exceptSid = "", t = now()): number {
  const r = one<{ n: number | null }>(
    `SELECT SUM(f.size - f.received) AS n FROM files f JOIN sessions s ON s.id = f.session_id
     WHERE s.user_id = ? AND s.id != ? AND s.status = 'uploading' AND f.kind != 'render' AND f.deleted_at IS NULL
       AND f.received < f.size AND COALESCE(f.updated_at, f.created_at) >= ?`,
    uid,
    exceptSid,
    t - RESERVE_TTL,
  );
  return Number(r?.n ?? 0);
}

/** The user's other open uploads (sessions still uploading with a file short, touched in the last RESERVE_TTL). */
export function openUploads(uid: number, exceptSid = "", t = now()): number {
  return (
    one<{ n: number }>(
      `SELECT COUNT(DISTINCT s.id) AS n FROM sessions s JOIN files f ON f.session_id = s.id
       WHERE s.user_id = ? AND s.id != ? AND s.status = 'uploading' AND f.kind != 'render' AND f.deleted_at IS NULL
         AND f.received < f.size AND COALESCE(f.updated_at, f.created_at) >= ?`,
      uid,
      exceptSid,
      t - RESERVE_TTL,
    )?.n ?? 0
  );
}

/**
 * Upload start. Every file kind counts against the quota and the disk reserve:
 * - more than MAX_OPEN_UPLOADS open uploads: 429 (a resume of an open one is fine);
 * - video that doesn't fit the remaining quota: 507 quota (the same body without the
 *   video then goes ahead);
 * - telemetry only once the quota is exceeded by more than TELEMETRY_GRACE: 507 quota;
 * - anything that would leave the disk with less than DISK_RESERVE: 507 disk.
 * The remaining quota is net of other open uploads' declared bytes (reservedBytes).
 * `sid` is the session's server id: its own bytes already received don't count twice.
 */
export function checkUploadStart(uid: number, sid: string, files: { name: string; size: number }[], t = now()): Refusal | null {
  const exists = !!one("SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ?", sid, uid);
  const open = openUploads(uid, sid, t);
  if (!exists && open >= MAX_OPEN_UPLOADS) return { status: 429, body: { error: openUploadsMessage(open), code: "uploads" } };
  let video = 0;
  let telemetry = 0;
  let fresh = 0;
  for (const f of files) {
    const kind = kindOf(f.name);
    if (!kind || f.size <= 0) continue;
    const have = one<{ size: number; received: number }>("SELECT size, received FROM files WHERE session_id = ? AND kind = ? AND deleted_at IS NULL", sid, kind);
    // Bytes this file adds beyond what is already counted as used.
    const add = f.size - (have ? have.received : 0);
    if (isVideo(kind)) video += add;
    else telemetry += add;
    fresh += f.size - (have && have.size === f.size ? have.received : 0);
  }
  if (video + telemetry <= 0 && fresh <= 0) return null;
  const quota = quotaOf(uid);
  const used = usedBytes(uid);
  const held = used + reservedBytes(uid, sid, t);
  if (telemetry > 0 && held + telemetry > quota + TELEMETRY_GRACE) return quotaRefusal(used, quota, true);
  if (video > 0 && held + telemetry + video > quota) return quotaRefusal(used, quota);
  if (disk().free < fresh + DISK_RESERVE) return diskRefusal();
  return null;
}

/** A chunk of up to `room` bytes of a `kind` file: the same rules, now for this chunk. */
export function checkChunk(uid: number, kind: string, room: number): Refusal | null {
  if (room <= 0) return null;
  const quota = quotaOf(uid);
  const used = usedBytes(uid);
  const limit = isVideo(kind) ? quota : quota + TELEMETRY_GRACE;
  if (used + room > limit) return quotaRefusal(used, quota, !isVideo(kind));
  if (disk().free < room + DISK_RESERVE) return diskRefusal();
  return null;
}

/* ---------------------------------------------------------------- dropping raw video */

/** Deletes a session's raw video from disk and marks its row (kept, so the phone and the page know). */
export function dropVideo(sid: string, reason: DropReason, t = now()) {
  removeTree(rawPath(sid, "video"));
  run("UPDATE files SET received = 0, deleted_at = ?, drop_reason = ? WHERE session_id = ? AND kind = 'video'", t, reason, sid);
  recomputeForSession(sid);
}

/* ---------------------------------------------------------------- retention */

interface Candidate {
  session_id: string;
  user_id: number;
  video_at: number;
  render_at: number | null;
  busy: number;
}

function candidates(): Candidate[] {
  return all<Candidate>(
    `SELECT v.session_id, s.user_id, COALESCE(v.updated_at, v.created_at) AS video_at,
       (SELECT COALESCE(r.updated_at, r.created_at) FROM files r WHERE r.session_id = v.session_id AND r.kind = 'render' AND r.size > 0 AND r.deleted_at IS NULL) AS render_at,
       EXISTS (SELECT 1 FROM jobs j WHERE j.session_id = v.session_id AND j.kind = 'render' AND j.status IN ('queued','running')) AS busy
     FROM files v JOIN sessions s ON s.id = v.session_id
     WHERE v.kind = 'video' AND v.deleted_at IS NULL AND v.received > 0`,
  );
}

/** When the raw video goes: 4 days after the render, else 14 days after it arrived. */
export const dueAt = (c: { video_at: number; render_at: number | null }) => (c.render_at != null ? c.render_at + RAW_AFTER_RENDER : c.video_at + RAW_NO_RENDER);

/**
 * The retention job: deletes every raw video past its time. A video whose render
 * is queued or running waits for it. Returns the session ids it dropped.
 */
export function runRetention(t = now()): string[] {
  const out: string[] = [];
  for (const c of candidates()) {
    if (c.busy || t < dueAt(c)) continue;
    removeTree(rawPath(c.session_id, "video"));
    run("UPDATE files SET received = 0, deleted_at = ?, drop_reason = 'retention' WHERE session_id = ? AND kind = 'video'", t, c.session_id);
    out.push(c.session_id);
  }
  for (const uid of new Set(out.map((sid) => candidatesOwner(sid)))) if (uid != null) recomputeUsage(uid);
  if (out.length) console.log(`[retention] removed ${out.length} original video(s)`);
  return out;
}
const candidatesOwner = (sid: string) => one<{ user_id: number }>("SELECT user_id FROM sessions WHERE id = ?", sid)?.user_id ?? null;

declare global {
  var __lapRetention: NodeJS.Timeout | undefined;
}

/** Starts the hourly retention run in the web process (idempotent, off under tests). */
export function startRetention() {
  if (globalThis.__lapRetention || process.env.VITEST) return;
  const tick = () => {
    try {
      runRetention();
    } catch (e) {
      console.error("[retention]", e);
    }
  };
  globalThis.__lapRetention = setInterval(tick, 3600_000);
  globalThis.__lapRetention.unref?.();
  setTimeout(tick, 30_000).unref?.();
}

/* ---------------------------------------------------------------- what the session page says */

export interface RawVideoState {
  /** The original is gone (any reason). */
  removed: boolean;
  reason: string | null;
  /** Sentence for the session page, or null when there's nothing to say. */
  note: string | null;
  tone: "muted" | "warn";
  /** Why re-rendering isn't possible, when it isn't. */
  noRender: string | null;
  /** When retention will delete it (unix s), when it's still there. */
  dueAt: number | null;
}

export function rawVideoState(uid: number, sid: string, t = now(), fmt: (e: number) => string = (e) => new Date(e * 1000).toDateString()): RawVideoState | null {
  const v = one<{ size: number; received: number; created_at: number; updated_at: number | null; deleted_at: number | null; drop_reason: string | null }>(
    `SELECT f.size, f.received, f.created_at, f.updated_at, f.deleted_at, f.drop_reason FROM files f JOIN sessions s ON s.id = f.session_id
     WHERE f.session_id = ? AND s.user_id = ? AND f.kind = 'video'`,
    sid,
    uid,
  );
  if (!v) return null;
  const r = one<{ at: number }>("SELECT COALESCE(updated_at, created_at) AS at FROM files WHERE session_id = ? AND kind = 'render' AND size > 0 AND deleted_at IS NULL", sid);
  const reupload = "Re-rendering needs the original: upload it again from the phone app.";
  if (v.deleted_at != null) {
    const reason = v.drop_reason;
    let note: string;
    if (reason === "retention" && r) note = "Original video removed after 4 days; the overlay video is kept. Your phone still has the original.";
    else if (reason === "retention") note = "Original video removed after 14 days without a successful render. Your phone still has the original; upload it again from the app to render it.";
    else if (reason === "quota") note = "Video not uploaded: your storage is full. The phone still has it.";
    else if (reason === "disk") note = "Video not uploaded: the server was short of space. The phone still has it.";
    else if (reason === "partial") note = "The video upload didn't finish, so only the telemetry was processed. The phone still has the video.";
    else note = "Original video removed; the overlay video is kept.";
    return { removed: true, reason, note, tone: "muted", noRender: reupload, dueAt: null };
  }
  if (v.received < v.size) return { removed: false, reason: null, note: null, tone: "muted", noRender: null, dueAt: null };
  const due = dueAt({ video_at: v.updated_at ?? v.created_at, render_at: r?.at ?? null });
  if (r) {
    return {
      removed: false,
      reason: null,
      note: `The original video is kept until ${fmt(due)} (4 days after the overlay was ready), then removed; the overlay video stays. Re-rendering is only possible until then, or by re-uploading from the phone.`,
      tone: "muted",
      noRender: null,
      dueAt: due,
    };
  }
  if (t >= (v.updated_at ?? v.created_at) + RAW_WARN) {
    return {
      removed: false,
      reason: null,
      note: `This original video hasn't rendered and will be removed on ${fmt(due)} (14 days after upload). Render it before then; your phone keeps its copy.`,
      tone: "warn",
      noRender: null,
      dueAt: due,
    };
  }
  return { removed: false, reason: null, note: null, tone: "muted", noRender: null, dueAt: due };
}
