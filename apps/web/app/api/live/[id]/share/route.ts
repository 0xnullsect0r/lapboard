import { NextResponse } from "next/server";
import { createShare, revokeShare } from "@/lib/live";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The page a share token opens, on the address the browser used (behind the proxy too). */
function shareUrl(req: Request, id: string, token: string): string {
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
  const proto = (req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "")).split(",")[0].trim();
  return `${proto}://${host}/live/${encodeURIComponent(id)}?share=${token}`;
}

/** Creates (or returns the existing) read-only share link for one live session. */
export async function POST(req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = decodeURIComponent((await ctx.params).id);
  const token = createShare(id);
  if (!token) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ url: shareUrl(req, id, token) });
}

/** Revokes the share link; anyone watching through it is cut off at the next heartbeat. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = decodeURIComponent((await ctx.params).id);
  if (!revokeShare(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
