import { NextResponse } from "next/server";
import { z } from "zod";
import { run } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

const Body = z.object({ name: z.string().trim().max(80) });

/** The display name. */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Names can be up to 80 characters." }, { status: 400 });
  run("UPDATE users SET name = ? WHERE id = ?", parsed.data.name, u.id);
  return NextResponse.json({ ok: true });
}
