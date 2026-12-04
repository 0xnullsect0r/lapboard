import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteAccount, isLastAdmin } from "@/lib/account";
import { jsonError, reauth } from "@/lib/auth-flow";
import { sessionCookie } from "@/lib/jwt";
import { clientKey } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { normEmail } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  confirm: z.string().max(254),
  password: z.string().max(1024),
  code: z.string().trim().max(40).optional(),
  passkey: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Deletes the signed-in account and everything in it. Needs the email typed
 * out, the password, and the second factor if the account has one.
 */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const ip = clientKey(req);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid input.");
  const b = parsed.data;
  if (normEmail(b.confirm) !== normEmail(u.email)) return jsonError("Type your email address exactly to confirm.");
  if (isLastAdmin(u.id)) return jsonError("You're the only admin. Make someone else an admin before deleting this account.", 409);
  const denied = await reauth(req, u, { password: b.password, code: b.code, passkey: b.passkey as unknown as AuthenticationResponseJSON | undefined }, ip, "delete account");
  if (denied) return denied;
  deleteAccount(u.id, { ip });
  const res = NextResponse.json({ ok: true, redirect: "/login?deleted=1" });
  res.cookies.set(sessionCookie("", 0));
  return res;
}
