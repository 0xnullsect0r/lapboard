import { NextResponse } from "next/server";
import { safeDecode, sessionByClientId } from "@/lib/ids";
import { completeUpload } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { uploaderFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * All files in: queue the analysis. `id` is the client id; `url` is the website's page for it.
 * A video that is only partly received (the phone stopped after a 507) is marked dropped and
 * the telemetry is processed; `videoDropped: true` says so.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const who = await uploaderFromRequest(req);
  if (who instanceof NextResponse) return who;
  const raw = (await ctx.params).id;
  const cid = safeDecode(raw);
  if (cid == null || !isSafeId(cid)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  const id = sessionByClientId(who.uid, raw);
  if (!id) return NextResponse.json({ error: "No such upload." }, { status: 404 });
  const r = completeUpload(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ ok: true, session: cid, url: `/sessions/${encodeURIComponent(id)}`, videoDropped: r.videoDropped });
}
