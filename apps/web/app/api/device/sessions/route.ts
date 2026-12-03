import { NextResponse } from "next/server";
import { all } from "@/lib/db";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** What the server already has, so the app can mark phone recordings as uploaded / rendered. */
export function GET(req: Request) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const rows = all<{ id: string; title: string; status: string; video_status: string; best_lap_s: number | null; track_id: number | null; laps_done: number }>(
    "SELECT id, title, status, video_status, best_lap_s, track_id, laps_done FROM sessions ORDER BY created_at DESC LIMIT 500",
  );
  const files = all<{ session_id: string; kind: string; size: number; received: number }>("SELECT session_id, kind, size, received FROM files");
  const byId = new Map<string, Record<string, { size: number; received: number }>>();
  for (const f of files) {
    const m = byId.get(f.session_id) ?? {};
    m[f.kind] = { size: f.size, received: f.received };
    byId.set(f.session_id, m);
  }
  return NextResponse.json({ sessions: rows.map((r) => ({ ...r, files: byId.get(r.id) ?? {} })) });
}
