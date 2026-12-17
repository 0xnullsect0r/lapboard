import { NextResponse } from "next/server";
import { z } from "zod";
import { mailFormGate } from "@/lib/abuse";
import { publicUrl, queueMail, signupExistsMail, verifyMail } from "@/lib/mail";
import { BLOCKED_DOMAIN_MESSAGE, blockedDomain } from "@/lib/maildomains";
import { passwordProblem } from "@/lib/passwords";
import { clientKey } from "@/lib/ratelimit";
import { AccountError, audit, createUser, findUserByEmail, hashPassword, issueEmailToken, isVerified, normEmail } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().max(1024),
  name: z.string().trim().max(80).optional(),
  pow: z.string().max(200).optional(),
  nonce: z.string().max(32).optional(),
});

/** The answer for every accepted sign-up, new address or not: nothing tells the form whether an account exists. */
const CHECK_MAIL = { ok: true, message: "Check your email: we sent a link to confirm the address." };

/**
 * Open sign-up (docs/spec/accounts.md, "Mail abuse"). Behind the mail-form gate (no Tor, 3 per
 * hour and 6 per day per client address, proof-of-work). Text-message gateways and throwaway
 * inboxes are refused. A new address gets one confirmation mail and nothing more until it is
 * confirmed. An address that already has a confirmed account gets a "someone tried to sign
 * up" note (the outbox limits keep that to a few a day); an unconfirmed one gets nothing.
 * The form sees the same answer in every case.
 */
export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const gate = await mailFormGate(req, "signup", raw, 3, 6);
  if (gate) return gate;
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const email = normEmail(parsed.data.email);
  if (blockedDomain(email)) return NextResponse.json({ error: BLOCKED_DOMAIN_MESSAGE }, { status: 400 });
  const problem = passwordProblem(parsed.data.password, email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const ip = clientKey(req);
  const base = publicUrl(req);
  const existing = findUserByEmail(email);
  if (existing) {
    // Spend the same hashing time as a new account would, so timing doesn't tell either.
    await hashPassword(parsed.data.password);
    if (isVerified(existing) && existing.disabled_at == null) queueMail(signupExistsMail(email, base), "signup-exists");
    audit("auth.signup_existing", { target: existing.id, ip });
    return NextResponse.json(CHECK_MAIL);
  }
  try {
    const u = await createUser({ email, password: parsed.data.password, name: parsed.data.name });
    const token = issueEmailToken(u.id, "verify");
    queueMail(verifyMail(email, `${base}/verify?token=${token}`), "verify");
    audit("auth.signup", { actor: u.id, target: u.id, ip });
  } catch (e) {
    // Lost a race with another sign-up for the same address: same answer.
    if (!(e instanceof AccountError)) throw e;
  }
  return NextResponse.json(CHECK_MAIL);
}
