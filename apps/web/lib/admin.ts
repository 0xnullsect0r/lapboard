import "server-only";
import { statSync } from "node:fs";
import path from "node:path";
import { notFound } from "next/navigation";
import { all, dataDir, hashToken, now, one, run, tx } from "@/lib/db";
import { configProblems, outboxStats, publicUrl, queueMail, verifyMail } from "@/lib/mail";
import { DISK_RED, disk, quotaOf, recomputeUsage, usedBytes } from "@/lib/quota";
import { getUser } from "@/lib/session";
import { removeTree, sessionDir } from "@/lib/storage";
import { revokeAllDevices } from "@/lib/tokens";
import { type Actor, actorFields, audit, bumpEpoch, getUserById, isAdmin, issueEmailToken, markVerified, rotateSessionSalt, type User } from "@/lib/users";
import { forgetLiveUser } from "@/lib/live";
import { clearSamples } from "@/lib/upload-status";
import { recentErrors } from "@/lib/server-errors";
import { clientIp as realClientIp } from "@/lib/ratelimit";

/**
 * Admin (docs/spec/accounts.md, "Admin"). Every handler and page calls requireAdmin()
 * / pageAdmin() (the database role, not just the cookie's claim). An admin never
 * writes another user's data except: quota, disable/enable, delete, resend
 * verification, mark verified, reset 2FA. Each of those is audited, and so is every
 * read-only "view as" page.
 */

/** For admin server components: the signed-in admin, else a 404 (no hint the area exists). */
export async function pageAdmin(): Promise<User> {
  const u = await getUser();
  if (!u || !isAdmin(u)) notFound();
  return u;
}

export interface AdminUserRow {
  id: number;
  email: string;
  name: string;
  role: "user" | "admin";
  verified: boolean;
  twoFactor: boolean;
  totp: boolean;
  passkeys: number;
  disabled: boolean;
  created_at: number;
  last_seen: number | null;
  sessions: number;
  used: number;
  quota: number;
}

const USER_SELECT = `SELECT u.id, u.email, u.name, u.role, u.email_verified_at, u.disabled_at, u.totp_enabled_at, u.created_at, u.last_seen, u.quota_bytes,
  (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys,
  (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sessions
  FROM users u`;

type RawUser = {
  id: number;
  email: string;
  name: string;
  role: "user" | "admin";
  email_verified_at: number | null;
  disabled_at: number | null;
  totp_enabled_at: number | null;
  created_at: number;
  last_seen: number | null;
  quota_bytes: number;
  passkeys: number;
  sessions: number;
};

const toRow = (r: RawUser): AdminUserRow => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  verified: r.email_verified_at != null,
  totp: r.totp_enabled_at != null,
  passkeys: r.passkeys,
  twoFactor: r.totp_enabled_at != null || r.passkeys > 0,
  disabled: r.disabled_at != null,
  created_at: r.created_at,
  last_seen: r.last_seen,
  sessions: r.sessions,
  used: usedBytes(r.id),
  quota: r.quota_bytes,
});

/** Users, newest first; `q` matches email or name (or an exact id). */
export function listUsers(o: { q?: string; limit?: number; offset?: number } = {}): { rows: AdminUserRow[]; total: number } {
  const q = (o.q ?? "").trim().slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const where = q ? "WHERE u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.id = ?" : "";
  const args = q ? [like, like, Number(q) || -1] : [];
  const limit = Math.min(500, Math.max(1, o.limit ?? 100));
  const offset = Math.max(0, o.offset ?? 0);
  const rows = all<RawUser>(`${USER_SELECT} ${where} ORDER BY u.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset).map(toRow);
  const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM users u ${where}`, ...args)!.n;
  return { rows, total };
}

export function adminUser(id: number): AdminUserRow | null {
  if (!Number.isInteger(id)) return null;
  const r = one<RawUser>(`${USER_SELECT} WHERE u.id = ?`, id);
  return r ? toRow(r) : null;
}

export class AdminError extends Error {
  constructor(
    message: string,
    public status = 400,
    /** A short machine-readable reason, for the unified admin's API ({error, code}). */
    public code = "refused",
  ) {
    super(message);
  }
}

const MAX_QUOTA = 100 * 1024 ** 4;

