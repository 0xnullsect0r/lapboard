import "server-only";
import { randomBytes } from "node:crypto";
import { all, hashToken, one, run, tx } from "@/lib/db";
import { serverIdFor } from "@/lib/ids";
import { dropMedia } from "@/lib/live-media";
import { isSafeId } from "@/lib/names";
import { getTrackFull } from "@/lib/tracks";
import { distanceM } from "@/lib/trackdef";
import {
  ACTIVE_MS,
  KEEP_EVENTS,
  KEEP_MS,
  KEEP_POINTS,
  RECENT_MS,
  type LiveBatchT,
  type LiveEvent,
  type LiveEventInT,
  type LivePoint,
  type LiveSnapshot,
  type LiveState,
  type LiveSummary,
  type LiveTrack,
} from "@/lib/live-shared";

/**
 * The live hub (docs/spec/live.md). One web process holds every live session
 * in memory: its recent fixes, latest state and events, and who is watching.
 * The live_sessions table keeps just enough (owner, times, track, lap, best)
 * for the list and share links to survive a restart; the fixes don't need to,
 * since the normal upload brings the real data.
 *
 * Ids are server ids (lib/ids.ts): the phone's liveId for user 1, "u<uid>-<liveId>"
 * for everyone else, the same rule as session ids, so a live session and its
 * uploaded session share one id. Owners reach theirs through liveAccess();
 * share-link viewers through a `shares` row of kind 'live'.
 */

interface Entry {
  id: string;
  userId: number;
  seq: number;
  startedAt: number | null;
  mode: string;
  trackId: number | null;
  trackName: string;
  track: LiveTrack | null;
  points: LivePoint[];
  state: LiveState | null;
  events: LiveEvent[];
  /** Server ms of the last accepted batch (0: none since this process started). */
  lastSeen: number;
  ended: boolean;
  endedAt: number | null;
  persistedAt: number;
  persistedKey: string;
}

/** What watchers get. "revoked" is internal: share-link streams close on it. */
export type LiveMessage = { event: "points" | "state" | "event" | "ended" | "session" | "revoked"; data: unknown };
type Listener = (m: LiveMessage) => void;

interface Hub {
  entries: Map<string, Entry>;
  listeners: Map<string, Set<Listener>>;
}

declare global {
  var __lapLive: Hub | undefined;
}

const hub = (): Hub => (globalThis.__lapLive ??= { entries: new Map(), listeners: new Map() });

/** For tests. */
export function resetLive() {
  globalThis.__lapLive = undefined;
}

/**
 * A deleted account: drop its live sessions from memory (and their video relay), and close
 * every stream watching them. `ids` adds live ids read from the table before the delete.
 */
export function forgetLiveUser(uid: number, ids: string[] = []) {
  const h = hub();
  const gone = new Set(ids);
  for (const [id, e] of h.entries) if (e.userId === uid) gone.add(id);
  for (const id of gone) {
    emit(id, { event: "revoked", data: {} });
    h.entries.delete(id);
    h.listeners.delete(id);
    dropMedia(id);
  }
}

interface Row {
  id: string;
  user_id: number;
  started_at: number | null;
  track_id: number | null;
  track_name: string;
  mode: string;
  last_seen: number;
  ended_at: number | null;
  lap: number | null;
  best_lap_s: number | null;
  share_token: string | null;
}

const rowOf = (id: string) => one<Row>("SELECT * FROM live_sessions WHERE id = ?", id);
const sec = (ms: number) => Math.floor(ms / 1000);

function trackOf(uid: number, trackId: number | null): LiveTrack | null {
  if (trackId == null) return null;
  const d = getTrackFull(uid, trackId)?.definition;
  if (!d) return null;
  const p = (x: { lat: number; lon: number; radius: number; heading: number | null }) => ({ lat: x.lat, lon: x.lon, radius: x.radius, heading: x.heading });
  return { mode: d.mode, start: d.start ? p(d.start) : null, finish: p(d.finish), splits: d.splits.map(p) };
}

/** The entry for `id`: in memory, or rebuilt from the table after a restart (no fixes). */
function entry(id: string): Entry | null {
  const h = hub();
  const have = h.entries.get(id);
  if (have) return have;
  const r = rowOf(id);
  if (!r) return null;
  const e: Entry = {
    id,
    userId: r.user_id,
    seq: -1,
    startedAt: r.started_at != null ? r.started_at * 1000 : null,
    mode: r.mode,
    trackId: r.track_id,
    trackName: r.track_name,
    track: trackOf(r.user_id, r.track_id),
    points: [],
    state: r.lap != null || r.best_lap_s != null ? { lap: r.lap, bestLapS: r.best_lap_s } : null,
    events: [],
    lastSeen: r.last_seen * 1000,
    ended: r.ended_at != null,
    endedAt: r.ended_at != null ? r.ended_at * 1000 : null,
    persistedAt: r.last_seen * 1000,
    persistedKey: "",
  };
  h.entries.set(id, e);
  return e;
}

