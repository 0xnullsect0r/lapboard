import { NextResponse } from "next/server";
import { all, getSettings } from "@/lib/db";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

/** Everything except videos and raw files, as one JSON download. */
export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const dump = {
    exported_at: new Date().toISOString(),
    settings: getSettings(),
    tracks: all("SELECT * FROM tracks"),
    layouts: all("SELECT * FROM layouts"),
    cars: all("SELECT * FROM cars"),
    sessions: all("SELECT * FROM sessions"),
    laps: all("SELECT * FROM laps"),
    sectors: all("SELECT * FROM sectors"),
    channels: all("SELECT * FROM channels"),
  };
  return new NextResponse(JSON.stringify(dump, null, 1), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="lapboard-${new Date().toISOString().slice(0, 10)}.json"` },
  });
}
