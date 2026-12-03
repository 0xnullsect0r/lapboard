import { NextResponse } from "next/server";
import { completeUpload } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { uploaderFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await uploaderFromRequest(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = decodeURIComponent((await ctx.params).id);
  if (!isSafeId(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  const r = completeUpload(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ ok: true, session: id, url: `/sessions/${encodeURIComponent(id)}` });
}
