import { NextResponse } from "next/server";
import { listUsers } from "@/lib/admin";
import { requireAdmin } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin: users, newest first. `?q=` searches email / name / id; `?offset=`. */
export async function GET(req: Request) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const sp = new URL(req.url).searchParams;
  return NextResponse.json(listUsers({ q: sp.get("q") ?? "", offset: Number(sp.get("offset")) || 0 }), { headers: { "cache-control": "no-store" } });
}
