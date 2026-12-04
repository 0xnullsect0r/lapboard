import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, SLOW } from "@/lib/auth-flow";
import { has2fa, newRecoveryCodes } from "@/lib/mfa";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { audit, checkPassword, passHash } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ password: z.string().max(1024) });

/** New recovery codes (the old ones stop working). Needs the password; shown once. */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const ip = clientKey(req);
  if (!allowAttempt(`reauth:${u.id}`, 5, 15 * 60_000)) return jsonError(SLOW, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid input.");
  if (!has2fa(u.id)) return jsonError("Recovery codes come with two-step sign-in. Turn on the authenticator app or add a passkey first.");
  if (!(await checkPassword(passHash(u.id), parsed.data.password))) {
    audit("auth.reauth_failed", { actor: u.id, target: u.id, detail: "recovery codes", ip });
    return jsonError("Your password is wrong.", 403);
  }
  const codes = newRecoveryCodes(u.id);
  audit("auth.recovery_regenerated", { actor: u.id, target: u.id, ip });
  return NextResponse.json({ ok: true, recoveryCodes: codes });
}
