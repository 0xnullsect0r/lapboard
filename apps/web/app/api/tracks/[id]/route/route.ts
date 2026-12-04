import { NextResponse } from "next/server";
import { handlePut, routeFail, trackIdOf } from "@/lib/route-http";
import { deleteRoute, getRoute } from "@/lib/route-store";
import { requireUser } from "@/lib/session";
import { getTrackFull } from "@/lib/tracks";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The track's planned route (docs/spec/navigation.md): { route | null }. */
export async function GET(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = await trackIdOf(ctx);
  if (!Number.isInteger(id) || !getTrackFull(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ route: getRoute(u.id, id) });
}

/** { points, roadNames?, sideRoads?, source } → resampled, corners computed, stored: { route }. */
export async function PUT(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return handlePut(req, u.id, await trackIdOf(ctx));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  try {
    deleteRoute(u.id, await trackIdOf(ctx));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return routeFail(e);
  }
}
