import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordChangedMail } from "@/lib/account-mail";
import { publicUrl, queueMail } from "@/lib/mail";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { issueSession, requireUser } from "@/lib/session";
import { audit, checkPassword, getUserById, normEmail, passHash, setPassword } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  newEmail: z.string().trim().max(254).optional(),
  newPassword: z.string().max(1024),
  currentPassword: z.string().max(1024).optional(),
});

/**
 * Password change for the signed-in user (Settings → Account). Needs the current
 * password; bumps the epoch, so every other browser is signed out, and re-issues
 * this browser's cookie. Email changes need the new address verified and come
 * with the account page (docs/spec/accounts.md), so they are refused here.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const ip = clientKey(req);
  if (!allowAttempt(`change:${u.id}`) || !allowAttempt(`change-ip:${ip}`)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const { newEmail, newPassword, currentPassword } = parsed.data;
  if (newEmail && normEmail(newEmail) !== normEmail(u.email)) {
    return NextResponse.json({ error: "Change your email address on the Account page." }, { status: 400 });
  }
  if (!currentPassword || !(await checkPassword(passHash(u.id), currentPassword))) {
    audit("auth.password_change_failed", { actor: u.id, target: u.id, ip });
    return NextResponse.json({ error: "Current password is required." }, { status: 403 });
  }
  const problem = passwordProblem(newPassword, u.email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  await setPassword(u.id, newPassword);
  audit("auth.password_changed", { actor: u.id, target: u.id, ip });
  queueMail(passwordChangedMail(u.email, publicUrl(req), "changed"));
  return issueSession(NextResponse.json({ ok: true }), getUserById(u.id)!);
}
