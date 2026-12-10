import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { all, hashToken, now, one, run, tx } from "@/lib/db";

/**
 * Accounts (docs/spec/accounts.md): users, passwords (argon2id), the credential
 * epoch, email-link tokens and the audit log. Sessions (cookies) are in
 * lib/session.ts, device tokens in lib/tokens.ts.
 */

export interface User {
  id: number;
  email: string;
  name: string;
  role: "user" | "admin";
  email_verified_at: number | null;
  disabled_at: number | null;
  epoch: number;
  totp_enabled_at: number | null;
  quota_bytes: number;
  created_at: number;
  last_seen: number | null;
}

const COLS = "id, email, name, role, email_verified_at, disabled_at, epoch, totp_enabled_at, quota_bytes, created_at, last_seen";

export const getUserById = (id: number) => one<User>(`SELECT ${COLS} FROM users WHERE id = ?`, id) ?? null;
export const findUserByEmail = (email: string) => one<User>(`SELECT ${COLS} FROM users WHERE email = ? COLLATE NOCASE`, normEmail(email)) ?? null;
export const isVerified = (u: Pick<User, "email_verified_at">) => u.email_verified_at != null;
export const isAdmin = (u: Pick<User, "role">) => u.role === "admin";

export const normEmail = (e: string) => e.trim().toLowerCase();

/* ---------------------------------------------------------------- passwords */

// OWASP's argon2id floor: 19 MiB, 2 passes, 1 lane. Parameters live in the hash (PHC), so older hashes still verify.
// algorithm defaults to Argon2id.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// At most 4 hashes at once: each takes ~19 MB, and a burst must queue rather than exhaust memory.
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 4) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export const hashPassword = (pw: string) => limited(() => hash(pw, ARGON));

let dummy: Promise<string> | null = null;

/**
 * Checks a password against a stored hash. A missing account or an unusable
 * hash still costs a full verify against a dummy, so timing doesn't tell which
 * emails have accounts.
 */
export async function checkPassword(stored: string | null | undefined, pw: string): Promise<boolean> {
  if (!stored) {
    dummy ??= hashPassword("lapboard-dummy-password");
    await limited(async () => verify(await dummy!, pw).catch(() => false));
    return false;
  }
  try {
    return await limited(() => verify(stored, pw));
  } catch {
    return false;
  }
}

export const passHash = (uid: number) => one<{ pass_hash: string }>("SELECT pass_hash FROM users WHERE id = ?", uid)?.pass_hash ?? null;

/** Sets the password and bumps the epoch (signs out every older cookie). Returns the new epoch. */
export async function setPassword(uid: number, pw: string): Promise<number> {
  const h = await hashPassword(pw);
  run("UPDATE users SET pass_hash = ?, epoch = epoch + 1 WHERE id = ?", h, uid);
  return getUserById(uid)!.epoch;
}

/** "Sign out everywhere": every cookie issued before now stops working. */
export function bumpEpoch(uid: number): number {
  run("UPDATE users SET epoch = epoch + 1 WHERE id = ?", uid);
  return getUserById(uid)?.epoch ?? 0;
}

/* ---------------------------------------------------------------- accounts */

export class AccountError extends Error {}

/** A new account. Throws AccountError when the email is taken. */
export async function createUser(o: { email: string; password: string; name?: string; role?: "user" | "admin"; verified?: boolean }): Promise<User> {
  const h = await hashPassword(o.password);
  const email = normEmail(o.email);
  const t = now();
  return tx(() => {
    if (one("SELECT 1 AS x FROM users WHERE email = ? COLLATE NOCASE", email)) throw new AccountError("That email already has an account.");
    const id = Number(
      run(
        "INSERT INTO users (email, name, pass_hash, role, email_verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        email,
        (o.name ?? "").trim().slice(0, 80),
        h,
        o.role ?? "user",
        o.verified ? t : null,
        t,
      ).lastInsertRowid,
    );
    return getUserById(id)!;
  });
}

