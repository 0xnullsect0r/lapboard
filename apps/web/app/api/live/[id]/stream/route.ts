import { NextResponse } from "next/server";
import { shareValid } from "@/lib/live";
import { liveStream, SSE_HEADERS } from "@/lib/live-stream";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * Server-Sent Events for one live session. The owner's cookie, or a share
 * token for this very session (the proxy lets ?share= through unauthenticated;
 * the check is here).
 */
export async function GET(req: Request, ctx: Ctx) {
  const id = decodeURIComponent((await ctx.params).id);
  const s = await getSession();
  const owner = !!s && !s.mc;
  const token = new URL(req.url).searchParams.get("share");
  if (!owner && !shareValid(id, token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const stream = liveStream(id, { share: owner ? null : token, signal: req.signal });
  if (!stream) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(stream, { headers: SSE_HEADERS });
}
