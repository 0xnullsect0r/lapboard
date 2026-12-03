import { NextResponse } from "next/server";
import { z } from "zod";
import { one, run, setSettings } from "@/lib/db";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

const Body = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(20000).optional(),
  makeDefault: z.boolean().optional(),
  layouts: z.record(z.string(), z.string().trim().min(1).max(60)).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  if (!one("SELECT 1 FROM tracks WHERE id = ?", id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message }, { status: 400 });
  const d = body.data;
  if (d.name !== undefined) {
    const clash = one<{ id: number }>("SELECT id FROM tracks WHERE name = ? AND id != ?", d.name, id);
    if (clash) return NextResponse.json({ error: "Another track already has that name." }, { status: 409 });
    run("UPDATE tracks SET name = ? WHERE id = ?", d.name, id);
  }
  if (d.notes !== undefined) run("UPDATE tracks SET notes = ? WHERE id = ?", d.notes, id);
  if (d.makeDefault) setSettings({ defaultTrackId: id });
  for (const [lid, label] of Object.entries(d.layouts ?? {})) run("UPDATE layouts SET label = ? WHERE id = ? AND track_id = ?", label, Number(lid), id);
  return NextResponse.json({ ok: true });
}
