import "server-only";
import { createReadStream, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { Zip, ZipDeflate } from "fflate";
import { accountDeletedMail, emailChangedMail, emailChangeMail, emailTakenMail } from "@/lib/account-mail";
import { all, getSettings, hashToken, now, one, run, tx } from "@/lib/db";
import { queueMail } from "@/lib/mail";
import { fileSize, rawPath, removeTree, renderPath, sessionDir } from "@/lib/storage";
import { clearSamples } from "@/lib/upload-status";
import { forgetLiveUser } from "@/lib/live";
import { audit, consumeEmailToken, findUserByEmail, getUserById, issueEmailToken, markVerified, normEmail, rotateSessionSalt } from "@/lib/users";

/**
 * Account-level operations for /account (docs/spec/accounts.md): storage used,
 * export, email change, delete. Everything is scoped to one uid.
 */

const sessionIds = (uid: number) => all<{ id: string }>("SELECT id FROM sessions WHERE user_id = ?", uid).map((r) => r.id);

/* ---------------------------------------------------------------- storage */

function treeSize(dir: string): number {
  let n = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += treeSize(p);
    else if (e.isFile()) {
      try {
        n += statSync(p).size;
      } catch {}
    }
  }
  return n;
}

export interface StorageUse {
  used: number;
  quota: number;
  rawVideo: number;
  overlays: number;
  telemetry: number;
}

/**
 * Bytes on disk for a user's sessions, split into raw video, overlay renders and
 * the rest (telemetry, partial uploads). A plain walk of the session folders.
 * TODO(quota): switch to lib/quota.ts (cached per user) once it lands; this is
 * the local stand-in the account page uses until then.
 */
export function storageUsed(uid: number): StorageUse {
  let rawVideo = 0;
  let overlays = 0;
  let total = 0;
  for (const id of sessionIds(uid)) {
    total += treeSize(sessionDir(id));
    rawVideo += fileSize(rawPath(id, "video"));
    overlays += fileSize(renderPath(id));
  }
  const quota = one<{ quota_bytes: number }>("SELECT quota_bytes FROM users WHERE id = ?", uid)?.quota_bytes ?? 0;
  return { used: total, quota, rawVideo, overlays, telemetry: Math.max(0, total - rawVideo - overlays) };
}

/* ---------------------------------------------------------------- export */

/** The account's rows as JSON-ready objects (no secrets, no hashes). */
export function exportMetadata(uid: number) {
  const u = getUserById(uid)!;
  return {
    account: {
      exported_at: new Date().toISOString(),
      email: u.email,
      name: u.name,
      created_at: u.created_at,
      settings: getSettings(uid),
      channels: all("SELECT col, config FROM user_channels WHERE user_id = ?", uid),
      devices: all("SELECT id, name, created_at, last_seen FROM devices WHERE user_id = ?", uid),
      passkeys: all("SELECT name, created_at, last_used FROM passkeys WHERE user_id = ?", uid),
    },
    tracks: {
      tracks: all("SELECT id, name, notes, created_at, definition, def_version FROM tracks WHERE user_id = ?", uid),
      layouts: all("SELECT l.* FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE t.user_id = ?", uid),
      routes: all("SELECT r.* FROM track_routes r JOIN tracks t ON t.id = r.track_id WHERE t.user_id = ?", uid),
      // Sim racing (docs/spec/sim.md): which sim track is which real track, with its fit transform.
      track_links: all(
        "SELECT tl.sim_track_id, st.sim, st.key AS sim_track_key, st.layout AS sim_track_layout, st.name AS sim_track_name, tl.track_id, tl.method, tl.transform, tl.residual_m, tl.created_at FROM track_links tl LEFT JOIN sim_tracks st ON st.id = tl.sim_track_id WHERE tl.user_id = ?",
        uid,
      ),
    },
    cars: all("SELECT id, name, notes, created_at FROM cars WHERE user_id = ?", uid),
    sessions: {
      sessions: all(
        // sim track and car named here (they're shared game content, not the user's rows), so an unlinked
        // sim session isn't just bare ids
        "SELECT s.id, s.client_id, s.title, s.track_id, s.layout_id, s.car_id, s.started_at, s.duration_s, s.distance_m, s.vmax, s.unit, s.best_lap_s, s.laps_done, s.status, s.video_status, s.mode, s.meta, s.notes, s.source, s.created_at, s.updated_at, s.kind, s.sim, s.sim_track_id, st.key AS sim_track_key, st.layout AS sim_track_layout, st.name AS sim_track_name, s.sim_car_id, sc.key AS sim_car_key, sc.name AS sim_car_name, s.video_offset_s FROM sessions s LEFT JOIN sim_tracks st ON st.id = s.sim_track_id LEFT JOIN sim_cars sc ON sc.id = s.sim_car_id WHERE s.user_id = ?",
        uid,
      ),
      laps: all("SELECT l.* FROM laps l JOIN sessions s ON s.id = l.session_id WHERE s.user_id = ?", uid),
      sectors: all("SELECT x.* FROM sectors x JOIN sessions s ON s.id = x.session_id WHERE s.user_id = ?", uid),
      files: all("SELECT f.session_id, f.kind, f.name, f.size, f.received, f.created_at FROM files f JOIN sessions s ON s.id = f.session_id WHERE s.user_id = ?", uid),
    },
  };
}

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 1));

