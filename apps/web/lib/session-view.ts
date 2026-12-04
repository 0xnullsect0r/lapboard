import "server-only";
import { longAccel } from "@/lib/corners";
import { getSettings, one } from "@/lib/db";
import {
  getSessionRow,
  leaderboard,
  listCars,
  listTracks,
  sectorStats,
  sessionFiles,
  sessionLaps,
  sessionSectors,
  sessionTrace,
  trackLeaderboard,
  type Trace,
} from "@/lib/data";
import { fmtDateTime } from "@/lib/format";
import { cumulativeDistance, dragSeries, elevationSeries, lapSeries } from "@/lib/geo";
import { sessionJobs } from "@/lib/jobs";
import { sessionLapAnalysis } from "@/lib/lapanalysis";
import { asMode, bestRun, isTimed, sessionModeData } from "@/lib/modes";
import { isSafeId } from "@/lib/names";
import { clientIdOf } from "@/lib/ids";
import { getRoute } from "@/lib/route-store";
import { theoreticalOf } from "@/lib/sectors";
import { fileSize, renderPath } from "@/lib/storage";
import { parseStoredDefinition } from "@/lib/trackdef";

/**
 * Everything the website's session page (app/(app)/sessions/[id]/page.tsx) works out for one
 * session. The page renders it; GET /api/device/sessions/:id/view sends it to the phone as JSON
 * (deviceSessionView), so both show the same numbers from the same code.
 */
export interface PageDataOptions {
  /** Applied to every trace read (share links with hideEnds trim the ends here). */
  transform?: (t: Trace) => Trace;
  /** Use other sessions (personal best reference, layout theoretical). Off for lap/session share links. */
  others?: boolean;
  /** Use the track's planned route for corners. */
  route?: boolean;
}

export function sessionPageData(uid: number, id: string, opts: PageDataOptions = {}) {
  const tf = opts.transform ?? ((t: Trace) => t);
  const others = opts.others ?? true;
  if (!isSafeId(id)) return null;
  const x = getSessionRow(uid, id);
  if (!x) return null;
  const s = getSettings(uid);
  const laps = sessionLaps(uid, id);
  const sectors = sessionSectors(uid, id, x.layout_id);
  const raw = sessionTrace(uid, id);
  const cut = raw ? tf(raw) : null;
  const trace = cut && cut.t.length >= 2 ? cut : null;
  const files = sessionFiles(uid, id);
  const jobs = sessionJobs(uid, id);
  const layout = x.layout_id
    ? one<{ finish: string | null; splits: string; label: string; definition: string | null }>(
        "SELECT l.finish, l.splits, l.label, l.definition FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE l.id = ? AND t.user_id = ?",
        x.layout_id,
        uid,
      )
    : undefined;
  const ldef = parseStoredDefinition(layout?.definition);
  const zones = ldef ? [...(ldef.start ? [ldef.start] : []), ...ldef.splits, ldef.finish] : [];
  const mode = asMode(x.mode);
  const timedMode = isTimed(mode);
  const segment = mode === "segment" || (mode === "circuit" && ldef?.mode === "segment");
  const lapWord = segment ? "Run" : "Lap";
  const { drag, trail } = sessionModeData(x.meta);
  const dragRuns = mode === "drag" ? (drag ?? []) : [];
  const bestDrag = bestRun(dragRuns);
  const elevation = mode === "trail" && trace ? elevationSeries(trace) : null;
  const finish = layout?.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = layout ? (JSON.parse(layout.splits) as [number, number][]) : [];
  const timed = laps.filter((l) => l.num >= 1 && l.time_s != null);
  const pb = x.layout_id && others ? leaderboard(uid, x.layout_id, 1)[0] : undefined;
  const hasRaw = files.some((f) => f.kind === "video" && f.deleted_at == null && f.received === f.size && f.size > 0);
  const series = trace && timedMode ? lapSeries(trace, laps) : [];

  // Personal-best lap from another session, as the default comparison reference.
  let reference: (ReturnType<typeof lapSeries>[number] & { label: string }) | undefined;
  if (timedMode && pb && pb.session_id !== id) {
    const rt = sessionTrace(uid, pb.session_id);
    const ct = rt ? tf(rt) : null;
    const t = ct && ct.t.length >= 2 ? ct : null;
    const l = sessionLaps(uid, pb.session_id).filter((q) => q.num === pb.num);
    const ser = t ? lapSeries(t, l)[0] : undefined;
    if (ser) reference = { ...ser, label: `PB ${fmtDateTime(pb.started_at, s.timezone)}` };
  }

  // Corners are found on the fastest lap on this track (any timing setup, it is the same road), so
  // their numbers match from session to session.
  const trackBest = !others ? undefined : x.track_id ? trackLeaderboard(uid, x.track_id, 1)[0] : pb;
  // With a planned route, its corners are used instead, numbered like the phone's.
  const route = timedMode && x.track_id && opts.route !== false ? getRoute(uid, x.track_id) : null;
  const speedMap = timedMode ? sessionLapAnalysis({ uid, id, trace, laps, unit: x.unit, pb: trackBest, word: lapWord, timezone: s.timezone, route, transform: opts.transform }) : null;

  // Theoretical best: this session's best sectors summed, and the layout's (every session on it).
  const sectorCount = layout ? splits.length + 1 : 0;
  const theoretical = timedMode ? theoreticalOf(sectors, sectorCount) : null;
  const layoutTheoretical = timedMode && x.layout_id && others ? sectorStats(uid, x.layout_id).theoretical : null;

  return {
    x, s, laps, sectors, trace, files, jobs, layout, ldef, zones, mode, timedMode, segment, lapWord, drag, trail, dragRuns, bestDrag,
    elevation, finish, splits, timed, pb, hasRaw, series, reference, speedMap, theoretical, layoutTheoretical, sectorCount,
  };
}

