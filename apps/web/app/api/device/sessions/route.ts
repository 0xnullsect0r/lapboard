import { NextResponse } from "next/server";
import { all } from "@/lib/db";
import { searchSessions } from "@/lib/data";
import { theoreticalOf } from "@/lib/sectors";
import { mpsOf } from "@/lib/session-view";
import { requireDevice } from "@/lib/tokens";
import { REMOVED_REASONS } from "@/lib/quota";

export const runtime = "nodejs";

/**
 * The server's sessions for the app's Sessions tab: what it already has (so phone recordings show
 * as uploaded / rendered) plus the list fields the website's Sessions page shows. Optional query,
 * the same as /sessions: `track`, `q` (title or notes), `sort` (newest | fastest), `n` (default 500),
 * `kind` (real | sim | all; default real, so older apps never see sim sessions: docs/spec/sim.md).
 * The device's user's sessions only; `id` is the client id (the phone's name for it).
 *
 * Retention (docs/spec/accounts.md): once the server deleted a session's complete raw video
 * (after its render, or by the owner) the session carries `videoRemoved: true` and
 * `files.video` is left out, so the phone counts it as synced and never re-sends the video.
 * A video that never fully arrived (507 storage full, upload cut short) is listed as
 * `files.video: {size, received: 0, dropped: true, reason}` instead: the owner may retry it.
 */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const uid = d.user_id;
  const sp = new URL(req.url).searchParams;
  const trackId = Number(sp.get("track")) || undefined;
  const q = (sp.get("q") ?? "").slice(0, 100);
  const sort = sp.get("sort") === "fastest" ? "fastest" : "newest";
  const limit = Math.min(5000, Math.max(1, Number(sp.get("n")) || 500));
  const k = sp.get("kind");
  const kind = k === "sim" || k === "all" ? k : "real";
  const { rows, total } = searchSessions(uid, { trackId, q, sort, limit, kind });

  const ids = new Set(rows.map((r) => r.id));
  const files = all<{ session_id: string; kind: string; size: number; received: number; deleted_at: number | null; drop_reason: string | null }>(
    "SELECT f.session_id, f.kind, f.size, f.received, f.deleted_at, f.drop_reason FROM files f JOIN sessions s ON s.id = f.session_id WHERE s.user_id = ?",
    uid,
  );
  const byId = new Map<string, Record<string, { size: number; received: number; dropped?: true; reason?: string }>>();
  const removed = new Set<string>();
  for (const f of files) {
    if (!ids.has(f.session_id)) continue;
    const m = byId.get(f.session_id) ?? {};
    byId.set(f.session_id, m);
    if (f.deleted_at != null && REMOVED_REASONS.has(f.drop_reason ?? "")) {
      removed.add(f.session_id);
      continue;
    }
    m[f.kind] = f.deleted_at != null ? { size: f.size, received: 0, dropped: true, reason: f.drop_reason ?? "dropped" } : { size: f.size, received: f.received };
  }
  // Theoretical best per session (its own best sectors summed), the same rule as the session view.
  const sectorRows = all<{ session_id: string; lap: number; sector: number; time_s: number; complete: number }>(
    "SELECT x.session_id, x.lap, x.sector, x.time_s, x.complete FROM sectors x JOIN sessions s ON s.id = x.session_id WHERE s.user_id = ? AND x.complete = 1 AND x.lap >= 1",
    uid,
  );
  const sectorsBy = new Map<string, typeof sectorRows>();
  for (const x of sectorRows) if (ids.has(x.session_id)) sectorsBy.set(x.session_id, [...(sectorsBy.get(x.session_id) ?? []), x]);
  const layouts = new Map(
    all<{ id: number; splits: string }>("SELECT l.id, l.splits FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE t.user_id = ?", uid).map((l) => [
      l.id,
      (JSON.parse(l.splits) as unknown[]).length + 1,
    ]),
  );

  return NextResponse.json({
    total,
    sessions: rows.map((r) => ({
      id: r.client_id ?? r.id,
      title: r.title,
      notes: r.notes,
      status: r.status,
      video_status: r.video_status,
      best_lap_s: r.best_lap_s,
      track_id: r.track_id,
      track: r.track,
      car_id: r.car_id,
      car: r.car,
      laps_done: r.laps_done,
      started_at: r.started_at,
      created_at: r.created_at,
      mode: r.mode,
      kind: r.kind,
      source: r.source,
      duration_s: r.duration_s,
      distance_m: r.distance_m,
      vmax_mps: r.vmax == null ? null : +(r.vmax * mpsOf(r.unit)).toFixed(2),
      theoretical_s: r.layout_id != null && (r.mode === "circuit" || r.mode === "segment") ? theoreticalOf(sectorsBy.get(r.id) ?? [], layouts.get(r.layout_id) ?? 0) : null,
      files: byId.get(r.id) ?? {},
      ...(removed.has(r.id) ? { videoRemoved: true } : {}),
    })),
  });
}
