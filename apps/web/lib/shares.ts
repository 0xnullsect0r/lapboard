import "server-only";
import { randomBytes } from "node:crypto";
import { all, hashToken, now, one, run } from "@/lib/db";
import type { Trace } from "@/lib/data";
import { ownsTrack } from "@/lib/ids";
import { kickShareViewers, listLive, liveViewable } from "@/lib/live";
import { isSafeId } from "@/lib/names";
import { defaultOptions, EXPIRY_DAYS, SHARE_KINDS, type ShareKind, type ShareOptions } from "@/lib/share-kinds";
import { trimTrace } from "@/lib/share-trim";

/**
 * Share links (docs/spec/accounts.md, "Sharing"). A link is a 32-byte random token; only its
 * SHA-256 is stored. Every public route under /s/<token> and /api/s/<token> resolves the share
 * first (resolveShare) and then serves only what it covers, read under the owner's uid
 * (sessionInScope / trackInScope / liveTarget). Anything else is 404.
 *
 * Targets: lap = "<server session id>:<lap no>", session = server session id, track = track id,
 * live = live session id, profile and live_always = "".
 */

export { defaultOptions, EXPIRY_DAYS, SHARE_KINDS, type ShareKind, type ShareOptions };

export function parseOptions(kind: ShareKind, raw: unknown): ShareOptions {
  const d = defaultOptions(kind);
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const b = (k: keyof ShareOptions) => (typeof o[k] === "boolean" ? (o[k] as boolean) : d[k]);
  return { video: b("video"), download: b("download"), showCar: b("showCar"), hideEnds: b("hideEnds") };
}

export interface Share {
  id: number;
  user_id: number;
  kind: ShareKind;
  target: string;
  options: ShareOptions;
  label: string;
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
  views: number;
  last_viewed_at: number | null;
}

interface Row extends Omit<Share, "options"> {
  options: string;
}

const toShare = (r: Row): Share => {
  let o: unknown = {};
  try {
    o = JSON.parse(r.options);
  } catch {}
  return { ...r, options: parseOptions(r.kind, o) };
};

export const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
export const sharePath = (token: string) => `/s/${token}`;

/* ---------------------------------------------------------------- targets */

/** "<session id>:<lap no>" → parts. The session id may itself contain colons? No: SAFE_ID has none. */
export function splitLap(target: string): { sid: string; lap: number } | null {
  const i = target.lastIndexOf(":");
  if (i <= 0) return null;
  const sid = target.slice(0, i);
  const lap = Number(target.slice(i + 1));
  return isSafeId(sid) && Number.isInteger(lap) && lap >= 1 ? { sid, lap } : null;
}

/** The session a lap or session link is about. */
export function targetSession(sh: Pick<Share, "kind" | "target">): string | null {
  if (sh.kind === "session") return isSafeId(sh.target) ? sh.target : null;
  if (sh.kind === "lap") return splitLap(sh.target)?.sid ?? null;
  return null;
}

const ownedSessionRow = (uid: number, id: string) =>
  isSafeId(id) ? one<{ id: string; title: string; track_id: number | null; started_at: number | null; created_at: number; track: string | null }>(
    "SELECT s.id, s.title, s.track_id, s.started_at, s.created_at, t.name AS track FROM sessions s LEFT JOIN tracks t ON t.id = s.track_id WHERE s.id = ? AND s.user_id = ?",
    id,
    uid,
  ) : undefined;

