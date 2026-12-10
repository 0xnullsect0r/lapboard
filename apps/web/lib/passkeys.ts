import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { SignJWT, jwtVerify } from "jose";
import { all, now, one, run } from "@/lib/db";
import { publicUrl } from "@/lib/mail";
import { subKey } from "@/lib/secret";

/**
 * Passkeys (WebAuthn) with @simplewebauthn/server. Discoverable credentials,
 * user verification required, attestation none. The relying party is
 * relyingParty() below: an RP ID and the origins allowed to use it, never taken
 * from the request. Changing the RP ID makes every stored passkey unusable.
 *
 * Challenges travel in a signed, httpOnly cookie (5 minutes, own audience) and
 * work once: a spent challenge is remembered in memory until it expires.
 */

export type ChallengePurpose = "register" | "login" | "second" | "reauth";
export const CHALLENGE_COOKIE = "lb_webauthn";
const CHALLENGE_TTL = 300;
const AUD = "lapboard-webauthn";
const key = () => subKey("lapboard:webauthn");

/** The two addresses of the one Lapboard instance at aricummings.com (docs: README, "Two domains"). */
export const LAPBOARD_HOSTS = ["lapboard.nullsect0r.dev", "lapboard.aricummings.com"] as const;

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

/**
 * The relying party. Passkeys stay bound to the RP ID they were made on, so it is fixed
 * separately from PUBLIC_URL:
 * - WEBAUTHN_RP_ID: the RP ID (a host name);
 * - WEBAUTHN_ORIGINS: every origin allowed to use it (comma-separated);
 * - WEBAUTHN_RELATED_ORIGINS: the origins listed at /.well-known/webauthn on the RP ID's host
 *   (WebAuthn Related Origin Requests), so the same passkeys work from another domain; "none"
 *   for none. Empty counts as unset everywhere (compose passes unset variables as "").
 * Unset, and PUBLIC_URL on one of LAPBOARD_HOSTS: RP ID lapboard.nullsect0r.dev (where the
 * existing passkeys were made), both origins allowed, lapboard.aricummings.com related.
 * Unset otherwise (any other self-hosted install): PUBLIC_URL's host and origin, nothing related.
 */
export function relyingParty(req?: Request): { rpID: string; origin: string; origins: string[]; related: string[]; rpName: string } {
  const u = new URL(publicUrl(req));
  const ours = (LAPBOARD_HOSTS as readonly string[]).includes(u.hostname);
  const rpID = process.env.WEBAUTHN_RP_ID?.trim() || (ours ? "lapboard.nullsect0r.dev" : u.hostname);
  const envOrigins = list(process.env.WEBAUTHN_ORIGINS);
  const origins = envOrigins.length ? envOrigins : ours ? LAPBOARD_HOSTS.map((h) => `https://${h}`) : [u.origin];
  const rel = process.env.WEBAUTHN_RELATED_ORIGINS?.trim();
  const related = rel === "none" ? [] : rel ? list(rel) : ours ? ["https://lapboard.aricummings.com"] : [];
  return { rpID, origin: origins[0], origins, related, rpName: "Lapboard" };
}

export interface PasskeyRow {
  id: string;
  name: string;
  created_at: number;
  last_used: number | null;
}

export const listPasskeys = (uid: number) => all<PasskeyRow>("SELECT id, name, created_at, last_used FROM passkeys WHERE user_id = ? ORDER BY created_at", uid);

export function renamePasskey(uid: number, id: string, name: string): boolean {
  return Number(run("UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?", name.trim().slice(0, 60), id, uid).changes) === 1;
}

export function removePasskey(uid: number, id: string): boolean {
  return Number(run("DELETE FROM passkeys WHERE id = ? AND user_id = ?", id, uid).changes) === 1;
}

/* ---------------------------------------------------------------- challenge cookie */

declare global {
  var __lapSpentChallenges: Map<string, number> | undefined;
}
const spent = () => (globalThis.__lapSpentChallenges ??= new Map());

