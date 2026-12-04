import { NextResponse } from "next/server";
import { sessionCookie } from "@/lib/jwt";
import { clientKey } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { audit, bumpEpoch } from "@/lib/users";

export const runtime = "nodejs";

/**
 * "Sign out everywhere": every browser's cookie stops working, this one's too.
 * Paired phones use their own keys and stay paired (revoke them under Phones).
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  bumpEpoch(u.id);
  audit("auth.signout_everywhere", { actor: u.id, target: u.id, ip: clientKey(req) });
  const res = NextResponse.json({ ok: true, redirect: "/login" });
  res.cookies.set(sessionCookie("", 0));
  return res;
}
