import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { passkeyAddedMail } from "@/lib/account-mail";
import { cookieFrom, jsonError, ReauthFields, reauthWith, SLOW } from "@/lib/auth-flow";
import { publicUrl, queueMail } from "@/lib/mail";
import { newRecoveryCodes, recoveryLeft } from "@/lib/mfa";
import { CHALLENGE_COOKIE, challengeCookie, finishRegistration, listPasskeys, registrationOptions, takeChallenge } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { requireUser, unverified } from "@/lib/session";
import { audit, isVerified } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("step", [
  z.object({ step: z.literal("options"), ...ReauthFields }),
  z.object({ step: z.literal("finish"), name: z.string().trim().max(60), response: z.record(z.string(), z.unknown()) }),
]);

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ passkeys: listPasskeys(u.id) });
}

/**
 * Adds a passkey: "options" (needs re-authentication: the password, plus a second factor
 * when the account has one; the challenge goes in a cookie), then "finish" with the
 * browser's response. Only for a confirmed email address, so nobody can plant a passkey
 * in an account made with someone else's address. The first second factor on an
 * account also gets 10 recovery codes (shown once). Mails the account.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  if (!isVerified(u)) return unverified();
  const ip = clientKey(req);
  if (!allowAttempt(`passkey-add:${u.id}`, 20, 15 * 60_000)) return jsonError(SLOW, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid input.");
  const b = parsed.data;

  if (b.step === "options") {
    const denied = await reauthWith(req, u, b, ip, "passkey add");
    if (denied) return denied;
    const { options, cookie } = await registrationOptions(req, u);
    const res = NextResponse.json({ options });
    res.cookies.set(challengeCookie(cookie));
    return res;
  }

  const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "register");
  if (!ch || ch.uid !== u.id) return jsonError("That took too long. Try again.");
  const r = await finishRegistration(req, u.id, ch.challenge, b.response as unknown as RegistrationResponseJSON, b.name);
  if ("error" in r) return jsonError(r.error);
  const name = b.name || "Passkey";
  audit("auth.passkey_added", { actor: u.id, target: u.id, detail: name, ip });
  queueMail(passkeyAddedMail(u.email, publicUrl(req), name));
  const body: Record<string, unknown> = { ok: true, id: r.id };
  if (recoveryLeft(u.id) === 0) body.recoveryCodes = newRecoveryCodes(u.id);
  const res = NextResponse.json(body);
  res.cookies.set(challengeCookie("", 0));
  return res;
}