export function setQuota(actor: Actor, id: number, bytes: number, ip?: string) {
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > MAX_QUOTA) throw new AdminError("Quota must be between 0 and 100 TB.");
  const before = quotaOf(id);
  run("UPDATE users SET quota_bytes = ? WHERE id = ?", Math.round(bytes), id);
  recomputeUsage(id);
  audit("admin.quota", { ...actorFields(actor), target: id, detail: `${before} -> ${Math.round(bytes)}`, ip });
}

/** Disable: every cookie (epoch) and phone token stops working at once. Enable: they stay signed out. */
export function setDisabled(actor: Actor, id: number, disabled: boolean, ip?: string) {
  if (actor === id && disabled) throw new AdminError("You can't disable your own account.", 400, "self");
  run("UPDATE users SET disabled_at = ? WHERE id = ?", disabled ? now() : null, id);
  bumpEpoch(id);
  revokeAllDevices(id);
  audit(disabled ? "admin.disable" : "admin.enable", { ...actorFields(actor), target: id, ip });
}

/**
 * Deletes an account: its files on disk, then every row (tracks, sessions, devices,
 * shares, … cascade from users). The typed confirmation must be the account's email.
 * The audit keeps only a hash of the email.
 */
export function deleteUser(actor: Actor, id: number, confirm: string, ip?: string) {
  const u = getUserById(id);
  if (!u) throw new AdminError("not found", 404, "not_found");
  if (actor === id) throw new AdminError("You can't delete your own account here.", 400, "self");
  if (confirm.trim().toLowerCase() !== u.email.toLowerCase()) throw new AdminError("Type the account's email address exactly to confirm.", 400, "confirm");
  if (u.role === "admin" && one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL")!.n <= 1) {
    throw new AdminError("That is the last admin.", 409, "last_admin");
  }
  const sids = all<{ id: string }>("SELECT id FROM sessions WHERE user_id = ?", id).map((r) => r.id);
  const liveIds = all<{ id: string }>("SELECT id FROM live_sessions WHERE user_id = ?", id).map((r) => r.id);
  tx(() => {
    rotateSessionSalt(id);
    run("DELETE FROM users WHERE id = ?", id);
  });
  for (const sid of sids) {
    removeTree(sessionDir(sid));
    clearSamples(sid);
  }
  forgetLiveUser(id, liveIds);
  audit("admin.delete_user", { ...actorFields(actor), target: id, detail: `email_sha256:${hashToken(u.email.toLowerCase())} sessions:${sids.length}`, ip });
}

export function resendVerification(actor: Actor, id: number, req?: Request, ip?: string) {
  const u = getUserById(id);
  if (!u) throw new AdminError("not found", 404);
  if (u.email_verified_at != null) throw new AdminError("That address is already verified.");
  const token = issueEmailToken(id, "verify");
  queueMail(verifyMail(u.email, `${publicUrl(req)}/verify?token=${token}`), "verify");
  audit("admin.resend_verification", { ...actorFields(actor), target: id, ip });
}

export function adminMarkVerified(actor: Actor, id: number, ip?: string) {
  markVerified(id);
  audit("admin.mark_verified", { ...actorFields(actor), target: id, ip });
}

/** Clears TOTP, passkeys and recovery codes: the user signs in with the password alone and can set 2FA up again. */
export function reset2fa(actor: Actor, id: number, ip?: string) {
  tx(() => {
    run("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?", id);
    run("DELETE FROM passkeys WHERE user_id = ?", id);
    run("DELETE FROM recovery_codes WHERE user_id = ?", id);
  });
  audit("admin.reset_2fa", { ...actorFields(actor), target: id, ip });
}

/** Writes the audit row for a read-only "view as" page. */
export function auditViewAs(actor: Actor, target: number, what: string, ip?: string) {
  audit("admin.view_as", { ...actorFields(actor), target, detail: what.slice(0, 300), ip });
}

/* ---------------------------------------------------------------- health */

