import { NextResponse } from "next/server";
import { getJob, heartbeat } from "@/lib/jobs";
import { fileSize, promote, renderPath, writeChunk } from "@/lib/storage";
import { isWorker } from "@/lib/tokens";

export const runtime = "nodejs";

const CHUNK = 64 * 1024 * 1024;

/**
 * Remote workers upload the finished render here in chunks: PUT ?offset=N,
 * then ?offset=N&final=1 on the last one, which moves it into place.
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isWorker(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const job = getJob(Number((await ctx.params).id));
  if (!job || job.kind !== "render" || job.status !== "running") return NextResponse.json({ error: "no running render job" }, { status: 410 });
  const q = new URL(req.url).searchParams;
  const offset = Number(q.get("offset") ?? "NaN");
  const part = renderPath(job.session_id) + ".part";
  const have = offset === 0 ? 0 : fileSize(part);
  if (!Number.isInteger(offset) || offset !== have) return NextResponse.json({ error: "offset mismatch", received: have }, { status: 409 });
  try {
    await writeChunk(part, offset, req.body, CHUNK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOSPC" || code === "EDQUOT") return NextResponse.json({ error: "The server is out of disk space." }, { status: 507 });
    if (e instanceof Error && e.message === "chunk too large") return NextResponse.json({ error: "chunk too large" }, { status: 413 });
    return NextResponse.json({ error: `Server could not save the chunk: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }
  heartbeat(job.id);
  if (q.get("final") === "1") await promote(part, renderPath(job.session_id));
  return NextResponse.json({ received: fileSize(q.get("final") === "1" ? renderPath(job.session_id) : part) });
}
