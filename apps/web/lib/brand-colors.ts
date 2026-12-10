/**
 * The shared tokens as values, for the few places that can't read a CSS variable: Leaflet
 * paths on a map, QR codes, the share preview image (rendered without a stylesheet). Every value
 * comes from vendor/brand/tokens.json (generated from tokens.css); nothing here defines a colour.
 * No server imports: client components use it too.
 */
import tokens from "@/vendor/brand/tokens.json";

export type TokenName = keyof typeof tokens.color;
/** #rrggbb of a shared token. */
export const token = (name: TokenName): string => tokens.color[name];
/** The shared font families, for renderers that need a name rather than a variable. */
export const FONT = tokens.font;

type RGB = [number, number, number];
const rgb = (c: string): RGB => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const hex = ([r, g, b]: RGB) => `#${[r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("")}`;

/** `a` moved a fraction `k` (0…1) of the way to `b`, in sRGB. Both are #rrggbb. */
export function mix(a: string, b: string, k: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex([x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k]);
}

/** A point `f` (0…1) along evenly spaced colour stops. */
export function ramp(stops: readonly string[], f: number): string {
  const x = Math.max(0, Math.min(1, Number.isFinite(f) ? f : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(c: string): number {
  const lin = (u: number) => {
    const x = u / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(c);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * A token's current value from the page's stylesheet (client only), for Leaflet paths, which
 * take a colour string: `accent-bright` resolves to Lapboard's accent through data-project.
 * Outside a browser (or before the stylesheet is there) it falls back to bone.
 */
export function cssToken(name: string): string {
  if (typeof document === "undefined") return token("bone");
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || token("bone");
}

/** This site's accent pair (Lapboard's, from the shared table), for renderers without the stylesheet. */
export function siteAccent(): { accent: string; bright: string } {
  const a = tokens.accents.find((x) => x.slug === "lapboard")!;
  return { accent: a.accent, bright: a.accentBright };
}
