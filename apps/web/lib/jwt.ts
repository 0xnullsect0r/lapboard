import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { subKey } from "@/lib/secret";

/** Session cookie + JWT: HS256, issuer/audience pinned, 7 days. */
export const SESSION_COOKIE = "lb_session";
export const JWT_ISSUER = "lapboard";
export const JWT_AUDIENCE = "lapboard-ui";
export const SESSION_TTL_SEC = 7 * 24 * 3600;

export interface SessionClaims {
  /** User id (also the JWT `sub`, as a string). */
  uid: number;
  /** Admin role when the cookie was issued. Admin routes re-check the role in the database. */
  adm: boolean;
  /** The user's credential epoch: bumped on password change, reset, 2FA change, sign out everywhere. */
  ep: number;
  /**
   * The user's session salt (users.session_salt, random per account). A cookie only fits the
   * account it was made for, even if a user id were ever handed out again.
   */
  ss: string;
  /**
   * A view-as session (docs/spec/accounts.md, "Admin"): unified-admin staff looking at this
   * account, read-only. Their id and email, as the audit log names them.
   */
  va?: { id: number; email: string };
}

/** How long a view-as session lasts. */
export const VIEW_AS_TTL_SEC = 30 * 60;

/** A verified cookie also has its own id (for signing out just this one) and its times (unix s). */
export interface VerifiedSession extends SessionClaims {
  jti: string;
  iat: number;
  exp: number;
}

const key = () => subKey("lapboard:jwt");

export async function signSession(c: SessionClaims): Promise<string> {
  return new SignJWT({ uid: c.uid, adm: c.va ? false : c.adm, ep: c.ep, ss: c.ss, ...(c.va ? { va: { id: c.va.id, email: c.va.email } } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setSubject(String(c.uid))
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${c.va ? VIEW_AS_TTL_SEC : SESSION_TTL_SEC}s`)
    .sign(key());
}

/**
 * The claims of a valid cookie, or null. Cookies from before accounts (no uid) and from
 * before session salts (no ss or jti) are not valid: their owner signs in once more.
 */
export async function verifySession(token: string | undefined): Promise<VerifiedSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    const uid = payload.uid;
    if (typeof uid !== "number" || !Number.isInteger(uid) || uid < 1 || payload.sub !== String(uid)) return null;
    if (typeof payload.ep !== "number" || typeof payload.ss !== "string" || !payload.ss) return null;
    if (typeof payload.jti !== "string" || typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
    const va = payload.va as { id?: unknown; email?: unknown } | undefined;
    const viewAs = va && typeof va.id === "number" && typeof va.email === "string" ? { va: { id: va.id, email: va.email } } : {};
    return { uid, adm: payload.adm === true && !va, ep: payload.ep, ss: payload.ss, jti: payload.jti, iat: payload.iat, exp: payload.exp, ...viewAs };
  } catch {
    return null;
  }
}

export const sessionCookie = (value: string, maxAge = SESSION_TTL_SEC) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  // Lax: the phone's share sheet and links from the Lapboard app open pages here
  // from outside the site, and Strict would drop the cookie on those. Every
  // state-changing route is POST with a JSON body or a same-origin check, which
  // Lax never sends cross-site.
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
