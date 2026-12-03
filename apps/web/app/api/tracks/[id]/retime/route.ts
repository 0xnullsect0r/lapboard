import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import { getTrackFull, retimeTrack } from "@/lib/tracks";

export const runtime = "nodejs";

/** { render?: boolean } → { queued: n }: re-analyses every session on the track with its current points. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  if (!getTrackFull(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = z.object({ render: z.boolean().optional() }).safeParse((await req.json().catch(() => ({}))) ?? {});
  if (!body.success) return NextResponse.json({ error: "render must be true or false" }, { status: 400 });
  return NextResponse.json(retimeTrack(id, body.data.render ?? false));
}
