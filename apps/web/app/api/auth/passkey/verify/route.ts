import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, cookieFrom, failSecondStep, jsonError, pendingFrom, secondStepLimited, SLOW } from "@/lib/auth-flow";
import { endPending } from "@/lib/mfa";
import { CHALLENGE_COOKIE, finishAuthentication, takeChallenge } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { audit, getUserById } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({ purpose: z.enum(["login", "second"]), response: z.record(z.string(), z.unknown()) });

/** Finishes a passkey sign-in (see ../options). The challenge works once. */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`login:${ip}`)) return jsonError(SLOW, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Bad request.");
  const { purpose } = parsed.data;
  const response = parsed.data.response as unknown as AuthenticationResponseJSON;

  const pending = purpose === "second" ? await pendingFrom(req) : null;
  if (purpose === "second") {
    if (!pending) return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
    if (secondStepLimited(pending.p)) return jsonError(SLOW, 429);
  }
  const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), purpose);
  const uid = ch ? await finishAuthentication(req, ch.challenge, response, pending ? pending.user.id : null) : null;
  const user = uid != null ? getUserById(uid) : null;
  if (!user || user.disabled_at != null) {
    if (pending) return failSecondStep(pending.p, ip, "passkey");
    audit("auth.login_failed", { target: user?.id ?? null, detail: "passkey", ip });
    return jsonError("That passkey didn't work here.", 401);
  }
  if (pending) endPending(pending.p.jti);
  return completeLogin(user, purpose === "second" ? "password+passkey" : "passkey", ip);
}
