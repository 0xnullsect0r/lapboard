import { NextResponse } from "next/server";
import { stats } from "@/lib/admin";
import { internalGate } from "@/lib/internal-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /internal/admin/stats → {users, sessions, uploads}: counts to compare before and after a move. */
export function GET(req: Request) {
  const denied = internalGate(req);
  if (denied) return denied;
  return NextResponse.json(stats(), { headers: { "cache-control": "no-store" } });
}
