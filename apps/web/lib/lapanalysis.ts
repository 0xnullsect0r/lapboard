import "server-only";
import { analyseLaps, analyseLapsOnRoute, type LapAnalysis, lapLine, type LapLine, type RouteRef } from "@/lib/corners";
import { getSessionRow, type Lap, type LeaderLap, sessionLaps, sessionTrace, type Trace } from "@/lib/data";
import { fmtDate } from "@/lib/format";

/**
 * The session page's speed map and corners: every timed lap of the session, plus the
 * track's personal-best lap from another session when there is one (corners are found on
 * that, so their numbers stay the same across sessions); otherwise the session's fastest lap.
 * When the track has a planned route with corners, those are used instead (numbered like the
 * phone's), falling back to the best lap's when no lap follows the route.
 */
export function sessionLapAnalysis(o: {
  uid: number;
  id: string;
  trace: Trace | null;
  laps: Lap[];
  unit: string;
  pb: LeaderLap | undefined;
  word: string;
  timezone: string;
  route?: RouteRef | null;
  /** Applied to the PB session's trace (share links with hideEnds). */
  transform?: (t: Trace) => Trace;
}): { analysis: LapAnalysis; initial: string } | null {
  if (!o.trace) return null;
  const lines: LapLine[] = [];
  for (const l of o.laps) {
    if (l.num < 1 || l.time_s == null) continue;
    const line = lapLine(o.trace, l, o.unit, String(l.num), `${o.word} ${l.num}`);
    if (line) lines.push(line);
  }
  if (!lines.length) return null;
  const fastest = [...lines].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0];
  let bestKey = fastest.key;
  if (o.pb && o.pb.session_id !== o.id && (fastest.time == null || o.pb.time_s < fastest.time)) {
    const row = getSessionRow(o.uid, o.pb.session_id);
    const rt = sessionTrace(o.uid, o.pb.session_id);
    const t = rt && o.transform ? o.transform(rt) : rt;
    const lap = sessionLaps(o.uid, o.pb.session_id).find((q) => q.num === o.pb!.num);
    const line = row && t && lap ? lapLine(t, lap, row.unit, "pb", `PB ${fmtDate(o.pb.started_at, o.timezone, { month: "short", day: "numeric" })}`) : null;
    if (line) {
      lines.push(line);
      bestKey = "pb";
    }
  }
  const analysis = (o.route?.corners.length ? analyseLapsOnRoute(lines, bestKey, o.route) : null) ?? analyseLaps(lines, bestKey);
  return analysis ? { analysis, initial: fastest.key } : null;
}
