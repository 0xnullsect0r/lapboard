import "server-only";
import { hash, verify } from "@node-rs/argon2";
import { now, one, run } from "@/lib/db";

/**
 * Single-operator account, fleetboard style: one row (id = 1), seeded with a
 * default credential that must be replaced on first sign-in.
 */
export interface UserRow {
  email: string;
  pass_hash: string;
  must_change: number;
  epoch: number;
}

export const DEFAULT_EMAIL = "admin@lapboard.local";
const defaultPassword = () => process.env.BOOTSTRAP_PASSWORD || "admin";

export async function getUser(): Promise<UserRow> {
  const row = one<UserRow>("SELECT email, pass_hash, must_change, epoch FROM app_user WHERE id = 1");
  if (row) return row;
  const h = await hash(defaultPassword());
  run("INSERT OR IGNORE INTO app_user (id, email, pass_hash, must_change, epoch, updated_at) VALUES (1, ?, ?, 1, 1, ?)", DEFAULT_EMAIL, h, now());
  return one<UserRow>("SELECT email, pass_hash, must_change, epoch FROM app_user WHERE id = 1")!;
}

export async function checkPassword(user: UserRow, password: string): Promise<boolean> {
  try {
    return await verify(user.pass_hash, password);
  } catch {
    return false;
  }
}

/** Sets the credential and bumps the epoch, which signs out every older cookie. */
export async function setCredentials(email: string, password: string): Promise<number> {
  const h = await hash(password);
  run("UPDATE app_user SET email = ?, pass_hash = ?, must_change = 0, epoch = epoch + 1, updated_at = ? WHERE id = 1", email, h, now());
  return one<{ epoch: number }>("SELECT epoch FROM app_user WHERE id = 1")!.epoch;
}

export function currentEpoch(): number {
  return one<{ epoch: number }>("SELECT epoch FROM app_user WHERE id = 1")?.epoch ?? 0;
}

/** Minimal fixed-window limiter, per key (client address or device). */
const attempts = new Map<string, { n: number; reset: number }>();
export function allowAttempt(key: string, max = 8, windowMs = 5 * 60_000): boolean {
  const t = Date.now();
  const a = attempts.get(key);
  if (!a || a.reset < t) {
    attempts.set(key, { n: 1, reset: t + windowMs });
    return true;
  }
  a.n++;
  return a.n <= max;
}

/** The client address: X-Forwarded-For only when TRUST_PROXY is on (behind NPM). */
export function clientKey(req: Request): string {
  if (process.env.TRUST_PROXY !== "false") {
    const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (xff) return xff;
  }
  return req.headers.get("x-real-ip") ?? "local";
}
