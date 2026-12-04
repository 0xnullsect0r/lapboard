import { NextResponse } from "next/server";
import { handlePut, trackIdOf } from "@/lib/route-http";
import { getRoute } from "@/lib/route-store";
import { getTrackFull } from "@/lib/tracks";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The track's planned route for the app's nav view: { route | null }; 404 for an unknown (or another user's) track. */
export async function GET(req: Request, ctx: Ctx) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const id = await trackIdOf(ctx);
  if (!getTrackFull(d.user_id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ route: getRoute(d.user_id, id) });
}

/** Same body and answer as the website's PUT (scripts/route-tool.py seeds routes with it). */
export async function PUT(req: Request, ctx: Ctx) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  return handlePut(req, d.user_id, await trackIdOf(ctx));
}
