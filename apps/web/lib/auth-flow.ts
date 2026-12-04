import "server-only";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkCode, endPending, has2fa, PENDING_TRIES, pendingCookie, readPending, type Pending, PENDING_COOKIE } from "@/lib/mfa";
import { CHALLENGE_COOKIE, challengeCookie, finishAuthentication, takeChallenge } from "@/lib/passkeys";
import { allowAttempt, isLimited } from "@/lib/ratelimit";
import { issueSession } from "@/lib/session";
import { audit, checkPassword, getUserById, passHash, sessionSalt, type User } from "@/lib/users";

/** Shared steps of sign-in and re-authentication (route handlers only). */

export function cookieFrom(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export const SLOW = "Too many attempts. Wait a few minutes.";

/** Issues the session cookie and clears the pending / challenge cookies. */
export async function completeLogin(user: User, method: string, ip: string, body: Record<string, unknown> = {}): Promise<NextResponse> {
  audit("auth.login", { actor: user.id, target: user.id, detail: method, ip });
  const res = NextResponse.json({ ok: true, verified: user.email_verified_at != null, ...body });
  res.cookies.set(pendingCookie("", 0));
  res.cookies.set(challengeCookie("", 0));
  return issueSession(res, user);
}

/** The pending sign-in this browser holds, if still valid for a usable account. */
export async function pendingFrom(req: Request): Promise<{ p: Pending; user: User } | null> {
  const p = await readPending(cookieFrom(req, PENDING_COOKIE));
  if (!p) return null;
  const user = getUserById(p.uid);
  if (!user || user.disabled_at != null || user.epoch !== p.ep || sessionSalt(user.id) !== p.ss) return null;
  return { p, user };
}

/**
 * Counts one wrong second-step try. After PENDING_TRIES the pending sign-in is
 * dead and the password must be entered again; failures also count per account.
 */
export function failSecondStep(p: Pending, ip: string, how: string): NextResponse {
  const triesLeft = allowAttempt(`2fa:${p.jti}`, PENDING_TRIES - 1, 5 * 60_000);
  allowAttempt(`2fa-acct:${p.uid}`, 10, 15 * 60_000);
  audit("auth.second_step_failed", { target: p.uid, detail: how, ip });
  if (!triesLeft) {
    endPending(p.jti);
    const res = NextResponse.json({ error: "Too many wrong codes. Sign in again.", restart: true }, { status: 401 });
    res.cookies.set(pendingCookie("", 0));
    return res;
  }
  return NextResponse.json({ error: "That code didn't work." }, { status: 401 });
}

export const secondStepLimited = (p: Pending) => isLimited(`2fa-acct:${p.uid}`, 10);

/**
 * Re-authentication for dangerous changes (adding or removing a passkey, turning
 * the authenticator app on or off, a pairing code from an old session, deleting the
 * account): the password, plus a second factor when the account has one (a
 * TOTP or recovery code, or a passkey assertion made for purpose "reauth").
 * Returns an error response, or null when it passed.
 */
export async function reauth(
  req: Request,
  user: User,
  o: { password?: string; code?: string; passkey?: AuthenticationResponseJSON },
  ip: string,
  what: string,
): Promise<NextResponse | null> {
  if (!allowAttempt(`reauth:${user.id}`, 5, 15 * 60_000)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const fail = (msg: string) => {
    audit("auth.reauth_failed", { actor: user.id, target: user.id, detail: what, ip });
    return NextResponse.json({ error: msg }, { status: 403 });
  };
  if (!o.password || !(await checkPassword(passHash(user.id), o.password))) return fail("Your password is wrong.");
  if (!has2fa(user.id)) return null;
  if (o.code && checkCode(user.id, o.code)) return null;
  if (o.passkey) {
    const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "reauth");
    if (ch && ch.uid === user.id && (await finishAuthentication(req, ch.challenge, o.passkey, user.id)) === user.id) return null;
    return fail("The passkey didn't work.");
  }
  return fail(o.code ? "That code didn't work." : "Enter a code from your authenticator app or a recovery code, or use a passkey.");
}

/** The re-authentication fields a request body may carry (see reauth()). */
export const ReauthFields = {
  password: z.string().max(1024).optional(),
  code: z.string().trim().max(40).optional(),
  passkey: z.record(z.string(), z.unknown()).optional(),
};
export type ReauthInput = { password?: string; code?: string; passkey?: Record<string, unknown> };

/** reauth() with the fields of a parsed body. */
export const reauthWith = (req: Request, user: User, b: ReauthInput, ip: string, what: string) =>
  reauth(req, user, { password: b.password, code: b.code, passkey: b.passkey as unknown as AuthenticationResponseJSON | undefined }, ip, what);

export const jsonError =(error: string, status = 400) => NextResponse.json({ error }, { status });
