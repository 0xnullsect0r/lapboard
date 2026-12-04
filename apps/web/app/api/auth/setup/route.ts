import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { issueSession } from "@/lib/session";
import { audit, needsSetup, setupFirstAdmin, setupNeedsToken, setupTokenOk } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().max(1024),
  name: z.string().trim().max(80).optional(),
  setupToken: z.string().max(512).optional(),
});

/**
 * /setup on a fresh self-hosted install: makes the first admin (verified), and
 * only while nobody can sign in. 404 afterwards, so it can never take over an
 * existing site. A site that already holds accounts or data (nobody can sign in,
 * e.g. after the accounts migration) is only claimed with SETUP_TOKEN from .env;
 * without SETUP_TOKEN set, /setup refuses it.
 */
export async function POST(req: Request) {
  if (!needsSetup()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const ip = clientKey(req);
  if (!allowAttempt(`setup:${ip}`, 10)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  if (setupNeedsToken()) {
    if (!process.env.SETUP_TOKEN || process.env.SETUP_TOKEN.length < 16) {
      return NextResponse.json(
        { error: "This site already holds data. Set SETUP_TOKEN (16+ random characters) in the server's .env, restart, and enter it here.", code: "setup_token" },
        { status: 403 },
      );
    }
    if (!setupTokenOk(parsed.data.setupToken)) {
      audit("auth.setup_refused", { ip, detail: "bad setup token" });
      return NextResponse.json({ error: "That setup token is wrong.", code: "setup_token" }, { status: 403 });
    }
  }
  const problem = passwordProblem(parsed.data.password, parsed.data.email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const u = await setupFirstAdmin(parsed.data);
  if (!u) return NextResponse.json({ error: "not found" }, { status: 404 });
  audit("auth.setup", { actor: u.id, target: u.id, ip });
  return issueSession(NextResponse.json({ ok: true }), u);
}
