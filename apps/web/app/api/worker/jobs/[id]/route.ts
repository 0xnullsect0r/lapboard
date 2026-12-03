import { NextResponse } from "next/server";
import { z } from "zod";
import { now, run } from "@/lib/db";
import { finish, getJob, heartbeat } from "@/lib/jobs";
import { isWorker } from "@/lib/tokens";

export const runtime = "nodejs";

const Body = z.object({ progress: z.number().min(0).max(1).optional(), failed: z.string().max(4000).optional() });

/** Heartbeat with progress, or report a failure. A 410 tells the worker to stop (job cancelled or reassigned). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isWorker(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const job = getJob(Number((await ctx.params).id));
  if (!job) return NextResponse.json({ error: "no such job" }, { status: 404 });
  if (job.status !== "running") return NextResponse.json({ error: "job is no longer running" }, { status: 410 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  if (body.data.failed != null) {
    finish(job.id, "failed", body.data.failed);
    if (job.kind === "analyze") run("UPDATE sessions SET status = 'failed', status_note = ?, updated_at = ? WHERE id = ?", body.data.failed.slice(0, 500), now(), job.session_id);
    else run("UPDATE sessions SET video_status = 'failed', updated_at = ? WHERE id = ?", now(), job.session_id);
    return NextResponse.json({ ok: true });
  }
  heartbeat(job.id, body.data.progress);
  return NextResponse.json({ ok: true });
}
