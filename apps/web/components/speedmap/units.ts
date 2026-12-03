/** Display units for the speed map. Everything arrives in m/s and metres. */
export interface Units {
  speedUnit: string;
  speed: (ms: number) => number;
  fmtSpeed: (ms: number | null | undefined) => string;
  shortUnit: string;
  short: (m: number) => number;
  fromShort: (x: number) => number;
  fmtShort: (m: number) => string;
  fmtShortNum: (m: number) => string;
  fmtLong: (m: number) => string;
}

export function units(system: "imperial" | "metric"): Units {
  const imp = system === "imperial";
  const speed = (ms: number) => (imp ? ms / 0.44704 : ms * 3.6);
  const short = (m: number) => (imp ? m * 3.28084 : m);
  return {
    speedUnit: imp ? "mph" : "km/h",
    speed,
    fmtSpeed: (ms) => (ms == null || !Number.isFinite(ms) ? "—" : `${Math.round(speed(ms))} ${imp ? "mph" : "km/h"}`),
    shortUnit: imp ? "ft" : "m",
    short,
    fromShort: (x) => (imp ? x / 3.28084 : x),
    fmtShort: (m) => `${Math.round(short(m))} ${imp ? "ft" : "m"}`,
    fmtShortNum: (m) => String(Math.round(short(m))),
    fmtLong: (m) => (imp ? `${(m / 1609.344).toFixed(2)} mi` : `${(m / 1000).toFixed(2)} km`),
  };
}

/** Seconds as m:ss.s, or s.s under a minute. */
export function fmtClock(s: number): string {
  if (!Number.isFinite(s)) return "—";
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m ? `${m}:${r.toFixed(1).padStart(4, "0")}` : r.toFixed(1);
}

/** A signed time difference, two decimals, with a real minus sign. */
export const fmtGap = (s: number | null | undefined) => (s == null || !Number.isFinite(s) ? "—" : `${s < 0 ? "−" : "+"}${Math.abs(s).toFixed(2)}`);
