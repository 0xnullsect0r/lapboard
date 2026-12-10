import { NextResponse } from "next/server";
import { auditPage } from "@/lib/admin";
import { internalGate, posInt } from "@/lib/internal-admin";
import { auditJson } from "@/lib/internal-admin-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /internal/admin/audit?before=&limit= → {entries: [{at, actor, action, target, detail}], next}, newest first. */
export function GET(req: Request) {
  const denied = internalGate(req);
  if (denied) return denied;
  const q = new URL(req.url).searchParams;
  const raw = q.get("before");
  const before = raw ? posInt(raw) : null;
  if (raw && before == null) return NextResponse.json({ error: "bad cursor", code: "bad_request" }, { status: 400 });
  const page = auditPage({ before, limit: posInt(q.get("limit")) ?? 100 });
  return NextResponse.json({ entries: page.rows.map(auditJson), next: page.next == null ? null : String(page.next) }, { headers: { "cache-control": "no-store" } });
}