export const isActive = (e: { ended: boolean; lastSeen: number }, now = Date.now()) => !e.ended && now - e.lastSeen < ACTIVE_MS;

function persist(e: Entry, now: number, force = false) {
  const key = `${e.state?.lap ?? ""}|${e.state?.bestLapS ?? ""}|${e.ended}`;
  if (!force && key === e.persistedKey && now - e.persistedAt < 10_000) return;
  run(
    `INSERT INTO live_sessions (id, user_id, started_at, track_id, track_name, mode, last_seen, ended_at, lap, best_lap_s)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_seen = excluded.last_seen, ended_at = excluded.ended_at, lap = excluded.lap,
       best_lap_s = excluded.best_lap_s, track_id = excluded.track_id, track_name = excluded.track_name, mode = excluded.mode`,
    e.id,
    e.userId,
    e.startedAt != null ? sec(e.startedAt) : null,
    e.trackId,
    e.trackName,
    e.mode,
    sec(e.lastSeen),
    e.endedAt != null ? sec(e.endedAt) : null,
    e.state?.lap ?? null,
    e.state?.bestLapS ?? null,
  );
  e.persistedAt = now;
  e.persistedKey = key;
}

function emit(id: string, m: LiveMessage) {
  for (const l of hub().listeners.get(id) ?? []) {
    try {
      l(m);
    } catch {
      // a listener whose stream has gone; its own cleanup removes it
    }
  }
}

/** Where a timing event most likely happened: the batch fix nearest its gate, else the batch's last fix. */
function eventTime(e: Entry, ev: LiveEventInT, batch: LivePoint[], fallback: number): number {
  if (!batch.length) return e.points.at(-1)?.[0] ?? fallback;
  const t = e.track;
  let gate: { lat: number; lon: number } | null = null;
  if (t && ev.type === "lap") gate = t.finish;
  if (t && ev.type === "sector") gate = ev.sector <= t.splits.length ? t.splits[ev.sector - 1] : t.finish;
  if (!gate) return batch.at(-1)![0];
  let best = batch[0];
  let d = Infinity;
  for (const p of batch) {
    const x = distanceM(p[1], p[2], gate.lat, gate.lon);
    if (x < d) {
      d = x;
      best = p;
    }
  }
  return best[0];
}

/** Forgets ended sessions nobody can see any more (the table keeps them). */
function sweep(now: number) {
  const h = hub();
  for (const [id, e] of h.entries) {
    const end = e.endedAt ?? e.lastSeen;
    if (now - end > RECENT_MS + 3600_000 && !h.listeners.get(id)?.size) h.entries.delete(id);
  }
}

export type IngestResult = { ok: true; accepted: boolean } | { ok: false; status: number; error: string };

/** The server id of user `uid`'s live session `liveId` (the phone's id). */
export const liveServerId = (uid: number, liveId: string) => serverIdFor(uid, liveId);

/** One batch from user `uid`'s phone. Duplicate or old `seq`s, and anything after the last batch, are dropped. */
export function ingestBatch(uid: number, b: LiveBatchT, now = Date.now()): IngestResult {
  if (!isSafeId(b.liveId)) return { ok: false, status: 400, error: "bad liveId" };
  const id = liveServerId(uid, b.liveId);
  if (!isSafeId(id)) return { ok: false, status: 400, error: "bad liveId" };
  const h = hub();
  let e = entry(id);
  if (e && e.userId !== uid) return { ok: false, status: 404, error: "not found" };
  if (!e) {
    // Only the user's own track: another user's id is treated as no track.
    const trackId = b.trackId != null && getTrackFull(uid, b.trackId) ? b.trackId : null;
    e = {
      id,
      userId: uid,
      seq: -1,
      startedAt: b.startedAt ?? b.points[0]?.[0] ?? now,
      mode: b.mode,
      trackId,
      trackName: (b.trackName ?? "").trim() || (trackId != null ? (getTrackFull(uid, trackId)?.name ?? "") : ""),
      track: trackOf(uid, trackId),
      points: [],
      state: null,
      events: [],
      lastSeen: now,
      ended: false,
      endedAt: null,
      persistedAt: 0,
      persistedKey: "",
    };
    h.entries.set(e.id, e);
    sweep(now);
  }
  if (b.seq <= e.seq || e.ended) return { ok: true, accepted: false };
  e.seq = b.seq;
  e.lastSeen = now;
  if (e.startedAt == null && b.startedAt != null) e.startedAt = b.startedAt;

  // fixes: in time order, only newer than what we have; keep two hours, at most 20 000
  const lastT = e.points.at(-1)?.[0] ?? -Infinity;
  const fresh = b.points.filter((p) => p[0] > lastT).sort((x, y) => x[0] - y[0]);
  const added: LivePoint[] = [];
  for (const p of fresh) if (!added.length || p[0] > added.at(-1)![0]) added.push(p);
  if (added.length) {
    e.points.push(...added);
    const newest = e.points.at(-1)![0];
    let drop = 0;
    while (drop < e.points.length && e.points[drop][0] < newest - KEEP_MS) drop++;
    drop = Math.max(drop, e.points.length - KEEP_POINTS);
    if (drop > 0) e.points.splice(0, drop);
    emit(e.id, { event: "points", data: { points: added } });
  }

  const { events, ...state } = b.state;
  e.state = state;
  emit(e.id, { event: "state", data: { state } });
  for (const ev of events) {
    // The phone repeats its recent events in every batch (so a dropped batch loses none): keep the first copy.
    const key = eventKey(ev);
    if (e.events.some((x) => eventKey(x) === key)) continue;
    const full: LiveEvent = { ...ev, t: eventTime(e, ev, added, now) };
    e.events.push(full);
    emit(e.id, { event: "event", data: full });
  }
  if (e.events.length > KEEP_EVENTS) e.events.splice(0, e.events.length - KEEP_EVENTS);

  if (b.ended) {
    e.ended = true;
    e.endedAt = now;
    emit(e.id, { event: "ended", data: { endedAt: now } });
  }
  persist(e, now, b.ended || e.persistedAt === 0);
  return { ok: true, accepted: true };
}

