import "server-only";
import { lapLine, type LapLine } from "@/lib/corners";
import { getSessionRow, sessionLaps, sessionTrace, trackLeaderboard, type Trace } from "@/lib/data";
import { one } from "@/lib/db";
import { getRoute } from "@/lib/route-store";
import { getSimSession, simLeaderboard, simSessionLaps } from "@/lib/sim";
import { geoTrace, getLink } from "@/lib/sim-link";
import { cornerCompare, deltaSeries, ggPoints, headlines, lineOffset, sectorDeltas } from "@/lib/simcompare";

/** "<session id>:<lap>" */
export function parseLapRef(s: string | null | undefined): { sid: string; lap: number } | null {
  if (!s) return null;
  const i = s.lastIndexOf(":");
  if (i < 1) return null;
  const lap = Number(s.slice(i + 1));
  return Number.isInteger(lap) && lap >= 1 ? { sid: s.slice(0, i), lap } : null;
}

function slice(tr: Trace, a: number, b: number, d0: number[]) {
  const d: number[] = [];
  const glat: number[] = [];
  const glong: number[] = [];
  let first = -1;
  for (let i = 0; i < tr.t.length; i++) {
    if (tr.t[i] < a || tr.t[i] > b) continue;
    if (first < 0) first = i;
    d.push(d0[i] - d0[first]);
    glat.push(tr.glat?.[i] ?? 0);
    glong.push(tr.glong?.[i] ?? 0);
  }
  return { d, glat, glong };
}

function cum(tr: Trace) {
  if (tr.dist && tr.dist.length === tr.t.length) return tr.dist;
  const out = [0];
  for (let i = 1; i < tr.t.length; i++) {
    const k = Math.cos((tr.lat[i] * Math.PI) / 180);
    out.push(out[i - 1] + 6371000 * Math.hypot(((tr.lat[i] - tr.lat[i - 1]) * Math.PI) / 180, ((tr.lon[i] - tr.lon[i - 1]) * Math.PI * k) / 180));
  }
  return out;
}

export type CompareError = { error: string; simTrackId?: number };

/**
 * Everything /sim/compare shows for one of the user's sim laps against one of their real laps on
 * the linked track (defaults: the best valid sim lap on the sim track, the real track's fastest lap).
 * `shared` (a simcompare share link): exactly the two laps the owner shared, never a default. When
 * either lap is gone or the real lap is no longer on the linked track (re-link, move, delete), it is an
 * error ("no longer available") rather than a fallback to a lap the owner never shared.
 */
