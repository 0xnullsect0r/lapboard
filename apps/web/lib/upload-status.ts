import "server-only";
import { all, getSettings, now } from "@/lib/db";
import { uploadProgress, type Sample, type UploadProgress, type UploadsBody } from "@/lib/upload-progress";

/**
 * Upload status for the website (docs/spec/server-api.md, "Upload status").
 * Bytes and the time of the last chunk come from the `files` table; the speed
 * from a small in-memory ring of recent samples per file, fed by the chunk
 * route. After a restart the ring is empty, so the speed shows again after the
 * next two chunks.
 */

const RING = 32;
const KEEP_MS = 150_000;

declare global {
  var __lapUploadRing: Map<string, Sample[]> | undefined;
}
const ring = (): Map<string, Sample[]> => (globalThis.__lapUploadRing ??= new Map());
const key = (sid: string, kind: string) => `${sid}\u0000${kind}`;

/** Called with each chunk's new `received`. A smaller count than before (a restarted file) starts the ring afresh. */
export function recordSample(sid: string, kind: string, bytes: number, t = Date.now()) {
  const k = key(sid, kind);
  const xs = ring().get(k) ?? [];
  const last = xs[xs.length - 1];
  const next = last && bytes < last.bytes ? [] : xs.filter((s) => s.t >= t - KEEP_MS);
  next.push({ t, bytes });
  ring().set(k, next.slice(-RING));
}

export function clearSamples(sid: string, kind?: string) {
  if (kind) ring().delete(key(sid, kind));
  else for (const k of ring().keys()) if (k.startsWith(`${sid}\u0000`)) ring().delete(k);
}

export const samplesOf = (sid: string, kind: string): readonly Sample[] => ring().get(key(sid, kind)) ?? [];

interface Row {
  session_id: string;
  title: string;
  kind: string;
  name: string;
  size: number;
  received: number;
  last_at: number | null;
}

/** Every one of the user's sessions still uploading (or just that one), newest first. */
export function activeUploads(uid: number, sessionId?: string): UploadProgress[] {
  const rows = all<Row>(
    `SELECT f.session_id, s.title, f.kind, f.name, f.size, f.received, COALESCE(f.updated_at, f.created_at) AS last_at
     FROM files f JOIN sessions s ON s.id = f.session_id
     WHERE s.user_id = ? AND s.status = 'uploading' AND f.kind != 'render' ${sessionId ? "AND s.id = ?" : ""}
     ORDER BY s.created_at DESC, s.id`,
    ...(sessionId ? [uid, sessionId] : [uid]),
  );
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.session_id, [...(by.get(r.session_id) ?? []), r]);
  const t = now();
  return [...by.values()].map((fs) =>
    uploadProgress(
      fs[0].session_id,
      fs[0].title,
      fs.map((f) => ({ kind: f.kind, name: f.name, size: f.size, received: f.received, lastAt: f.last_at, samples: samplesOf(f.session_id, f.kind) })),
      t,
    ),
  );
}

/** The JSON for GET /api/uploads. */
export function uploadsBody(uid: number, sessionId?: string): UploadsBody {
  return { now: now(), autoRender: getSettings(uid).autoRender, uploads: activeUploads(uid, sessionId) };
}
