import "server-only";
import { getSettings, one } from "@/lib/db";
import { sessionFiles, sessionTrace, type Trace } from "@/lib/data";
import { fmtDateTime } from "@/lib/format";
import { cumulativeDistance, lapSeries, sliceIdx } from "@/lib/geo";
import { sessionJobs } from "@/lib/jobs";
import { sessionLapAnalysis } from "@/lib/lapanalysis";
import { isSafeId } from "@/lib/names";
import { getSimSession, simLeaderboard, simMeta, simSessionLaps, simSessionSectors, type SimLap } from "@/lib/sim";
import { getLink } from "@/lib/sim-link";
import { theoreticalOf } from "@/lib/sectors";

export type SimTrace = Trace & { x?: number[]; y?: number[]; z?: number[]; geo?: boolean; ch?: Record<string, number[]> };

/** Per-lap channel series for the sim tabs: distance from the lap start and every stored channel, at most `n` points. */
export function lapChannels(tr: SimTrace, laps: SimLap[], n = 900) {
  const dist = tr.dist && tr.dist.length === tr.t.length ? tr.dist : cumulativeDistance(tr);
  return laps
    .filter((l) => l.num >= 1 && l.end_t != null)
    .map((l) => {
      const [a, b] = sliceIdx(tr, l.start_t, l.end_t!);
      const step = Math.max(1, Math.floor((b - a) / n));
      const d: number[] = [];
      const ch: Record<string, number[]> = {};
      for (const k of Object.keys(tr.ch ?? {})) ch[k] = [];
      for (let i = a; i <= b; i += step) {
        d.push(Math.round(dist[i] - dist[a]));
        for (const k of Object.keys(ch)) ch[k].push(tr.ch![k][i]);
      }
      return { num: l.num, time: l.time_s, valid: l.valid === 1, d, ch };
    });
}

/** Everything the sim session page shows (docs/spec/sim.md, "Website UI"). */
export function simSessionPageData(uid: number, id: string) {
  if (!isSafeId(id)) return null;
  const x = getSimSession(uid, id);
  if (!x) return null;
  const row = one<{ meta: string; notes: string; video_offset_s: number; client_id: string | null }>("SELECT meta, notes, video_offset_s, client_id FROM sessions WHERE id = ?", id)!;
  const s = getSettings(uid);
  const sim = simMeta(row.meta);
  const laps = simSessionLaps(uid, id);
  const sectors = simSessionSectors(uid, id, x.sim_track_id, x.sim_car_id);
  const trace = sessionTrace(uid, id) as SimTrace | null;
  const files = sessionFiles(uid, id);
  const jobs = sessionJobs(uid, id);
  const timed = laps.filter((l) => l.num >= 1 && l.time_s != null);
  const sectorCount = sim?.track.sectorCount ?? (sectors.length ? Math.max(...sectors.map((q) => q.sector)) : 0);
  const theoretical = theoreticalOf(
    sectors.filter((q) => laps.find((l) => l.num === q.lap)?.valid === 1),
    sectorCount,
  );
  const series = trace ? lapSeries(trace, laps) : [];
  // PB on this sim track and car from another session: the default comparison reference.
  const pb = x.sim_track_id ? simLeaderboard(uid, x.sim_track_id, { carId: x.sim_car_id ?? undefined, limit: 1 })[0] : undefined;
  let reference: (ReturnType<typeof lapSeries>[number] & { label: string }) | undefined;
  if (pb && pb.session_id !== id) {
    const rt = sessionTrace(uid, pb.session_id);
    const l = simSessionLaps(uid, pb.session_id).filter((q) => q.num === pb.num);
    const ser = rt ? lapSeries(rt, l)[0] : undefined;
    if (ser) reference = { ...ser, label: `PB ${fmtDateTime(pb.started_at, s.timezone)}` };
  }
  const link = x.sim_track_id ? getLink(uid, x.sim_track_id) : null;
  // Corners and the speed map need real coordinates: geo-referenced tracks have them.
  const speedMap =
    trace?.geo && timed.length
      ? sessionLapAnalysis({ uid, id, trace, laps, unit: x.unit, pb: undefined, word: "Lap", timezone: s.timezone, route: link ? null : null })
      : null;
  const hasRaw = files.some((f) => f.kind === "video" && f.deleted_at == null && f.received === f.size && f.size > 0);
  return {
    x,
    s,
    sim,
    notes: row.notes,
    offset: row.video_offset_s,
    laps,
    sectors,
    sectorCount,
    trace,
    files,
    jobs,
    timed,
    theoretical,
    series,
    reference,
    pb,
    link,
    speedMap,
    hasRaw,
    channels: trace?.ch ? lapChannels(trace, laps) : [],
  };
}
