import "server-only";
import { one } from "@/lib/db";
import { isSafeId } from "@/lib/names";

/**
 * Session ids (docs/spec/accounts.md, "Data model"). The phone and the files
 * use a client id ("Log-20261203-192502"); the server id is globally unique:
 * user 1 keeps id = client id (no URL or storage move), everyone else gets
 * "u<uid>-<client id>". The same rule names live sessions. Device APIs speak
 * client ids only; the website's URLs use server ids.
 *
 * A user-1 client id that itself looks like another user's prefix ("u2-…") is
 * prefixed too, so it can never land in someone else's namespace.
 */
const PREFIXED = /^u\d+-/;

export function serverIdFor(uid: number, clientId: string): string {
  return uid === 1 && !PREFIXED.test(clientId) ? clientId : `u${uid}-${clientId}`;
}

/** The server id of one of the user's sessions, by its client id; null when the user has none. */
export function sessionByClientId(uid: number, raw: string): string | null {
  const cid = safeDecode(raw);
  if (cid == null || !isSafeId(cid)) return null;
  return one<{ id: string }>("SELECT id FROM sessions WHERE user_id = ? AND client_id = ?", uid, cid)?.id ?? null;
}

/** The client id of one of the user's sessions, by its server id. */
export function clientIdOf(uid: number, id: string): string | null {
  return one<{ client_id: string | null }>("SELECT client_id FROM sessions WHERE user_id = ? AND id = ?", uid, id)?.client_id ?? null;
}

/** The server id of the user's session `raw` (a URL segment), null when it isn't theirs. */
export function ownedSession(uid: number, raw: string): string | null {
  const id = safeDecode(raw);
  if (id == null || !isSafeId(id)) return null;
  return one("SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ?", id, uid) ? id : null;
}

export function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Is track `id` the user's? */
export const ownsTrack = (uid: number, id: number) => Number.isInteger(id) && !!one("SELECT 1 AS x FROM tracks WHERE id = ? AND user_id = ?", id, uid);
export const ownsCar = (uid: number, id: number) => Number.isInteger(id) && !!one("SELECT 1 AS x FROM cars WHERE id = ? AND user_id = ?", id, uid);
export const sessionOwner = (id: string) => one<{ user_id: number }>("SELECT user_id FROM sessions WHERE id = ?", id)?.user_id ?? null;