/**
 * Marks the address confirmed. The first confirmation of an account that already has
 * second factors or paired phones (made before anyone proved the address: a pre-hijack,
 * or an account from before this rule) wipes them and signs everything out: only the
 * address owner's own factors may stand. Returns true when something was wiped.
 */
export function markVerified(uid: number, t = now()): boolean {
  return tx(() => {
    const u = one<{ v: number | null; totp: number }>("SELECT email_verified_at AS v, totp_secret IS NOT NULL AS totp FROM users WHERE id = ?", uid);
    if (!u || u.v != null) return false;
    const n = (sql: string) => one<{ n: number }>(sql, uid)!.n;
    const factors = u.totp + n("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?") + n("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?") + n("SELECT COUNT(*) AS n FROM devices WHERE user_id = ?");
    run("UPDATE users SET email_verified_at = ? WHERE id = ?", t, uid);
    if (!factors) return false;
    run("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, epoch = epoch + 1 WHERE id = ?", uid);
    run("DELETE FROM passkeys WHERE user_id = ?", uid);
    run("DELETE FROM recovery_codes WHERE user_id = ?", uid);
    run("DELETE FROM devices WHERE user_id = ?", uid);
    audit("auth.factors_wiped_on_verify", { actor: uid, target: uid });
    return true;
  });
}

/* ---------------------------------------------------------------- session salt and signed-out cookies */

/** The account's session salt (never sent to the browser except inside the signed cookie). */
export const sessionSalt = (uid: number) => one<{ s: string }>("SELECT session_salt AS s FROM users WHERE id = ?", uid)?.s ?? null;

/** A new session salt: every cookie of the account stops working. */
export function rotateSessionSalt(uid: number) {
  run("UPDATE users SET session_salt = ? WHERE id = ?", randomBytes(16).toString("hex"), uid);
}

/** Signs out one cookie (plain sign-out): its jti is refused until the cookie would have expired anyway. */
export function revokeSessionId(jti: string, exp: number, t = now()) {
  run("DELETE FROM revoked_sessions WHERE expires_at < ?", t);
  run("INSERT OR IGNORE INTO revoked_sessions (jti, expires_at) VALUES (?, ?)", jti.slice(0, 64), exp);
}

export const isSessionRevoked = (jti: string) => !!one("SELECT 1 AS x FROM revoked_sessions WHERE jti = ?", jti);

/** last_seen / last_ip, written at most once a minute per user. */
export function touchSeen(u: Pick<User, "id" | "last_seen">, ip?: string) {
  const t = now();
  if (u.last_seen != null && t - u.last_seen < 60) return;
  run("UPDATE users SET last_seen = ?, last_ip = COALESCE(?, last_ip) WHERE id = ?", t, ip ?? null, u.id);
}

/**
 * True while nobody can sign in: no users, or only the placeholder the accounts
 * migration made for data whose default credential was never replaced.
 */
export const needsSetup = () => !one("SELECT 1 AS x FROM users WHERE pass_hash != ''");

/**
 * Does /setup need SETUP_TOKEN? Only a truly empty install (no users, no data) can be
 * claimed by whoever gets there first. A site with accounts or data that nobody can sign
 * in to (e.g. the accounts migration's placeholder) is claimed with the token from .env,
 * so a stranger who finds /setup before the owner can't take the existing data.
 */
export function setupNeedsToken(): boolean {
  const r = one<{ x: number }>(
    "SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM sessions) OR EXISTS (SELECT 1 FROM tracks) OR EXISTS (SELECT 1 FROM cars) OR EXISTS (SELECT 1 FROM devices) OR EXISTS (SELECT 1 FROM live_sessions) AS x",
  );
  return !!r?.x;
}

/** Is `given` the SETUP_TOKEN (which must be at least 16 characters)? Compared in constant time. */
export function setupTokenOk(given: string | null | undefined): boolean {
  const want = process.env.SETUP_TOKEN ?? "";
  if (want.length < 16 || !given) return false;
  const a = createHash("sha256").update(want).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b);
}

/**
 * /setup: the first admin. Claims user 1 when the migration left it without a
 * password (so existing data stays with it), else creates a new admin.
 */