const DAY = 86400;
const dayOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export function health(t = now()) {
  const d = disk();
  const dbFile = path.join(dataDir(), "lapboard.db");
  const size = (p: string) => {
    try {
      return statSync(p).size;
    } catch {
      return 0;
    }
  };
  const dbBytes = size(dbFile) + size(`${dbFile}-wal`);
  const byKind = all<{ kind: string; bytes: number | null; files: number }>(
    "SELECT kind, SUM(CASE WHEN kind = 'render' THEN size ELSE received END) AS bytes, COUNT(*) AS files FROM files WHERE deleted_at IS NULL GROUP BY kind ORDER BY kind",
  ).map((r) => ({ kind: r.kind, bytes: Number(r.bytes ?? 0), files: r.files }));
  const queue = all<{ user_id: number; email: string; queued: number; running: number; held: number; failed: number }>(
    `SELECT s.user_id, u.email,
       SUM(j.status = 'queued') AS queued, SUM(j.status = 'running') AS running, SUM(j.status = 'held') AS held,
       SUM(j.status = 'failed' AND j.updated_at >= ?) AS failed
     FROM jobs j JOIN sessions s ON s.id = j.session_id JOIN users u ON u.id = s.user_id
     WHERE j.status IN ('queued','running','held') OR (j.status = 'failed' AND j.updated_at >= ?)
     GROUP BY s.user_id ORDER BY running DESC, queued DESC`,
    t - DAY,
    t - DAY,
  );
  const totals = queue.reduce((a, q) => ({ queued: a.queued + q.queued, running: a.running + q.running, failed: a.failed + q.failed }), { queued: 0, running: 0, failed: 0 });
  const live = one<{ n: number }>("SELECT COUNT(*) AS n FROM live_sessions WHERE ended_at IS NULL AND last_seen >= ?", t - 15)!.n;
  const since = t - 30 * DAY;
  const signups = new Map<string, number>();
  for (const r of all<{ created_at: number }>("SELECT created_at FROM users WHERE created_at >= ?", since)) signups.set(dayOf(r.created_at), (signups.get(dayOf(r.created_at)) ?? 0) + 1);
  // Active = signed in, used the site or a phone that day. last_seen only keeps the latest
  // day, so earlier days come from the audit log (logins) and device contact.
  const active = new Map<string, Set<number>>();
  const mark = (at: number | null, uid: number | null) => {
    if (at == null || uid == null || at < since) return;
    const k = dayOf(at);
    if (!active.has(k)) active.set(k, new Set());
    active.get(k)!.add(uid);
  };
  for (const r of all<{ at: number; actor_id: number | null }>("SELECT at, actor_id FROM audit WHERE at >= ? AND action = 'auth.login'", since)) mark(r.at, r.actor_id);
  for (const r of all<{ last_seen: number | null; id: number }>("SELECT id, last_seen FROM users WHERE last_seen >= ?", since)) mark(r.last_seen, r.id);
  for (const r of all<{ last_seen: number | null; user_id: number }>("SELECT user_id, last_seen FROM devices WHERE last_seen >= ?", since)) mark(r.last_seen, r.user_id);
  for (const r of all<{ created_at: number; user_id: number }>("SELECT created_at, user_id FROM sessions WHERE created_at >= ?", since)) mark(r.created_at, r.user_id);
  const days: { day: string; signups: number; active: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const k = dayOf(t - i * DAY);
    days.push({ day: k, signups: signups.get(k) ?? 0, active: active.get(k)?.size ?? 0 });
  }
  const failedJobs = all<{ id: number; kind: string; session_id: string; error: string; updated_at: number }>(
    "SELECT id, kind, session_id, error, updated_at FROM jobs WHERE status = 'failed' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 10",
    t - DAY,
  );
  return {
    disk: { ...d, red: d.free < DISK_RED },
    dbBytes,
    byKind,
    queue,
    totals,
    live,
    outbox: outboxStats(),
    config: configProblems(),
    days,
    users: one<{ n: number }>("SELECT COUNT(*) AS n FROM users")!.n,
    errors: recentErrors(),
    failedJobs,
  };
}

/* ---------------------------------------------------------------- audit log */

export interface AuditRow {
  id: number;
  at: number;
  actor_id: number | null;
  /** Unified-admin staff as JSON {"id","email"}, or "" (lib/users ExtActor). */
  actor_ext: string;
  actor_email: string | null;
  target_user_id: number | null;
  target_email: string | null;
  action: string;
  detail: string;
  ip: string;
}

export const AUDIT_PAGE = 50;

