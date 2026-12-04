import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

describe("upload → analysis → render flow", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  });

  it("queues analysis on complete, then a render, then marks the video ready", async () => {
    const { startUpload, completeUpload, setReceived, storeAnalysis, renderDone } = await import("@/lib/ingest");
    const { claim } = await import("@/lib/jobs");
    const { rawPath, renderPath } = await import("@/lib/storage");
    const { one } = await import("@/lib/db");
    const name = "Log-20261202-191636 Willamina Loop - 13.28.937";
    const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 3 }, { name: `${name}.mp4`, size: 4 }] }, "device:test");
    expect(s.session).toBe("Log-20261202-191636");
    expect(completeUpload(s.session).ok).toBe(false);
    for (const [kind, data] of [["csv", "abc"], ["video", "vide"]] as const) {
      mkdirSync(path.dirname(rawPath(s.session, kind)), { recursive: true });
      writeFileSync(rawPath(s.session, kind), data);
      setReceived(s.session, kind, data.length);
    }
    expect(completeUpload(s.session).ok).toBe(true);
    const job = claim("t", ["analyze", "render"])!;
    expect(job.kind).toBe("analyze");
    const r = storeAnalysis(s.session, {
      track: "Willamina Loop",
      started_at: 1796267797,
      duration_s: 100,
      distance_m: 1000,
      vmax: 80,
      unit: "MPH",
      layout: { key: "k", finish: [45, -123], splits: [[45.1, -123.1]] },
      laps: [
        { num: 0, start_t: 0, end_t: 5, time_s: null, vmax: 10 },
        { num: 1, start_t: 5, end_t: 95, time_s: 90, vmax: 80 },
      ],
      sectors: [
        { lap: 1, sector: 1, start_t: 5, end_t: 50, time_s: 45, complete: true },
        { lap: 1, sector: 2, start_t: 50, end_t: 95, time_s: 45, complete: true },
      ],
      extra: [],
      trace: { hz: 1, t: [0], lat: [45], lon: [-123], spd: [0] },
      meta: {},
    });
    expect(r.render).toBe("queued");
    expect(one<{ best_lap_s: number }>("SELECT best_lap_s FROM sessions")!.best_lap_s).toBe(90);
    expect(claim("t", ["render"])!.kind).toBe("render");
    mkdirSync(path.dirname(renderPath(s.session)), { recursive: true });
    writeFileSync(renderPath(s.session), "mp4");
    renderDone(s.session);
    expect(one<{ video_status: string }>("SELECT video_status FROM sessions")!.video_status).toBe("ready");
  });

  it("holds the render until new data fields have a display choice", async () => {
    const { startUpload, completeUpload, setReceived, storeAnalysis, saveChannels } = await import("@/lib/ingest");
    const { rawPath } = await import("@/lib/storage");
    const { one } = await import("@/lib/db");
    const name = "Log-20261203-100000 Track - 1.00.000";
    const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 1 }, { name: `${name}.mp4`, size: 1 }] }, "web");
    for (const kind of ["csv", "video"] as const) {
      mkdirSync(path.dirname(rawPath(s.session, kind)), { recursive: true });
      writeFileSync(rawPath(s.session, kind), "x");
      setReceived(s.session, kind, 1);
    }
    completeUpload(s.session);
    const r = storeAnalysis(s.session, {
      track: "Track", started_at: null, duration_s: 1, distance_m: 0, vmax: 0, unit: "MPH",
      layout: { key: "k2", finish: null, splits: [] }, laps: [], sectors: [],
      extra: [{ col: "Engine Speed (RPM)", min: 800, max: 6500 }], trace: {}, meta: {},
    });
    expect(r.render).toBe("held");
    saveChannels(1, { "Engine Speed (RPM)": { widget: "rpm", max: 7000, redline: 6500 } });
    expect(one<{ video_status: string }>("SELECT video_status FROM sessions")!.video_status).toBe("queued");
  });

  it("never holds a render for the app's own Roll / Pitch columns", async () => {
    const { startUpload, completeUpload, setReceived, storeAnalysis, channelConfigs, saveChannels } = await import("@/lib/ingest");
    const { rawPath } = await import("@/lib/storage");
    const name = "Log-20261203-110000 Track - 1.00.000";
    const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 1 }, { name: `${name}.mp4`, size: 1 }] }, "web");
    for (const kind of ["csv", "video"] as const) {
      mkdirSync(path.dirname(rawPath(s.session, kind)), { recursive: true });
      writeFileSync(rawPath(s.session, kind), "x");
      setReceived(s.session, kind, 1);
    }
    completeUpload(s.session);
    const r = storeAnalysis(s.session, {
      track: "Track", started_at: null, duration_s: 1, distance_m: 0, vmax: 0, unit: "MPH",
      layout: { key: "k3", finish: null, splits: [] }, laps: [], sectors: [],
      extra: [{ col: "Roll (deg)", min: -12, max: 9 }, { col: "Pitch (deg)", min: -4, max: 6 }], trace: {}, meta: {},
    });
    expect(r.render).not.toBe("held");
    expect(channelConfigs(1)["Roll (deg)"].widget).toBe("hide");
    // the owner's choice wins over the built-in default
    saveChannels(1, { "Roll (deg)": { widget: "number", label: "LEAN", decimals: 0 } });
    expect(channelConfigs(1)["Roll (deg)"].widget).toBe("number");
  });
});
