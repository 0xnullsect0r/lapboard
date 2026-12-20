import { latLonToUtm, utmToLatLon } from "@/lib/utm";

/**
 * Curated registry of geo-referenced sim tracks (docs/spec/sim.md, "Georef"). A track here maps
 * every world sample to a real latitude/longitude/altitude exactly, so the existing map, corner
 * and compare code works unchanged. Only code adds entries: georef never comes from an upload.
 * The worker has the same table (lapboard_worker/sim_georef.py); test/sim.test.ts keeps them equal.
 *
 * AC world axes: x east, y up, z south. A UTM georef is east = x + e0, north = n0 - z, alt = y + h0.
 */
export interface UtmGeoref {
  type: "utm";
  zone: number;
  south?: boolean;
  e0: number;
  n0: number;
  h0: number;
}
export type Georef = UtmGeoref;

export interface SimCourse {
  /** The track's world -> real mapping. */
  georef: Georef;
  /** Shown on /sim/courses: a Lapboard Course (a real road built for sims). */
  course?: { title: string; blurb: string; download: string; lengthM: number; real: string };
}

/** `${sim}:${key}:${layout}` -> entry. */
export const GEOREF: Record<string, SimCourse> = {
  // ~/Projects/willamina-loop: build/geom.json origin_utm [463230, 4995500, 63], EPSG:32610.
  "ac:willamina_loop:": {
    georef: { type: "utm", zone: 10, e0: 463230, n0: 4995500, h0: 63 },
    course: {
      title: "Willamina Loop",
      blurb:
        "23 km public-road loop around Willamina, Oregon: SW Rock Creek Rd, Willamina Creek Rd, Buck Hollow Rd and the West Valley Hwy. Line averaged from five recorded laps, USGS lidar elevation, NAIP imagery.",
      download: "willamina_loop.zip",
      lengthM: 23142,
      real: "Willamina Loop",
    },
  },
};

export const georefKey = (sim: string, key: string, layout = "") => `${sim}:${key}:${layout}`;
export const georefFor = (sim: string, key: string, layout = ""): Georef | null => GEOREF[georefKey(sim, key, layout)]?.georef ?? null;

/** World (x, y, z) -> [lat, lon, alt m]. */
export function worldToGeo(g: Georef, x: number, y: number, z: number): [number, number, number] {
  const [lat, lon] = utmToLatLon(g.zone, x + g.e0, g.n0 - z, g.south);
  return [lat, lon, y + g.h0];
}

/** [lat, lon] -> world [x, z] (inverse, for drawing real lines in sim space). */
export function geoToWorld(g: Georef, lat: number, lon: number): [number, number] {
  const [e, n] = latLonToUtm(g.zone, lat, lon);
  return [e - g.e0, g.n0 - n];
}
