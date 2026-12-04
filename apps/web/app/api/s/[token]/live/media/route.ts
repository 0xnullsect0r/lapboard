import { NextResponse } from "next/server";
import { liveSnapshot } from "@/lib/live";
import { liveMediaStream, MEDIA_HEADERS } from "@/lib/live-media-stream";
import { notFound, shareFromRoute } from "@/lib/share-http";
import { liveTarget, resolveShare } from "@/lib/shares";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };

/** The live video behind a live / live_always link, only when the link includes video. */
export async function GET(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  const sh = shareFromRoute(req, token);
  if (sh instanceof NextResponse) return sh;
  const id = liveTarget(sh);
  if (!id || !sh.options.video || !liveSnapshot(id)) return notFound();
  const valid = () => {
    const now = resolveShare(token);
    return !!now && now.options.video && liveTarget(now) === id;
  };
  return new Response(liveMediaStream(id, { share: null, valid, signal: req.signal }), { headers: { ...MEDIA_HEADERS, "x-robots-tag": "noindex" } });
}
