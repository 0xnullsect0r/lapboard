import { NextResponse } from "next/server";
import { z } from "zod";
import { all, getSettings, now, run, setSettings } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ cars: all("SELECT id, name, notes, created_at FROM cars WHERE user_id = ? ORDER BY name", u.id) });
}

export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const body = z.object({ name: z.string().trim().min(1).max(80), notes: z.string().max(2000).default("") }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Name the car." }, { status: 400 });
  const id = Number(run("INSERT INTO cars (user_id, name, notes, created_at) VALUES (?, ?, ?, ?)", u.id, body.data.name, body.data.notes, now()).lastInsertRowid);
  if (getSettings(u.id).defaultCarId == null) setSettings(u.id, { defaultCarId: id });
  return NextResponse.json({ id });
}
