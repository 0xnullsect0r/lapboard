import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { issueSession } from "@/lib/session";
import { audit, needsSetup, setupFirstAdmin } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().max(1024),
  name: z.string().trim().max(80).optional(),
});

/**
 * /setup on a fresh self-hosted install: makes the first admin (verified), and
 * only while nobody can sign in. 404 afterwards, so it can never take over an
 * existing site.
 */
export async function POST(req: Request) {
  if (!needsSetup()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const ip = clientKey(req);
  if (!allowAttempt(`setup:${ip}`, 10)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const problem = passwordProblem(parsed.data.password, parsed.data.email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const u = await setupFirstAdmin(parsed.data);
  if (!u) return NextResponse.json({ error: "not found" }, { status: 404 });
  audit("auth.setup", { actor: u.id, target: u.id, ip });
  return issueSession(NextResponse.json({ ok: true }), u);
}
