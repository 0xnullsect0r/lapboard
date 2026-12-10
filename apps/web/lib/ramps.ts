/**
 * Colours for the speed map. The line is data on satellite imagery: it is built from the shared
 * data and state tokens (vendor/brand/tokens.css) only, mixed with the ground and bone for depth.
 *
 * Speed: TrackAddict's slow-red → yellow → fast-green, with lightness rising the whole way so the
 * order still reads for red/green colour blindness and in greyscale. The legend and the hover
 * readout carry the numbers; colour is never the only signal.
 */
import { luminance, mix, ramp, token } from "@/lib/brand-colors";
import { ACCEL_G } from "@/lib/corners";

export { luminance };

const INK = token("ink");
const BONE = token("bone");
const RED = token("danger");
const YELLOW = token("data-slow");
const GREEN = token("data-usual");
const PURPLE = token("data-best");
const FAST = mix(GREEN, BONE, 0.85);

/** Slow → fast. Relative luminance rises monotonically from the first stop to the last. */
export const SPEED_STOPS = [mix(RED, INK, 0.3), RED, mix(RED, YELLOW, 0.5), YELLOW, mix(YELLOW, FAST, 0.5), FAST];

/** Colour for a speed `v` between the lap's `lo` and `hi`. */
export const speedColor = (v: number, lo: number, hi: number) => ramp(SPEED_STOPS, hi > lo ? (v - lo) / (hi - lo) : 1);

export const COAST = token("label");
const BRAKE_STOPS = [mix(RED, BONE, 0.35), RED, mix(RED, INK, 0.4)];
const THROTTLE_STOPS = [mix(GREEN, BONE, 0.5), GREEN, mix(GREEN, INK, 0.35)];
/** Strongest braking / acceleration the ramps resolve (g); beyond it the colour stays at the end. */
export const BRAKE_FULL = 0.6;
export const THROTTLE_FULL = 0.4;

/** Braking (red, deeper = harder), coasting (grey) or accelerating (green), from longitudinal g. */
export function accelColor(g: number): string {
  if (g <= -ACCEL_G) return ramp(BRAKE_STOPS, (-g - ACCEL_G) / (BRAKE_FULL - ACCEL_G));
  if (g >= ACCEL_G) return ramp(THROTTLE_STOPS, (g - ACCEL_G) / (THROTTLE_FULL - ACCEL_G));
  return COAST;
}

/** Upright lean: the bone of the page. */
export const LEAN_UPRIGHT = BONE;

/** Lean: violet to the left, amber to the right, bone upright; `max` is the lap's largest lean. */
export function leanColor(deg: number, max: number): string {
  const f = max > 0 ? Math.max(-1, Math.min(1, deg / max)) : 0;
  return f < 0 ? ramp([BONE, mix(BONE, PURPLE, 0.5), PURPLE], -f) : ramp([BONE, mix(BONE, YELLOW, 0.5), mix(YELLOW, RED, 0.3)], f);
}