export async function setupFirstAdmin(o: { email: string; password: string; name?: string }): Promise<User | null> {
  const h = await hashPassword(o.password);
  const email = normEmail(o.email);
  const t = now();
  return tx(() => {
    if (!needsSetup()) return null;
    if (one("SELECT 1 AS x FROM users WHERE id = 1")) {
      run(
        "UPDATE users SET email = ?, name = ?, pass_hash = ?, role = 'admin', email_verified_at = ?, disabled_at = NULL, epoch = epoch + 1, session_salt = ? WHERE id = 1",
        email,
        o.name ?? "",
        h,
        t,
        randomBytes(16).toString("hex"),
      );
      return getUserById(1)!;
    }
    const id = Number(
      run("INSERT INTO users (email, name, pass_hash, role, email_verified_at, created_at) VALUES (?, ?, ?, 'admin', ?, ?)", email, o.name ?? "", h, t, t).lastInsertRowid,
    );
    return getUserById(id)!;
  });
}

/* ---------------------------------------------------------------- email links */

export type EmailTokenKind = "verify" | "reset" | "email_change";
export const TOKEN_TTL: Record<EmailTokenKind, number> = { verify: 48 * 3600, reset: 3600, email_change: 48 * 3600 };

/**
 * A single-use link token (32 random bytes, base64url); only its SHA-256 is
 * stored. A new one of the same kind replaces any unused older ones.
 */
export function issueEmailToken(uid: number, kind: EmailTokenKind, newEmail?: string): string {
  const token = randomBytes(32).toString("base64url");
  const t = now();
  tx(() => {
    run("DELETE FROM email_tokens WHERE user_id = ? AND kind = ? AND used_at IS NULL", uid, kind);
    run(
      "INSERT INTO email_tokens (token_hash, user_id, kind, new_email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      hashToken(token),
      uid,
      kind,
      newEmail ?? null,
      t,
      t + TOKEN_TTL[kind],
    );
  });
  return token;
}

/** Spends a link token: the user (and new email) once, null when unknown, used or expired. */
export function consumeEmailToken(token: string, kind: EmailTokenKind): { userId: number; newEmail: string | null } | null {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const h = hashToken(token);
  return tx(() => {
    const r = one<{ user_id: number; new_email: string | null }>(
      "SELECT user_id, new_email FROM email_tokens WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?",
      h,
      kind,
      now(),
    );
    if (!r) return null;
    // The condition in the update is the claim: two requests can't both spend one link.
    if (Number(run("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", now(), h).changes) !== 1) return null;
    return { userId: r.user_id, newEmail: r.new_email };
  });
}

/* ---------------------------------------------------------------- audit */

/** Dotted action names: auth.login, auth.login_failed, auth.signup, auth.verified, admin.view_as, … Never secrets in `detail`. */
export function audit(action: string, o: { actor?: number | null; actorExt?: ExtActor | null; target?: number | null; detail?: string; ip?: string } = {}) {
  run(
    "INSERT INTO audit (at, actor_id, actor_ext, target_user_id, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)",
    now(),
    o.actor ?? null,
    o.actorExt ? JSON.stringify({ id: o.actorExt.id, email: o.actorExt.email.slice(0, 254) }) : "",
    o.target ?? null,
    action,
    (o.detail ?? "").slice(0, 500),
    (o.ip ?? "").slice(0, 64),
  );
}

/** Staff of the unified admin (admin.aricummings.com): not a Lapboard user, named in the audit log. */
export interface ExtActor {
  id: number;
  email: string;
}

/** Who did an admin action: a Lapboard admin (their user id) or unified-admin staff. */
export type Actor = number | { ext: ExtActor };

/** The audit fields for an actor. */
export const actorFields = (a: Actor): { actor: number | null; actorExt: ExtActor | null } =>
  typeof a === "number" ? { actor: a, actorExt: null } : { actor: null, actorExt: a.ext };

export const recentAudit = (limit = 100) =>
  all<{ id: number; at: number; actor_id: number | null; target_user_id: number | null; action: string; detail: string; ip: string }>(
    "SELECT * FROM audit ORDER BY id DESC LIMIT ?",
    limit,
  );
