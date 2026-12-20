/** Share link kinds and options (docs/spec/accounts.md, "Sharing"). No server imports: the share sheet uses these. */

export const SHARE_KINDS = ["lap", "session", "track", "profile", "live", "live_always", "simcompare"] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

export interface ShareOptions {
  /** Show the overlay video (live: the live video). */
  video: boolean;
  /** Offer the overlay and original video as downloads. */
  download: boolean;
  /** Show the car's name. */
  showCar: boolean;
  /** Leave out the first and last 500 m of every trace, map and replay. */
  hideEnds: boolean;
}

export const EXPIRY_DAYS = [1, 7, 30] as const;

export function defaultOptions(kind: ShareKind): ShareOptions {
  return { video: true, download: false, showCar: true, hideEnds: kind === "profile" || kind === "track" || kind === "live_always" };
}

export const KIND_LABEL: Record<ShareKind, string> = {
  lap: "Lap",
  session: "Session",
  track: "Track",
  profile: "Everything",
  live: "Live drive",
  live_always: "Always live",
  simcompare: "Sim vs real",
};

/** What a link of each kind lets people see, for the share sheet. */
export const KIND_SCOPE: Record<ShareKind, string> = {
  lap: "this one lap: its time, sectors, speed trace and map",
  session: "this session: laps, sectors, map, replay and charts",
  track: "this track and every session you drive on it, including new ones",
  profile: "all your tracks and sessions, including new ones",
  live: "this drive while it's live, and for 24 hours after it ends",
  live_always: "whatever you're driving live right now, with one link that never changes",
  simcompare: "this comparison of a sim lap and a real lap: times, sectors, corners, lines and g-g",
};
