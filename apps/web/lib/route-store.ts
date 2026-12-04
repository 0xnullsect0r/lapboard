import "server-only";
import { all, now, one, run } from "@/lib/db";
import { lapLine } from "@/lib/corners";
import { getSessionRow, sessionLaps, sessionTrace } from "@/lib/data";
import { isSafeId } from "@/lib/names";
import {
  buildRoute,
  detectRouteCorners,
  type LatLon,
  overpassQuery,
  parseOverpass,
  roadNamesFor,
  type Route,
  RouteError,
  routeFromLine,
  type RouteInputT,
  sideRoadsFor,
} from "@/lib/routes";

/** Overpass: one request per fetch, server-side. OVERPASS_URL overrides the public instance. */
export const OVERPASS_URL = () => process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
export const OVERPASS_TIMEOUT_MS = 60_000;
export const OVERPASS_UA = "Lapboard route tool";

/** Is track `id` the user's? Every function here takes the user's id first; another user's track is "not found". */
const trackExists = (uid: number, id: number) => Number.isInteger(id) && !!one("SELECT 1 AS x FROM tracks WHERE id = ? AND user_id = ?", id, uid);

export function getRoute(uid: number, trackId: number): Route | null {
  if (!Number.isInteger(trackId)) return null;
  const r = one<{ route: string }>("SELECT r.route FROM track_routes r JOIN tracks t ON t.id = r.track_id WHERE r.track_id = ? AND t.user_id = ?", trackId, uid);
  if (!r) return null;
  try {
    return JSON.parse(r.route) as Route;
  } catch {
    return null;
  }
}

/** track id → the route's updatedAt, for every track with a route. */
export function routeUpdatedMap(uid: number): Map<number, number> {
  return new Map(
    all<{ track_id: number; updated_at: number }>("SELECT r.track_id, r.updated_at FROM track_routes r JOIN tracks t ON t.id = r.track_id WHERE t.user_id = ?", uid).map((r) => [
      r.track_id,
      r.updated_at,
    ]),
  );
}

/** A save time that always moves forward, so the app sees two saves in one second as a change. */
function nextStamp(trackId: number): number {
  const prev = one<{ updated_at: number }>("SELECT updated_at FROM track_routes WHERE track_id = ?", trackId)?.updated_at ?? 0;
  return Math.max(now(), prev + 1);
}

function store(trackId: number, route: Route): Route {
  run(
    "INSERT INTO track_routes (track_id, route, updated_at) VALUES (?, ?, ?) ON CONFLICT(track_id) DO UPDATE SET route = excluded.route, updated_at = excluded.updated_at",
    trackId,
    JSON.stringify(route),
    route.updatedAt,
  );
  return route;
}

/** Validated PUT body → resampled route with corners, stored. 404 for an unknown track. */
export function putRoute(uid: number, trackId: number, input: RouteInputT): Route {
  if (!trackExists(uid, trackId)) throw new RouteError("not found", 404);
  return store(trackId, buildRoute(input, nextStamp(trackId)));
}

export function deleteRoute(uid: number, trackId: number): boolean {
  if (!trackExists(uid, trackId)) throw new RouteError("not found", 404);
  return Number(run("DELETE FROM track_routes WHERE track_id = ?", trackId).changes) > 0;
}

/** The route from one lap's driven line (smoothed, resampled), source "lap". */
export function routeFromSession(uid: number, trackId: number, sessionId: string, lapNum: number): Route {
  if (!trackExists(uid, trackId)) throw new RouteError("not found", 404);
  if (!isSafeId(sessionId)) throw new RouteError("No such session.", 404);
  const row = getSessionRow(uid, sessionId);
  const trace = row ? sessionTrace(uid, sessionId) : null;
  if (!row || !trace) throw new RouteError("That session has no GPS trace.", 404);
  const lap = sessionLaps(uid, sessionId).find((l) => l.num === lapNum);
  if (!lap) throw new RouteError(`That session has no lap ${lapNum}.`, 404);
  const line = lapLine(trace, lap, row.unit);
  if (!line) throw new RouteError(`Lap ${lapNum} is unfinished or too short to make a route from.`, 400);
  return store(trackId, routeFromLine(line.lat, line.lon, nextStamp(trackId)));
}

