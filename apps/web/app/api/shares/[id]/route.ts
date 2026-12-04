import { NextResponse } from "next/server";
import { PatchBody } from "@/lib/share-http";
import { getShare, publicShare, revokeShareById, updateShare } from "@/lib/shares";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Changes a link's options, label or expiry. Another user's link is 404. */
export async function PATCH(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  const p = PatchBody.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (!updateShare(u.id, id, p.data)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ share: publicShare(getShare(u.id, id)!) });
}

/** Revokes a link; it stops working at once. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  if (!revokeShareById(u.id, Number((await ctx.params).id))) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