/** Checks that the target is the user's and names it for the list. Null when it isn't (→ 404). */
function describeTarget(uid: number, kind: ShareKind, target: string): { target: string; label: string } | null {
  switch (kind) {
    case "session": {
      const s = ownedSessionRow(uid, target);
      return s ? { target: s.id, label: s.track ? `${s.title} · ${s.track}` : s.title } : null;
    }
    case "lap": {
      const p = splitLap(target);
      if (!p) return null;
      const s = ownedSessionRow(uid, p.sid);
      if (!s) return null;
      const lap = one<{ time_s: number | null }>("SELECT time_s FROM laps WHERE session_id = ? AND num = ?", s.id, p.lap);
      if (!lap || lap.time_s == null) return null;
      return { target: `${s.id}:${p.lap}`, label: `Lap ${p.lap} · ${s.track ?? s.title}` };
    }
    case "track": {
      const id = Number(target);
      if (!ownsTrack(uid, id)) return null;
      const t = one<{ name: string }>("SELECT name FROM tracks WHERE id = ?", id)!;
      return { target: String(id), label: t.name };
    }
    case "live": {
      if (!isSafeId(target)) return null;
      const l = one<{ track_name: string }>("SELECT track_name FROM live_sessions WHERE id = ? AND user_id = ?", target, uid);
      return l ? { target, label: `Live · ${l.track_name || "drive"}` } : null;
    }
    case "simcompare": {
      // "<sim session>:<lap>|<real session>:<lap>", both the user's
      const [a, b] = target.split("|");
      const ps = splitLap(a ?? "");
      const pr = splitLap(b ?? "");
      if (!ps || !pr) return null;
      const s = one<{ name: string | null }>(
        "SELECT st.name FROM sessions s LEFT JOIN sim_tracks st ON st.id = s.sim_track_id WHERE s.id = ? AND s.user_id = ? AND s.kind = 'sim'",
        ps.sid,
        uid,
      );
      const r = ownedSessionRow(uid, pr.sid);
      if (!s || !r) return null;
      return { target: `${ps.sid}:${ps.lap}|${pr.sid}:${pr.lap}`, label: `Sim vs real · ${r.track ?? s.name ?? "lap"}` };
    }
    case "profile":
      return { target: "", label: "Everything" };
    case "live_always":
      return { target: "", label: "Always live" };
  }
}

/* ---------------------------------------------------------------- owner side */

export interface CreateInput {
  kind: ShareKind;
  target: string;
  options?: Partial<ShareOptions>;
  label?: string;
  expiresDays?: number | null;
}

const expiryOf = (days: number | null | undefined, t = now()) => (days == null ? null : t + Math.round(days * 86400));

/** Makes a link. Null when the target isn't the user's (or doesn't exist). The token is only returned here. */
export function createShare(uid: number, input: CreateInput): { id: number; token: string; path: string; share: Share } | null {
  if (!SHARE_KINDS.includes(input.kind)) return null;
  const d = describeTarget(uid, input.kind, String(input.target ?? ""));
  if (!d) return null;
  const token = randomBytes(32).toString("base64url");
  const t = now();
  const options = parseOptions(input.kind, input.options ?? {});
  const label = (input.label ?? "").trim().slice(0, 120) || d.label;
  const r = run(
    "INSERT INTO shares (user_id, token_hash, kind, target, options, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    uid,
    hashToken(token),
    input.kind,
    d.target,
    JSON.stringify(options),
    label,
    t,
    expiryOf(input.expiresDays, t),
  );
  const id = Number(r.lastInsertRowid);
  return { id, token, path: sharePath(token), share: getShare(uid, id)! };
}

export const getShare = (uid: number, id: number) => {
  const r = Number.isInteger(id) ? one<Row>("SELECT * FROM shares WHERE id = ? AND user_id = ?", id, uid) : undefined;
  return r ? toShare(r) : null;
};

/** The user's links that still exist (revoked ones drop off the list). */
export const listShares = (uid: number) =>
  all<Row>("SELECT * FROM shares WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, id DESC", uid).map(toShare);

/** Changes a link's options, label or expiry (days from now; null = never). False when it isn't the user's. */
export function updateShare(uid: number, id: number, patch: { options?: Partial<ShareOptions>; label?: string; expiresDays?: number | null }): boolean {
  const sh = getShare(uid, id);
  if (!sh || sh.revoked_at != null) return false;
  const options = patch.options ? parseOptions(sh.kind, { ...sh.options, ...patch.options }) : sh.options;
  const label = patch.label !== undefined ? patch.label.trim().slice(0, 120) || sh.label : sh.label;
  const expires = patch.expiresDays !== undefined ? expiryOf(patch.expiresDays) : sh.expires_at;
  // An old-style live link opens /live/<id>?share=, which doesn't apply options: once its
  // options are changed it only works at /s/<token> (shares.legacy = 0, see lib/live shareValid).
  const changed = JSON.stringify(options) !== JSON.stringify(sh.options);
  run(
    "UPDATE shares SET options = ?, label = ?, expires_at = ?, legacy = CASE WHEN ? THEN 0 ELSE legacy END WHERE id = ? AND user_id = ?",
    JSON.stringify(options),
    label,
    expires,
    changed ? 1 : 0,
    id,
    uid,
  );
  if (sh.kind === "live" && (options.video !== sh.options.video || options.hideEnds !== sh.options.hideEnds)) kickShareViewers(sh.target);
  return true;
}

