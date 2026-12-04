import { NextResponse } from "next/server";
import { z } from "zod";
import { publicUrl, queueMail, signupExistsMail, verifyMail } from "@/lib/mail";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { AccountError, audit, createUser, findUserByEmail, hashPassword, issueEmailToken, normEmail } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().max(1024),
  name: z.string().trim().max(80).optional(),
});

/** The answer for every accepted sign-up, new address or not: nothing tells the form whether an account exists. */
const CHECK_MAIL = { ok: true, message: "Check your email: we sent a link to confirm the address." };

/**
 * Open sign-up (docs/spec/accounts.md). Makes an unverified account and mails
 * the confirmation link. An address that already has an account gets a "someone
 * tried to sign up" mail instead, and the form sees the same answer. 5 per hour
 * per client address; at most 3 mails per hour to one address.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`signup:${ip}`, 5, 3600_000)) return NextResponse.json({ error: "Too many sign-ups from here. Try again later." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const email = normEmail(parsed.data.email);
  const problem = passwordProblem(parsed.data.password, email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const base = publicUrl(req);
  const mailOk = allowAttempt(`signup-mail:${email}`, 3, 3600_000);
  const existing = findUserByEmail(email);
  if (existing) {
    // Spend the same hashing time as a new account would, so timing doesn't tell either.
    await hashPassword(parsed.data.password);
    if (mailOk) queueMail(signupExistsMail(email, base));
    audit("auth.signup_existing", { target: existing.id, ip });
    return NextResponse.json(CHECK_MAIL);
  }
  try {
    const u = await createUser({ email, password: parsed.data.password, name: parsed.data.name });
    const token = issueEmailToken(u.id, "verify");
    if (mailOk) queueMail(verifyMail(email, `${base}/verify?token=${token}`));
    audit("auth.signup", { actor: u.id, target: u.id, ip });
  } catch (e) {
    // Lost a race with another sign-up for the same address: same answer.
    if (!(e instanceof AccountError)) throw e;
  }
  return NextResponse.json(CHECK_MAIL);
}
