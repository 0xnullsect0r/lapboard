import { SignJWT, jwtVerify } from "jose";

/** Session cookie + JWT, as in fleetboard: HS256, issuer/audience pinned, 7 days. */
export const SESSION_COOKIE = "lb_session";
export const JWT_ISSUER = "lapboard";
export const JWT_AUDIENCE = "lapboard-ui";
export const SESSION_TTL_SEC = 7 * 24 * 3600;

export interface SessionClaims {
  /** Account email. */
  sub: string;
  /** must_change: the default credential is still active. */
  mc: boolean;
  /** Credential epoch: bumped on every password change, so older cookies stop working. */
  ep: number;
}

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be set (at least 32 characters)");
  return new TextEncoder().encode(s);
}

export async function signSession(email: string, mustChange: boolean, epoch: number): Promise<string> {
  return new SignJWT({ mc: mustChange, ep: epoch })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(email)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SEC}s`)
    .sign(secret());
}

export async function verifySession(token: string | undefined): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (typeof payload.sub !== "string") return null;
    return { sub: payload.sub, mc: payload.mc === true, ep: typeof payload.ep === "number" ? payload.ep : 0 };
  } catch {
    return null;
  }
}

export const sessionCookie = (value: string, maxAge = SESSION_TTL_SEC) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  // Lax rather than fleetboard's Strict: the phone's share sheet and links
  // from the Lapboard app open pages here from outside the site, and Strict
  // would drop the cookie on those. Every state-changing route is POST with a
  // JSON body or a same-origin check, which Lax never sends cross-site.
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