/**
 * "Export my data": a zip streamed file by file — account.json, tracks.json,
 * cars.json, sessions.json (with laps, sectors and the file list) and each
 * session's original CSV log as csv/<session>.csv. No video.
 */
export function exportZip(uid: number): ReadableStream<Uint8Array> {
  const meta = exportMetadata(uid);
  const queue: Uint8Array[] = [];
  let finished = false;
  let failed: Error | null = null;
  let ended = false;
  const zip = new Zip((err, chunk, final) => {
    if (err) failed = err;
    else if (chunk.length) queue.push(chunk);
    if (final) finished = true;
  });

  const addBytes = (name: string, data: Uint8Array) => async () => {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    f.push(data, true);
  };
  const addFile = (name: string, p: string) => async () => {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    await new Promise<void>((resolve, reject) => {
      const s = createReadStream(p);
      s.on("data", (c) => f.push(new Uint8Array(c as Buffer), false));
      s.on("end", () => {
        f.push(new Uint8Array(0), true);
        resolve();
      });
      s.on("error", reject);
    });
  };

  const steps: (() => Promise<void>)[] = [
    addBytes("account.json", json(meta.account)),
    addBytes("tracks.json", json(meta.tracks)),
    addBytes("cars.json", json(meta.cars)),
    addBytes("sessions.json", json(meta.sessions)),
  ];
  for (const s of meta.sessions.sessions as { id: string; client_id: string | null }[]) {
    const p = rawPath(s.id, "csv");
    if (fileSize(p) > 0) steps.push(addFile(`csv/${(s.client_id ?? s.id).replace(/[^A-Za-z0-9._-]/g, "_")}.csv`, p));
    const sp = rawPath(s.id, "sim");
    if (fileSize(sp) > 0) steps.push(addFile(`sim/${(s.client_id ?? s.id).replace(/[^A-Za-z0-9._-]/g, "_")}.lbsim`, sp));
  }

  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      // One file at a time, only when the reader wants more: memory stays at about one file.
      while (!queue.length && !finished && !failed) {
        const next = steps.shift();
        if (next) await next();
        else if (!ended) {
          ended = true;
          zip.end();
        } else break;
      }
      if (failed) return ctrl.error(failed);
      const c = queue.shift();
      if (c) ctrl.enqueue(c);
      else if (finished) ctrl.close();
    },
  });
}

/* ---------------------------------------------------------------- email change */

/**
 * Asks to move the account to `newEmail`: a confirmation link goes to the new
 * address. If that address already has an account, it gets a note instead; the
 * caller shows the same answer either way.
 */
