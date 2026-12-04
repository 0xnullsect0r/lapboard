import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, signSession, sessionCookie, verifySession } from "@/lib/jwt";
import { getUserById, isAdmin, isVerified, touchSeen, type User } from "@/lib/users";

/**
 * The signed-in user, from the session cookie. There is no "current user"
 * global: route handlers call requireUser() and pass `user.id` to every lib
 * function, pages call pageUser(). Each request loads the user from the
 * database, so disabling an account or bumping its epoch (password change,
 * sign out everywhere) takes effect at once.
 */
export async function getUser(): Promise<User | null> {
  const c = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!c) return null;
  const u = getUserById(c.uid);
  if (!u || u.disabled_at != null || u.epoch !== c.ep) return null;
  let ip: string | undefined;
  try {
    ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
  } catch {
    // outside a request (tests)
  }
  touchSeen(u, ip);
  return u;
}

const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });

/** For route handlers: the signed-in user, or a 401 response. */
export async function requireUser(): Promise<User | NextResponse> {
  return (await getUser()) ?? unauthorized();
}

export const UNVERIFIED_MESSAGE = "Please verify your email address first: open the link we sent you (or resend it on the website). Until then you can't pair a phone, upload or go live.";

/** 403 for an account whose email isn't confirmed yet (pairing, uploads, live). */
export const unverified = () => NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });

/** For route handlers that pair, upload or go live: a signed-in user with a confirmed email. */
export async function requireVerifiedUser(): Promise<User | NextResponse> {
  const u = await getUser();
  if (!u) return unauthorized();
  return isVerified(u) ? u : unverified();
}

/** For /api/admin/*: the cookie's `adm` claim is not enough, the role is checked in the database. */
export async function requireAdmin(): Promise<User | NextResponse> {
  const u = await getUser();
  if (!u) return unauthorized();
  return isAdmin(u) ? u : NextResponse.json({ error: "not found" }, { status: 404 });
}

/** For server components: the signed-in user, else a redirect to /login. */
export async function pageUser(): Promise<User> {
  const u = await getUser();
  if (!u) redirect("/login");
  return u;
}

/** Sets the session cookie for `user` on `res`. */
export async function issueSession(res: NextResponse, user: Pick<User, "id" | "role" | "epoch">): Promise<NextResponse> {
  res.cookies.set(sessionCookie(await signSession({ uid: user.id, adm: user.role === "admin", ep: user.epoch })));
  return res;
}
