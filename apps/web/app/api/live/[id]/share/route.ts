import { NextResponse } from "next/server";
import { safeDecode } from "@/lib/ids";
import { createShare, revokeShare } from "@/lib/live";
import { publicUrl } from "@/lib/mail";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Creates (or returns the existing) read-only share link for one of the user's live sessions. */
export async function POST(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = safeDecode((await ctx.params).id) ?? "";
  const token = createShare(u.id, id);
  if (!token) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ url: `${publicUrl(req)}/live/${encodeURIComponent(id)}?share=${token}` });
}

/** Revokes the share link; anyone watching through it is cut off at the next heartbeat. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = safeDecode((await ctx.params).id) ?? "";
  if (!revokeShare(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
