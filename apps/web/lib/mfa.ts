import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import QRCode from "qrcode";
import { all, hashToken, now, one, run, tx } from "@/lib/db";
import { subKey } from "@/lib/secret";
import { seal, unseal } from "@/lib/seal";
import { matchStep, newSecret, otpauthUri } from "@/lib/totp";
import { token } from "@/lib/brand-colors";

/**
 * Second factors (docs/spec/accounts.md): TOTP (secret sealed with context
 * `totp:<uid>`, each code works once via users.totp_last_step), 10 single-use
 * recovery codes (SHA-256 stored), and the short-lived "pending sign-in" token
 * that sits between the password and the second step. Passkeys are in
 * lib/passkeys.ts.
 */

const ctx = (uid: number) => `totp:${uid}`;

interface TotpRow {
  totp_secret: string | null;
  totp_enabled_at: number | null;
  totp_last_step: number | null;
}
const totpRow = (uid: number) => one<TotpRow>("SELECT totp_secret, totp_enabled_at, totp_last_step FROM users WHERE id = ?", uid);

export const totpEnabled = (uid: number) => totpRow(uid)?.totp_enabled_at != null;
export const passkeyCount = (uid: number) => one<{ n: number }>("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?", uid)?.n ?? 0;
/** Does signing in with a password need a second step? */
export const has2fa = (uid: number) => totpEnabled(uid) || passkeyCount(uid) > 0;

/* ---------------------------------------------------------------- TOTP */

/**
 * Starts TOTP setup: a new secret, stored sealed but not active until
 * confirmTotp() sees a working code. Null when TOTP is already on.
 */
export async function beginTotp(uid: number, account: string): Promise<{ secret: string; uri: string; svg: string } | null> {
  if (totpEnabled(uid)) return null;
  const secret = newSecret();
  run("UPDATE users SET totp_secret = ?, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ? AND totp_enabled_at IS NULL", seal(secret, ctx(uid)), uid);
  const uri = otpauthUri(secret, account);
  const svg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: token("ink"), light: token("qr-paper") } });
  return { secret, uri, svg };
}

/**
 * Spends a code against the stored secret. The conditional UPDATE is the claim:
 * two requests with the same code can't both succeed, and an earlier code
 * (same or older step) is refused.
 */
function spend(uid: number, code: string, wantEnabled: boolean, t: number): boolean {
  const r = totpRow(uid);
  if (!r || (r.totp_enabled_at != null) !== wantEnabled) return false;
  const secret = unseal(r.totp_secret, ctx(uid));
  if (!secret) return false;
  const step = matchStep(secret, code, t, r.totp_last_step);
  if (step == null) return false;
  const enabled = wantEnabled ? "" : ", totp_enabled_at = ?";
  const args = wantEnabled ? [step, uid, step] : [step, t, uid, step];
  return Number(run(`UPDATE users SET totp_last_step = ?${enabled} WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)`, ...args).changes) === 1;
}

/** Turns TOTP on if `code` matches the pending secret. Returns the new recovery codes, or null. */
export function confirmTotp(uid: number, code: string, t = now()): string[] | null {
  return tx(() => (spend(uid, code, false, t) ? newRecoveryCodes(uid) : null));
}

/** Checks a TOTP code for sign-in or re-authentication (once per code). */
export const checkTotp = (uid: number, code: string, t = now()) => spend(uid, code, true, t);

export function disableTotp(uid: number) {
  tx(() => {
    run("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?", uid);
    if (passkeyCount(uid) === 0) run("DELETE FROM recovery_codes WHERE user_id = ?", uid);
  });
}

/* ---------------------------------------------------------------- recovery codes */

const RC_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i
const normCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "");

function oneCode(): string {
  const b = randomBytes(10);
  let s = "";
  for (let i = 0; i < 10; i++) s += RC_ALPHABET[b[i] % RC_ALPHABET.length];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** 10 new codes, replacing any older ones. Shown once; only hashes are kept. */
export function newRecoveryCodes(uid: number): string[] {
  const codes = Array.from({ length: 10 }, oneCode);
  run("DELETE FROM recovery_codes WHERE user_id = ?", uid);
  for (const c of codes) run("INSERT OR IGNORE INTO recovery_codes (user_id, code_hash) VALUES (?, ?)", uid, hashToken(normCode(c)));
  return codes;
}

export const recoveryLeft = (uid: number) => one<{ n: number }>("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL", uid)?.n ?? 0;

/** Spends one recovery code (single use, the UPDATE is the claim). */
export function useRecoveryCode(uid: number, code: string): boolean {
  const n = normCode(code);
  if (n.length !== 10) return false;
  return Number(run("UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL", now(), uid, hashToken(n)).changes) === 1;
}

/**
 * A typed second factor: a 6-digit TOTP code, or a recovery code. Returns which
 * one worked, or null.
 */
export function checkCode(uid: number, code: string): "totp" | "recovery" | null {
  const c = code.trim();
  if (/^\d{3}\s?\d{3}$/.test(c)) return checkTotp(uid, c.replace(/\s/g, "")) ? "totp" : null;
  return useRecoveryCode(uid, c) ? "recovery" : null;
}

export const recoveryRows = (uid: number) => all<{ used_at: number | null }>("SELECT used_at FROM recovery_codes WHERE user_id = ?", uid);

/* ---------------------------------------------------------------- pending sign-in */

/** Between the password and the second step: 5 minutes, httpOnly, only sent to /api/auth. */
export const PENDING_COOKIE = "lb_pending";
export const PENDING_TTL_SEC = 300;
/** Wrong codes allowed per pending sign-in before the password has to be entered again. */
export const PENDING_TRIES = 5;
const PENDING_AUD = "lapboard-2fa";
const pendingKey = () => subKey("lapboard:pending");

export interface Pending {
  uid: number;
  ep: number;
  jti: string;
  ss: string;
}

export async function signPending(uid: number, ep: number): Promise<{ token: string; jti: string }> {
  // The account's session salt rides along, like in the session cookie.
  const ss = one<{ s: string }>("SELECT session_salt AS s FROM users WHERE id = ?", uid)?.s ?? "";
  const jti = randomUUID();
  const token = await new SignJWT({ uid, ep, ss })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("lapboard")
    .setAudience(PENDING_AUD)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${PENDING_TTL_SEC}s`)
    .sign(pendingKey());
  return { token, jti };
}

export async function readPending(token: string | undefined | null): Promise<Pending | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, pendingKey(), { algorithms: ["HS256"], issuer: "lapboard", audience: PENDING_AUD });
    if (typeof payload.uid !== "number" || typeof payload.ep !== "number" || typeof payload.jti !== "string" || typeof payload.ss !== "string") return null;
    if (spentPending().has(payload.jti)) return null;
    return { uid: payload.uid, ep: payload.ep, jti: payload.jti, ss: payload.ss };
  } catch {
    return null;
  }
}

declare global {
  var __lapSpentPending: Map<string, number> | undefined;
}
/** Pending sign-ins that finished or ran out of tries (in memory; they expire in 5 minutes anyway). */
const spentPending = () => (globalThis.__lapSpentPending ??= new Map());

export function endPending(jti: string) {
  const m = spentPending();
  const t = Date.now();
  if (m.size > 10_000) for (const [k, exp] of m) if (exp < t) m.delete(k);
  m.set(jti, t + PENDING_TTL_SEC * 1000);
}

export const pendingCookie = (value: string, maxAge = PENDING_TTL_SEC) => ({
  name: PENDING_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "strict" as const,
  path: "/api/auth",
  maxAge,
});
