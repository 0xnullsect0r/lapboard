import { NextResponse } from "next/server";
import { liveStream, SSE_HEADERS } from "@/lib/live-stream";
import { notFound, shareFromRoute } from "@/lib/share-http";
import { liveTarget, resolveShare } from "@/lib/shares";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };

/**
 * The telemetry stream of the live session a live / live_always link shows now. The link is
 * checked again on every heartbeat: revoked, expired or (live_always) a different drive closes it.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  const sh = shareFromRoute(req, token);
  if (sh instanceof NextResponse) return sh;
  const id = liveTarget(sh);
  if (!id) return notFound();
  const valid = () => {
    const now = resolveShare(token);
    return !!now && liveTarget(now) === id && now.options.hideEnds === sh.options.hideEnds;
  };
  const stream = liveStream(id, { share: null, valid, hideEnds: sh.options.hideEnds, signal: req.signal });
  if (!stream) return notFound();
  return new Response(stream, { headers: { ...SSE_HEADERS, "x-robots-tag": "noindex" } });
}
