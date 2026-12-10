import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, signSession, sessionCookie, verifySession, type VerifiedSession } from "@/lib/jwt";
import { clientIp } from "@/lib/ratelimit";
import { getUserById, isAdmin, isSessionRevoked, isVerified, sessionSalt, touchSeen, type User } from "@/lib/users";

/**
 * The signed-in user, from the session cookie. There is no "current user"
 * global: route handlers call requireUser() and pass `user.id` to every lib
 * function, pages call pageUser(). Each request loads the user from the
 * database, so disabling an account, bumping its epoch (password change,
 * sign out everywhere), a new session salt or signing this cookie out
 * (revoked_sessions) takes effect at once.
 */
export async function currentSession(): Promise<{ user: User; claims: VerifiedSession } | null> {
  const c = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!c) return null;
  const u = getUserById(c.uid);
  if (!u || u.disabled_at != null || u.epoch !== c.ep) return null;
  // The salt ties the cookie to this account, not just this id.
  if (sessionSalt(u.id) !== c.ss) return null;
  if (isSessionRevoked(c.jti)) return null;
  let ip: string | undefined;
  try {
    ip = clientIp(await headers());
  } catch {
    // outside a request (tests)
  }
  // A view-as session (unified-admin staff) isn't the user using the site.
  if (!c.va) touchSeen(u, ip);
  return { user: u, claims: c };
}

export async function getUser(): Promise<User | null> {
  return (await currentSession())?.user ?? null;
}

/** Seconds since this browser signed in (or last re-authenticated); Infinity when signed out. */
export async function sessionAgeSec(): Promise<number> {
  const s = await currentSession();
  return s ? Math.max(0, Math.floor(Date.now() / 1000) - s.claims.iat) : Infinity;
}

const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });

/** For route handlers: the signed-in user, or a 401 response. */
export async function requireUser(): Promise<User | NextResponse> {
  return (await getUser()) ?? unauthorized();
}

export const UNVERIFIED_MESSAGE = "Please verify your email address first: open the link we sent you (or resend it on the website). Until then you can't pair a phone, upload or go live.";

/** 403 for an account whose email isn't confirmed yet (pairing, uploads, live, 2FA). */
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
  const ss = sessionSalt(user.id);
  if (!ss) throw new Error(`no user ${user.id}`);
  res.cookies.set(sessionCookie(await signSession({ uid: user.id, adm: user.role === "admin", ep: user.epoch, ss })));
  return res;
}
