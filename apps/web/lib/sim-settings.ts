import "server-only";
import { all, run } from "@/lib/db";

/**
 * Site-wide sim racing controls (admin → Health, docs/spec/sim.md "Video storage and cost"), kept in
 * the global `settings` table under "sim.<key>".
 */
export const SIM_DEFAULTS = {
  /** Render overlays for sim clips at all. Off: sim sessions keep telemetry only. */
  videoEnabled: true,
  /** Largest overlay render: output height in pixels (1080 or 720) and frame rate. */
  maxRenderHeight: 1080,
  maxRenderFps: 60,
  /** Most lap clips one sim session may upload. */
  maxClips: 5,
  /**
   * Auto-throttle: a sim clip render queued while more than this many sim renders are already waiting
   * renders at 30 fps (docs/spec/sim.md, "Video storage and cost"). 0 turns it off.
   */
  autoThrottleQueue: 5,
};
export type SimSettings = typeof SIM_DEFAULTS;

export function simSettings(): SimSettings {
  const out: Record<string, unknown> = { ...SIM_DEFAULTS };
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'sim.%'")) {
    const k = r.key.slice(4);
    if (k in SIM_DEFAULTS) {
      try {
        out[k] = JSON.parse(r.value);
      } catch {
        /* keep the default */
      }
    }
  }
  return out as SimSettings;
}

export const simSetting = <K extends keyof SimSettings>(k: K): SimSettings[K] => simSettings()[k];

export function setSimSettings(patch: Partial<SimSettings>) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in SIM_DEFAULTS) || v === undefined) continue;
    run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", `sim.${k}`, JSON.stringify(v));
  }
}
