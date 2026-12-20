import "server-only";
import { z } from "zod";
import { now, one, run } from "@/lib/db";
import { isSafeId } from "@/lib/names";
import { rawPath, renderPath, serveFile } from "@/lib/storage";
import { setSessionTrack } from "@/lib/tracks";

/** PATCH /api/sessions/:id and /api/device/sessions/:id: the session page's Details form. */
export const SessionPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(20000).optional(),
  car_id: z.number().int().nullable().optional(),
  track_id: z.number().int().positive().nullable().optional(),
});

/** Validates and applies a Details edit to one of the user's sessions (server id). A different track re-times the session. */
export function patchSession(uid: number, id: string, json: unknown): { status: number; body: Record<string, unknown> } {
  const cur = one<{ track_id: number | null; kind: string }>("SELECT track_id, kind FROM sessions WHERE id = ? AND user_id = ?", id, uid);
  if (!cur) return { status: 404, body: { error: "not found" } };
  const body = SessionPatch.safeParse(json);
  if (!body.success) return { status: 400, body: { error: body.error.issues[0]?.message } };
  const d = body.data;
  // A sim session never gets a real track or car (docs/spec/sim.md): link its sim track instead.
  if (cur.kind === "sim" && ((d.track_id !== undefined && d.track_id !== null) || (d.car_id !== undefined && d.car_id !== null)))
    return { status: 400, body: { error: "A sim session can't be assigned to a real track or car." } };
  if (d.car_id != null && !one("SELECT 1 FROM cars WHERE id = ? AND user_id = ?", d.car_id, uid)) return { status: 400, body: { error: "No such car." } };
  if (d.track_id != null && !one("SELECT 1 FROM tracks WHERE id = ? AND user_id = ?", d.track_id, uid)) return { status: 400, body: { error: "No such track." } };
  if (d.title !== undefined) run("UPDATE sessions SET title = ? WHERE id = ? AND user_id = ?", d.title, id, uid);
  if (d.notes !== undefined) run("UPDATE sessions SET notes = ? WHERE id = ? AND user_id = ?", d.notes, id, uid);
  if (d.car_id !== undefined) run("UPDATE sessions SET car_id = ? WHERE id = ? AND user_id = ?", d.car_id, id, uid);
  // A different track means different timing points: re-time the session.
  if (d.track_id !== undefined && cur.track_id !== d.track_id) setSessionTrack(uid, id, d.track_id);
  run("UPDATE sessions SET updated_at = ? WHERE id = ? AND user_id = ?", now(), id, uid);
  return { status: 200, body: { ok: true } };
}

/** The overlay video (streams with Range seeking), or a download of any of the user's session's files (server id). */
export function serveSessionFile(req: Request, uid: number, id: string, kind: string): Response {
  if (!isSafeId(id)) return new Response("not found", { status: 404 });
  const row = one<{ title: string; client_id: string | null }>("SELECT title, client_id FROM sessions WHERE id = ? AND user_id = ?", id, uid);
  if (!row) return new Response("not found", { status: 404 });
  const dl = new URL(req.url).searchParams.has("download");
  const base = `${row.client_id ?? id} ${row.title}`;
  switch (kind) {
    case "render":
      return serveFile(req, renderPath(id), "video/mp4", dl ? `${base} overlay.mp4` : undefined);
    case "video":
      return serveFile(req, rawPath(id, "video"), "video/mp4", dl ? `${base}.mp4` : undefined);
    case "csv":
      return serveFile(req, rawPath(id, "csv"), "text/csv", `${base}.csv`);
    case "sim":
      return serveFile(req, rawPath(id, "sim"), "application/gzip", `${base}.lbsim`);
    case "tad":
      return serveFile(req, rawPath(id, "tad"), "application/octet-stream", `${base}.tad`);
    default:
      return new Response("not found", { status: 404 });
  }
}
