import "server-only";
import { z } from "zod";
import { all, getSettings, now, one, run, setSettings, tx } from "@/lib/db";
import { enqueue, type JobOpts } from "@/lib/jobs";
import { DragResult, isTimed, ModeEnum, TrailResult, type Mode } from "@/lib/modes";
import { kindOf, parseName, type FileKind } from "@/lib/names";
import { fileSize, rawPath, removeTree, renderPath, sessionDir } from "@/lib/storage";
import { definitionKey } from "@/lib/trackdef";
import { liveUploaded } from "@/lib/live";
import { getTrackFull, proximityTrack } from "@/lib/tracks";
import { serverIdFor, sessionOwner } from "@/lib/ids";
import { clearSamples, recordSample } from "@/lib/upload-status";
import { dropVideo, recomputeForSession, recomputeUsage, type DropReason } from "@/lib/quota";
import { writeTrace } from "@/lib/trace-store";
import { SimBlock, storeSimAnalysis } from "@/lib/sim";

/* ---------------------------------------------------------------- uploads */

export const MAX_CHUNK = 64 * 1024 * 1024;
const MAX_FILE: Record<FileKind, number> = {
  // A 27-minute drive's CSV is about 4.6 MB: 128 MB is half a day of logging.
  csv: 128 * 1024 * 1024,
  video: 64 * 1024 * 1024 * 1024,
  tad: 128 * 1024 * 1024,
  txt: 4 * 1024 * 1024,
  // gzip JSON; 6 hours at 20 Hz with every channel is about 150 MB.
  sim: 256 * 1024 * 1024,
};

export const StartBody = z.object({
  name: z.string().trim().min(1).max(200),
  files: z
    .array(z.object({ name: z.string().min(1).max(260), size: z.number().int().nonnegative() }))
    .min(1)
    .max(8),
  // The track the phone app timed against; null or absent = work it out.
  trackId: z.number().int().positive().nullable().optional(),
  // The recording mode the app used; wins over the CSV's "# Lapboard Mode:" line.
  mode: ModeEnum.optional(),
  // Send every file again from the start even when the sizes match (the Lapboard Sim companion
  // re-uploading a session with more lap video: its .lbsim can change without changing size).
  replace: z.boolean().optional(),
});

export interface FileRow {
  kind: FileKind | "render";
  name: string;
  size: number;
  received: number;
}

/**
 * Starts (or resumes) an upload for user `uid`. Files already on the server
 * with the same size keep their progress, so an interrupted upload picks up
 * where it left off. `session` in the answer is the client id (what the phone
 * and the upload URLs use); `id` is the server id (the website's URLs).
 */
