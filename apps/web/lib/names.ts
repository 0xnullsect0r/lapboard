/**
 * TrackAddict names each recording "Log-YYYYMMDD-HHMMSS <Track> - <best lap>"
 * and gives its .mp4/.csv/.tad/.txt that base name.
 */
export interface ParsedName {
  id: string;
  track: string | null;
  lap: string | null;
  startedAt: string | null; // local wall-clock "YYYY-MM-DDTHH:MM:SS" from the id
}

const TA = /^(Log-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2}))(?:\s+(.*?))?(?:\s+-\s+([\d:.]+))?$/;

export function parseName(base: string): ParsedName {
  const clean = base.replace(/\.(mp4|mov|csv|tad|txt|lbsim)$/i, "").trim();
  const m = TA.exec(clean);
  if (!m) {
    const id =
      clean
        .replace(/[^A-Za-z0-9._ -]/g, "")
        .replace(/\.{2,}/g, ".")
        .replace(/^[. ]+|[. ]+$/g, "")
        .slice(0, 120)
        .trim() || "session";
    return { id, track: null, lap: null, startedAt: null };
  }
  return {
    id: m[1],
    track: m[8]?.trim() || null,
    lap: m[9] ?? null,
    startedAt: `${m[2]}-${m[3]}-${m[4]}T${m[5]}:${m[6]}:${m[7]}`,
  };
}

/** sim: a Lapboard Sim session file (.lbsim, docs/spec/sim.md). */
export type FileKind = "csv" | "video" | "tad" | "txt" | "sim";

export function kindOf(filename: string): FileKind | null {
  const ext = filename.toLowerCase().split(".").pop();
  if (ext === "csv") return "csv";
  if (ext === "mp4" || ext === "mov") return "video";
  if (ext === "tad") return "tad";
  if (ext === "txt") return "txt";
  if (ext === "lbsim") return "sim";
  return null;
}

/** Session ids become folder names: keep them to a safe alphabet. 140: a 120-character client id plus the "u<uid>-" prefix (lib/ids.ts). */
export const SAFE_ID = /^[A-Za-z0-9._ -]{1,140}$/;
export const isSafeId = (id: string) => SAFE_ID.test(id) && !id.includes("..") && id.trim() === id;
