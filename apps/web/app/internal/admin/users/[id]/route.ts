import { NextResponse } from "next/server";
import { adminUser } from "@/lib/admin";
import { internalGate, notFound, posInt } from "@/lib/internal-admin";
import { userDetailJson } from "@/lib/internal-admin-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /internal/admin/users/:id → the user, recentSessions, uploads and storageBytes. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = internalGate(req);
  if (denied) return denied;
  const id = posInt((await ctx.params).id);
  const u = id == null ? null : adminUser(id);
  if (!u) return notFound();
  return NextResponse.json(userDetailJson(u), { headers: { "cache-control": "no-store" } });
}
