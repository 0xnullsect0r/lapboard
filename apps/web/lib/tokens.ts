import "server-only";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { all, now, one, run } from "@/lib/db";
import { currentSession, UNVERIFIED_MESSAGE } from "@/lib/session";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/* ---------------------------------------------------------------- devices (the phone app) */

export interface Device {
  id: number;
  name: string;
  created_at: number;
  last_seen: number | null;
  /** 'phone' or 'sim' (a PC running the Lapboard Sim companion, docs/spec/sim.md). */
  kind?: string;
}
export type DeviceKind = "phone" | "sim";

/** A device as the API sees it: whose it is and whether that account may upload. */
export interface DeviceAuth extends Device {
  user_id: number;
  verified: boolean;
}

export function createDevice(uid: number, name: string, kind: DeviceKind = "phone"): { token: string; device: Device } {
  const token = "lbd_" + randomBytes(32).toString("base64url");
  const t = now();
  const r = run("INSERT INTO devices (user_id, name, token_hash, created_at, kind) VALUES (?, ?, ?, ?, ?)", uid, name.slice(0, 80), sha(token), t, kind);
  return { token, device: { id: Number(r.lastInsertRowid), name, created_at: t, last_seen: null, kind } };
}

export const listDevices = (uid: number) => all<Device>("SELECT id, name, created_at, last_seen, kind FROM devices WHERE user_id = ? ORDER BY created_at DESC", uid);
/** Revokes one of the user's devices; false when it isn't theirs. */
export const revokeDevice = (uid: number, id: number) => Number(run("DELETE FROM devices WHERE id = ? AND user_id = ?", id, uid).changes) > 0;
/** Every device of the user (account disabled or deleted). */
export const revokeAllDevices = (uid: number) => run("DELETE FROM devices WHERE user_id = ?", uid);

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

/** The device behind a Bearer token, with its owner; null when unknown or the owner's account is disabled. */
export function deviceFromRequest(req: Request): DeviceAuth | null {
  const token = bearer(req);
  if (!token) return null;
  const d = one<Device & { user_id: number; verified_at: number | null }>(
    `SELECT d.id, d.name, d.created_at, d.last_seen, d.user_id, u.email_verified_at AS verified_at
     FROM devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ? AND u.disabled_at IS NULL`,
    sha(token),
  );
  if (!d) return null;
  if (!d.last_seen || now() - d.last_seen > 60) run("UPDATE devices SET last_seen = ? WHERE id = ?", now(), d.id);
  const { verified_at, ...rest } = d;
  return { ...rest, verified: verified_at != null };
}

/** For /api/device/* handlers: the device (with user_id), or a 401 response. */
export function requireDevice(req: Request): DeviceAuth | NextResponse {
  return deviceFromRequest(req) ?? NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

/** The same, for routes that upload or go live: the account's email must be confirmed (403 otherwise). */
export function requireVerifiedDevice(req: Request): DeviceAuth | NextResponse {
  const d = deviceFromRequest(req);
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!d.verified) return NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });
  return d;
}

export interface Uploader {
  uid: number;
  /** "device:<name>" or "web" */
  source: string;
}

/**
 * Uploads accept either the phone's token or the signed-in browser (the
 * /upload page). Browser writes must be same-origin, since these routes skip
 * the proxy's check. Either way the account must have a confirmed email:
 * 401 when nobody is signed in, 403 when unconfirmed.
 */
export async function uploaderFromRequest(req: Request): Promise<Uploader | NextResponse> {
  const denied = NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const d = deviceFromRequest(req);
  if (d) return d.verified ? { uid: d.user_id, source: `device:${d.name}` } : NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });
  if (bearer(req)) return denied;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (req.method !== "GET" && origin) {
    try {
      if (new URL(origin).host !== host) return denied;
    } catch {
      return denied;
    }
  }
  const cur = await currentSession();
  if (!cur) return denied;
  // A view-as session (unified-admin staff) never uploads.
  if (cur.claims.va) return NextResponse.json({ error: "This is a view-as session: it can look, but not change anything.", code: "view_as_read_only" }, { status: 403 });
  const u = cur.user;
  if (u.email_verified_at == null) return NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });
  return { uid: u.id, source: "web" };
}

/* ---------------------------------------------------------------- pairing codes */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** An 8-character code for the user's phone (typed in, or carried by the lapboard:// link), valid 10 minutes, single use. */
export function createPairCode(uid: number, name: string, kind: DeviceKind = "phone"): { code: string; expiresAt: number } {
  run("DELETE FROM pair_codes WHERE expires_at < ?", now());
  let code = "";
  for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  const expiresAt = now() + 600;
  run("INSERT INTO pair_codes (code_hash, name, expires_at, user_id, kind) VALUES (?, ?, ?, ?, ?)", sha(code), name.slice(0, 80), expiresAt, uid, kind);
  return { code, expiresAt };
}

/** Trades a code for a device token of the code's user (who must still be enabled and confirmed). */
export function redeemPairCode(code: string): { token: string; device: Device; userId: number } | "unverified" | null {
  const norm = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const row = one<{ name: string; expires_at: number; user_id: number; kind: string }>("SELECT name, expires_at, user_id, kind FROM pair_codes WHERE code_hash = ?", sha(norm));
  if (!row) return null;
  if (Number(run("DELETE FROM pair_codes WHERE code_hash = ?", sha(norm)).changes) !== 1) return null;
  if (row.expires_at < now()) return null;
  const u = one<{ verified: number | null }>("SELECT email_verified_at AS verified FROM users WHERE id = ? AND disabled_at IS NULL", row.user_id);
  if (!u) return null;
  if (u.verified == null) return "unverified";
  return { ...createDevice(row.user_id, row.name, row.kind === "sim" ? "sim" : "phone"), userId: row.user_id };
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
