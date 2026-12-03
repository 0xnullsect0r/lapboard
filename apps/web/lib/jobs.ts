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
}

const STALE_SEC = 10 * 60;
const MAX_ATTEMPTS = 3;

/** Queues a job unless one of that kind is already queued or running for the session. */
export function enqueue(kind: JobKind, sessionId: string, status: "queued" | "held" = "queued"): number {
  const existing = one<{ id: number }>(
    "SELECT id FROM jobs WHERE kind = ? AND session_id = ? AND status IN ('queued','running','held')",
    kind,
    sessionId,
  );
  if (existing) {
    if (status === "queued") run("UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ? AND status = 'held'", now(), existing.id);
    return existing.id;
  }
  const t = now();
  return Number(
    run("INSERT INTO jobs (kind, session_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", kind, sessionId, status, t, t).lastInsertRowid,
  );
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

/** Atomically hands the oldest queued job of the given kinds to a worker. Analysis goes first. */
export function claim(worker: string, kinds: JobKind[]): Job | null {
  reapStale();
  return tx(() => {
    const placeholders = kinds.map(() => "?").join(",");
    const job = one<Job>(
      `SELECT * FROM jobs WHERE status = 'queued' AND kind IN (${placeholders}) ORDER BY CASE kind WHEN 'analyze' THEN 0 ELSE 1 END, id LIMIT 1`,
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

export const sessionJobs = (sessionId: string) => all<Job>("SELECT * FROM jobs WHERE session_id = ? ORDER BY id DESC LIMIT 20", sessionId);
export const activeJobs = () => all<Job & { title: string }>(
  "SELECT j.*, s.title FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE j.status IN ('queued','running','held') ORDER BY j.id",
);
