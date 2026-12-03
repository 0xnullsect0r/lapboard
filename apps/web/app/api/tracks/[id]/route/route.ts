import { NextResponse } from "next/server";
import { handlePut, routeFail, trackIdOf } from "@/lib/route-http";
import { deleteRoute, getRoute } from "@/lib/route-store";
import { requireSession } from "@/lib/session";
import { getTrackFull } from "@/lib/tracks";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The track's planned route (docs/spec/navigation.md): { route | null }. */
export async function GET(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = await trackIdOf(ctx);
  if (!Number.isInteger(id) || !getTrackFull(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ route: getRoute(id) });
}

/** { points, roadNames?, sideRoads?, source } → resampled, corners computed, stored: { route }. */
export async function PUT(req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return handlePut(req, await trackIdOf(ctx));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  try {
    deleteRoute(await trackIdOf(ctx));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return routeFail(e);
  }
}
