import "server-only";
import { z } from "zod";
import { all, getSettings, now, one, run, tx } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { kindOf, parseName, type FileKind } from "@/lib/names";
import { fileSize, rawPath, removeTree, renderPath, sessionDir } from "@/lib/storage";

/* ---------------------------------------------------------------- uploads */

export const MAX_CHUNK = 64 * 1024 * 1024;
const MAX_FILE: Record<FileKind, number> = {
  csv: 512 * 1024 * 1024,
  video: 64 * 1024 * 1024 * 1024,
  tad: 512 * 1024 * 1024,
  txt: 16 * 1024 * 1024,
};

export const StartBody = z.object({
  name: z.string().trim().min(1).max(200),
  files: z
    .array(z.object({ name: z.string().min(1).max(260), size: z.number().int().nonnegative() }))
    .min(1)
    .max(8),
});

export interface FileRow {
  kind: FileKind | "render";
  name: string;
  size: number;
  received: number;
}

/**
 * Starts (or resumes) an upload. Files already on the server with the same
 * size keep their progress, so an interrupted upload picks up where it left off.
 */
export function startUpload(body: z.infer<typeof StartBody>, source: string) {
  const parsed = parseName(body.name);
  const id = parsed.id;
  const t = now();
  const title = [parsed.track, parsed.lap].filter(Boolean).join(" - ") || body.name;
  const files: FileRow[] = [];
  tx(() => {
    const existing = one<{ id: string }>("SELECT id FROM sessions WHERE id = ?", id);
    if (!existing) {
      run(
        "INSERT INTO sessions (id, title, status, source, created_at, updated_at) VALUES (?, ?, 'uploading', ?, ?, ?)",
        id,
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
      if (row && row.size === f.size) {
        const received = Math.min(onDisk, f.size);
        run("UPDATE files SET received = ?, name = ? WHERE session_id = ? AND kind = ?", received, f.name, id, kind);
        files.push({ kind, name: f.name, size: f.size, received });
      } else {
        run(
          "INSERT INTO files (session_id, kind, name, size, received, created_at) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT(session_id, kind) DO UPDATE SET name = excluded.name, size = excluded.size, received = 0",
          id,
          kind,
          f.name,
          f.size,
          t,
        );
        removeTree(rawPath(id, kind));
        files.push({ kind, name: f.name, size: f.size, received: 0 });
      }
    }
    if (!files.some((f) => f.kind === "csv")) throw new UploadError("A TrackAddict .csv file is required.");
    run("UPDATE sessions SET status = 'uploading', updated_at = ? WHERE id = ? AND status IN ('uploading','failed')", t, id);
  });
  return { session: id, title, files, chunkSize: 8 * 1024 * 1024 };
}

export class UploadError extends Error {}

export function fileRow(id: string, kind: string) {
  return one<FileRow>("SELECT kind, name, size, received FROM files WHERE session_id = ? AND kind = ?", id, kind);
}

export function setReceived(id: string, kind: string, received: number) {
  run("UPDATE files SET received = ? WHERE session_id = ? AND kind = ?", received, id, kind);
}

/** All files in: queue the analysis (which queues the render when there's a video). */
export function completeUpload(id: string): { ok: true } | { ok: false; error: string } {
  const files = all<FileRow>("SELECT kind, name, size, received FROM files WHERE session_id = ? AND kind != 'render'", id);
  if (!files.length) return { ok: false, error: "No such upload." };
  const missing = files.filter((f) => f.received < f.size || fileSize(rawPath(id, f.kind)) < f.size);
  if (missing.length) return { ok: false, error: `Still missing: ${missing.map((f) => f.name).join(", ")}` };
  const hasVideo = files.some((f) => f.kind === "video");
  run(
    "UPDATE sessions SET status = 'analyzing', status_note = '', video_status = CASE WHEN ? THEN 'waiting' ELSE 'none' END, updated_at = ? WHERE id = ?",
    hasVideo ? 1 : 0,
    now(),
    id,
  );
  enqueue("analyze", id);
  return { ok: true };
}

/* ---------------------------------------------------------------- analysis results (from the worker) */

const Pt = z.tuple([z.number(), z.number()]);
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
    .array(z.object({ num: z.number().int(), start_t: z.number(), end_t: z.number().nullable(), time_s: z.number().nullable(), vmax: z.number().nullable() }))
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
});
export type AnalysisT = z.infer<typeof Analysis>;

export function trackIdFor(name: string): number {
  const row = one<{ id: number }>("SELECT id FROM tracks WHERE name = ?", name);
  if (row) return row.id;
  const id = Number(run("INSERT INTO tracks (name, created_at) VALUES (?, ?)", name, now()).lastInsertRowid);
  const s = getSettings();
  if (s.defaultTrackId == null) run("INSERT OR REPLACE INTO settings(key, value) VALUES('defaultTrackId', ?)", JSON.stringify(id));
  return id;
}

