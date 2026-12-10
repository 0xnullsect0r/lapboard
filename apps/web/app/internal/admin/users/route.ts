import { NextResponse } from "next/server";
import { usersPage } from "@/lib/admin";
import { internalGate, posInt } from "@/lib/internal-admin";
import { userJson } from "@/lib/internal-admin-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /internal/admin/users?q=&limit=&cursor= → {users, next}: newest first; `next` is the cursor of the next page or null. */
export function GET(req: Request) {
  const denied = internalGate(req);
  if (denied) return denied;
  const q = new URL(req.url).searchParams;
  const cursor = q.get("cursor");
  const before = cursor ? posInt(cursor) : null;
  if (cursor && before == null) return NextResponse.json({ error: "bad cursor", code: "bad_request" }, { status: 400 });
  const limit = posInt(q.get("limit")) ?? 50;
  const page = usersPage({ q: q.get("q") ?? "", limit, before });
  return NextResponse.json({ users: page.rows.map(userJson), next: page.next == null ? null : String(page.next) }, { headers: { "cache-control": "no-store" } });
}