async function signChallenge(challenge: string, purpose: ChallengePurpose, uid: number | null): Promise<string> {
  return new SignJWT({ chal: challenge, pur: purpose, uid })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("lapboard")
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${CHALLENGE_TTL}s`)
    .sign(key());
}

/** Reads and spends the challenge cookie: once only, and only for `purpose`. */
export async function takeChallenge(token: string | undefined, purpose: ChallengePurpose): Promise<{ challenge: string; uid: number | null } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "lapboard", audience: AUD });
    if (payload.pur !== purpose || typeof payload.chal !== "string") return null;
    const m = spent();
    const t = Date.now();
    if (m.has(payload.chal)) return null;
    if (m.size > 10_000) for (const [k, exp] of m) if (exp < t) m.delete(k);
    m.set(payload.chal, t + CHALLENGE_TTL * 1000);
    return { challenge: payload.chal, uid: typeof payload.uid === "number" ? payload.uid : null };
  } catch {
    return null;
  }
}

export const challengeCookie = (value: string, maxAge = CHALLENGE_TTL) => ({
  name: CHALLENGE_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "strict" as const,
  path: "/api",
  maxAge,
});

/* ---------------------------------------------------------------- registration */

const userHandle = (uid: number) => new TextEncoder().encode(`lapboard-user-${uid}`);

export async function registrationOptions(req: Request, user: { id: number; email: string; name: string }) {
  const rp = relyingParty(req);
  const existing = all<{ id: string; transports: string }>("SELECT id, transports FROM passkeys WHERE user_id = ?", user.id);
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.name || user.email,
    userID: userHandle(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ? p.transports.split(",") : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: [-8, -7, -257],
  });
  return { options, cookie: await signChallenge(options.challenge, "register", user.id) };
}

/** Verifies a new passkey and stores it. Returns its id, or an error sentence. */
export async function finishRegistration(req: Request, uid: number, challenge: string, response: RegistrationResponseJSON, name: string): Promise<{ id: string } | { error: string }> {
  const rp = relyingParty(req);
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: true });
  } catch {
    return { error: "The passkey couldn't be checked. Try again." };
  }
  if (!v.verified) return { error: "The passkey couldn't be checked. Try again." };
  const c = v.registrationInfo.credential;
  if (one("SELECT 1 AS x FROM passkeys WHERE id = ?", c.id)) return { error: "That passkey is already registered." };
  run(
    "INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    c.id,
    uid,
    Buffer.from(c.publicKey),
    c.counter,
    (c.transports ?? []).join(","),
    (name.trim() || "Passkey").slice(0, 60),
    now(),
  );
  return { id: c.id };
}

/* ---------------------------------------------------------------- authentication */

/**
 * Options for navigator.credentials.get. `uid` null = discoverable ("Sign in with
 * a passkey": the browser offers whatever this site has); otherwise only that
 * user's passkeys (the second step after a password, or re-authentication).
 */
export async function authenticationOptions(req: Request, purpose: Exclude<ChallengePurpose, "register">, uid: number | null) {
  const rp = relyingParty(req);
  const allow = uid == null ? undefined : all<{ id: string; transports: string }>("SELECT id, transports FROM passkeys WHERE user_id = ?", uid).map((p) => ({
    id: p.id,
    transports: p.transports ? p.transports.split(",") : undefined,
  }));
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, allowCredentials: allow, userVerification: "required" });
  return { options, cookie: await signChallenge(options.challenge, purpose, uid) };
}

/**
 * Checks an assertion. Returns the user it belongs to, or null. A key that has
 * counted before must keep counting (a stalled counter may be a clone), and
 * the counter update is conditional on the stored value.
 */
export async function finishAuthentication(req: Request, challenge: string, response: AuthenticationResponseJSON, onlyUid: number | null): Promise<number | null> {
  if (!response || typeof response.id !== "string") return null;
  const row = one<{ id: string; user_id: number; public_key: Uint8Array; counter: number; transports: string }>(
    "SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?",
    response.id,
  );
  if (!row || (onlyUid != null && row.user_id !== onlyUid)) return null;
  const rp = relyingParty(req);
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: row.transports ? row.transports.split(",") : undefined },
    });
    if (!v.verified) return null;
    const n = v.authenticationInfo.newCounter;
    if (row.counter > 0 && n <= row.counter) return null;
    if (Number(run("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ? AND counter = ?", n, now(), row.id, row.counter).changes) !== 1) return null;
    return row.user_id;
  } catch {
    return null;
  }
}
