import { NextResponse } from "next/server";
import { one } from "@/lib/db";
import { deleteSession } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** The app's "delete from server too": drops the session (laps, jobs, files rows cascade) and its folder. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = decodeURIComponent((await ctx.params).id);
  if (!isSafeId(id) || !one("SELECT 1 FROM sessions WHERE id = ?", id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  deleteSession(id);
  return NextResponse.json({ ok: true });
}