export function requestEmailChange(uid: number, newEmail: string, base: string): void {
  const email = normEmail(newEmail);
  const other = findUserByEmail(email);
  if (other) {
    // Only a confirmed address hears about it; an unconfirmed one gets no mail ("Mail abuse").
    if (other.id !== uid && other.email_verified_at != null && other.disabled_at == null) queueMail(emailTakenMail(email, base), "email-taken");
    return;
  }
  const token = issueEmailToken(uid, "email_change", email);
  queueMail(emailChangeMail(email, `${base}/confirm-email?token=${token}`), "email-change");
}

/** Spends an email-change link. Returns the user id on success, or a reason. */
export function confirmEmailChange(token: string, base: string): { uid: number } | { error: "invalid" | "taken" } {
  const r = consumeEmailToken(token, "email_change");
  if (!r || !r.newEmail) return { error: "invalid" };
  const u = getUserById(r.userId);
  if (!u || u.disabled_at != null) return { error: "invalid" };
  const ok = tx(() => {
    if (one("SELECT 1 AS x FROM users WHERE email = ? COLLATE NOCASE AND id != ?", r.newEmail!, u.id)) return false;
    run("UPDATE users SET email = ? WHERE id = ?", r.newEmail!, u.id);
    return true;
  });
  if (!ok) return { error: "taken" };
  // The link proved the new address, so it counts as verified (a first verification
  // wipes factors made before it: see markVerified).
  markVerified(u.id);
  queueMail(emailChangedMail(u.email, base, r.newEmail));
  audit("account.email_changed", { actor: u.id, target: u.id });
  return { uid: u.id };
}

/* ---------------------------------------------------------------- delete */

/** The last admin can't delete their own account (the site would have nobody to run it). */
export function isLastAdmin(uid: number): boolean {
  const u = getUserById(uid);
  if (!u || u.role !== "admin") return false;
  return (one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id != ?", uid)?.n ?? 0) === 0;
}

/**
 * Deletes the account: the users row (every table that holds the user's data
 * cascades from it: tracks, cars, sessions and their laps/sectors/files/jobs,
 * devices, pairing codes, live sessions, passkeys, recovery codes, email links,
 * shares, settings), then the session folders on disk. Older mail to the address
 * is removed from the outbox; the audit log keeps only the email's SHA-256.
 */
export function deleteAccount(uid: number, o: { ip?: string; actor?: number } = {}): boolean {
  const u = getUserById(uid);
  if (!u) return false;
  const ids = sessionIds(uid);
  const liveIds = all<{ id: string }>("SELECT id FROM live_sessions WHERE user_id = ?", uid).map((r) => r.id);
  const deleted = tx(() => {
    run("DELETE FROM devices WHERE user_id = ?", uid);
    // Belt and braces: any cookie still around no longer matches, whatever happens to the id.
    rotateSessionSalt(uid);
    return Number(run("DELETE FROM users WHERE id = ?", uid).changes) === 1;
  });
  if (!deleted) return false;
  for (const id of ids) {
    try {
      removeTree(sessionDir(id));
    } catch {}
    clearSamples(id);
  }
  // In-memory state keyed by the user or their ids: live sessions and video, watchers.
  forgetLiveUser(uid, liveIds);
  // Older mail to the address loses its address and text; its row (with only the address's hash)
  // stays until it is 2 days old, so deleting an account doesn't reset the per-address limits.
  run("UPDATE outbox SET to_addr = '', subject = '', text = '', html = NULL, failed_at = COALESCE(sent_at, failed_at, ?) WHERE to_addr = ? COLLATE NOCASE", now(), u.email);
  audit("account.deleted", { actor: o.actor ?? uid, target: uid, detail: `email_sha256:${hashToken(normEmail(u.email))}`, ip: o.ip });
  // Only a confirmed address is told (an unconfirmed one gets nothing but its confirmation link).
  if (u.email_verified_at != null) queueMail(accountDeletedMail(u.email), "deleted");
  return true;
}
