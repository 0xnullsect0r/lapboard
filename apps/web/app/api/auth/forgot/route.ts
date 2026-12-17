import { NextResponse } from "next/server";
import { z } from "zod";
import { mailFormGate } from "@/lib/abuse";
import { resetMail } from "@/lib/account-mail";
import { publicUrl, queueMail } from "@/lib/mail";
import { clientKey } from "@/lib/ratelimit";
import { audit, findUserByEmail, issueEmailToken, isVerified, normEmail } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  pow: z.string().max(200).optional(),
  nonce: z.string().max(32).optional(),
});

/** The answer for every well-formed request: it never says whether the address has an account. */
export const FORGOT_ANSWER = {
  ok: true,
  message: "If an account exists for that address, we've sent it a link to choose a new password. The link works for 1 hour.",
};

/**
 * "Forgot password" (docs/spec/accounts.md, "Mail abuse"). Behind the mail-form gate (no Tor,
 * 5 per hour and 10 per day per client address, proof-of-work). A reset link goes only to an
 * account whose address is confirmed and not disabled; nothing goes to an unknown or
 * unconfirmed address (an unconfirmed account signs in and resends its confirmation instead).
 * The answer is the same either way, and both paths are quick (the mail itself is sent later
 * by the outbox), so timing doesn't tell either.
 */
export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const gate = await mailFormGate(req, "forgot", raw, 5, 10);
  if (gate) return gate;
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const email = normEmail(parsed.data.email);

  const user = findUserByEmail(email);
  if (user && user.disabled_at == null && isVerified(user)) {
    const token = issueEmailToken(user.id, "reset");
    queueMail(resetMail(user.email, `${publicUrl(req)}/reset?token=${token}`), "reset");
    audit("auth.reset_requested", { target: user.id, ip: clientKey(req) });
  }
  return NextResponse.json(FORGOT_ANSWER);
}
