import { NextResponse } from "next/server";
import { sessionByClientId } from "@/lib/ids";
import { deleteSession } from "@/lib/ingest";
import { patchSession } from "@/lib/session-edit";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The app's "delete from server too": drops the session (laps, jobs, files rows cascade) and its folder. `id` is the client id. */
export async function DELETE(req: Request, ctx: Ctx) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const id = sessionByClientId(d.user_id, (await ctx.params).id);
  if (!id || !deleteSession(d.user_id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/** The app's Details form: title, notes, car_id, track_id, exactly like the website's PATCH. */
export async function PATCH(req: Request, ctx: Ctx) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const id = sessionByClientId(d.user_id, (await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const r = patchSession(d.user_id, id, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
