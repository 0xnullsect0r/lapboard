import "server-only";
import { all, now, one, run, tx } from "@/lib/db";

export type JobKind = "analyze" | "render";
export interface Job {
  id: number;
  kind: JobKind;
  session_id: string;
  status: "queued" | "running" | "done" | "failed" | "held";
  attempts: number;
  worker: string;
  progress: number;
  error: string;
  created_at: number;
  updated_at: number;
  heartbeat: number | null;
  opts: string;
}

export interface JobOpts {
  /** After an analysis: true = always render, false = never, unset = follow Settings. */
  render?: boolean;
  /** Set on the extra analysis a proximity match queues, so it can't loop. */
  matched?: boolean;
  /** Renders: a frame-rate cap for this job (sim auto-throttle); the claim sends it as render.maxFps. */
  maxFps?: number;
}

const STALE_SEC = 10 * 60;
const MAX_ATTEMPTS = 3;

/**
 * Queues a job unless one of that kind is already queued (or held) for the
 * session. A running job also counts, except with `again`: a re-time must run
 * after an analysis that started with the old timing points.
 */
export function enqueue(kind: JobKind, sessionId: string, status: "queued" | "held" = "queued", opts?: JobOpts, again = false): number {
  const states = again ? "('queued','held')" : "('queued','running','held')";
  const existing = one<{ id: number; status: string; opts: string }>(
    `SELECT id, status, opts FROM jobs WHERE kind = ? AND session_id = ? AND status IN ${states} ORDER BY id DESC LIMIT 1`,
    kind,
    sessionId,
  );
  if (existing) {
    if (status === "queued") run("UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ? AND status = 'held'", now(), existing.id);
    if (opts && existing.status !== "running") run("UPDATE jobs SET opts = ? WHERE id = ?", JSON.stringify({ ...parseOpts(existing.opts), ...opts }), existing.id);
    return existing.id;
  }
  const t = now();
  return Number(
    run(
      "INSERT INTO jobs (kind, session_id, status, opts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      kind,
      sessionId,
      status,
      JSON.stringify(opts ?? {}),
      t,
      t,
    ).lastInsertRowid,
  );
}

export function parseOpts(s: string | undefined): JobOpts {
  try {
    return (JSON.parse(s ?? "{}") ?? {}) as JobOpts;
  } catch {
    return {};
  }
}

/** Puts jobs whose worker went quiet back in the queue (or fails them after MAX_ATTEMPTS). */
export function reapStale() {
  const t = now();
  run(
    "UPDATE jobs SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END, error = CASE WHEN attempts >= ? THEN 'worker stopped responding' ELSE error END, updated_at = ? WHERE status = 'running' AND COALESCE(heartbeat, updated_at) < ?",
    MAX_ATTEMPTS,
    MAX_ATTEMPTS,
    t,
    t - STALE_SEC,
  );
}

/**
 * Atomically hands a queued job of the given kinds to a worker. Fair between users
 * (docs/spec/accounts.md, "Worker"): the user with the fewest running jobs goes first,
 * so one user's ten renders don't block everyone; within that, analysis before renders,
 * then the oldest job.
 */
export function claim(worker: string, kinds: JobKind[]): Job | null {
  reapStale();
  return tx(() => {
    const placeholders = kinds.map(() => "?").join(",");
    const job = one<Job>(
      `SELECT j.* FROM jobs j JOIN sessions s ON s.id = j.session_id
       LEFT JOIN (SELECT rs.user_id, COUNT(*) AS n FROM jobs r JOIN sessions rs ON rs.id = r.session_id WHERE r.status = 'running' GROUP BY rs.user_id) busy
         ON busy.user_id = s.user_id
       WHERE j.status = 'queued' AND j.kind IN (${placeholders})
       ORDER BY COALESCE(busy.n, 0), CASE j.kind WHEN 'analyze' THEN 0 ELSE 1 END, j.id LIMIT 1`,
      ...kinds,
    );
    if (!job) return null;
    const t = now();
    run("UPDATE jobs SET status = 'running', worker = ?, attempts = attempts + 1, progress = 0, error = '', heartbeat = ?, updated_at = ? WHERE id = ?", worker.slice(0, 80), t, t, job.id);
    return { ...job, status: "running", worker, attempts: job.attempts + 1 } as Job;
  });
}

export const getJob = (id: number) => one<Job>("SELECT * FROM jobs WHERE id = ?", id);

export function heartbeat(id: number, progress?: number) {
  const t = now();
  if (progress == null) run("UPDATE jobs SET heartbeat = ?, updated_at = ? WHERE id = ? AND status = 'running'", t, t, id);
  else run("UPDATE jobs SET heartbeat = ?, progress = ?, updated_at = ? WHERE id = ? AND status = 'running'", t, Math.max(0, Math.min(1, progress)), t, id);
}

export function finish(id: number, status: "done" | "failed", error = "") {
  run("UPDATE jobs SET status = ?, error = ?, progress = CASE WHEN ? = 'done' THEN 1 ELSE progress END, updated_at = ? WHERE id = ?", status, error.slice(0, 2000), status, now(), id);
}

export const sessionJobs = (uid: number, sessionId: string) =>
  all<Job>("SELECT j.* FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE j.session_id = ? AND s.user_id = ? ORDER BY j.id DESC LIMIT 20", sessionId, uid);
export const activeJobs = (uid: number) =>
  all<Job & { title: string }>(
    "SELECT j.*, s.title FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE s.user_id = ? AND j.status IN ('queued','running','held') ORDER BY j.id",
    uid,
  );

/* ---------------------------------------------------------------- worker contact */

declare global {
  var __lapWorkerSeen: number | undefined;
}

/** A worker asked for a job (POST /api/worker/claim): it is alive, busy or not. */
export function markWorkerSeen(t = now()) {
  globalThis.__lapWorkerSeen = t;
}

/** When a worker last made contact (unix s): a claim since this process started, or a job's heartbeat. */
export function workerLastSeen(): number | null {
  const beat = one<{ t: number | null }>("SELECT MAX(heartbeat) AS t FROM jobs")?.t ?? null;
  const mem = globalThis.__lapWorkerSeen ?? null;
  return mem == null ? beat : beat == null ? mem : Math.max(mem, beat);
}