/**
 * Fills sideRoads and roadNames from OpenStreetMap (one Overpass request, 60 s timeout) and
 * recomputes the corners, since a change of road is a corner. Errors are RouteError 502 with the
 * reason; the stored route is untouched then.
 */
export async function fetchSideRoads(uid: number, trackId: number, fetcher: typeof fetch = fetch): Promise<Route> {
  if (!trackExists(uid, trackId)) throw new RouteError("not found", 404);
  const route = getRoute(uid, trackId);
  if (!route) throw new RouteError("This track has no route yet.", 404);
  let json: unknown;
  try {
    const res = await fetcher(OVERPASS_URL(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": OVERPASS_UA, accept: "application/json" },
      body: new URLSearchParams({ data: overpassQuery(route.points) }).toString(),
      signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
    });
    if (!res.ok) {
      const why = res.status === 429 ? "too many requests, try again in a minute" : res.status === 504 ? "the server is busy, try again later" : `HTTP ${res.status}`;
      throw new RouteError(`OpenStreetMap (Overpass) refused: ${why}.`, 502);
    }
    json = await res.json();
  } catch (e) {
    if (e instanceof RouteError) throw e;
    const name = (e as Error)?.name;
    if (name === "TimeoutError" || name === "AbortError") throw new RouteError("OpenStreetMap (Overpass) took longer than 60 s to answer.", 502);
    if (e instanceof SyntaxError) throw new RouteError("OpenStreetMap (Overpass) sent something that isn't JSON.", 502);
    throw new RouteError(`Couldn't reach OpenStreetMap (Overpass): ${(e as Error)?.message ?? "network error"}.`, 502);
  }
  const ways = parseOverpass(json);
  if (!ways.length) throw new RouteError("OpenStreetMap has no roads near this route.", 502);
  const roadNames = roadNamesFor(route.points, ways);
  const next: Route = {
    ...route,
    roadNames,
    sideRoads: sideRoadsFor(route.points, ways),
    corners: detectRouteCorners(route.points, roadNames),
    updatedAt: nextStamp(trackId),
  };
  return store(trackId, next);
}

/** Sessions on the track with finished laps and a trace, newest first, for the "Use a lap" picker. */
export function routeLapChoices(
  uid: number,
  trackId: number,
  limit = 25,
): { sessionId: string; title: string; startedAt: number | null; laps: { num: number; time: number | null }[] }[] {
  const rows = all<{ id: string; title: string; started_at: number | null; num: number; time_s: number | null }>(
    `SELECT s.id, s.title, s.started_at, l.num, l.time_s FROM sessions s
     JOIN laps l ON l.session_id = s.id
     WHERE s.track_id = ? AND s.user_id = ? AND l.num >= 1 AND l.end_t IS NOT NULL AND EXISTS (SELECT 1 FROM traces t WHERE t.session_id = s.id)
       AND s.id IN (SELECT id FROM sessions WHERE track_id = ? AND user_id = ? ORDER BY COALESCE(started_at, created_at) DESC LIMIT ?)
     ORDER BY COALESCE(s.started_at, s.created_at) DESC, l.num`,
    trackId,
    uid,
    trackId,
    uid,
    limit,
  );
  const out = new Map<string, { sessionId: string; title: string; startedAt: number | null; laps: { num: number; time: number | null }[] }>();
  for (const r of rows) {
    if (!out.has(r.id)) out.set(r.id, { sessionId: r.id, title: r.title, startedAt: r.started_at, laps: [] });
    out.get(r.id)!.laps.push({ num: r.num, time: r.time_s });
  }
  return [...out.values()];
}

/** A light copy for drawing (the timing editor, list thumbnails): just the line. */
export const routeLine = (uid: number, trackId: number): LatLon[] | null => getRoute(uid, trackId)?.points ?? null;
