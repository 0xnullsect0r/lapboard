import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, pendingFrom, SLOW } from "@/lib/auth-flow";
import { authenticationOptions, challengeCookie } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ purpose: z.enum(["login", "second"]) });

/**
 * Options for a passkey sign-in. "login": "Sign in with a passkey" with no
 * password (discoverable credentials, the browser picks). "second": the second
 * step after a password, limited to the pending user's passkeys.
 */
export async function POST(req: Request) {
  if (!allowAttempt(`passkey-opt:${clientKey(req)}`, 30)) return jsonError(SLOW, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Bad request.");
  let uid: number | null = null;
  if (parsed.data.purpose === "second") {
    const pending = await pendingFrom(req);
    if (!pending) return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
    uid = pending.user.id;
  }
  const { options, cookie } = await authenticationOptions(req, parsed.data.purpose, uid);
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}