/** The audit log, newest first. `action` is a prefix ("admin.", "auth.login"); `user` an id or email (actor or target). */
export function auditLog(o: { action?: string; user?: string; page?: number } = {}): { rows: AuditRow[]; total: number; page: number; pages: number } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  const action = (o.action ?? "").trim().slice(0, 60);
  if (action) {
    where.push("a.action LIKE ? ESCAPE '\\'");
    args.push(`${action.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  }
  const user = (o.user ?? "").trim().slice(0, 254);
  if (user) {
    const id = /^\d+$/.test(user) ? Number(user) : (one<{ id: number }>("SELECT id FROM users WHERE email = ? COLLATE NOCASE", user)?.id ?? -1);
    where.push("(a.actor_id = ? OR a.target_user_id = ?)");
    args.push(id, id);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM audit a ${w}`, ...args)!.n;
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(o.page ?? 1)));
  const rows = all<AuditRow>(
    `SELECT a.*, ua.email AS actor_email, ut.email AS target_email FROM audit a
     LEFT JOIN users ua ON ua.id = a.actor_id LEFT JOIN users ut ON ut.id = a.target_user_id
     ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    ...args,
    AUDIT_PAGE,
    (page - 1) * AUDIT_PAGE,
  );
  return { rows, total, page, pages };
}

/** The client address for the audit log (lib/ratelimit clientIp: X-Real-IP or the rightmost X-Forwarded-For hop). */
export const clientIp = (req: Request) => realClientIp(req.headers);

/* ---------------------------------------------------------------- the unified admin's reads (/internal/admin/*) */

/** Users, newest first, a page at a time: `before` is the last id of the previous page. */
export function usersPage(o: { q?: string; limit?: number; before?: number | null }): { rows: AdminUserRow[]; next: number | null } {
  const q = (o.q ?? "").trim().slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q) {
    where.push("(u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.id = ?)");
    args.push(like, like, Number(q) || -1);
  }
  if (o.before != null) {
    where.push("u.id < ?");
    args.push(o.before);
  }
  const limit = Math.min(200, Math.max(1, Math.floor(o.limit ?? 50)));
  const raw = all<RawUser>(`${USER_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY u.id DESC LIMIT ?`, ...args, limit + 1);
  const more = raw.length > limit;
  const rows = raw.slice(0, limit).map(toRow);
  return { rows, next: more ? rows.at(-1)!.id : null };
}

/** A user's recorded sessions, newest first, and how many files they uploaded. */
export function userActivity(id: number, limit = 10) {
  const sessions = all<{ id: string; title: string; track: string | null; started_at: number | null; created_at: number; laps_done: number; best_lap_s: number | null; status: string; video_status: string }>(
    `SELECT s.id, s.title, t.name AS track, s.started_at, s.created_at, s.laps_done, s.best_lap_s, s.status, s.video_status
     FROM sessions s LEFT JOIN tracks t ON t.id = s.track_id WHERE s.user_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`,
    id,
    limit,
  );
  const uploads = one<{ n: number }>("SELECT COUNT(*) AS n FROM files f JOIN sessions s ON s.id = f.session_id WHERE s.user_id = ? AND f.kind != 'render'", id)!.n;
  return { sessions, uploads };
}

/** The audit log, newest first, a page at a time: `before` is the last id of the previous page. */
export function auditPage(o: { before?: number | null; limit?: number }): { rows: AuditRow[]; next: number | null } {
  const limit = Math.min(500, Math.max(1, Math.floor(o.limit ?? 100)));
  const raw = all<AuditRow>(
    `SELECT a.*, ua.email AS actor_email, ut.email AS target_email FROM audit a
     LEFT JOIN users ua ON ua.id = a.actor_id LEFT JOIN users ut ON ut.id = a.target_user_id
     ${o.before != null ? "WHERE a.id < ?" : ""} ORDER BY a.id DESC LIMIT ?`,
    ...(o.before != null ? [o.before] : []),
    limit + 1,
  );
  const more = raw.length > limit;
  const rows = raw.slice(0, limit);
  return { rows, next: more ? rows.at(-1)!.id : null };
}

/** Counts that must match before and after a move (the cutover into the unified stack). */
export function stats() {
  const n = (sql: string) => one<{ n: number }>(sql)!.n;
  return {
    users: n("SELECT COUNT(*) AS n FROM users"),
    sessions: n("SELECT COUNT(*) AS n FROM sessions"),
    uploads: n("SELECT COUNT(*) AS n FROM files WHERE kind != 'render'"),
  };
}
