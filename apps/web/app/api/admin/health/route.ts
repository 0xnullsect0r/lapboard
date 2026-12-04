import { NextResponse } from "next/server";
import { health } from "@/lib/admin";
import { requireAdmin } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin: disk, database, storage by kind, worker queue, live, outbox, signups/activity, errors. */
export async function GET() {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  return NextResponse.json(health(), { headers: { "cache-control": "no-store" } });
}
