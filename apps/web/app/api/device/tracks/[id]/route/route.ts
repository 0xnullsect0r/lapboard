import { NextResponse } from "next/server";
import { handlePut, trackIdOf } from "@/lib/route-http";
import { getRoute } from "@/lib/route-store";
import { getTrackFull } from "@/lib/tracks";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The track's planned route for the app's nav view: { route | null }; 404 for an unknown track. */
export async function GET(req: Request, ctx: Ctx) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = await trackIdOf(ctx);
  if (!Number.isInteger(id) || !getTrackFull(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ route: getRoute(id) });
}

/** Same body and answer as the website's PUT (scripts/route-tool.py seeds routes with it). */
export async function PUT(req: Request, ctx: Ctx) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return handlePut(req, await trackIdOf(ctx));
}
