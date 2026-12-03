/**
 * Coordinates typed into the editor's search box:
 *   45.1093, -123.4320          decimal degrees (comma or space)
 *   45.1093 N 123.4320 W        with hemisphere letters
 *   45°06.558' N 123°25.92' W   degrees and decimal minutes
 *   45°06'33.5"N 123°25'55.5"W  degrees, minutes, seconds
 * Place names are out of scope (no geocoder). Returns null when it can't tell.
 */
export function parseCoords(input: string): { lat: number; lon: number } | null {
  const s = input
    .trim()
    .replace(/[′’]/g, "'")
    .replace(/[″”]/g, '"')
    .replace(/º/g, "°")
    .toUpperCase();
  if (!s) return null;

  // Split into the two halves: on a comma, or after the first hemisphere letter, or on whitespace for two plain numbers.
  let parts: string[] | null = null;
  const comma = s.split(/\s*[,;]\s*/);
  if (comma.length === 2) parts = comma;
  else {
    const hemi = s.match(/^(.*?[NS])\s*(.*[EW].*)$/);
    if (hemi) parts = [hemi[1], hemi[2]];
    else {
      const nums = s.split(/\s+/);
      if (nums.length === 2) parts = nums;
    }
  }
  if (!parts) return null;
  const lat = component(parts[0], "NS");
  const lon = component(parts[1], "EW");
  if (lat == null || lon == null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function component(raw: string, hemis: "NS" | "EW"): number | null {
  let t = raw.trim();
  let sign = 1;
  const h = t.match(/[NSEW]/);
  if (h) {
    if (!hemis.includes(h[0])) return null;
    if (h[0] === "S" || h[0] === "W") sign = -1;
    t = t.replace(/[NSEW]/g, "").trim();
  }
  if (t.startsWith("-")) {
    sign *= -1;
    t = t.slice(1).trim();
  } else if (t.startsWith("+")) t = t.slice(1).trim();
  const m = t.match(/^(\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*'?\s*(?:(\d+(?:\.\d+)?)\s*"?)?)?$/);
  if (!m) return null;
  const deg = Number(m[1]);
  const min = m[2] != null ? Number(m[2]) : 0;
  const sec = m[3] != null ? Number(m[3]) : 0;
  if (min >= 60 || sec >= 60) return null;
  if (m[2] != null && !Number.isInteger(deg)) return null;
  return sign * (deg + min / 60 + sec / 3600);
}
