import { NextResponse } from "next/server";
import { z } from "zod";
import { getSettings, run, setSettings } from "@/lib/db";
import { ownsCar } from "@/lib/ids";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

export async function PATCH(req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!ownsCar(u.id, id)) return notFound();
  const body = z.object({ name: z.string().trim().min(1).max(80).optional(), notes: z.string().max(2000).optional() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid car." }, { status: 400 });
  if (body.data.name !== undefined) run("UPDATE cars SET name = ? WHERE id = ? AND user_id = ?", body.data.name, id, u.id);
  if (body.data.notes !== undefined) run("UPDATE cars SET notes = ? WHERE id = ? AND user_id = ?", body.data.notes, id, u.id);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number((await ctx.params).id);
  if (!ownsCar(u.id, id)) return notFound();
  run("DELETE FROM cars WHERE id = ? AND user_id = ?", id, u.id);
  if (getSettings(u.id).defaultCarId === id) setSettings(u.id, { defaultCarId: null });
  return NextResponse.json({ ok: true });
}
