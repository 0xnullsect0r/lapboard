/**
 * The Lapboard sim trace schema's channels (docs/spec/sim.md, ".lbsim"). Every sim adapter (AC now,
 * BeamNG later) maps its data into these names and units, so the website, the worker and the
 * overlay treat every sim alike. The worker has the same table (lapboard_worker/sim_channels.py);
 * test/sim.test.ts checks the two agree.
 *
 * `col` is the column name in the overlay's telemetry CSV (the worker writes one per clip), with
 * `scale` applied (stored 0..1 inputs become %). Widgets follow the overlay's channel options.
 */
export interface SimChannel {
  label: string;
  unit: string;
  col: string;
  scale?: number;
  /** Shown on the session page's sim tabs. */
  group: "inputs" | "engine" | "tyres" | "brakes" | "suspension" | "fuel" | "aids" | "track" | "body";
  /** The overlay's default readout (the sim panels draw inputs and tyres themselves). */
  widget: "number" | "bar" | "rpm" | "gear" | "graph" | "hide";
  decimals?: number;
  min?: number;
  max?: number;
}

const WHEELS = ["FL", "FR", "RL", "RR"] as const;
const perWheel = (key: string, c: Omit<SimChannel, "col"> & { col: string }): Record<string, SimChannel> =>
  Object.fromEntries(WHEELS.map((w) => [`${key}${w}`, { ...c, col: c.col.replace("%W", w) }]));

export const SIM_CHANNELS: Record<string, SimChannel> = {
  thr: { label: "Throttle", unit: "%", col: "Throttle (%)", scale: 100, group: "inputs", widget: "hide", min: 0, max: 100 },
  brk: { label: "Brake", unit: "%", col: "Brake (%)", scale: 100, group: "inputs", widget: "hide", min: 0, max: 100 },
  clu: { label: "Clutch", unit: "%", col: "Clutch (%)", scale: 100, group: "inputs", widget: "hide", min: 0, max: 100 },
  steer: { label: "Steering", unit: "deg", col: "Steering (deg)", group: "inputs", widget: "hide", decimals: 0 },
  gear: { label: "Gear", unit: "", col: "Gear", group: "engine", widget: "gear" },
  rpm: { label: "RPM", unit: "rpm", col: "RPM", group: "engine", widget: "rpm", decimals: 0 },
  boost: { label: "Boost", unit: "bar", col: "Boost (bar)", group: "engine", widget: "hide", decimals: 2 },
  fuel: { label: "Fuel", unit: "L", col: "Fuel (L)", group: "fuel", widget: "hide", decimals: 1 },
  glat: { label: "Lateral g", unit: "g", col: "G Lat", group: "body", widget: "hide", decimals: 2 },
  glong: { label: "Long. g", unit: "g", col: "G Long", group: "body", widget: "hide", decimals: 2 },
  gvert: { label: "Vertical g", unit: "g", col: "G Vert", group: "body", widget: "hide", decimals: 2 },
  heading: { label: "Heading", unit: "rad", col: "Heading (rad)", group: "body", widget: "hide", decimals: 3 },
  yaw: { label: "Yaw rate", unit: "deg/s", col: "Yaw Rate (deg/s)", group: "body", widget: "hide", decimals: 1 },
  abs: { label: "ABS active", unit: "", col: "ABS Active", group: "aids", widget: "hide" },
  tc: { label: "TC active", unit: "", col: "TC Active", group: "aids", widget: "hide" },
  drs: { label: "DRS", unit: "", col: "DRS", group: "aids", widget: "hide" },
  ers: { label: "ERS", unit: "%", col: "ERS (%)", scale: 100, group: "aids", widget: "hide" },
  spline: { label: "Lap position", unit: "", col: "Spline", group: "track", widget: "hide", decimals: 4 },
  pit: { label: "In pit lane", unit: "", col: "In Pit", group: "track", widget: "hide" },
  offtrack: { label: "Wheels off track", unit: "", col: "Tyres Out", group: "track", widget: "hide" },
  damage: { label: "Damage", unit: "", col: "Damage", group: "body", widget: "hide", decimals: 2 },
  ...perWheel("tyreTemp", { label: "Tyre core temp", unit: "°C", col: "Tyre Temp %W (C)", group: "tyres", widget: "hide", decimals: 0 }),
  ...perWheel("tyrePress", { label: "Tyre pressure", unit: "psi", col: "Tyre Press %W (psi)", group: "tyres", widget: "hide", decimals: 1 }),
  ...perWheel("tyreWear", { label: "Tyre wear", unit: "%", col: "Tyre Wear %W (%)", group: "tyres", widget: "hide", decimals: 1 }),
  ...perWheel("slip", { label: "Wheel slip", unit: "", col: "Slip %W", group: "tyres", widget: "hide", decimals: 2 }),
  ...perWheel("load", { label: "Wheel load", unit: "N", col: "Load %W (N)", group: "tyres", widget: "hide", decimals: 0 }),
  ...perWheel("brakeTemp", { label: "Brake temp", unit: "°C", col: "Brake Temp %W (C)", group: "brakes", widget: "hide", decimals: 0 }),
  ...perWheel("susp", { label: "Suspension travel", unit: "mm", col: "Susp %W (mm)", scale: 1000, group: "suspension", widget: "hide", decimals: 0 }),
};

export const SIM_CHANNEL_KEYS = Object.keys(SIM_CHANNELS);
export const WHEEL_NAMES = WHEELS;

/** The overlay channel configs for sim columns: known, so a sim render never waits for a display choice. */
export function simChannelConfigs(): Record<string, { widget: SimChannel["widget"]; label?: string; unit?: string; decimals?: number; min?: number; max?: number }> {
  const out: Record<string, { widget: SimChannel["widget"]; label?: string; unit?: string; decimals?: number; min?: number; max?: number }> = {};
  for (const c of Object.values(SIM_CHANNELS)) {
    out[c.col] = { widget: c.widget, label: c.label.toUpperCase().slice(0, 14), unit: c.unit.slice(0, 8), ...(c.decimals != null ? { decimals: c.decimals } : {}), ...(c.min != null ? { min: c.min } : {}), ...(c.max != null ? { max: c.max } : {}) };
  }
  return out;
}

/** Sims Lapboard knows. BeamNG is planned (docs/spec/sim.md, "Adapters"). */
export const SIMS: Record<string, string> = { ac: "Assetto Corsa", beamng: "BeamNG.drive" };
export const simName = (sim: string | null | undefined) => (sim ? (SIMS[sim] ?? sim) : "Sim");