function uploadedSession(uid: number, id: string): string | null {
  return one("SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ? AND status != 'uploading'", id, uid) ? id : null;
}

/** The normal upload of a live session finished: point watchers at the session page. */
export function liveUploaded(id: string) {
  if (!hub().listeners.get(id)?.size) return;
  emit(id, { event: "session", data: { sessionId: id } });
}

/**
 * Who may watch live session `id`: "owner" for its user's cookie, "share" for a
 * valid share token, null otherwise (another user's id is the same as a missing one).
 */
export function liveAccess(uid: number | null, id: string, token: string | null | undefined, now = Date.now()): "owner" | "share" | null {
  if (!isSafeId(id)) return null;
  if (uid != null && liveOwner(id) === uid) return "owner";
  return token != null && shareValid(id, token, now) ? "share" : null;
}

/** The user who owns live session `id`, or null. */
export function liveOwner(id: string): number | null {
  if (!isSafeId(id)) return null;
  return hub().entries.get(id)?.userId ?? rowOf(id)?.user_id ?? null;
}

/** The stream's first event. Call after liveAccess(): this doesn't check who is asking. */
export function liveSnapshot(id: string, now = Date.now()): LiveSnapshot | null {
  if (!isSafeId(id)) return null;
  const e = entry(id);
  if (!e) return null;
  return {
    liveId: e.id,
    trackName: e.trackName,
    mode: e.mode,
    trackId: e.trackId,
    startedAt: e.startedAt,
    points: e.points,
    state: e.state,
    events: e.events,
    ageMs: e.lastSeen ? Math.max(0, now - e.lastSeen) : null,
    ended: e.ended,
    track: e.track,
    sessionId: uploadedSession(e.userId, e.id),
  };
}

