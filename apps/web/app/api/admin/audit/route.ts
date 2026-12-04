import { NextResponse } from "next/server";
import { auditLog } from "@/lib/admin";
import { requireAdmin } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin: the audit log. `?action=` prefix, `?user=` id or email (actor or target), `?page=`. */
export async function GET(req: Request) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const sp = new URL(req.url).searchParams;
  return NextResponse.json(auditLog({ action: sp.get("action") ?? "", user: sp.get("user") ?? "", page: Number(sp.get("page")) || 1 }), {
    headers: { "cache-control": "no-store" },
  });
}
