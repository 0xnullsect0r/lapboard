import { NextResponse } from "next/server";
import { run } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { issueText, PatchTrackBody } from "@/lib/trackdef";
import { deleteTrack, getTrackFull, TrackError, updateTrack } from "@/lib/tracks";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const fail = (e: unknown) => {
  if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
  throw e;
};

export async function GET(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const t = getTrackFull(Number((await ctx.params).id));
  return t ? NextResponse.json(t) : NextResponse.json({ error: "not found" }, { status: 404 });
}

/** { name?, notes?, makeDefault?, definition? (null clears) } → { ok, version } */
export async function PATCH(req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  const body = PatchTrackBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    const { layouts, ...rest } = body.data;
    const r = updateTrack(id, rest);
    for (const [lid, label] of Object.entries(layouts ?? {})) run("UPDATE layouts SET label = ? WHERE id = ? AND track_id = ?", label, Number(lid), id);
    return NextResponse.json({ ok: true, version: r.version });
  } catch (e) {
    return fail(e);
  }
}

/** Only an empty track can go: 409 names how many sessions are still on it. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  try {
    deleteTrack(Number((await ctx.params).id));
    return NextResponse.json({ ok: true, redirect: "/tracks" });
  } catch (e) {
    return fail(e);
  }
}