/** Stores an analysis and decides what happens to the video next. */
export function storeAnalysis(id: string, a: AnalysisT): { render: "queued" | "held" | "none" } {
  const s = getSettings();
  return tx(() => {
    const trackId = trackIdFor(a.track);
    let layout = one<{ id: number }>("SELECT id FROM layouts WHERE key = ?", a.layout.key);
    if (!layout) {
      const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM layouts WHERE track_id = ?", trackId)!.n;
      layout = {
        id: Number(
          run(
            "INSERT INTO layouts (track_id, key, label, finish, splits, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            trackId,
            a.layout.key,
            n ? `Layout ${n + 1}` : "Main",
            a.layout.finish ? JSON.stringify(a.layout.finish) : null,
            JSON.stringify(a.layout.splits),
            now(),
          ).lastInsertRowid,
        ),
      };
    }
    const timed = a.laps.filter((l) => l.num >= 1 && l.time_s != null);
    const best = timed.length ? Math.min(...timed.map((l) => l.time_s!)) : null;
    const car = one<{ car_id: number | null }>("SELECT car_id FROM sessions WHERE id = ?", id)?.car_id ?? s.defaultCarId;
    run(
      `UPDATE sessions SET track_id = ?, layout_id = ?, car_id = ?, started_at = ?, duration_s = ?, distance_m = ?, vmax = ?, unit = ?,
         best_lap_s = ?, laps_done = ?, extra = ?, meta = ?, status = 'ready', status_note = '', updated_at = ? WHERE id = ?`,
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
      JSON.stringify(a.meta),
      now(),
      id,
    );
    if (a.title) run("UPDATE sessions SET title = ? WHERE id = ?", a.title, id);
    run("DELETE FROM laps WHERE session_id = ?", id);
    run("DELETE FROM sectors WHERE session_id = ?", id);
    for (const l of a.laps) run("INSERT INTO laps (session_id, num, time_s, start_t, end_t, vmax) VALUES (?, ?, ?, ?, ?, ?)", id, l.num, l.time_s, l.start_t, l.end_t, l.vmax);
    for (const x of a.sectors) {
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
    run("INSERT OR REPLACE INTO traces (session_id, data) VALUES (?, ?)", id, JSON.stringify(a.trace));

    const hasVideo = !!one("SELECT 1 FROM files WHERE session_id = ? AND kind = 'video' AND received = size", id);
    if (!hasVideo) {
      run("UPDATE sessions SET video_status = CASE WHEN video_status = 'ready' THEN 'ready' ELSE 'none' END WHERE id = ?", id);
      return { render: "none" as const };
    }
    if (unconfiguredChannels(a.extra.map((e) => e.col)).length) {
      run("UPDATE sessions SET video_status = 'needs_input' WHERE id = ?", id);
      enqueue("render", id, "held");
      return { render: "held" as const };
    }
    if (!s.autoRender) {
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

export function channelConfigs(): Record<string, ChannelConfigT> {
  const out: Record<string, ChannelConfigT> = {};
  for (const r of all<{ col: string; config: string }>("SELECT col, config FROM channels")) out[r.col] = JSON.parse(r.config);
  return out;
}

export function unconfiguredChannels(cols: string[]): string[] {
  const have = channelConfigs();
  return cols.filter((c) => !(c in have));
}

/** Saves display choices, then releases any render that was waiting on them. */
export function saveChannels(configs: Record<string, ChannelConfigT>) {
  tx(() => {
    for (const [col, cfg] of Object.entries(configs)) {
      run("INSERT INTO channels (col, config) VALUES (?, ?) ON CONFLICT(col) DO UPDATE SET config = excluded.config", col, JSON.stringify(cfg));
    }
    const held = all<{ session_id: string; extra: string }>(
      "SELECT j.session_id, s.extra FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE j.kind = 'render' AND j.status = 'held'",
    );
    for (const h of held) {
      const cols = (JSON.parse(h.extra) as { col: string }[]).map((e) => e.col);
      if (!unconfiguredChannels(cols).length) {
        enqueue("render", h.session_id);
        run("UPDATE sessions SET video_status = 'queued' WHERE id = ?", h.session_id);
      }
    }
  });
}

/* ---------------------------------------------------------------- render results */

export function renderDone(id: string) {
  const s = getSettings();
  const size = fileSize(renderPath(id));
  tx(() => {
    run(
      "INSERT INTO files (session_id, kind, name, size, received, created_at) VALUES (?, 'render', 'overlay.mp4', ?, ?, ?) ON CONFLICT(session_id, kind) DO UPDATE SET size = excluded.size, received = excluded.received",
      id,
      size,
      size,
      now(),
    );
    run("UPDATE sessions SET video_status = 'ready', updated_at = ? WHERE id = ?", now(), id);
  });
  if (!s.keepRawVideo) dropRawVideo(id);
}

/** Frees the space of the original phone video; the overlay render stays. */
export function dropRawVideo(id: string) {
  removeTree(rawPath(id, "video"));
  run("UPDATE files SET received = 0 WHERE session_id = ? AND kind = 'video'", id);
}

export function deleteSession(id: string) {
  run("DELETE FROM sessions WHERE id = ?", id);
  removeTree(sessionDir(id));
}
