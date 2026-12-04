import { NextResponse } from "next/server";
import { safeDecode } from "@/lib/ids";
import { liveAccess, liveSnapshot } from "@/lib/live";
import { liveMediaStream, MEDIA_HEADERS } from "@/lib/live-media-stream";
import { getUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * The live video of one live session as a chunked binary stream of frames (init, fragments,
 * heartbeats). Same rule as the SSE stream: the owner's cookie, or this session's share token.
 * Someone else's live session is 404, like a missing one.
 */
export async function GET(req: Request, ctx: Ctx) {
  const id = safeDecode((await ctx.params).id) ?? "";
  const u = await getUser();
  const token = new URL(req.url).searchParams.get("share");
  const access = liveAccess(u?.id ?? null, id, token);
  if (!access) return NextResponse.json({ error: u ? "not found" : "unauthorized" }, { status: u ? 404 : 401 });
  if (!liveSnapshot(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(liveMediaStream(id, { share: access === "owner" ? null : token, signal: req.signal }), { headers: MEDIA_HEADERS });
}