export type SessionPageData = NonNullable<ReturnType<typeof sessionPageData>>;

/* ---------------------------------------------------------------- the phone's bundle */

/** m/s per unit of the session's speed channel. */
export const mpsOf = (unit: string) => (unit === "MPH" ? 0.44704 : 1 / 3.6);

const r = (v: number, places: number) => {
  const k = 10 ** places;
  return Math.round(v * k) / k;
};

/** Every `step`-th index of 0..n-1, always keeping the last. */
function picks(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const step = (n - 1) / (max - 1);
  const out: number[] = [];
  for (let i = 0; i < max; i++) out.push(Math.round(i * step));
  return out;
}

/** The session trace for the phone's driven line and replay: at most `max` points, speeds in m/s. */
export function decimateTrace(tr: Trace, unit: string, max = 2500) {
  const k = mpsOf(unit);
  const dist = cumulativeDistance(tr);
  const idx = picks(tr.t.length, max);
  const has = (a?: number[]) => !!a && a.length === tr.t.length;
  return {
    t: idx.map((i) => r(tr.t[i], 2)),
    lat: idx.map((i) => r(tr.lat[i], 6)),
    lon: idx.map((i) => r(tr.lon[i], 6)),
    v: idx.map((i) => r(Math.max(0, tr.spd[i]) * k, 2)),
    d: idx.map((i) => r(dist[i], 1)),
    ...(has(tr.alt) ? { altFt: idx.map((i) => r(tr.alt![i], 1)) } : {}),
    ...(has(tr.roll) && tr.roll!.some((x) => x !== 0) ? { roll: idx.map((i) => r(tr.roll![i], 1)) } : {}),
    ...(has(tr.glat) ? { glat: idx.map((i) => r(tr.glat![i], 2)) } : {}),
    ...(has(tr.glong) ? { glong: idx.map((i) => r(tr.glong![i], 2)) } : {}),
  };
}

const sessionUrl = (id: string) => `/api/device/sessions/${encodeURIComponent(id)}`;
export const deviceFileUrl = (id: string, kind: string) => `${sessionUrl(id)}/file/${kind}`;

/** Longest line the speed map gets per lap: corner runs are measured on the full line first. */
const LINE_MAX = 3000;

/**
 * GET /api/device/sessions/:id/view: one JSON bundle with everything the session page shows
 * (docs/spec/server-api.md, "Session view"). Speeds m/s, distances metres, times seconds.
 * `id` is the server id; every session id in the bundle is a client id (the phone's).
 */