export function startUpload(uid: number, body: z.infer<typeof StartBody>, source: string) {
  const parsed = parseName(body.name);
  const cid = parsed.id;
  const id = serverIdFor(uid, cid);
  const t = now();
  const title = [parsed.track, parsed.lap].filter(Boolean).join(" - ") || body.name;
  const files: FileRow[] = [];
  tx(() => {
    const existing = one<{ user_id: number; kind: string }>("SELECT user_id, kind FROM sessions WHERE id = ?", id);
    if (existing && existing.user_id !== uid) throw new UploadError("That recording name can't be used.");
    // A session never changes kind (docs/spec/sim.md): a .lbsim under a real session's name, or real
    // files under a sim session's name, is refused before any file row or byte is touched.
    const sending = body.files.map((f) => kindOf(f.name));
    if (existing?.kind === "real" && sending.includes("sim")) throw new UploadError("That recording name is already a real session: a sim session can't be uploaded under it.");
    if (existing?.kind === "sim" && sending.some((k) => k === "csv" || k === "tad")) throw new UploadError("That recording name is already a sim session.");
    if (!existing) {
      run(
        "INSERT INTO sessions (id, client_id, user_id, title, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, 'uploading', ?, ?, ?)",
        id,
        cid,
        uid,
        title,
        source.startsWith("device:") ? "phone" : source,
        t,
        t,
      );
    }
    for (const f of body.files) {
      const kind = kindOf(f.name);
      if (!kind) continue;
      if (f.size > MAX_FILE[kind]) throw new UploadError(`${f.name} is too large.`);
      const row = one<FileRow>("SELECT kind, name, size, received FROM files WHERE session_id = ? AND kind = ?", id, kind);
      const onDisk = fileSize(rawPath(id, kind));
      if (row && row.size === f.size && !body.replace) {
        const received = Math.min(onDisk, f.size);
        // A resume counts as contact: the phone is back, its next chunk is on the way.
        // A deliberate re-send of a video the server dropped brings it back.
        run("UPDATE files SET received = ?, name = ?, updated_at = ?, deleted_at = NULL, drop_reason = NULL WHERE session_id = ? AND kind = ?", received, f.name, t, id, kind);
        files.push({ kind, name: f.name, size: f.size, received });
        clearSamples(id, kind);
      } else {
        run(
          "INSERT INTO files (session_id, kind, name, size, received, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?) ON CONFLICT(session_id, kind) DO UPDATE SET name = excluded.name, size = excluded.size, received = 0, updated_at = excluded.updated_at, deleted_at = NULL, drop_reason = NULL",
          id,
          kind,
          f.name,
          f.size,
          t,
          t,
        );
        removeTree(rawPath(id, kind));
        files.push({ kind, name: f.name, size: f.size, received: 0 });
        clearSamples(id, kind);
      }
    }
    const sim = files.some((f) => f.kind === "sim");
    if (!sim && !files.some((f) => f.kind === "csv")) throw new UploadError("A TrackAddict .csv file (or a Lapboard Sim .lbsim file) is required.");
    if (sim && files.some((f) => f.kind === "csv" || f.kind === "tad")) throw new UploadError("A sim session can't be uploaded together with a TrackAddict recording.");
    if (sim) {
      // Sim sessions never belong to a real track (docs/spec/sim.md): no trackId, no mode.
      if (body.trackId != null) throw new UploadError("A sim session can't be assigned to a real track.");
      run("UPDATE sessions SET kind = 'sim', title = CASE WHEN ? THEN title ELSE ? END WHERE id = ?", existing ? 1 : 0, "Sim session", id);
    } else if (existing && one("SELECT 1 FROM sessions WHERE id = ? AND kind = 'sim'", id)) {
      throw new UploadError("That recording name is already a sim session.");
    }
    if (body.trackId != null) {
      if (!one("SELECT 1 FROM tracks WHERE id = ? AND user_id = ?", body.trackId, uid)) throw new UploadError("That track no longer exists.");
      run("UPDATE sessions SET track_id = ?, track_set = 1 WHERE id = ?", body.trackId, id);
    }
    if (body.mode) run("UPDATE sessions SET mode = ?, mode_set = 1 WHERE id = ?", body.mode, id);
    run("UPDATE sessions SET status = 'uploading', updated_at = ? WHERE id = ? AND status IN ('uploading','failed')", t, id);
  });
  return { session: cid, id, title, files, chunkSize: 8 * 1024 * 1024 };
}

export class UploadError extends Error {}

export function fileRow(id: string, kind: string) {
  return one<FileRow>("SELECT kind, name, size, received FROM files WHERE session_id = ? AND kind = ?", id, kind);
}

/** After each chunk: the new byte count, when it came (for stalls) and a speed sample. */
export function setReceived(id: string, kind: string, received: number) {
  run("UPDATE files SET received = ?, updated_at = ? WHERE session_id = ? AND kind = ?", received, now(), id, kind);
  recordSample(id, kind, received);
  recomputeForSession(id);
}

/** All files in: queue the analysis (which queues the render when there's a video). */
export function completeUpload(id: string): { ok: true; videoDropped: boolean } | { ok: false; error: string } {
  const files = all<FileRow & { deleted_at: number | null }>("SELECT kind, name, size, received, deleted_at FROM files WHERE session_id = ? AND kind != 'render'", id);
  if (!files.length) return { ok: false, error: "No such upload." };
  const short = (f: FileRow) => f.received < f.size || fileSize(rawPath(id, f.kind)) < f.size;
  // A video the phone stopped sending (507: storage full) or one the server already let go of
  // doesn't hold the session back: it's marked dropped and the telemetry goes ahead.
  const live = files.filter((f) => f.deleted_at == null);
  const missing = live.filter((f) => f.kind !== "video" && short(f));
  if (missing.length) return { ok: false, error: `Still missing: ${missing.map((f) => f.name).join(", ")}` };
  const partial = live.find((f) => f.kind === "video" && short(f));
  if (partial) dropVideo(id, "partial");
  const hasVideo = live.some((f) => f.kind === "video" && !short(f));
  run(
    "UPDATE sessions SET status = 'analyzing', status_note = '', video_status = CASE WHEN ? THEN 'waiting' ELSE 'none' END, updated_at = ? WHERE id = ?",
    hasVideo ? 1 : 0,
    now(),
    id,
  );
  enqueue("analyze", id);
  clearSamples(id);
  liveUploaded(id);
  return { ok: true, videoDropped: !!partial };
}

