import { NextResponse } from "next/server";
import { z } from "zod";
import { requestEmailChange } from "@/lib/account";
import { publicUrl } from "@/lib/mail";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { audit, checkPassword, normEmail, passHash } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ newEmail: z.string().trim().email("Enter a valid email address.").max(254), password: z.string().max(1024) });

/**
 * Email change: needs the password; a link goes to the new address, and the
 * change happens when it is opened (/confirm-email). The old address is told
 * then. The answer is the same whether or not the new address has an account.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const ip = clientKey(req);
  if (!allowAttempt(`email-change:${u.id}`, 5, 3600_000)) return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const email = normEmail(parsed.data.newEmail);
  if (email === normEmail(u.email)) return NextResponse.json({ error: "That's already your email address." }, { status: 400 });
  if (!(await checkPassword(passHash(u.id), parsed.data.password))) {
    audit("auth.reauth_failed", { actor: u.id, target: u.id, detail: "email change", ip });
    return NextResponse.json({ error: "Your password is wrong." }, { status: 403 });
  }
  requestEmailChange(u.id, email, publicUrl(req));
  audit("account.email_change_requested", { actor: u.id, target: u.id, ip });
  return NextResponse.json({ ok: true, message: `We sent a link to ${email}. Open it to finish the change; until then your email stays ${u.email}.` });
}
