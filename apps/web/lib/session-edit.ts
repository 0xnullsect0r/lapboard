import "server-only";
import { z } from "zod";
import { now, one, run } from "@/lib/db";
import { isSafeId } from "@/lib/names";
import { rawPath, renderPath, serveFile } from "@/lib/storage";
import { setSessionTrack } from "@/lib/tracks";

/** The session's id when it is a safe id of a stored session, else null. */
export function existingSession(raw: string): string | null {
  const id = decodeURIComponent(raw);
  return isSafeId(id) && one("SELECT 1 FROM sessions WHERE id = ?", id) ? id : null;
}

/** PATCH /api/sessions/:id and /api/device/sessions/:id: the session page's Details form. */
export const SessionPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(20000).optional(),
  car_id: z.number().int().nullable().optional(),
  track_id: z.number().int().positive().nullable().optional(),
});

/** Validates and applies a Details edit. A different track re-times the session. */
export function patchSession(id: string, json: unknown): { status: number; body: Record<string, unknown> } {
  const body = SessionPatch.safeParse(json);
  if (!body.success) return { status: 400, body: { error: body.error.issues[0]?.message } };
  const d = body.data;
  if (d.car_id != null && !one("SELECT 1 FROM cars WHERE id = ?", d.car_id)) return { status: 400, body: { error: "No such car." } };
  if (d.track_id != null && !one("SELECT 1 FROM tracks WHERE id = ?", d.track_id)) return { status: 400, body: { error: "No such track." } };
  if (d.title !== undefined) run("UPDATE sessions SET title = ? WHERE id = ?", d.title, id);
  if (d.notes !== undefined) run("UPDATE sessions SET notes = ? WHERE id = ?", d.notes, id);
  if (d.car_id !== undefined) run("UPDATE sessions SET car_id = ? WHERE id = ?", d.car_id, id);
  if (d.track_id !== undefined) {
    const cur = one<{ track_id: number | null }>("SELECT track_id FROM sessions WHERE id = ?", id)!;
    // A different track means different timing points: re-time the session.
    if (cur.track_id !== d.track_id) setSessionTrack(id, d.track_id);
  }
  run("UPDATE sessions SET updated_at = ? WHERE id = ?", now(), id);
  return { status: 200, body: { ok: true } };
}

/** The overlay video (streams with Range seeking), or a download of any of the session's files. */
export function serveSessionFile(req: Request, id: string, kind: string): Response {
  if (!isSafeId(id)) return new Response("not found", { status: 404 });
  const title = one<{ title: string }>("SELECT title FROM sessions WHERE id = ?", id)?.title;
  if (!title) return new Response("not found", { status: 404 });
  const dl = new URL(req.url).searchParams.has("download");
  const base = `${id} ${title}`;
  switch (kind) {
    case "render":
      return serveFile(req, renderPath(id), "video/mp4", dl ? `${base} overlay.mp4` : undefined);
    case "video":
      return serveFile(req, rawPath(id, "video"), "video/mp4", dl ? `${base}.mp4` : undefined);
    case "csv":
      return serveFile(req, rawPath(id, "csv"), "text/csv", `${base}.csv`);
    case "tad":
      return serveFile(req, rawPath(id, "tad"), "application/octet-stream", `${base}.tad`);
    default:
      return new Response("not found", { status: 404 });
  }
}
