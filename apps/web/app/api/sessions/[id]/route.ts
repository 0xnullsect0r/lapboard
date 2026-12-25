import { NextResponse } from "next/server";
import { z } from "zod";
import { now, one, run } from "@/lib/db";
import { ownedSession } from "@/lib/ids";
import { deleteSession, dropRawVideo } from "@/lib/ingest";
import { enqueue, sessionJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { fileSize, rawPath } from "@/lib/storage";
import { patchSession } from "@/lib/session-edit";
import { enqueueSimRender } from "@/lib/sim";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

/** Live status for the session page (render progress). */
export async function GET(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = ownedSession(u.id, (await ctx.params).id);
  if (!id) return notFound();
  const row = one<{ status: string; video_status: string; status_note: string }>("SELECT status, video_status, status_note FROM sessions WHERE id = ? AND user_id = ?", id, u.id)!;
  return NextResponse.json({ ...row, jobs: sessionJobs(u.id, id).slice(0, 5) });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = ownedSession(u.id, (await ctx.params).id);
  if (!id) return notFound();
  const r = patchSession(u.id, id, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}

const Action = z.object({ action: z.enum(["render", "reanalyze", "drop-raw", "delete"]) });

export async function POST(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = ownedSession(u.id, (await ctx.params).id);
  if (!id) return notFound();
  const body = Action.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  switch (body.data.action) {
    case "render":
      if (!fileSize(rawPath(id, "video"))) return NextResponse.json({ error: "The original video is no longer on the server. Upload it again from the phone to re-render." }, { status: 409 });
      // Sim clip renders go through the auto-throttle (30 fps while the sim render queue is backed up).
      if (one("SELECT 1 AS x FROM sessions WHERE id = ? AND kind = 'sim'", id)) enqueueSimRender(id);
      else enqueue("render", id);
      run("UPDATE sessions SET video_status = 'queued', updated_at = ? WHERE id = ? AND user_id = ?", now(), id, u.id);
      break;
    case "reanalyze":
      enqueue("analyze", id, "queued", undefined, true);
      run("UPDATE sessions SET status = 'analyzing', updated_at = ? WHERE id = ? AND user_id = ?", now(), id, u.id);
      break;
    case "drop-raw":
      dropRawVideo(id, "user");
      break;
    case "delete":
      {
        const sim = one("SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ? AND kind = 'sim'", id, u.id);
        if (!deleteSession(u.id, id)) return notFound();
        return NextResponse.json({ ok: true, redirect: sim ? "/sim" : "/sessions" });
      }
  }
  return NextResponse.json({ ok: true });
}