/** Revokes a link at once (pages and API refuse it from the next request; live viewers are cut off). */
export function revokeShareById(uid: number, id: number): boolean {
  const sh = getShare(uid, id);
  if (!sh || sh.revoked_at != null) return false;
  run("UPDATE shares SET revoked_at = ? WHERE id = ? AND user_id = ?", now(), id, uid);
  if (sh.kind === "live") {
    // the old live page's copy of the link goes too
    run("UPDATE live_sessions SET share_token = NULL WHERE id = ? AND user_id = ?", sh.target, uid);
    kickShareViewers(sh.target);
  }
  if (sh.kind === "live_always") for (const l of listLive(uid)) kickShareViewers(l.liveId);
  return true;
}

/* ---------------------------------------------------------------- viewer side */

/** The share behind a token: not revoked, not expired, owner's account not disabled. */
export function resolveShare(token: string | null | undefined, t = now()): Share | null {
  if (!token || !TOKEN_RE.test(token)) return null;
  const r = one<Row>(
    `SELECT sh.* FROM shares sh JOIN users u ON u.id = sh.user_id
     WHERE sh.token_hash = ? AND sh.revoked_at IS NULL AND (sh.expires_at IS NULL OR sh.expires_at > ?) AND u.disabled_at IS NULL`,
    hashToken(token),
    t,
  );
  return r ? toShare(r) : null;
}

/** Counts a page view (not every API request behind it). */
export function noteView(sh: Share) {
  run("UPDATE shares SET views = views + 1, last_viewed_at = ? WHERE id = ?", now(), sh.id);
}

/** May this link show session `sid`? lap/session: only its own; track: the owner's sessions on it; profile: any of the owner's. */
export function sessionInScope(sh: Share, sid: string): boolean {
  if (!isSafeId(sid)) return false;
  switch (sh.kind) {
    case "lap":
    case "session":
      return targetSession(sh) === sid && !!ownedSessionRow(sh.user_id, sid);
    case "track":
      return !!one("SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ? AND track_id = ?", sid, sh.user_id, Number(sh.target));
    case "profile":
      return !!ownedSessionRow(sh.user_id, sid);
    default:
      return false;
  }
}

/** May this link show track `id`? track: that one; profile: any of the owner's. */
export function trackInScope(sh: Share, id: number): boolean {
  if (sh.kind === "track") return Number(sh.target) === id && ownsTrack(sh.user_id, id);
  if (sh.kind === "profile") return ownsTrack(sh.user_id, id);
  return false;
}

/** The live session a live / live_always link shows right now, or null (not live, or gone). */
export function liveTarget(sh: Share, t = Date.now()): string | null {
  if (sh.kind === "live") {
    const own = one("SELECT 1 AS x FROM live_sessions WHERE id = ? AND user_id = ?", sh.target, sh.user_id);
    return own && liveViewable(sh.target, t) ? sh.target : null;
  }
  if (sh.kind === "live_always") return listLive(sh.user_id, t).find((l) => l.active)?.liveId ?? null;
  return null;
}

/** For live_always when nobody is live: when and where the owner last drove. */
export function lastDrive(uid: number): { at: number; track: string } | null {
  const live = one<{ at: number; track: string }>(
    "SELECT COALESCE(ended_at, last_seen) AS at, track_name AS track FROM live_sessions WHERE user_id = ? ORDER BY COALESCE(ended_at, last_seen) DESC LIMIT 1",
    uid,
  );
  const sess = one<{ at: number; track: string | null }>(
    "SELECT COALESCE(s.started_at, s.created_at) AS at, t.name AS track FROM sessions s LEFT JOIN tracks t ON t.id = s.track_id WHERE s.user_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT 1",
    uid,
  );
  const best = [live, sess].filter((x): x is { at: number; track: string } => !!x).sort((a, b) => b.at - a.at)[0];
  return best ? { at: best.at, track: best.track ?? "" } : null;
}

/** The trace transform a link's options call for. */
export const traceFilter = (sh: Share): ((t: Trace) => Trace) | undefined => (sh.options.hideEnds ? (t) => trimTrace(t) : undefined);

/** What the list and the APIs show of a link (never the token: it can't be shown again). */
export function publicShare(sh: Share, t = now()) {
  return {
    id: sh.id,
    kind: sh.kind,
    target: sh.target,
    label: sh.label,
    options: sh.options,
    createdAt: sh.created_at,
    expiresAt: sh.expires_at,
    expired: sh.expires_at != null && sh.expires_at <= t,
    views: sh.views,
    lastViewedAt: sh.last_viewed_at,
  };
}
export type PublicShare = ReturnType<typeof publicShare>;
