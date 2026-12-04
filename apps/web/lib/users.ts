import "server-only";
import { randomBytes } from "node:crypto";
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

export function markVerified(uid: number) {
  run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?", now(), uid);
}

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
      run("UPDATE users SET email = ?, name = ?, pass_hash = ?, role = 'admin', email_verified_at = ?, disabled_at = NULL, epoch = epoch + 1 WHERE id = 1", email, o.name ?? "", h, t);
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
export function audit(action: string, o: { actor?: number | null; target?: number | null; detail?: string; ip?: string } = {}) {
  run(
    "INSERT INTO audit (at, actor_id, target_user_id, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?)",
    now(),
    o.actor ?? null,
    o.target ?? null,
    action,
    (o.detail ?? "").slice(0, 500),
    (o.ip ?? "").slice(0, 64),
  );
}

export const recentAudit = (limit = 100) =>
  all<{ id: number; at: number; actor_id: number | null; target_user_id: number | null; action: string; detail: string; ip: string }>(
    "SELECT * FROM audit ORDER BY id DESC LIMIT ?",
    limit,
  );
