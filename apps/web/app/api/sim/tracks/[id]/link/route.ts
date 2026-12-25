import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { userSimTrack } from "@/lib/sim";
import { linkFit, linkGeoref, unlink } from "@/lib/sim-link";
import { linkLines } from "@/lib/sim-link-lines";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  trackId: z.number().int().positive(),
  method: z.enum(["georef", "fit"]).default("georef"),
  // Optional start/finish marks for a fit: sim world [x, z] and real [lat, lon].
  marks: z.object({ sim: z.tuple([z.number(), z.number()]), real: z.tuple([z.number(), z.number()]) }).optional(),
});

/** The sim line and the real track's line for the linking step: start/finish first, in driving order. */
export async function GET(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !userSimTrack(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const trackId = Number(new URL(req.url).searchParams.get("track"));
  if (!Number.isInteger(trackId) || trackId <= 0) return NextResponse.json({ error: "Pick a real track." }, { status: 400 });
  const lines = linkLines(u.id, id, trackId);
  if (!lines) return NextResponse.json({ error: "Both tracks need a driven lap before they can be linked." }, { status: 404 });
  return NextResponse.json(lines);
}

/** Link one of the user's sim tracks to one of their real tracks (docs/spec/sim.md, "Linking"). */
export async function POST(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !userSimTrack(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Pick a real track." }, { status: 400 });
  const r = b.data.method === "georef" ? linkGeoref(u.id, id, b.data.trackId) : linkFit(u.id, id, b.data.trackId, b.data.marks);
  if ("error" in r) return NextResponse.json(r, { status: 400 });
  return NextResponse.json({ ok: true, link: r });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !unlink(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
