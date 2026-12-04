import { NextResponse } from "next/server";
import { z } from "zod";
import { resetMail, resetNoAccountMail } from "@/lib/account-mail";
import { publicUrl, queueMail } from "@/lib/mail";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { audit, findUserByEmail, issueEmailToken, normEmail } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ email: z.string().trim().email("Enter a valid email address.").max(254) });

/** The answer for every well-formed request: it never says whether the address has an account. */
export const FORGOT_ANSWER = {
  ok: true,
  message: "If an account exists for that address, we've sent it a link to choose a new password. The link works for 1 hour.",
};

/**
 * "Forgot password": mails a single-use reset link (1 hour) to the address if
 * it has an account. 10 per hour per client address, 3 mails per hour per
 * address; over the per-address limit the answer is still the same.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`forgot:${ip}`, 10, 3600_000)) return NextResponse.json({ error: "Too many requests from here. Try again later." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const email = normEmail(parsed.data.email);
  if (!allowAttempt(`forgot-mail:${email}`, 3, 3600_000)) return NextResponse.json(FORGOT_ANSWER);

  const base = publicUrl(req);
  const user = findUserByEmail(email);
  if (user && user.disabled_at == null) {
    const token = issueEmailToken(user.id, "reset");
    queueMail(resetMail(user.email, `${base}/reset?token=${token}`));
    audit("auth.reset_requested", { target: user.id, ip });
  } else {
    queueMail(resetNoAccountMail(email, base));
  }
  return NextResponse.json(FORGOT_ANSWER);
}
