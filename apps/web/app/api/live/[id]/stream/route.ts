import { NextResponse } from "next/server";
import { safeDecode } from "@/lib/ids";
import { liveAccess } from "@/lib/live";
import { liveStream, SSE_HEADERS } from "@/lib/live-stream";
import { getUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * Server-Sent Events for one live session. The owner's cookie, or a share
 * token for this very session (the proxy lets ?share= through unauthenticated;
 * the check is here). Someone else's live session is 404, like a missing one.
 */
export async function GET(req: Request, ctx: Ctx) {
  const id = safeDecode((await ctx.params).id) ?? "";
  const u = await getUser();
  const token = new URL(req.url).searchParams.get("share");
  const access = liveAccess(u?.id ?? null, id, token);
  if (!access) return NextResponse.json({ error: u ? "not found" : "unauthorized" }, { status: u ? 404 : 401 });
  const stream = liveStream(id, { share: access === "owner" ? null : token, signal: req.signal });
  if (!stream) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(stream, { headers: SSE_HEADERS });
}
