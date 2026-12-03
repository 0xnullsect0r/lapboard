export function fmtDate(epoch: number | null | undefined, tz: string, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
  if (epoch == null) return "—";
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts }).format(new Date(epoch * 1000));
}
export const fmtDateTime = (e: number | null | undefined, tz: string) =>
  fmtDate(e, tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

export function fmtDuration(sec: number | null | undefined): string {
  if (sec == null) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtDistance(m: number | null | undefined, units: "imperial" | "metric"): string {
  if (m == null) return "—";
  return units === "metric" ? `${(m / 1000).toFixed(1)} km` : `${(m / 1609.344).toFixed(1)} mi`;
}

/** Speeds are stored in the CSV's own unit (MPH or KM/H). */
export function fmtSpeed(v: number | null | undefined, unit: string, units: "imperial" | "metric"): string {
  if (v == null) return "—";
  let x = v;
  if (unit === "MPH" && units === "metric") x = v * 1.609344;
  if (unit === "KM/H" && units === "imperial") x = v / 1.609344;
  return `${Math.round(x)} ${units === "metric" ? "km/h" : "mph"}`;
}

/** An angle to a tenth of a degree (negative maxima read as 0: it never tilted that way). */
export const fmtDeg = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${Math.max(0, v).toFixed(1)}°`);

/** A height difference (metres) in feet or metres. */
export function fmtHeight(m: number | null | undefined, units: "imperial" | "metric"): string {
  if (m == null || !Number.isFinite(m)) return "—";
  return units === "metric" ? `${Math.round(m)} m` : `${Math.round(m * 3.28084)} ft`;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let x = n / 1024;
  let i = 0;
  while (x >= 1024 && i < u.length - 1) {
    x /= 1024;
    i++;
  }
  return `${x.toFixed(x < 10 ? 1 : 0)} ${u[i]}`;
}
