import { NextResponse } from "next/server";
import { all, getSettings } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

/** Everything of the signed-in user's except videos and raw files, as one JSON download. */
export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const uid = u.id;
  const dump = {
    exported_at: new Date().toISOString(),
    account: { email: u.email, name: u.name },
    settings: getSettings(uid),
    tracks: all("SELECT id, name, notes, created_at, definition, def_version FROM tracks WHERE user_id = ?", uid),
    layouts: all("SELECT l.* FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE t.user_id = ?", uid),
    routes: all("SELECT r.* FROM track_routes r JOIN tracks t ON t.id = r.track_id WHERE t.user_id = ?", uid),
    cars: all("SELECT id, name, notes, created_at FROM cars WHERE user_id = ?", uid),
    sessions: all("SELECT * FROM sessions WHERE user_id = ?", uid),
    laps: all("SELECT l.* FROM laps l JOIN sessions s ON s.id = l.session_id WHERE s.user_id = ?", uid),
    sectors: all("SELECT x.* FROM sectors x JOIN sessions s ON s.id = x.session_id WHERE s.user_id = ?", uid),
    channels: all("SELECT col, config FROM user_channels WHERE user_id = ?", uid),
  };
  return new NextResponse(JSON.stringify(dump, null, 1), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="lapboard-${new Date().toISOString().slice(0, 10)}.json"` },
  });
}
