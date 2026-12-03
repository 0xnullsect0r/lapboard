import "server-only";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { all, now, one, run } from "@/lib/db";
import { getSession } from "@/lib/session";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/* ---------------------------------------------------------------- devices (the phone app) */

export interface Device {
  id: number;
  name: string;
  created_at: number;
  last_seen: number | null;
}

export function createDevice(name: string): { token: string; device: Device } {
  const token = "lbd_" + randomBytes(32).toString("base64url");
  const t = now();
  const r = run("INSERT INTO devices (name, token_hash, created_at) VALUES (?, ?, ?)", name.slice(0, 80), sha(token), t);
  return { token, device: { id: Number(r.lastInsertRowid), name, created_at: t, last_seen: null } };
}

export const listDevices = () => all<Device>("SELECT id, name, created_at, last_seen FROM devices ORDER BY created_at DESC");
export const revokeDevice = (id: number) => run("DELETE FROM devices WHERE id = ?", id);

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

export function deviceFromRequest(req: Request): Device | null {
  const token = bearer(req);
  if (!token) return null;
  const d = one<Device>("SELECT id, name, created_at, last_seen FROM devices WHERE token_hash = ?", sha(token));
  if (d && (!d.last_seen || now() - d.last_seen > 60)) run("UPDATE devices SET last_seen = ? WHERE id = ?", now(), d.id);
  return d ?? null;
}

/**
 * Uploads accept either the phone's token or the signed-in browser (the
 * /upload page). Browser writes must be same-origin, since these routes
 * skip the proxy's check.
 */
export async function uploaderFromRequest(req: Request): Promise<string | null> {
  const d = deviceFromRequest(req);
  if (d) return `device:${d.name}`;
  if (bearer(req)) return null;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (req.method !== "GET" && origin) {
    try {
      if (new URL(origin).host !== host) return null;
    } catch {
      return null;
    }
  }
  const s = await getSession();
  return s && !s.mc ? "web" : null;
}

/* ---------------------------------------------------------------- pairing codes */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** An 8-character code typed into the app (or carried by the lapboard:// link), valid 10 minutes, single use. */
export function createPairCode(name: string): { code: string; expiresAt: number } {
  run("DELETE FROM pair_codes WHERE expires_at < ?", now());
  let code = "";
  for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  const expiresAt = now() + 600;
  run("INSERT INTO pair_codes (code_hash, name, expires_at) VALUES (?, ?, ?)", sha(code), name.slice(0, 80), expiresAt);
  return { code, expiresAt };
}

export function redeemPairCode(code: string): { token: string; device: Device } | null {
  const norm = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const row = one<{ name: string; expires_at: number }>("SELECT name, expires_at FROM pair_codes WHERE code_hash = ?", sha(norm));
  if (!row) return null;
  run("DELETE FROM pair_codes WHERE code_hash = ?", sha(norm));
  if (row.expires_at < now()) return null;
  return createDevice(row.name);
}

/* ---------------------------------------------------------------- the render worker */

export function isWorker(req: Request): boolean {
  const expected = process.env.WORKER_TOKEN;
  const got = bearer(req);
  if (!expected || expected.length < 32 || !got) return false;
  const a = Buffer.from(sha(expected));
  const b = Buffer.from(sha(got));
  return timingSafeEqual(a, b);
}