export function simCompareData(uid: number, q: { sim?: string | null; real?: string | null; track?: number | null; shared?: boolean }) {
  if (q.shared && (!parseLapRef(q.sim) || !parseLapRef(q.real))) return { error: "This comparison is no longer available." } as CompareError;
  let simRef = parseLapRef(q.sim);
  let simTrackId: number | null = null;
  if (simRef) {
    const s = getSimSession(uid, simRef.sid);
    if (!s) return { error: "That sim lap isn't yours or doesn't exist." } as CompareError;
    simTrackId = s.sim_track_id;
  } else if (q.track) {
    simTrackId = q.track;
    const best = simLeaderboard(uid, q.track, { limit: 1 })[0];
    if (!best) return { error: "No valid sim lap on this track yet.", simTrackId } as CompareError;
    simRef = { sid: best.session_id, lap: best.num };
  } else return { error: "Pick a sim lap to compare." } as CompareError;
  if (simTrackId == null) return { error: "That session has no sim track." } as CompareError;
  const link = getLink(uid, simTrackId);
  if (!link) return { error: "Link this sim track to a real track first.", simTrackId } as CompareError;
  const simSess = getSimSession(uid, simRef.sid)!;
  const simLap = simSessionLaps(uid, simRef.sid).find((l) => l.num === simRef!.lap && l.time_s != null);
  const simTraceRaw = sessionTrace(uid, simRef.sid);
  const simTrace = simTraceRaw ? geoTrace(simTraceRaw as Trace & { geo?: boolean }, link) : null;
  if (!simLap || !simTrace) return { error: "That sim lap has no telemetry.", simTrackId } as CompareError;

  const trackId = link.track_id;
  const trackBest = trackLeaderboard(uid, trackId, 1)[0];
  let realRef = parseLapRef(q.real);
  if (realRef) {
    const r = getSessionRow(uid, realRef.sid);
    if (!r || r.track_id !== trackId || r.kind !== "real") realRef = null;
  }
  if (q.shared && !realRef) return { error: "This comparison is no longer available.", simTrackId } as CompareError;
  if (!realRef && trackBest) realRef = { sid: trackBest.session_id, lap: trackBest.num };
  if (!realRef) return { error: `No complete real lap on ${link.track} yet.`, simTrackId } as CompareError;
  const realRow = getSessionRow(uid, realRef.sid)!;
  const realLap = sessionLaps(uid, realRef.sid).find((l) => l.num === realRef!.lap);
  const realTrace = sessionTrace(uid, realRef.sid);
  if (!realLap || !realTrace) return { error: "That real lap has no telemetry.", simTrackId } as CompareError;

  const sim = lapLine(simTrace, simLap, simSess.unit, "sim", `Sim lap ${simLap.num}`);
  const real = lapLine(realTrace, realLap, realRow.unit, "real", `Real lap ${realLap.num}`);
  if (!sim || !real) return { error: "Not enough samples on one of the laps.", simTrackId } as CompareError;
  // Corners come from the real track's fastest lap (or its route), as on its own pages.
  let ref: LapLine = real;
  if (trackBest && (trackBest.session_id !== realRef.sid || trackBest.num !== realRef.lap)) {
    const bt = sessionTrace(uid, trackBest.session_id);
    const bl = sessionLaps(uid, trackBest.session_id).find((l) => l.num === trackBest.num);
    const brow = getSessionRow(uid, trackBest.session_id);
    const line = bt && bl && brow ? lapLine(bt, bl, brow.unit, "ref", "Real best") : null;
    if (line) ref = line;
  }
  const layout = realRow.layout_id ? one<{ splits: string }>("SELECT splits FROM layouts WHERE id = ?", realRow.layout_id) : undefined;
  const splits = layout ? (JSON.parse(layout.splits) as [number, number][]) : [];
  const route = getRoute(uid, trackId);
  const gs = slice(simTrace, simLap.start_t, simLap.end_t!, cum(simTrace));
  const gr = slice(realTrace, realLap.start_t, realLap.end_t!, cum(realTrace));
  const { corners } = cornerCompare(sim, real, ref, route, { sim: gs, real: gr });
  const sectors = splits.length ? sectorDeltas(sim, real, splits) : [];
  const delta = deltaSeries(sim, real);
  const offset = lineOffset(sim, real);
  return {
    simTrackId,
    trackId,
    track: link.track,
    link,
    sim: { sid: simRef.sid, lap: simLap.num, time: simLap.time_s, valid: simLap.valid === 1, car: simSess.car_name, at: simSess.started_at, line: sim },
    real: { sid: realRef.sid, lap: realLap.num, time: realLap.time_s, at: realRow.started_at, car: realRow.car, line: real },
    sectors,
    corners,
    delta,
    offset,
    gg: { sim: ggPoints(gs.glat, gs.glong), real: ggPoints(gr.glat, gr.glong) },
    headlines: headlines({ simTime: simLap.time_s, realTime: realLap.time_s, sectors, corners, offset }),
    routeCorners: !!route?.corners.length,
    // The lap pickers are the owner's page only: a share shows just the two shared laps.
    choices: q.shared
      ? { sim: [], real: [] }
      : {
      sim: simLeaderboard(uid, simTrackId, { limit: 30 }).map((l) => ({ ref: `${l.session_id}:${l.num}`, time: l.time_s, at: l.started_at, car: l.car })),
      real: trackLeaderboard(uid, trackId, 30).map((l) => ({ ref: `${l.session_id}:${l.num}`, time: l.time_s, at: l.started_at, car: l.car })),
        },
  };
}

export type SimCompareData = Exclude<ReturnType<typeof simCompareData>, CompareError>;
