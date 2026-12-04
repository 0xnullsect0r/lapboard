import { NextResponse } from "next/server";
import { z } from "zod";
import { allowAttempt, clientKey, countAttempt, isLimited } from "@/lib/ratelimit";
import { completeLogin } from "@/lib/auth-flow";
import { has2fa, passkeyCount, pendingCookie, signPending, totpEnabled } from "@/lib/mfa";
import { audit, checkPassword, findUserByEmail, needsSetup, normEmail, passHash } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ email: z.string().trim().min(1).max(254), password: z.string().min(1).max(1024) });
const WRONG = "Wrong email or password.";
const SLOW = "Too many attempts. Wait a few minutes.";

/**
 * Email + password → session cookie. Rate limited per client address (8 per 5 min,
 * then doubling) and per account (failures only, so someone else's guesses can't
 * lock the owner out for long). The error never says which part was wrong.
 *
 * With TOTP or a passkey on the account, the right password doesn't sign in yet:
 * it sets a 5-minute pending cookie (lb_pending, httpOnly, /api/auth only) and
 * answers `{ second: { totp, passkey } }`; /api/auth/login/second (a code) or
 * /api/auth/passkey/verify (purpose "second") finishes the sign-in.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`login:${ip}`)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  const email = normEmail(parsed.data.email);
  if (isLimited(`login-acct:${email}`)) return NextResponse.json({ error: SLOW }, { status: 429 });

  const user = findUserByEmail(email);
  const ok = await checkPassword(user && !user.disabled_at ? passHash(user.id) : null, parsed.data.password);
  if (!ok || !user) {
    countAttempt(`login-acct:${email}`);
    audit("auth.login_failed", { target: user?.id ?? null, detail: user ? "" : "unknown email", ip });
    const body: Record<string, unknown> = { error: WRONG };
    if (needsSetup()) body.setup = true;
    return NextResponse.json(body, { status: 401 });
  }
  if (has2fa(user.id)) {
    const { token } = await signPending(user.id, user.epoch);
    audit("auth.password_ok", { target: user.id, detail: "second step needed", ip });
    const res = NextResponse.json({ ok: false, second: { totp: totpEnabled(user.id), passkey: passkeyCount(user.id) > 0 } });
    res.cookies.set(pendingCookie(token));
    return res;
  }
  return completeLogin(user, "password", ip);
}
