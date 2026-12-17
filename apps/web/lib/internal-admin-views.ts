import "server-only";
import { type AdminUserRow, type AuditRow, userActivity } from "@/lib/admin";
import { one } from "@/lib/db";
import { workerLastSeen } from "@/lib/jobs";
import { configuredPublicUrl, hourlyCap, outboxStats, smtpConfigured } from "@/lib/mail";
import { disk } from "@/lib/quota";
import { iso } from "@/lib/internal-admin";

/** The JSON shapes of /internal/admin/* (the contract with admin.aricummings.com). */

/** A user in the list: dates are ISO 8601 (UTC); sessionCount is recorded drive sessions. */
export const userJson = (u: AdminUserRow) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  createdAt: iso(u.created_at),
  lastSeenAt: iso(u.last_seen),
  disabled: u.disabled,
  emailVerified: u.verified,
  totpEnabled: u.totp,
  passkeyCount: u.passkeys,
  sessionCount: u.sessions,
});

/** One user: the list fields, their recent sessions, files uploaded and bytes stored. */
export function userDetailJson(u: AdminUserRow) {
  const a = userActivity(u.id);
  return {
    ...userJson(u),
    recentSessions: a.sessions.map((s) => ({
      id: s.id,
      title: s.title,
      track: s.track,
      startedAt: iso(s.started_at ?? s.created_at),
      laps: s.laps_done,
      bestLapS: s.best_lap_s,
      status: s.status,
      videoStatus: s.video_status,
    })),
    uploads: a.uploads,
    storageBytes: u.used,
  };
}

const parseExt = (s: string): { id: number; email: string } | null => {
  if (!s) return null;
  try {
    const v = JSON.parse(s) as { id?: unknown; email?: unknown };
    return typeof v.id === "number" && typeof v.email === "string" ? { id: v.id, email: v.email } : null;
  } catch {
    return null;
  }
};

/**
 * An audit entry. `actor.source` says whose id it is: "admin" (unified-admin staff) or
 * "lapboard" (a Lapboard account); null actor = the system or an anonymous visitor.
 */
export function auditJson(r: AuditRow) {
  const ext = parseExt(r.actor_ext);
  const actor = ext
    ? { id: ext.id, email: ext.email, source: "admin" as const }
    : r.actor_id != null
      ? { id: r.actor_id, email: r.actor_email, source: "lapboard" as const }
      : null;
  return {
    id: r.id,
    at: iso(r.at),
    actor,
    action: r.action,
    target: r.target_user_id != null ? { id: r.target_user_id, email: r.target_email } : null,
    detail: r.detail,
  };
}

/** The image's version: the release tag baked in at build (LAPBOARD_VERSION), else "dev". */
export const appVersion = () => process.env.LAPBOARD_VERSION?.trim() || "dev";

export function healthJson() {
  const jobs = one<{ queued: number | null; running: number | null; failed: number | null }>(
    "SELECT SUM(status = 'queued') AS queued, SUM(status = 'running') AS running, SUM(status = 'failed' AND updated_at >= strftime('%s','now') - 86400) AS failed FROM jobs",
  )!;
  const out = outboxStats();
  const lastError = one<{ e: string }>("SELECT last_error AS e FROM outbox WHERE last_error IS NOT NULL AND last_error != '' ORDER BY id DESC LIMIT 1")?.e ?? null;
  const d = disk();
  return {
    version: appVersion(),
    worker: { queued: jobs.queued ?? 0, running: jobs.running ?? 0, failed: jobs.failed ?? 0, lastSeenAt: iso(workerLastSeen()) },
    disk: { freeBytes: d.free, totalBytes: d.total },
    mail: {
      configured: smtpConfigured() && configuredPublicUrl() != null,
      pending: out.pending ?? 0,
      lastError,
      // the abuse cap ("Mail abuse"): held mail waits for POST /internal/admin/mail/release or /drop
      held: out.held ?? 0,
      sentLastHour: out.lastHour ?? 0,
      hourlyCap: hourlyCap(),
    },
  };
}
