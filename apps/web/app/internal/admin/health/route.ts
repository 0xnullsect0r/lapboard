import { NextResponse } from "next/server";
import { internalGate } from "@/lib/internal-admin";
import { healthJson } from "@/lib/internal-admin-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /internal/admin/health → {version, worker: {queued, running, failed, lastSeenAt}, disk: {freeBytes, totalBytes}, mail: {configured, pending, lastError, held, sentLastHour, hourlyCap}}. */
export function GET(req: Request) {
  const denied = internalGate(req);
  if (denied) return denied;
  return NextResponse.json(healthJson(), { headers: { "cache-control": "no-store" } });
}
