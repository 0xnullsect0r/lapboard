import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordChangedMail } from "@/lib/account-mail";
import { publicUrl, queueMail } from "@/lib/mail";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { hashToken, now, one } from "@/lib/db";
import { audit, consumeEmailToken, getUserById, markVerified, setPassword } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ token: z.string().max(200), password: z.string().max(1024) });

/**
 * Sets a new password from a reset link. The link works once, for an hour. The
 * password is checked before the link is spent, so a weak one doesn't use it up.
 * Bumps the epoch (every browser is signed out) and mails a notice. It doesn't
 * sign in: the person signs in with the new password, and their second step if
 * they have one, so a reset link alone never gets past 2FA.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`reset:${ip}`, 10, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  const { token, password } = parsed.data;
  const BAD = NextResponse.json({ error: "This reset link doesn't work. It may have been used already or be more than an hour old. Ask for a new one." }, { status: 400 });
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return BAD;

  // Check the password against the account before spending the link.
  const peek = one<{ user_id: number }>("SELECT user_id FROM email_tokens WHERE token_hash = ? AND kind = 'reset' AND used_at IS NULL AND expires_at > ?", hashToken(token), now());
  const peekUser = peek ? getUserById(peek.user_id) : null;
  if (!peekUser) return BAD;
  const problem = passwordProblem(password, peekUser.email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const r = consumeEmailToken(token, "reset");
  const user = r ? getUserById(r.userId) : null;
  if (!user || user.disabled_at != null) return BAD;
  await setPassword(user.id, password);
  markVerified(user.id); // the link proved the address
  audit("auth.password_reset", { actor: user.id, target: user.id, ip });
  queueMail(passwordChangedMail(user.email, publicUrl(req), "reset"));
  return NextResponse.json({ ok: true, message: "Your password is changed. Sign in with the new one." });
}
