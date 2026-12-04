import { NextResponse } from "next/server";
import { z } from "zod";
import { twoFactorMail } from "@/lib/account-mail";
import { jsonError, reauth, ReauthFields, reauthWith, SLOW } from "@/lib/auth-flow";
import { beginTotp, confirmTotp, disableTotp, totpEnabled } from "@/lib/mfa";
import { publicUrl, queueMail } from "@/lib/mail";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { issueSession, requireUser, unverified } from "@/lib/session";
import { groupSecret } from "@/lib/totp";
import { audit, bumpEpoch, getUserById, isVerified } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup"), ...ReauthFields }),
  z.object({ action: z.literal("enable"), code: z.string().trim().max(12) }),
  z.object({ action: z.literal("disable"), password: z.string().max(1024), code: z.string().trim().max(40) }),
]);

/**
 * Authenticator app (TOTP).
 * - setup: needs re-authentication (the password, plus a second factor when the account
 *   has one); a new secret (QR as SVG + the key to type), pending until enabled.
 * - enable: a working code turns it on and returns 10 recovery codes (shown once).
 * - disable: password + a code (TOTP or recovery).
 * Setup and enable need a confirmed email address (no 2FA planted before the owner of the
 * address shows up). Turning it on or off signs out every other browser (epoch) and mails
 * the account.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const ip = clientKey(req);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid input.");
  const b = parsed.data;

  if (b.action === "setup") {
    if (!isVerified(u)) return unverified();
    if (totpEnabled(u.id)) return jsonError("The authenticator app is already on.");
    const denied = await reauthWith(req, u, b, ip, "totp setup");
    if (denied) return denied;
    const s = await beginTotp(u.id, u.email);
    if (!s) return jsonError("The authenticator app is already on.");
    return NextResponse.json({ secret: groupSecret(s.secret), uri: s.uri, svg: s.svg });
  }

  if (b.action === "enable") {
    if (!isVerified(u)) return unverified();
    if (!allowAttempt(`totp-enable:${u.id}`, 10, 15 * 60_000)) return jsonError(SLOW, 429);
    const codes = confirmTotp(u.id, b.code);
    if (!codes) return jsonError("That code didn't match. Check the time on your phone and try the newest code.");
    bumpEpoch(u.id);
    audit("auth.totp_enabled", { actor: u.id, target: u.id, ip });
    queueMail(twoFactorMail(u.email, publicUrl(req), true));
    return issueSession(NextResponse.json({ ok: true, recoveryCodes: codes }), getUserById(u.id)!);
  }

  if (!totpEnabled(u.id)) return jsonError("The authenticator app isn't on.");
  const denied = await reauth(req, u, { password: b.password, code: b.code }, ip, "totp disable");
  if (denied) return denied;
  disableTotp(u.id);
  bumpEpoch(u.id);
  audit("auth.totp_disabled", { actor: u.id, target: u.id, ip });
  queueMail(twoFactorMail(u.email, publicUrl(req), false));
  return issueSession(NextResponse.json({ ok: true }), getUserById(u.id)!);
}
