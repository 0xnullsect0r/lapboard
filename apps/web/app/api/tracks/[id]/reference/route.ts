import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { getTrackFull, referenceLines } from "@/lib/tracks";

export const runtime = "nodejs";

/** ?sessions=5 → { lines: [{ sessionId, startedAt, points: [[lat, lon], …] }] }, newest first. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  if (!getTrackFull(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const n = Number(new URL(req.url).searchParams.get("sessions") ?? 5);
  return NextResponse.json({ lines: referenceLines(id, Number.isFinite(n) ? n : 5) });
}
