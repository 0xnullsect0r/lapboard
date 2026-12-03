import { NextResponse } from "next/server";
import { z } from "zod";
import { all, getSettings, now, run, setSettings } from "@/lib/db";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ cars: all("SELECT * FROM cars ORDER BY name") });
}

export async function POST(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = z.object({ name: z.string().trim().min(1).max(80), notes: z.string().max(2000).default("") }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Name the car." }, { status: 400 });
  const id = Number(run("INSERT INTO cars (name, notes, created_at) VALUES (?, ?, ?)", body.data.name, body.data.notes, now()).lastInsertRowid);
  if (getSettings().defaultCarId == null) setSettings({ defaultCarId: id });
  return NextResponse.json({ id });
}
