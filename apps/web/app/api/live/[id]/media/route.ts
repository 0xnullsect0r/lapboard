import { NextResponse } from "next/server";
import { liveSnapshot, shareValid } from "@/lib/live";
import { liveMediaStream, MEDIA_HEADERS } from "@/lib/live-media-stream";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * The live video of one live session as a chunked binary stream of frames (init, fragments,
 * heartbeats). Same rule as the SSE stream: the owner's cookie, or this session's share token.
 */
export async function GET(req: Request, ctx: Ctx) {
  const id = decodeURIComponent((await ctx.params).id);
  const s = await getSession();
  const owner = !!s && !s.mc;
  const token = new URL(req.url).searchParams.get("share");
  if (!owner && !shareValid(id, token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!liveSnapshot(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(liveMediaStream(id, { share: owner ? null : token, signal: req.signal }), { headers: MEDIA_HEADERS });
}
