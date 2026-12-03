import { NextResponse } from "next/server";
import { z } from "zod";
import { now, one, run } from "@/lib/db";
import { deleteSession, dropRawVideo } from "@/lib/ingest";
import { enqueue, sessionJobs } from "@/lib/jobs";
import { isSafeId } from "@/lib/names";
import { requireSession } from "@/lib/session";
import { fileSize, rawPath } from "@/lib/storage";
import { setSessionTrack } from "@/lib/tracks";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

async function sid(ctx: Ctx) {
  const id = decodeURIComponent((await ctx.params).id);
  return isSafeId(id) && one("SELECT 1 FROM sessions WHERE id = ?", id) ? id : null;
}

/** Live status for the session page (render progress). */
export async function GET(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = await sid(ctx);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const row = one<{ status: string; video_status: string; status_note: string }>("SELECT status, video_status, status_note FROM sessions WHERE id = ?", id)!;
  return NextResponse.json({ ...row, jobs: sessionJobs(id).slice(0, 5) });
}

const Patch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(20000).optional(),
  car_id: z.number().int().nullable().optional(),
  track_id: z.number().int().positive().nullable().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = await sid(ctx);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = Patch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message }, { status: 400 });
  const d = body.data;
  if (d.title !== undefined) run("UPDATE sessions SET title = ? WHERE id = ?", d.title, id);
  if (d.notes !== undefined) run("UPDATE sessions SET notes = ? WHERE id = ?", d.notes, id);
  if (d.car_id !== undefined) run("UPDATE sessions SET car_id = ? WHERE id = ?", d.car_id, id);
  if (d.track_id !== undefined) {
    if (d.track_id != null && !one("SELECT 1 FROM tracks WHERE id = ?", d.track_id)) return NextResponse.json({ error: "No such track." }, { status: 400 });
    const cur = one<{ track_id: number | null }>("SELECT track_id FROM sessions WHERE id = ?", id)!;
    // A different track means different timing points: re-time the session.
    if (cur.track_id !== d.track_id) setSessionTrack(id, d.track_id);
  }
  run("UPDATE sessions SET updated_at = ? WHERE id = ?", now(), id);
  return NextResponse.json({ ok: true });
}

const Action = z.object({ action: z.enum(["render", "reanalyze", "drop-raw", "delete"]) });

export async function POST(req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = await sid(ctx);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = Action.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  switch (body.data.action) {
    case "render":
      if (!fileSize(rawPath(id, "video"))) return NextResponse.json({ error: "The original video is no longer on the server. Upload it again to re-render." }, { status: 409 });
      enqueue("render", id);
      run("UPDATE sessions SET video_status = 'queued', updated_at = ? WHERE id = ?", now(), id);
      break;
    case "reanalyze":
      enqueue("analyze", id, "queued", undefined, true);
      run("UPDATE sessions SET status = 'analyzing', updated_at = ? WHERE id = ?", now(), id);
      break;
    case "drop-raw":
      dropRawVideo(id);
      break;
    case "delete":
      deleteSession(id);
      return NextResponse.json({ ok: true, redirect: "/sessions" });
  }
  return NextResponse.json({ ok: true });
}
