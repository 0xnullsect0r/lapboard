import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { getTrackFull, referenceLines } from "@/lib/tracks";

export const runtime = "nodejs";

/** ?sessions=5 → { lines: [{ sessionId, startedAt, points: [[lat, lon], …] }] }, newest first. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!getTrackFull(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const n = Number(new URL(req.url).searchParams.get("sessions") ?? 5);
  return NextResponse.json({ lines: referenceLines(u.id, id, Number.isFinite(n) ? n : 5) });
}
