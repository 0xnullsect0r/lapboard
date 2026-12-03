import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, signSession, sessionCookie, verifySession, type SessionClaims } from "@/lib/jwt";
import { currentEpoch } from "@/lib/user";

/** A session whose cookie is valid and whose epoch matches the account's (not signed out by a password change). */
export async function getSession(): Promise<SessionClaims | null> {
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s || s.ep !== currentEpoch()) return null;
  return s;
}

/** For route handlers: a fully set-up session, or a 401/403 response. */
export async function requireSession(): Promise<SessionClaims | NextResponse> {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (s.mc) return NextResponse.json({ error: "credential change required" }, { status: 403 });
  return s;
}

/** For server components: redirect to /login (or /first-run) unless fully signed in. */
export async function pageSession(): Promise<SessionClaims> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.mc) redirect("/first-run");
  return s;
}

export async function issueSession(res: NextResponse, email: string, mustChange: boolean, epoch: number): Promise<NextResponse> {
  res.cookies.set(sessionCookie(await signSession(email, mustChange, epoch)));
  return res;
}
