/**
 * Sector colours, the same rule the overlay video uses:
 *   purple: beats every earlier time for that sector (personal best)
 *   green:  within `margin` of the usual (median) earlier time
 *   yellow: slower than that
 *   grey:   nothing earlier to compare with, or the sector covered a missed split
 * "Earlier" means earlier sessions on the same timing layout, plus earlier laps
 * of the same session.
 */
export type SectorColor = "purple" | "green" | "yellow" | "grey";

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function sectorColor(time: number, complete: boolean, refs: number[], margin: number): SectorColor {
  if (!complete || refs.length === 0) return "grey";
  if (time < Math.min(...refs)) return "purple";
  return time <= median(refs) * (1 + margin) ? "green" : "yellow";
}

export interface SectorRow {
  session_id: string;
  started_at: number | null;
  lap: number;
  sector: number;
  time_s: number;
  complete: number;
}

/** Colours every sector of `sessionId`, given all complete-or-not sectors on its layout. */
export function colorSession(sessionId: string, rows: SectorRow[], margin: number): Map<string, SectorColor> {
  const own = rows.filter((r) => r.session_id === sessionId);
  const start = own[0]?.started_at ?? Number.MAX_SAFE_INTEGER;
  const earlier = rows.filter((r) => r.session_id !== sessionId && r.complete && (r.started_at ?? 0) < start);
  const out = new Map<string, SectorColor>();
  for (const r of own) {
    const refs = earlier.filter((e) => e.sector === r.sector).map((e) => e.time_s);
    refs.push(...own.filter((o) => o.sector === r.sector && o.lap < r.lap && o.complete).map((o) => o.time_s));
    out.set(`${r.lap}:${r.sector}`, sectorColor(r.time_s, r.complete === 1, refs, margin));
  }
  return out;
}

/** Lap time formatting: 13:28.937, or 58.204 under a minute. */
export function fmtLap(sec: number | null | undefined, places = 3): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const neg = sec < 0;
  const s = Math.abs(sec);
  const m = Math.floor(s / 60);
  const rest = m ? (s - m * 60).toFixed(places).padStart(places ? places + 3 : 2, "0") : s.toFixed(places);
  return `${neg ? "-" : ""}${m ? `${m}:${rest}` : rest}`;
}

export function fmtDelta(sec: number): string {
  return `${sec >= 0 ? "+" : "−"}${fmtLap(Math.abs(sec))}`;
}

/**
 * A session's theoretical best: the sum of its own best complete sector times (timed laps only),
 * or null unless every one of the layout's `n` sectors has one.
 */
export function theoreticalOf(rows: { lap: number; sector: number; time_s: number; complete: number | boolean }[], n: number): number | null {
  if (n < 1) return null;
  const best = new Map<number, number>();
  for (const r of rows) {
    if (r.lap < 1 || !r.complete) continue;
    const cur = best.get(r.sector);
    if (cur == null || r.time_s < cur) best.set(r.sector, r.time_s);
  }
  let sum = 0;
  for (let k = 1; k <= n; k++) {
    const b = best.get(k);
    if (b == null) return null;
    sum += b;
  }
  return +sum.toFixed(3);
}