export function deviceSessionView(uid: number, id: string) {
  const p = sessionPageData(uid, id);
  if (!p) return null;
  const { x, s } = p;
  const cid = (sid: string) => clientIdOf(uid, sid) ?? sid;
  const me = cid(id);
  const k = mpsOf(x.unit);
  const ms = (v: number | null | undefined) => (v == null ? null : r(v * k, 2));
  const point = (z: { lat: number; lon: number; radius: number; heading: number | null }) => ({ lat: z.lat, lon: z.lon, radius: z.radius, heading: z.heading });

  const speedMap = p.speedMap
    ? {
        initial: p.speedMap.initial,
        bestKey: p.speedMap.analysis.bestKey,
        source: p.speedMap.analysis.source,
        spacing: r(p.speedMap.analysis.spacing, 1),
        corners: p.speedMap.analysis.corners,
        runs: p.speedMap.analysis.runs,
        lines: p.speedMap.analysis.lines.map((l) => {
          const a = longAccel(l);
          const idx = picks(l.t.length, LINE_MAX);
          return {
            key: l.key,
            num: l.num,
            label: l.label,
            time: l.time,
            t: idx.map((i) => l.t[i]),
            d: idx.map((i) => l.d[i]),
            lat: idx.map((i) => r(l.lat[i], 6)),
            lon: idx.map((i) => r(l.lon[i], 6)),
            v: idx.map((i) => l.v[i]),
            a: idx.map((i) => r(a[i], 3)),
            ...(l.roll ? { roll: idx.map((i) => r(l.roll![i], 1)) } : {}),
            ...(l.alt ? { altFt: idx.map((i) => r(l.alt![i], 1)) } : {}),
            // session seconds of the line's first sample (null: the PB lap from another session)
            startT: p.laps.find((q) => String(q.num) === l.key)?.start_t ?? null,
          };
        }),
      }
    : null;

  const series = (q: { num: number; time: number | null; d: number[]; t: number[]; v: number[] }) => ({ num: q.num, time: q.time, d: q.d, t: q.t, v: q.v.map((v) => r(v * k, 2)) });
  const renderReady = x.video_status === "ready" && fileSize(renderPath(id)) > 0;

  return {
    version: 1,
    session: {
      id: me,
      title: x.title,
      notes: x.notes,
      trackId: x.track_id,
      track: x.track,
      carId: x.car_id,
      car: x.car,
      layoutId: x.layout_id,
      layoutLabel: p.layout?.label ?? null,
      startedAt: x.started_at,
      createdAt: x.created_at,
      durationS: x.duration_s,
      distanceM: x.distance_m,
      vmaxMps: ms(x.vmax),
      unit: x.unit,
      status: x.status,
      statusNote: x.status_note,
      videoStatus: x.video_status,
      mode: p.mode,
      source: x.source,
      timed: p.timedMode,
      segment: p.segment,
      lapWord: p.lapWord,
    },
    settings: { units: s.units, timezone: s.timezone },
    best: x.best_lap_s,
    pb: p.pb ? { sessionId: cid(p.pb.session_id), lap: p.pb.num, timeS: p.pb.time_s, startedAt: p.pb.started_at, thisSession: p.pb.session_id === id } : null,
    theoretical: p.theoretical,
    layoutTheoretical: p.layoutTheoretical,
    sectorCount: p.sectorCount,
    laps: p.laps.map((l) => ({
      num: l.num,
      timeS: l.time_s,
      startT: l.start_t,
      endT: l.end_t,
      vmaxMps: ms(l.vmax),
      sectors: p.sectors.filter((q) => q.lap === l.num).map((q) => ({ sector: q.sector, timeS: q.time_s, complete: q.complete === 1, color: q.color })),
    })),
    map: {
      trace: p.trace ? decimateTrace(p.trace, x.unit) : null,
      finish: p.finish,
      splits: p.splits,
      zones: p.zones.map(point),
    },
    speedMap,
    compare: p.timedMode && (p.series.length > 0 || p.reference) ? { laps: p.series.map(series), reference: p.reference ? { ...series(p.reference), label: p.reference.label } : null } : null,
    drag:
      p.mode === "drag"
        ? { runs: p.dragRuns, best: p.bestDrag?.run ?? null, series: p.trace && p.dragRuns.length ? dragSeries(p.trace, p.dragRuns).map((q) => ({ run: q.run, d: q.d, v: q.v.map((v) => r(v * k, 2)) })) : [] }
        : null,
    trail: p.mode === "trail" ? { summary: p.trail, elevation: p.elevation ? { d: p.elevation.d, altFt: p.elevation.alt } : null } : null,
    files: p.files.map(({ deleted_at, drop_reason: _r, ...f }) => ({ ...f, complete: deleted_at == null && f.received === f.size && f.size > 0, ...(deleted_at != null ? { deleted: true } : {}), url: deviceFileUrl(me, f.kind) })),
    video: {
      status: x.video_status,
      url: renderReady ? deviceFileUrl(me, "render") : null,
      hasRaw: p.hasRaw,
      jobs: p.jobs.slice(0, 5).map((j) => ({ kind: j.kind, status: j.status, progress: j.progress, error: j.error ? j.error.slice(-400) : "" })),
    },
    cars: listCars(uid).map((c) => ({ id: c.id, name: c.name })),
    tracks: listTracks(uid).map((t) => ({ id: t.id, name: t.name })),
  };
}

export type DeviceSessionView = NonNullable<ReturnType<typeof deviceSessionView>>;
