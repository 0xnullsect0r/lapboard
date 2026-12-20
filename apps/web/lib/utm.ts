/**
 * WGS84 UTM <-> latitude/longitude (Krüger series, sub-millimetre inside a zone). Pure and
 * dependency-free so the web app and the worker (lapboard_worker/utm.py, the same formulas)
 * agree to the millimetre. Used by the sim georef registry (lib/sim-georef.ts).
 */
const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const E0 = 500000;
const N = F / (2 - F);
const AA = (A / (1 + N)) * (1 + (N * N) / 4 + (N ** 4) / 64);
const alpha = [
  N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3,
  (13 / 48) * N ** 2 - (3 / 5) * N ** 3,
  (61 / 240) * N ** 3,
];
const beta = [
  N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3,
  (1 / 48) * N ** 2 + (1 / 15) * N ** 3,
  (17 / 480) * N ** 3,
];
const delta = [
  2 * N - (2 / 3) * N ** 2 - 2 * N ** 3,
  (7 / 3) * N ** 2 - (8 / 5) * N ** 3,
  (56 / 15) * N ** 3,
];

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const lon0 = (zone: number) => rad(zone * 6 - 183);

/** UTM (zone, north hemisphere unless `south`) easting/northing in metres -> [lat, lon] degrees. */
export function utmToLatLon(zone: number, east: number, north: number, south = false): [number, number] {
  const xi = (north - (south ? 10000000 : 0)) / (K0 * AA);
  const eta = (east - E0) / (K0 * AA);
  let xi1 = xi;
  let eta1 = eta;
  for (let j = 1; j <= 3; j++) {
    xi1 -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += delta[j - 1] * Math.sin(2 * j * chi);
  const lon = lon0(zone) + Math.atan(Math.sinh(eta1) / Math.cos(xi1));
  return [deg(phi), deg(lon)];
}

/** [lat, lon] degrees -> UTM [east, north] in the given zone. */
export function latLonToUtm(zone: number, lat: number, lon: number): [number, number] {
  const phi = rad(lat);
  const lam = rad(lon) - lon0(zone);
  const e = Math.sqrt(F * (2 - F));
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi1 = Math.atan(t / Math.cos(lam));
  const eta1 = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let xi = xi1;
  let eta = eta1;
  for (let j = 1; j <= 3; j++) {
    xi += alpha[j - 1] * Math.sin(2 * j * xi1) * Math.cosh(2 * j * eta1);
    eta += alpha[j - 1] * Math.cos(2 * j * xi1) * Math.sinh(2 * j * eta1);
  }
  const east = E0 + K0 * AA * eta;
  const north = K0 * AA * xi + (lat < 0 ? 10000000 : 0);
  return [east, north];
}