/* ---------------------------------------------------------------- analysis results (from the worker) */

const Pt = z.tuple([z.number(), z.number()]);
/** Longest sim session the web accepts, matching the worker's MAX_DURATION (docs/spec/sim.md, "Validation"). */
export const SIM_MAX_DURATION_S = 6 * 3600;
// Zod 4's z.number() already refuses NaN and ±Infinity; these numeric trace columns are checked by hand
// because `trace` is a free-form record.
const TRACE_NUMERIC = ["t", "lat", "lon", "spd", "x", "y", "z"] as const;
const finiteArray = (v: unknown) => Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isFinite(n));

export const Analysis = z.object({
  track: z.string().min(1).max(120),
  title: z.string().max(200).optional(),
  started_at: z.number().nullable(),
  duration_s: z.number(),
  distance_m: z.number(),
  vmax: z.number(),
  unit: z.enum(["MPH", "KM/H"]),
  layout: z.object({ key: z.string().max(2000), finish: Pt.nullable(), splits: z.array(Pt).max(64) }),
  laps: z
    .array(
      z.object({
        num: z.number().int(),
        start_t: z.number(),
        end_t: z.number().nullable(),
        time_s: z.number().nullable(),
        vmax: z.number().nullable(),
        // Sim laps only (docs/spec/sim.md): the sim's cut detection and the driver's star.
        valid: z.boolean().optional(),
        starred: z.boolean().optional(),
      }),
    )
    .max(2000),
  sectors: z
    .array(
      z.object({
        lap: z.number().int(),
        sector: z.number().int(),
        start_t: z.number(),
        end_t: z.number(),
        time_s: z.number(),
        complete: z.boolean(),
      }),
    )
    .max(20000),
  extra: z.array(z.object({ col: z.string().max(120), min: z.number(), max: z.number() })).max(200),
  trace: z.record(z.string(), z.unknown()),
  meta: z.record(z.string(), z.unknown()).default({}),
  // Recording mode from the CSV header (older workers send none: circuit), and its results.
  mode: ModeEnum.optional(),
  drag: DragResult.optional(),
  trail: TrailResult.optional(),
  // A sim session (a .lbsim file); stored by lib/sim.ts storeSimAnalysis.
  sim: SimBlock.optional(),
}).superRefine((a, ctx) => {
  // Sim telemetry is validated as hard as the worker does (lapboard_worker/sim.py): at most 6 h, and
  // every timing number and trace column finite and inside the session.
  if (!a.sim) return;
  const max = SIM_MAX_DURATION_S;
  const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (a.duration_s < 0 || a.duration_s > max) bad(["duration_s"], "sim session longer than 6 h");
  if (a.distance_m < 0) bad(["distance_m"], "negative distance");
  a.laps.forEach((l, i) => {
    if (l.time_s != null && (l.time_s <= 0 || l.time_s > max)) bad(["laps", i, "time_s"], "lap time out of range");
    if (l.start_t < -max || l.start_t > 2 * max || (l.end_t != null && (l.end_t < l.start_t || l.end_t > 2 * max))) bad(["laps", i], "lap outside the session");
  });
  a.sectors.forEach((x, i) => {
    if (x.time_s < 0 || x.time_s > max || x.end_t < x.start_t) bad(["sectors", i], "sector time out of range");
  });
  for (const k of TRACE_NUMERIC) {
    const v = a.trace[k];
    if (v !== undefined && !finiteArray(v)) bad(["trace", k], `trace.${k} must be finite numbers`);
  }
  const t = a.trace.t;
  if (Array.isArray(t) && t.length > 1 && finiteArray(t) && (t[t.length - 1] as number) - (t[0] as number) > max) bad(["trace", "t"], "sim trace longer than 6 h");
});
export type AnalysisT = z.infer<typeof Analysis>;

