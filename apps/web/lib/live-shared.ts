/**
 * Live telemetry (docs/spec/live.md): the batch the phone posts, and the
 * shapes the stream sends. No server imports: the live page uses these too.
 */
import { z } from "zod";
import type { SectorColor } from "@/lib/sectors";

/** Per batch: the app sends at most 25 fixes a second; the slack covers a catch-up after a stall. */
export const MAX_BATCH_POINTS = 60;
export const MAX_BATCH_EVENTS = 20;
/** Request body cap for one batch, in bytes. */
export const MAX_BATCH_BYTES = 64 * 1024;
/** Kept per live session: the last two hours, at most 20 000 fixes. */
export const KEEP_POINTS = 20_000;
export const KEEP_MS = 2 * 3600 * 1000;
export const KEEP_EVENTS = 1000;
/** Active while a batch arrived in the last 15 s and the recording hasn't stopped. */
export const ACTIVE_MS = 15_000;
/** Listed (and share links valid) for 24 h after a session ends. */
export const RECENT_MS = 24 * 3600 * 1000;

const num = z.number().finite();
const opt = num.nullable().optional();

/** [utcMs, lat, lon, speedMps, headingDeg|null, rollDeg|null] */
export const LivePointIn = z.tuple([
  num.min(0),
  num.min(-90).max(90),
  num.min(-180).max(180),
  num.min(0).max(200),
  num.min(-360).max(720).nullable(),
  num.min(-90).max(90).nullable(),
]);
export type LivePoint = z.infer<typeof LivePointIn>;

const LapEvent = z.object({ type: z.literal("lap"), lap: z.number().int().min(0).max(100_000), timeS: num.min(0).max(1e6), best: z.boolean().optional() });
const SectorEvent = z.object({
  type: z.literal("sector"),
  lap: z.number().int().min(0).max(100_000),
  sector: z.number().int().min(1).max(64),
  timeS: num.min(0).max(1e6),
  colour: z.string().max(16).optional(),
});
const DragEvent = z.object({
  type: z.literal("drag"),
  run: z.number().int().min(0).max(100_000),
  key: z.string().min(1).max(24),
  timeS: num.min(0).max(1e6),
  speedMps: num.min(0).max(200).nullable().optional(),
});
export const LiveEventIn = z.discriminatedUnion("type", [LapEvent, SectorEvent, DragEvent]);
export type LiveEventInT = z.infer<typeof LiveEventIn>;
/** As stored and streamed: `t` is when it happened (UTC ms, from the batch's fixes). */
export type LiveEvent = LiveEventInT & { t: number };

export const LiveStateIn = z.object({
  lap: z.number().int().min(0).max(100_000).nullable().optional(),
  sector: z.number().int().min(0).max(64).nullable().optional(),
  lapElapsedS: opt,
  lastLapS: opt,
  bestLapS: opt,
  predictedS: opt,
  deltaS: opt,
  sectorDeltaS: opt,
  /** Trail mode (optional): the phone's pitch, when it measures one. */
  pitchDeg: opt,
  events: z.array(LiveEventIn).max(MAX_BATCH_EVENTS).default([]),
});
export type LiveState = Omit<z.infer<typeof LiveStateIn>, "events">;

export const LiveBatch = z.object({
  liveId: z.string().min(1).max(120),
  seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  startedAt: num.min(0).nullable().optional(),
  mode: z.enum(["circuit", "segment", "drag", "trail", "raw"]).default("circuit"),
  trackId: z.number().int().positive().nullable().optional(),
  trackName: z.string().max(120).nullable().optional(),
  points: z.array(LivePointIn).max(MAX_BATCH_POINTS).default([]),
  state: LiveStateIn.default({ events: [] }),
  ended: z.boolean().default(false),
});
export type LiveBatchT = z.infer<typeof LiveBatch>;

/** The phone's word for a sector colour, as a website colour. */
export function liveColour(c: string | undefined): SectorColor {
  switch ((c ?? "").toLowerCase()) {
    case "pb":
    case "purple":
    case "best":
      return "purple";
    case "green":
    case "usual":
    case "ok":
      return "green";
    case "yellow":
    case "slower":
    case "slow":
      return "yellow";
    default:
      return "grey";
  }
}

export interface LiveTrackPoint {
  lat: number;
  lon: number;
  radius: number;
  heading: number | null;
}
export interface LiveTrack {
  mode: "circuit" | "segment";
  start: LiveTrackPoint | null;
  finish: LiveTrackPoint;
  splits: LiveTrackPoint[];
}

/** One row of GET /api/live. */
export interface LiveSummary {
  liveId: string;
  trackName: string;
  mode: string;
  startedAt: number | null;
  active: boolean;
  ended: boolean;
  lastSeen: number;
  lap: number | null;
  bestLapS: number | null;
  sessionId: string | null;
}

/** The stream's first event. Times are server ms; `ageMs` is how long ago the last batch arrived. */
export interface LiveSnapshot {
  liveId: string;
  trackName: string;
  mode: string;
  trackId: number | null;
  startedAt: number | null;
  points: LivePoint[];
  state: LiveState | null;
  events: LiveEvent[];
  ageMs: number | null;
  ended: boolean;
  track: LiveTrack | null;
  sessionId: string | null;
}
