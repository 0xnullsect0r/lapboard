import { NextResponse } from "next/server";
import { jsonError } from "@/lib/auth-flow";
import { passkeyCount } from "@/lib/mfa";
import { authenticationOptions, challengeCookie } from "@/lib/passkeys";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

/** Passkey options for confirming a dangerous change (turning 2FA off, deleting the account). */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  if (passkeyCount(u.id) === 0) return jsonError("You have no passkeys.");
  const { options, cookie } = await authenticationOptions(req, "reauth", u.id);
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}