/** The user's track called `name`, made (and made their default if they have none) when missing. */
export function trackIdFor(uid: number, name: string): number {
  const row = one<{ id: number }>("SELECT id FROM tracks WHERE name = ? AND user_id = ?", name, uid);
  if (row) return row.id;
  const id = Number(run("INSERT INTO tracks (user_id, name, created_at) VALUES (?, ?, ?)", uid, name, now()).lastInsertRowid);
  if (getSettings(uid).defaultTrackId == null) setSettings(uid, { defaultTrackId: id });
  return id;
}

/**
 * Which track an analysis belongs to. A track already on the session (chosen
 * by the owner, the app's trackId, or an earlier analysis) is kept. Otherwise:
 * the existing track TrackAddict's name points at; else a defined track whose
 * finish the driven line passes within 150 m of (which then needs one more
 * analysis with its points); else a new track from the name.
 */
function resolveTrack(uid: number, id: string, a: AnalysisT, opts: JobOpts): { trackId: number | null; requeue: boolean } {
  const cur = one<{ track_id: number | null; track_set: number }>("SELECT track_id, track_set FROM sessions WHERE id = ?", id);
  if (cur?.track_id != null && one("SELECT 1 FROM tracks WHERE id = ? AND user_id = ?", cur.track_id, uid)) return { trackId: cur.track_id, requeue: false };
  if (cur?.track_set) return { trackId: null, requeue: false };
  const named = one<{ id: number }>("SELECT id FROM tracks WHERE name = ? AND user_id = ?", a.track, uid);
  if (named) return { trackId: named.id, requeue: false };
  // Drag and trail recordings aren't timed, so a defined track's points don't apply to them.
  if (!opts.matched && a.mode !== "drag" && a.mode !== "trail") {
    const near = proximityTrack(uid, a.trace);
    if (near) return { trackId: near.id, requeue: a.layout.key !== definitionKey(near.definition) };
  }
  // An untimed drag/trail recording doesn't make a track out of its file name.
  if (a.mode === "drag" || a.mode === "trail") return { trackId: null, requeue: false };
  return { trackId: trackIdFor(uid, a.track), requeue: false };
}

/** The track's layout with these timing points (layouts are per track, so per user). */
function layoutFor(uid: number, trackId: number, a: AnalysisT): number {
  const have = one<{ id: number }>("SELECT id FROM layouts WHERE track_id = ? AND key = ?", trackId, a.layout.key);
  if (have) return have.id;
  // A key from Lapboard's own points: keep the definition with the layout, so
  // maps can draw each point's radius and heading.
  const def = a.layout.key.startsWith("def:") ? getTrackFull(uid, trackId)?.definition : null;
  const own = def && definitionKey(def) === a.layout.key ? def : null;
  const finish = own ? [own.finish.lat, own.finish.lon] : a.layout.finish;
  const splits = own ? own.splits.map((p) => [p.lat, p.lon]) : a.layout.splits;
  const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM layouts WHERE track_id = ?", trackId)!.n;
  const label = own ? `Lapboard v${own.version}` : n ? `Layout ${n + 1}` : "Main";
  return Number(
    run(
      "INSERT INTO layouts (track_id, key, label, finish, splits, definition, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      trackId,
      a.layout.key,
      label,
      finish ? JSON.stringify(finish) : null,
      JSON.stringify(splits),
      own ? JSON.stringify(own) : null,
      now(),
    ).lastInsertRowid,
  );
}

