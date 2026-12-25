import { NextResponse } from "next/server";
import { all } from "@/lib/db";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** At most this many session names per request (the companion batches). */
const MAX_SESSIONS = 50;

/**
 * GET /api/device/sim/stars?sessions=<name>,<name>: the laps starred on each of the device's user's sim
 * sessions, so the Lapboard Sim companion can upload the clip of a lap starred on the website after the
 * session ended (docs/spec/sim.md, "What gets uploaded"). Names are the upload client ids the companion
 * uses (e.g. `Sim-20261220-093523-aaaa0001`); at most 50 (the rest are ignored). The answer is
 * `{ "<name>": [lapNums...] }` with only the sessions that exist, belong to the user and are sim
 * sessions; a session with no stars maps to `[]`.
 */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const raw = new URL(req.url).searchParams.get("sessions") ?? "";
  const names = [...new Set(raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 200))].slice(0, MAX_SESSIONS);
  const out: Record<string, number[]> = {};
  if (names.length === 0) return NextResponse.json(out);
  const rows = all<{ client_id: string; num: number | null }>(
    `SELECT s.client_id, l.num FROM sessions s LEFT JOIN laps l ON l.session_id = s.id AND l.starred = 1
     WHERE s.user_id = ? AND s.kind = 'sim' AND s.client_id IN (${names.map(() => "?").join(",")}) ORDER BY s.client_id, l.num`,
    d.user_id,
    ...names,
  );
  for (const r of rows) {
    const laps = (out[r.client_id] ??= []);
    if (r.num != null) laps.push(r.num);
  }
  return NextResponse.json(out);
}
