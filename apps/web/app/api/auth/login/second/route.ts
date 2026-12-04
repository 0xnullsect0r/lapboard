import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, failSecondStep, jsonError, pendingFrom, secondStepLimited, SLOW } from "@/lib/auth-flow";
import { checkCode, endPending, recoveryLeft } from "@/lib/mfa";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ code: z.string().trim().min(1).max(40) });

/**
 * The second step after a password: a 6-digit code from the authenticator app
 * or a recovery code, checked against the pending sign-in in lb_pending.
 * 5 wrong codes end the pending sign-in.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`login2:${ip}`, 20)) return jsonError(SLOW, 429);
  const pending = await pendingFrom(req);
  if (!pending) return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
  if (secondStepLimited(pending.p)) return jsonError(SLOW, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Enter the code.");
  const how = checkCode(pending.user.id, parsed.data.code);
  if (!how) return failSecondStep(pending.p, ip, "code");
  endPending(pending.p.jti);
  const extra: Record<string, unknown> = {};
  if (how === "recovery") extra.recoveryLeft = recoveryLeft(pending.user.id);
  return completeLogin(pending.user, how === "totp" ? "password+totp" : "password+recovery", ip, extra);
}