/** Stores an analysis (from the worker) and decides what happens to the video next. The session's owner's tracks and settings apply. */
export function storeAnalysis(id: string, a: AnalysisT, opts: JobOpts = {}): { render: "queued" | "held" | "none"; requeued?: boolean } {
  const uid = sessionOwner(id);
  if (uid == null) throw new UploadError("No such session.");
  if (a.sim) return storeSimAnalysis(uid, id, a, opts);
  const s = getSettings(uid);
  return tx(() => {
    const cur = one<{ mode: string; mode_set: number }>("SELECT mode, mode_set FROM sessions WHERE id = ?", id);
    // A mode the app declared at upload stands; otherwise the CSV header's (via the worker).
    const mode: Mode = cur?.mode_set ? (ModeEnum.safeParse(cur.mode).data ?? "circuit") : (a.mode ?? "circuit");
    // Only circuit and segment sessions have laps (drag runs live in meta.drag).
    const laps = isTimed(mode) ? a.laps : [];
    const sectors = isTimed(mode) ? a.sectors : [];
    const { trackId, requeue } = resolveTrack(uid, id, { ...a, mode }, opts);
    const layout = trackId != null ? { id: layoutFor(uid, trackId, a) } : { id: null };
    const timed = laps.filter((l) => l.num >= 1 && l.time_s != null);
    const meta: Record<string, unknown> = { ...a.meta };
    delete meta.drag;
    delete meta.trail;
    if (a.drag) meta.drag = a.drag;
    if (a.trail) meta.trail = a.trail;
    const best = timed.length ? Math.min(...timed.map((l) => l.time_s!)) : null;
    const defaultCar = s.defaultCarId != null && one("SELECT 1 FROM cars WHERE id = ? AND user_id = ?", s.defaultCarId, uid) ? s.defaultCarId : null;
    const car = one<{ car_id: number | null }>("SELECT car_id FROM sessions WHERE id = ?", id)?.car_id ?? defaultCar;
    run(
      `UPDATE sessions SET track_id = ?, layout_id = ?, car_id = ?, started_at = ?, duration_s = ?, distance_m = ?, vmax = ?, unit = ?,
         best_lap_s = ?, laps_done = ?, extra = ?, meta = ?, mode = ?, status = 'ready', status_note = '', updated_at = ? WHERE id = ?`,
      trackId,
      layout.id,
      car,
      a.started_at,
      a.duration_s,
      a.distance_m,
      a.vmax,
      a.unit,
      best,
      timed.length,
      JSON.stringify(a.extra),
      JSON.stringify(meta),
      mode,
      now(),
      id,
    );
    if (a.title) run("UPDATE sessions SET title = ? WHERE id = ?", a.title, id);
    run("DELETE FROM laps WHERE session_id = ?", id);
    run("DELETE FROM sectors WHERE session_id = ?", id);
    for (const l of laps) run("INSERT INTO laps (session_id, num, time_s, start_t, end_t, vmax) VALUES (?, ?, ?, ?, ?, ?)", id, l.num, l.time_s, l.start_t, l.end_t, l.vmax);
    for (const x of sectors) {
      run(
        "INSERT OR REPLACE INTO sectors (session_id, lap, sector, time_s, start_t, end_t, complete) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        x.lap,
        x.sector,
        x.time_s,
        x.start_t,
        x.end_t,
        x.complete ? 1 : 0,
      );
    }
    writeTrace(id, a.trace);

    if (requeue) {
      // Matched a defined track by position: time it once more with that
      // track's points before anything is rendered. `matched` stops a loop.
      run("UPDATE sessions SET status = 'analyzing', status_note = 'Matched by position; re-timing with its points.' WHERE id = ?", id);
      enqueue("analyze", id, "queued", { ...opts, matched: true }, true);
      return { render: "none" as const, requeued: true };
    }

    const hasVideo = !!one("SELECT 1 FROM files WHERE session_id = ? AND kind = 'video' AND received = size AND size > 0 AND deleted_at IS NULL", id);
    if (!hasVideo) {
      run("UPDATE sessions SET video_status = CASE WHEN video_status = 'ready' THEN 'ready' ELSE 'none' END WHERE id = ?", id);
      return { render: "none" as const };
    }
    if (opts.render === false) {
      // A re-time without re-rendering: the video (and its status) stays as it is.
      return { render: "none" as const };
    }
    if (unconfiguredChannels(uid, a.extra.map((e) => e.col)).length) {
      run("UPDATE sessions SET video_status = 'needs_input' WHERE id = ?", id);
      enqueue("render", id, "held");
      return { render: "held" as const };
    }
    if (!s.autoRender && opts.render !== true) {
      run("UPDATE sessions SET video_status = 'waiting' WHERE id = ?", id);
      return { render: "none" as const };
    }
    run("UPDATE sessions SET video_status = 'queued' WHERE id = ?", id);
    enqueue("render", id);
    return { render: "queued" as const };
  });
}

/* ---------------------------------------------------------------- extra channels (OBD and friends) */

