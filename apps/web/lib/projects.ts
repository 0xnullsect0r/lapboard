import "server-only";
import { FALLBACK_PROJECTS, normalizeProjects, type ProjectEntry } from "@/vendor/brand/projects";

/**
 * The list of Ari's sites for the CrossNav and the footer. The live list is content on the main
 * site (GET https://www.aricummings.com/api/projects → {projects: [...]}), read server-side and
 * kept in this process for 10 minutes; when it can't be read, the last good copy stays, and
 * before there is one the list baked into vendor/brand/projects.ts is used. normalizeProjects
 * keeps only known sites on https, so the nav can't be pointed anywhere else.
 * PROJECTS_URL overrides the address; PROJECTS_URL=off never fetches (tests, offline installs).
 */
const TTL_MS = 10 * 60_000;
/** After a failed read, wait this long before trying again. */
const RETRY_MS = 60_000;
const TIMEOUT_MS = 2_500;

type Cache = { list: ProjectEntry[]; until: number; refreshing: Promise<void> | null; fetched: boolean };
declare global {
  var __lapProjects: Cache | undefined;
}
const cache = (): Cache => (globalThis.__lapProjects ??= { list: [...FALLBACK_PROJECTS], until: 0, refreshing: null, fetched: false });

const source = () => {
  const v = process.env.PROJECTS_URL?.trim();
  if (v === "off") return null;
  return v || "https://www.aricummings.com/api/projects";
};

async function refresh(url: string, c: Cache, fetcher: typeof fetch): Promise<void> {
  try {
    const r = await fetcher(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = (await r.json()) as { projects?: unknown };
    c.list = normalizeProjects(body?.projects);
    c.fetched = true;
    c.until = Date.now() + TTL_MS;
  } catch {
    c.until = Date.now() + RETRY_MS;
  }
}

/**
 * The project list. A fresh copy comes straight from memory; a stale one is returned at once
 * while a refresh runs; only the very first call waits (at most 2.5 s) for the network.
 */
export async function projects(fetcher: typeof fetch = fetch): Promise<ProjectEntry[]> {
  const url = source();
  const c = cache();
  if (!url) return c.list;
  if (Date.now() < c.until) return c.list;
  c.refreshing ??= refresh(url, c, fetcher).finally(() => {
    c.refreshing = null;
  });
  if (!c.fetched && c.until === 0) await c.refreshing;
  return c.list;
}

/** Forget the cached list (tests). */
export function resetProjects() {
  globalThis.__lapProjects = undefined;
}
