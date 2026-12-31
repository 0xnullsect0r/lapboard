// The list of Ari's sites, for the CrossNav, the footer and the home page's tiles. The live list
// is content (`site.projects[]` in the CMS, served at GET https://www.aricummings.com/api/projects);
// this copy is the fallback baked in at build, used when the live one cannot be read.

export type SiteSlug = "main" | "slate-rain" | "lapboard" | "enclave" | "multiforge" | "aetheris" | "inis" | "blindspot" | "obelisk" | "ghost-kit" | "edex" | "share" | "ironkey" | "jobrythm";

export interface ProjectEntry {
  /** One of the known sites; anything else is dropped (the accents are keyed on it). */
  slug: Exclude<SiteSlug, "main">;
  name: string;
  url: string;
  /** One plain line: what it is. */
  line: string;
  /** The real status word: beta, closed test, pre-release, in use, released. */
  status: string;
}

export const MAIN_SITE = { slug: "main" as const, name: "Ari Cummings", url: "https://www.aricummings.com" };

// In IMPRESSIVENESS order (Ari's standing rule, CLAUDE.md): a new project goes in at its place, never at the end.
export const FALLBACK_PROJECTS: readonly ProjectEntry[] = [
  { slug: "multiforge", name: "MultiForge", url: "https://multiforge.aricummings.com", line: "A multithreaded drop-in server for NeoForge. Free software.", status: "pre-release" },
  { slug: "aetheris", name: "Aetheris", url: "https://aetheris.aricummings.com", line: "A personal orchestrator that hands real work to coding agents.", status: "in use" },
  { slug: "slate-rain", name: "Slate Rain", url: "https://slaterain.aricummings.com", line: "A first-person stealth-survival drama.", status: "beta" },
  { slug: "enclave", name: "Enclave", url: "https://enclave.aricummings.com", line: "An open-source messenger built against surveillance.", status: "closed test" },
  { slug: "jobrythm", name: "Jobrythm", url: "https://jobrythm.io", line: "Run your service business: quotes, scheduling, invoicing, payments.", status: "in development" },
  { slug: "edex", name: "eDEX", url: "https://edex.aricummings.com", line: "One sci-fi look for desktop and phone: eDEX-DE (a Hyprland shell), eDEX-OS (a whole system) and eDEX Launcher (Android).", status: "released" },
  { slug: "ironkey", name: "IronKey", url: "https://ironkey.aricummings.com", line: "A bootable USB forensics and drive-recovery OS in Rust: open any drive, recover files, reset local passwords.", status: "beta" },
  { slug: "obelisk", name: "Obelisk", url: "https://obelisk.aricummings.com", line: "A self-hosted media system: one native app over Jellyfin, the *arrs, Soulseek and a disc ripper.", status: "closed test" },
  { slug: "lapboard", name: "Lapboard", url: "https://lapboard.aricummings.com", line: "A logbook for track days: laps, sectors, bests and overlay video.", status: "closed test" },
  { slug: "ghost-kit", name: "Ghost Kit", url: "https://ghostkit.aricummings.com", line: "An open-source Android privacy kit: a tracker and surveillance detector, privacy guides and a map.", status: "closed test" },
  { slug: "blindspot", name: "Blindspot", url: "https://blindspot.aricummings.com", line: "An offline Android route planner that drives around licence-plate cameras.", status: "in development" },
  { slug: "inis", name: "INIS Online", url: "https://inis.aricummings.com", line: "A fan-made digital adaptation of the board game INIS. Unofficial.", status: "closed test" },
  { slug: "share", name: "Share", url: "https://share.aricummings.com", line: "Papers, pages and files Ari puts online: read, download, comment.", status: "in use" },
];

const KNOWN = new Set<string>(["slate-rain", "lapboard", "enclave", "multiforge", "aetheris", "inis", "blindspot", "obelisk", "ghost-kit", "edex", "share", "ironkey", "jobrythm"]);

/**
 * Cleans a list from content: known slugs only, once each, https URLs only, text fields as
 * strings. Returns the fallback when nothing usable is left, so the nav is never empty.
 */
export function normalizeProjects(input: unknown): ProjectEntry[] {
  if (!Array.isArray(input)) return [...FALLBACK_PROJECTS];
  const seen = new Set<string>();
  const out: ProjectEntry[] = [];
  for (const item of input) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const slug = typeof r.slug === "string" ? r.slug : "";
    const url = typeof r.url === "string" ? r.url : "";
    if (!KNOWN.has(slug) || seen.has(slug) || !/^https:\/\/[a-z0-9.-]+(\/[^\s]*)?$/i.test(url)) continue;
    seen.add(slug);
    out.push({
      slug: slug as ProjectEntry["slug"],
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : slug,
      url,
      line: typeof r.line === "string" ? r.line.trim() : "",
      status: typeof r.status === "string" ? r.status.trim() : "",
    });
  }
  return out.length ? out : [...FALLBACK_PROJECTS];
}