export const WIDGETS = ["number", "bar", "rpm", "gear", "graph", "hide"] as const;
export const ChannelConfig = z.object({
  widget: z.enum(WIDGETS),
  label: z.string().max(14).optional(),
  unit: z.string().max(8).optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  warn: z.number().optional(),
  low_warn: z.number().optional(),
  redline: z.number().optional(),
  window: z.number().min(2).max(120).optional(),
});
export type ChannelConfigT = z.infer<typeof ChannelConfig>;

/**
 * Columns the Lapboard app writes itself (docs/spec/recording-screen.md): known, so they never hold
 * a render waiting for a display choice. Hidden in the video until the owner picks a readout in
 * Settings; the session page still lists them.
 */
export const BUILTIN_CHANNELS: Record<string, ChannelConfigT> = {
  "Roll (deg)": { widget: "hide", label: "LEAN", unit: "deg", decimals: 0 },
  "Pitch (deg)": { widget: "hide", label: "PITCH", unit: "deg", decimals: 0 },
};

/** The user's display choice per extra column (user_channels), over the built-in defaults. */
export function channelConfigs(uid: number): Record<string, ChannelConfigT> {
  const out: Record<string, ChannelConfigT> = { ...BUILTIN_CHANNELS };
  for (const r of all<{ col: string; config: string }>("SELECT col, config FROM user_channels WHERE user_id = ?", uid)) out[r.col] = JSON.parse(r.config);
  return out;
}

export function unconfiguredChannels(uid: number, cols: string[]): string[] {
  const have = channelConfigs(uid);
  return cols.filter((c) => !(c in have));
}

/** Saves the user's display choices, then releases any of their renders that was waiting on them. */
export function saveChannels(uid: number, configs: Record<string, ChannelConfigT>) {
  tx(() => {
    for (const [col, cfg] of Object.entries(configs)) {
      run(
        "INSERT INTO user_channels (user_id, col, config) VALUES (?, ?, ?) ON CONFLICT(user_id, col) DO UPDATE SET config = excluded.config",
        uid,
        col,
        JSON.stringify(cfg),
      );
    }
    const held = all<{ session_id: string; extra: string }>(
      "SELECT j.session_id, s.extra FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE j.kind = 'render' AND j.status = 'held' AND s.user_id = ?",
      uid,
    );
    for (const h of held) {
      const cols = (JSON.parse(h.extra) as { col: string }[]).map((e) => e.col);
      if (!unconfiguredChannels(uid, cols).length) {
        enqueue("render", h.session_id);
        run("UPDATE sessions SET video_status = 'queued' WHERE id = ?", h.session_id);
      }
    }
  });
}

/* ---------------------------------------------------------------- render results */

export function renderDone(id: string) {
  const s = getSettings(sessionOwner(id) ?? 0);
  const size = fileSize(renderPath(id));
  tx(() => {
    run(
      "INSERT INTO files (session_id, kind, name, size, received, created_at, updated_at) VALUES (?, 'render', 'overlay.mp4', ?, ?, ?, ?) ON CONFLICT(session_id, kind) DO UPDATE SET size = excluded.size, received = excluded.received, updated_at = excluded.updated_at, deleted_at = NULL",
      id,
      size,
      size,
      now(),
      now(),
    );
    run("UPDATE sessions SET video_status = 'ready', updated_at = ? WHERE id = ?", now(), id);
  });
  // The render's time starts the 4-day retention clock (lib/quota.ts) and counts toward the quota.
  recomputeForSession(id);
  if (!s.keepRawVideo) dropRawVideo(id, "settings");
}

/** Frees the space of the original phone video; the overlay render stays. */
export function dropRawVideo(id: string, reason: DropReason = "user") {
  if (!one("SELECT 1 AS x FROM files WHERE session_id = ? AND kind = 'video'", id)) return;
  dropVideo(id, reason);
}

/** Deletes one of the user's sessions (laps, files, jobs cascade) and its folder. False when it isn't theirs. */
export function deleteSession(uid: number, id: string): boolean {
  if (Number(run("DELETE FROM sessions WHERE id = ? AND user_id = ?", id, uid).changes) !== 1) return false;
  removeTree(sessionDir(id));
  clearSamples(id);
  recomputeUsage(uid);
  return true;
}
