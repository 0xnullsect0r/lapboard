/**
 * Colours for the speed map. The line sits on satellite imagery, so these are fixed colours, not
 * theme tokens (design.md, "Map markers use fixed colours").
 *
 * Speed: TrackAddict's slow-red → yellow → fast-green, with lightness rising the whole way so the
 * order still reads for red/green colour blindness and in greyscale. The legend and the hover
 * readout carry the numbers; colour is never the only signal.
 */
import { ACCEL_G } from "@/lib/corners";

type RGB = [number, number, number];

const hex = (c: string): RGB => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const toHex = ([r, g, b]: RGB) => `#${[r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("")}`;

function ramp(stops: string[], f: number): string {
  const x = Math.max(0, Math.min(1, Number.isFinite(f) ? f : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const a = hex(stops[i]);
  const b = hex(stops[i + 1]);
  const k = x - i;
  return toHex([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
}

/** Slow → fast. Relative luminance rises monotonically from the first stop to the last. */
export const SPEED_STOPS = ["#c8322a", "#e8662a", "#f2a93b", "#f5d94a", "#ddf37a", "#bdfcc6"];

/** Colour for a speed `v` between the lap's `lo` and `hi`. */
export const speedColor = (v: number, lo: number, hi: number) => ramp(SPEED_STOPS, hi > lo ? (v - lo) / (hi - lo) : 1);

export const COAST = "#c4cad2";
const BRAKE_STOPS = ["#f08a80", "#e2382d", "#b3140e"];
const THROTTLE_STOPS = ["#a6edbf", "#3dd68c", "#14a15c"];
/** Strongest braking / acceleration the ramps resolve (g); beyond it the colour stays at the end. */
export const BRAKE_FULL = 0.6;
export const THROTTLE_FULL = 0.4;

/** Braking (red, deeper = harder), coasting (grey) or accelerating (green), from longitudinal g. */
export function accelColor(g: number): string {
  if (g <= -ACCEL_G) return ramp(BRAKE_STOPS, (-g - ACCEL_G) / (BRAKE_FULL - ACCEL_G));
  if (g >= ACCEL_G) return ramp(THROTTLE_STOPS, (g - ACCEL_G) / (THROTTLE_FULL - ACCEL_G));
  return COAST;
}

/** Lean: blue to the left, amber to the right, near-white upright; `max` is the lap's largest lean. */
export function leanColor(deg: number, max: number): string {
  const f = max > 0 ? Math.max(-1, Math.min(1, deg / max)) : 0;
  return f < 0 ? ramp(["#eef1f4", "#7fb2ff", "#2f6fe0"], -f) : ramp(["#eef1f4", "#ffc46b", "#e88a10"], f);
}

/** WCAG relative luminance of a #rrggbb colour (for tests and legend checks). */
export function luminance(c: string): number {
  const lin = (u: number) => {
    const x = u / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hex(c);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
