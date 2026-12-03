import { NextResponse } from "next/server";
import { z } from "zod";
import { getSettings, run, setSettings } from "@/lib/db";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  const body = z.object({ name: z.string().trim().min(1).max(80).optional(), notes: z.string().max(2000).optional() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid car." }, { status: 400 });
  if (body.data.name !== undefined) run("UPDATE cars SET name = ? WHERE id = ?", body.data.name, id);
  if (body.data.notes !== undefined) run("UPDATE cars SET notes = ? WHERE id = ?", body.data.notes, id);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number((await ctx.params).id);
  run("DELETE FROM cars WHERE id = ?", id);
  if (getSettings().defaultCarId === id) setSettings({ defaultCarId: null });
  return NextResponse.json({ ok: true });
}
