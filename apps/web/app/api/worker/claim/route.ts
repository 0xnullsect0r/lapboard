import { NextResponse } from "next/server";
import { z } from "zod";
import { all, getSettings, one, run, now } from "@/lib/db";
import { channelConfigs } from "@/lib/ingest";
import { claim, markWorkerSeen, parseOpts } from "@/lib/jobs";
import { rawPath, relToData, renderPath } from "@/lib/storage";
import { isWorker } from "@/lib/tokens";
import { claimTrack } from "@/lib/tracks";
import { simSectorRows } from "@/lib/sim";
import { simChannelConfigs } from "@/lib/sim-channels";
import { simSetting } from "@/lib/sim-settings";

export const runtime = "nodejs";

const Body = z.object({ worker: z.string().min(1).max(80), kinds: z.array(z.enum(["analyze", "render"])).min(1) });

/**
 * A worker asks for the next job. The answer carries everything the job
 * needs: file locations (a path under the shared data volume, and a URL for
 * workers elsewhere), and for renders the overlay settings, extra-channel
 * display choices and the sector history for personal-best colours.
 */
export async function POST(req: Request) {
  if (!isWorker(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  markWorkerSeen();
  const job = claim(body.data.worker, body.data.kinds);
  if (!job) return NextResponse.json({ job: null });

  // No user in a worker request: the session's owner's settings, channels and history apply.
  const session = one<{
    id: string;
    title: string;
    track_id: number | null;
    layout_id: number | null;
    started_at: number | null;
    unit: string;
    mode: string;
    mode_set: number;
    user_id: number;
    kind: string;
    sim_track_id: number | null;
    sim_car_id: number | null;
    video_offset_s: number;
  }>(
    "SELECT id, title, track_id, layout_id, started_at, unit, mode, mode_set, user_id, kind, sim_track_id, sim_car_id, video_offset_s FROM sessions WHERE id = ?",
    job.session_id,
  )!;
  const uid = session.user_id;
  const s = getSettings(uid);
  const files = all<{ kind: string; name: string; size: number; received: number }>(
    "SELECT kind, name, size, received FROM files WHERE session_id = ? AND kind != 'render'",
    job.session_id,
  ).map((f) => ({
    ...f,
    local: relToData(rawPath(job.session_id, f.kind)),
    url: `/api/worker/files/${encodeURIComponent(job.session_id)}/${f.kind}`,
  }));

  // The track this session is timed against: its definition (if any) decides
  // laps and sectors in both the analysis and the overlay video.
  const t = claimTrack(job.session_id);
  const { user_id: _owner, ...sessionOut } = session;
  const out: Record<string, unknown> = {
    job: { id: job.id, kind: job.kind, attempt: job.attempts },
    session: sessionOut,
    files,
    track: t ? { name: t.name, definition: t.definition } : null,
  };
  if (job.kind === "render") {
    run("UPDATE sessions SET video_status = 'rendering', updated_at = ? WHERE id = ?", now(), job.session_id);
    const track = t?.name ?? null;
    const sim = session.kind === "sim";
    const hist = sim
      ? simSectorRows(uid, session.sim_track_id ?? 0, session.sim_car_id).filter((r) => r.session_id !== session.id && r.complete && (r.started_at ?? 0) < (session.started_at ?? 9e18))
      : session.layout_id
      ? all<{ sector: number; time_s: number }>(
          `SELECT x.sector, x.time_s FROM sectors x JOIN sessions s ON s.id = x.session_id
           WHERE s.layout_id = ? AND s.user_id = ? AND x.complete = 1 AND s.id != ? AND COALESCE(s.started_at, 0) < COALESCE(?, 9e18)`,
          session.layout_id,
          uid,
          session.id,
          session.started_at,
        )
      : [];
    const history: Record<string, number[]> = {};
    for (const h of hist) (history[String(h.sector)] ??= []).push(h.time_s);
    out.render = {
      track: sim ? (one<{ name: string }>("SELECT name FROM sim_tracks WHERE id = ?", session.sim_track_id ?? 0)?.name ?? track) : track,
      quality: s.renderQuality,
      sectorMargin: s.sectorMargin,
      channels: sim ? { ...simChannelConfigs(), ...channelConfigs(uid) } : channelConfigs(uid),
      ...(sim ? { sim: { offset: session.video_offset_s } } : {}),
      // Sim renders: the frame-rate cap (admin max, lowered to 30 by the auto-throttle when the queue backed up).
      ...(sim ? { maxFps: Math.min(Number(simSetting("maxRenderFps")) || 60, parseOpts(job.opts).maxFps ?? Infinity) } : {}),
      ...(sim ? { maxHeight: Number(simSetting("maxRenderHeight")) || 1080 } : {}),
      history,
      output: { local: relToData(renderPath(job.session_id)), upload: `/api/worker/upload/${job.id}` },
    };
  }
  return NextResponse.json(out);
}
