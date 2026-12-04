import { NextResponse } from "next/server";
import { sessionCookie } from "@/lib/jwt";
import { clientKey } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { revokeAllDevices } from "@/lib/tokens";
import { audit, bumpEpoch } from "@/lib/users";

export const runtime = "nodejs";

/**
 * "Sign out everywhere": every browser's cookie stops working, this one's too, and
 * every paired phone is unpaired (its key stops working; pair it again with a new code).
 * Someone who got hold of the account can't keep a way in through a phone token.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  bumpEpoch(u.id);
  const phones = Number(revokeAllDevices(u.id).changes);
  audit("auth.signout_everywhere", { actor: u.id, target: u.id, detail: `devices:${phones}`, ip: clientKey(req) });
  const res = NextResponse.json({ ok: true, redirect: "/login" });
  res.cookies.set(sessionCookie("", 0));
  return res;
}
