import { NextResponse } from "next/server";
import { renderDone } from "@/lib/ingest";
import { finish, getJob } from "@/lib/jobs";
import { fileSize, renderPath } from "@/lib/storage";
import { isWorker } from "@/lib/tokens";

export const runtime = "nodejs";

/** The render is in place at render/overlay.mp4 (written to the shared volume or uploaded). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isWorker(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const job = getJob(Number((await ctx.params).id));
  if (!job || job.kind !== "render") return NextResponse.json({ error: "no such job" }, { status: 404 });
  if (job.status !== "running") return NextResponse.json({ error: "job is no longer running" }, { status: 410 });
  if (fileSize(renderPath(job.session_id)) === 0) return NextResponse.json({ error: "render output missing" }, { status: 409 });
  renderDone(job.session_id);
  finish(job.id, "done");
  return NextResponse.json({ ok: true });
}
