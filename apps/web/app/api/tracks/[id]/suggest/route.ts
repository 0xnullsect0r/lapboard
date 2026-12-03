import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { getTrackFull, suggestPoints } from "@/lib/tracks";

export const runtime = "nodejs";

/** TrackAddict's points from the newest session's CSV header ({ finish, splits }), or null. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  if (!getTrackFull(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const p = suggestPoints(id);
  return NextResponse.json(p ? { finish: p.finish, splits: p.splits } : null);
}
