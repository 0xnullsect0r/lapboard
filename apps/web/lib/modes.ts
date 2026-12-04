import { z } from "zod";

/** Recording modes (docs/spec/modes.md). Safe to import from client components. */
export const MODES = ["circuit", "segment", "drag", "trail", "raw"] as const;
export type Mode = (typeof MODES)[number];
export const ModeEnum = z.enum(MODES);

/** Modes whose sessions have laps (segment runs are stored as laps). */
export const TIMED_MODES: readonly Mode[] = ["circuit", "segment"];
export const isTimed = (m: string) => (TIMED_MODES as readonly string[]).includes(m);

export const MODE_LABEL: Record<Mode, string> = {
  circuit: "Circuit",
  segment: "Point to point",
  drag: "Drag",
  trail: "Trail",
  raw: "Raw",
};

export const asMode = (m: string | null | undefined): Mode => ((MODES as readonly string[]).includes(m ?? "") ? (m as Mode) : "circuit");

/* ---------------------------------------------------------------- drag */

export const DRAG_SPLITS = ["60ft", "330ft", "eighth", "1000ft", "quarter"] as const;
export const DRAG_SPEED_SPLITS = ["0-30mph", "0-60mph", "0-100kmh", "0-100mph", "60-130mph"] as const;
export const DRAG_SPLIT_M: Record<(typeof DRAG_SPLITS)[number], number> = {
  "60ft": 18.288,
  "330ft": 100.584,
  eighth: 201.168,
  "1000ft": 304.8,
  quarter: 402.336,
};

const num = z.number().finite();
export const DragRun = z.object({
  run: z.number().int().positive(),
  t0S: num,
  // Keyed by DRAG_SPLITS / DRAG_SPEED_SPLITS; other keys are kept, so a newer worker's extra split doesn't fail the analysis.
  splits: z.record(z.string().max(24), z.object({ timeS: num.nonnegative(), speedMps: num.nonnegative() })),
  speedSplits: z.record(z.string().max(24), num.nonnegative()),
  vmaxMps: num.nonnegative(),
  distanceM: num.nonnegative(),
});
export type DragRunT = z.infer<typeof DragRun>;
export const DragResult = z.object({ runs: z.array(DragRun).max(500) });

/* ---------------------------------------------------------------- trail */

export const TrailResult = z.object({
  maxPitchDeg: num.optional(),
  minPitchDeg: num.optional(),
  maxRollDeg: num.optional(),
  minRollDeg: num.optional(),
  climbM: num.nonnegative(),
  descentM: num.nonnegative(),
});
export type TrailResultT = z.infer<typeof TrailResult>;

/** meta.drag / meta.trail of a stored session, validated (bad or old data reads as absent). */
export function sessionModeData(metaJson: string): { drag: DragRunT[] | null; trail: TrailResultT | null } {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(metaJson) ?? {};
  } catch {
    /* keep empty */
  }
  const d = DragResult.safeParse(meta.drag);
  const t = TrailResult.safeParse(meta.trail);
  return { drag: d.success ? d.data.runs : null, trail: t.success ? t.data : null };
}

/** The run with the best quarter mile, else the best eighth, else the best 60 ft. */
export function bestRun(runs: DragRunT[]): DragRunT | undefined {
  for (const k of ["quarter", "eighth", "60ft"]) {
    const has = runs.filter((r) => r.splits[k]);
    if (has.length) return has.reduce((a, b) => (b.splits[k]!.timeS < a.splits[k]!.timeS ? b : a));
  }
  return undefined;
}
