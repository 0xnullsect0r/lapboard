import { NextResponse } from "next/server";
import { routeFail, trackIdOf } from "@/lib/route-http";
import { fetchSideRoads } from "@/lib/route-store";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";
export const maxDuration = 75;

/**
 * Fills the route's side roads and road names from OpenStreetMap (one Overpass request, 60 s
 * timeout): { route }. 502 with the reason when Overpass fails; the route is kept.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  try {
    return NextResponse.json({ route: await fetchSideRoads(u.id, await trackIdOf(ctx)) });
  } catch (e) {
    return routeFail(e);
  }
}
