import { NextResponse } from "next/server";
import { revokeShareById } from "@/lib/shares";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** Revokes one of the account's links from the phone. Another account's link is 404. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  if (!revokeShareById(d.user_id, Number((await ctx.params).id))) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
