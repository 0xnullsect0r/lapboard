import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { getTrackFull, suggestPoints } from "@/lib/tracks";

export const runtime = "nodejs";

/** TrackAddict's points from the newest session's CSV header ({ finish, splits }), or null. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!getTrackFull(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const p = suggestPoints(u.id, id);
  return NextResponse.json(p ? { finish: p.finish, splits: p.splits } : null);
}