/** The user's live sessions: active first, then the ones that ended (or went quiet) in the last 24 h. */
export function listLive(uid: number, now = Date.now()): LiveSummary[] {
  sweep(now);
  const since = sec(now - RECENT_MS);
  const rows = all<Row>("SELECT * FROM live_sessions WHERE user_id = ? AND COALESCE(ended_at, last_seen) >= ? ORDER BY started_at DESC LIMIT 100", uid, since);
  const out = rows.map((r): LiveSummary => {
    const e = hub().entries.get(r.id);
    const lastSeen = e ? e.lastSeen : r.last_seen * 1000;
    const ended = e ? e.ended : r.ended_at != null;
    return {
      liveId: r.id,
      trackName: e?.trackName ?? r.track_name,
      mode: r.mode,
      startedAt: e?.startedAt ?? (r.started_at != null ? r.started_at * 1000 : null),
      active: isActive({ ended, lastSeen }, now),
      ended,
      lastSeen,
      lap: e?.state?.lap ?? r.lap,
      bestLapS: e?.state?.bestLapS ?? r.best_lap_s,
      sessionId: ended ? uploadedSession(uid, r.id) : null,
    };
  });
  return out.sort((a, b) => Number(b.active) - Number(a.active) || (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

export const anyActive = (uid: number, now = Date.now()) => [...hub().entries.values()].some((e) => e.userId === uid && isActive(e, now));

/* ---------------------------------------------------------------- watching */

export function subscribe(id: string, l: Listener): () => void {
  const h = hub();
  let set = h.listeners.get(id);
  if (!set) h.listeners.set(id, (set = new Set()));
  set.add(l);
  return () => {
    const s = h.listeners.get(id);
    if (!s) return;
    s.delete(l);
    if (!s.size) h.listeners.delete(id);
  };
}

export const listenerCount = (id?: string) =>
  id ? (hub().listeners.get(id)?.size ?? 0) : [...hub().listeners.values()].reduce((n, s) => n + s.size, 0);

/* ---------------------------------------------------------------- share links */

/* Links live in `shares` (kind 'live', target = live id), stored hashed. The owner's live page
 * shows the link again, so live_sessions.share_token keeps the plaintext of the current one
 * until it is revoked (docs/spec/accounts.md "Sharing" replaces this with the share sheet). */
const TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

const ownRow = (uid: number, id: string) => (isSafeId(id) ? one<Row>("SELECT * FROM live_sessions WHERE id = ? AND user_id = ?", id, uid) : undefined);

/** The share token for one of the user's live sessions (made on first ask; the same one until revoked). Null if it isn't theirs. */
export function createShare(uid: number, id: string): string | null {
  if (!isSafeId(id) || !entry(id)) return null;
  const r = ownRow(uid, id);
  if (!r) return null;
  if (r.share_token) return r.share_token;
  const token = randomBytes(16).toString("base64url");
  tx(() => {
    run("INSERT INTO shares (user_id, token_hash, kind, target, created_at, legacy) VALUES (?, ?, 'live', ?, ?, 1)", uid, hashToken(token), id, Math.floor(Date.now() / 1000));
    run("UPDATE live_sessions SET share_token = ? WHERE id = ? AND user_id = ?", token, id, uid);
  });
  return token;
}

export function revokeShare(uid: number, id: string): boolean {
  if (!ownRow(uid, id)) return false;
  const t = Math.floor(Date.now() / 1000);
  const n = tx(
    () =>
      Number(run("UPDATE shares SET revoked_at = ? WHERE user_id = ? AND kind = 'live' AND target = ? AND revoked_at IS NULL", t, uid, id).changes) +
      Number(run("UPDATE live_sessions SET share_token = NULL WHERE id = ? AND user_id = ? AND share_token IS NOT NULL", id, uid).changes),
  );
  if (n > 0) emit(id, { event: "revoked", data: {} });
  return n > 0;
}

/** Cuts off every share-link viewer of live session `id` (they reconnect and are checked again). */
export function kickShareViewers(id: string) {
  emit(id, { event: "revoked", data: {} });
}

export const currentShare = (uid: number, id: string) => ownRow(uid, id)?.share_token ?? null;

/**
 * Does `token` open live session `id` at /live/<id>?share= (and its stream and media APIs)?
 * Only an old-style link (shares.legacy: from before the share sheet, or made by
 * /api/live/<id>/share, with the default options) made for that session by its owner, not
 * revoked, and only until 24 h after the session ended (or went quiet). Links from the
 * share sheet carry options (hide the ends, no video) that only /s/<token> applies, so
 * they never open this path.
 */
export function shareValid(id: string, token: string | null | undefined, now = Date.now()): boolean {
  if (!token || !TOKEN.test(token) || !isSafeId(id)) return false;
  const r = rowOf(id);
  if (!r) return false;
  const sh = one<{ expires_at: number | null }>(
    "SELECT expires_at FROM shares WHERE token_hash = ? AND kind = 'live' AND legacy = 1 AND target = ? AND user_id = ? AND revoked_at IS NULL",
    hashToken(token),
    id,
    r.user_id,
  );
  if (!sh || (sh.expires_at != null && sh.expires_at * 1000 <= now)) return false;
  return liveViewable(id, now);
}

/** Can live session `id` still be watched through a link: running, or ended less than 24 h ago. */
export function liveViewable(id: string, now = Date.now()): boolean {
  if (!isSafeId(id)) return false;
  const r = rowOf(id);
  if (!r) return false;
  const e = hub().entries.get(id);
  const ended = e ? e.ended : r.ended_at != null;
  const lastSeen = e ? e.lastSeen : r.last_seen * 1000;
  if (isActive({ ended, lastSeen }, now)) return true;
  const end = e?.endedAt ?? (r.ended_at != null ? r.ended_at * 1000 : lastSeen);
  return now - end < RECENT_MS;
}

/** Identity of a timing event: a lap, a sector of a lap, or a drag split of a run. */
function eventKey(ev: LiveEventInT): string {
  const o = ev as Record<string, unknown>;
  return [o.type, o.lap ?? o.run ?? "", o.sector ?? o.key ?? ""].join("|");
}
