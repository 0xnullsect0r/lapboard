import { NextResponse } from "next/server";
import { z } from "zod";
import { ownedSession } from "@/lib/ids";
import { requireUser } from "@/lib/session";
import { setLapStar, setVideoOffset } from "@/lib/sim";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("offset"), value: z.number().min(-5).max(5) }),
  z.object({ action: z.literal("star"), lap: z.number().int().min(0), starred: z.boolean() }),
]);

/** Sim session edits: the telemetry/video offset nudge (re-renders while the raw clip is kept) and a lap's star. */
export async function POST(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = ownedSession(u.id, (await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  if (b.data.action === "offset") {
    const r = setVideoOffset(u.id, id, b.data.value);
    return r.ok ? NextResponse.json({ ok: true, rerender: r.rerender }) : NextResponse.json({ error: "not a sim session" }, { status: 404 });
  }
  const ok = setLapStar(u.id, id, b.data.lap, b.data.starred);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "not a sim session" }, { status: 404 });
}
