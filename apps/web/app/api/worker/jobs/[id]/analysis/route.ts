import { NextResponse } from "next/server";
import { Analysis, storeAnalysis } from "@/lib/ingest";
// Registers the georef auto-link that storing a sim analysis runs (docs/spec/sim.md).
import "@/lib/sim-link";
import { finish, getJob, parseOpts } from "@/lib/jobs";
import { isWorker } from "@/lib/tokens";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isWorker(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const job = getJob(Number((await ctx.params).id));
  if (!job || job.kind !== "analyze") return NextResponse.json({ error: "no such job" }, { status: 404 });
  if (job.status !== "running") return NextResponse.json({ error: "job is no longer running" }, { status: 410 });
  const body = Analysis.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    const msg = body.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  const r = storeAnalysis(job.session_id, body.data, parseOpts(job.opts));
  finish(job.id, "done");
  return NextResponse.json({ ok: true, ...r });
}
