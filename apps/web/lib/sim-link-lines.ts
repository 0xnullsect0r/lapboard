import "server-only";
import { one } from "@/lib/db";
import { simTrackOutline } from "@/lib/sim";
import { realLine } from "@/lib/sim-link";

/**
 * The two lines the linking UI draws (docs/spec/sim.md, "Linking"): the sim track's best lap and the
 * real track's reference line, both thinned to at most `max` points and both starting at their
 * start/finish (a lap starts there), in driving order (that is the direction). The sim line carries
 * world x/z when it has them (the fit marks are sent in world coordinates) and lat/lon for drawing.
 */
export interface LinkLines {
  sim: { lat: number[]; lon: number[]; x: number[] | null; z: number[] | null; geo: boolean };
  real: { lat: number[]; lon: number[] };
}

const thin = (n: number, max: number) => {
  const step = Math.max(1, Math.ceil(n / max));
  const idx: number[] = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  return idx;
};

export function linkLines(uid: number, simTrackId: number, trackId: number, max = 600): LinkLines | null {
  if (!one("SELECT 1 AS x FROM tracks WHERE id = ? AND user_id = ?", trackId, uid)) return null;
  const sim = simTrackOutline(uid, simTrackId);
  const real = realLine(uid, trackId);
  if (!sim || !real || real.lat.length < 2) return null;
  const tr = sim.trace as typeof sim.trace & { x?: number[]; z?: number[]; geo?: boolean };
  const keep: number[] = [];
  for (let i = 0; i < tr.t.length; i++) if (!sim.range || (tr.t[i] >= sim.range[0] && tr.t[i] <= sim.range[1])) keep.push(i);
  if (keep.length < 2) return null;
  const si = thin(keep.length, max).map((k) => keep[k]);
  const ri = thin(real.lat.length, max);
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const hasXZ = Array.isArray(tr.x) && Array.isArray(tr.z) && tr.x.length === tr.t.length;
  return {
    sim: {
      lat: si.map((i) => r6(tr.lat[i])),
      lon: si.map((i) => r6(tr.lon[i])),
      x: hasXZ ? si.map((i) => r2(tr.x![i])) : null,
      z: hasXZ ? si.map((i) => r2(tr.z![i])) : null,
      geo: !!tr.geo,
    },
    real: { lat: ri.map((i) => r6(real.lat[i])), lon: ri.map((i) => r6(real.lon[i])) },
  };
}
