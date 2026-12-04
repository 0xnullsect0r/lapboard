import { NextResponse } from "next/server";
import { z } from "zod";
import { allowAttempt, clientKey, countAttempt, isLimited } from "@/lib/ratelimit";
import { issueSession } from "@/lib/session";
import { audit, checkPassword, findUserByEmail, needsSetup, normEmail, passHash } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ email: z.string().trim().min(1).max(254), password: z.string().min(1).max(1024) });
const WRONG = "Wrong email or password.";
const SLOW = "Too many attempts. Wait a few minutes.";

/**
 * Email + password → session cookie. Rate limited per client address (8 per 5 min,
 * then doubling) and per account (failures only, so someone else's guesses can't
 * lock the owner out for long). The error never says which part was wrong.
 * (A second step for TOTP / passkeys hooks in here: docs/spec/accounts.md.)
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
  audit("auth.login", { actor: user.id, target: user.id, ip });
  return issueSession(NextResponse.json({ ok: true, verified: user.email_verified_at != null }), user);
}
