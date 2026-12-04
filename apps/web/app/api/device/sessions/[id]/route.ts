import { NextResponse } from "next/server";
import { deleteSession } from "@/lib/ingest";
import { existingSession, patchSession } from "@/lib/session-edit";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The app's "delete from server too": drops the session (laps, jobs, files rows cascade) and its folder. */
export async function DELETE(req: Request, ctx: Ctx) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = existingSession((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  deleteSession(id);
  return NextResponse.json({ ok: true });
}

/** The app's Details form: title, notes, car_id, track_id, exactly like the website's PATCH. */
export async function PATCH(req: Request, ctx: Ctx) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = existingSession((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const r = patchSession(id, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
