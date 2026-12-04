import { describe, expect, it } from "vitest";
import {
  STALL_SEC,
  etaSec,
  fileProgress,
  fmtAgo,
  fmtBytesOf,
  fmtEta,
  fmtSpeed,
  pct,
  progressLine,
  speedFrom,
  uploadProgress,
  type Sample,
} from "@/lib/upload-progress";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const T = 1_800_000_000; // unix seconds

describe("pct", () => {
  it("floors, never shows 100 before the last byte, and treats empty files as done", () => {
    expect(pct(0, 100)).toBe(0);
    expect(pct(43.9, 100)).toBe(43);
    expect(pct(999, 1000)).toBe(99);
    expect(pct(1000, 1000)).toBe(100);
    expect(pct(1200, 1000)).toBe(100);
    expect(pct(0, 0)).toBe(100);
    expect(pct(-5, 100)).toBe(0);
  });
});

describe("speedFrom", () => {
  const now = T * 1000;
  it("averages bytes over the time between the oldest and newest recent sample", () => {
    const s: Sample[] = [
      { t: now - 8000, bytes: 0 },
      { t: now - 4000, bytes: 8 * MB },
      { t: now - 1000, bytes: 14 * MB },
    ];
    expect(speedFrom(s, now)).toBeCloseTo((14 * MB) / 7, 0);
  });
  it("needs two samples", () => {
    expect(speedFrom([], now)).toBeNull();
    expect(speedFrom([{ t: now - 1000, bytes: 5 }], now)).toBeNull();
  });
  it("ignores samples outside the window and uses only the last few", () => {
    const old: Sample[] = [{ t: now - 10 * 60_000, bytes: 0 }];
    const fresh: Sample[] = Array.from({ length: 12 }, (_, i) => ({ t: now - (12 - i) * 1000, bytes: i * MB }));
    // the last 8 samples: bytes 4..11 MB over 7 s
    expect(speedFrom([...old, ...fresh], now)).toBeCloseTo((7 * MB) / 7, 0);
  });
  it("goes unknown when chunks stop, allowing for slow links with long gaps", () => {
    const fast: Sample[] = [
      { t: now - 30_000, bytes: 0 },
      { t: now - 28_000, bytes: MB },
    ];
    expect(speedFrom(fast, now)).toBeNull(); // 28 s since the last chunk, gaps of 2 s
    const slow: Sample[] = [
      { t: now - 70_000, bytes: 0 },
      { t: now - 40_000, bytes: 8 * MB },
    ];
    expect(speedFrom(slow, now)).toBeCloseTo((8 * MB) / 30, 0); // 40 s < 2 × 30 s gap
  });
  it("refuses a count that went backwards or no elapsed time", () => {
    expect(speedFrom([{ t: now - 2000, bytes: 10 }, { t: now - 1000, bytes: 5 }], now)).toBeNull();
    expect(speedFrom([{ t: now - 1000, bytes: 0 }, { t: now - 1000, bytes: 5 }], now)).toBeNull();
  });
});

describe("etaSec", () => {
  it("rounds up and needs a speed", () => {
    expect(etaSec(100, 30)).toBe(4);
    expect(etaSec(0, null)).toBe(0);
    expect(etaSec(100, null)).toBeNull();
    expect(etaSec(100, 0)).toBeNull();
  });
});

describe("fileProgress / uploadProgress", () => {
  const moving = (bytes: number): Sample[] => [
    { t: (T - 10) * 1000, bytes: bytes - 20 * MB },
    { t: (T - 2) * 1000, bytes },
  ];

  it("adds up the files, puts the CSV first and works out speed and time left", () => {
    const V = Math.round(3.6 * GB);
    const VR = Math.round(1.4 * GB);
    const C = Math.round(0.2 * GB);
    const u = uploadProgress(
      "S1",
      "Track - Lap",
      [
        { kind: "video", name: "a.mp4", size: V, received: VR, lastAt: T - 2, samples: moving(VR) },
        { kind: "csv", name: "a.csv", size: C, received: C, lastAt: T - 300, samples: [] },
      ],
      T,
    );
    expect(u.files.map((f) => f.kind)).toEqual(["csv", "video"]);
    expect(u.size).toBe(V + C);
    expect(u.received).toBe(VR + C);
    expect(u.pct).toBe(42);
    expect(u.speed).toBeCloseTo((20 * MB) / 8, 0);
    expect(u.eta).toBe(Math.ceil((V - VR) / ((20 * MB) / 8)));
    expect(u.lastAt).toBe(T - 2);
    expect(u.paused).toBe(false);
    expect(u.done).toBe(false);
    expect(u.files[0]).toMatchObject({ done: true, pct: 100, speed: null, eta: 0, paused: false });
    expect(progressLine(u)).toBe("Uploading · 42% · 1.6 of 3.8 GB · 2.5 MB/s · 15 min left");
  });

  it("calls an upload paused after two minutes without a chunk, but never a finished file", () => {
    const f = { kind: "video", name: "a.mp4", size: 100, received: 40, samples: [] as Sample[] };
    expect(fileProgress({ ...f, lastAt: T - STALL_SEC }, T).paused).toBe(false);
    expect(fileProgress({ ...f, lastAt: T - STALL_SEC - 1 }, T).paused).toBe(true);
    expect(fileProgress({ ...f, received: 100, lastAt: T - 3600 }, T).paused).toBe(false);
    const u = uploadProgress("S", "t", [{ ...f, size: 3.8 * GB, received: 1.6 * GB, lastAt: T - 14 * 60 }], T);
    expect(u.paused).toBe(true);
    expect(u.idle).toBe(14 * 60);
    expect(progressLine(u)).toBe("Paused · last data 14 min ago · 42% · 1.6 of 3.8 GB");
  });

  it("is done (finishing) when every byte is in", () => {
    const u = uploadProgress("S", "t", [{ kind: "csv", name: "a.csv", size: 5 * MB, received: 5 * MB, lastAt: T - 600, samples: [] }], T);
    expect(u).toMatchObject({ done: true, paused: false, pct: 100, eta: 0 });
    expect(progressLine(u)).toBe("All 5.0 MB in · finishing");
  });

  it("says when the last data came while the speed is unknown", () => {
    const u = uploadProgress("S", "t", [{ kind: "csv", name: "a.csv", size: 10 * MB, received: 2 * MB, lastAt: T - 45, samples: [] }], T);
    expect(progressLine(u)).toBe("Uploading · 20% · 2.0 of 10 MB · last data 45 s ago");
  });
});

describe("words", () => {
  it("formats bytes against the total's unit", () => {
    expect(fmtBytesOf(1.6 * GB, 3.8 * GB)).toBe("1.6 of 3.8 GB");
    expect(fmtBytesOf(12 * MB, 3.8 * GB)).toBe("12 MB of 3.8 GB");
    expect(fmtBytesOf(0, 3.8 * GB)).toBe("0.0 of 3.8 GB");
    expect(fmtBytesOf(300, 900)).toBe("300 of 900 B");
  });
  it("formats speed, time left and time since", () => {
    expect(fmtSpeed(2.5 * MB)).toBe("2.5 MB/s");
    expect(fmtSpeed(800)).toBe("800 B/s");
    expect(fmtEta(12)).toBe("12 s left");
    expect(fmtEta(0.2)).toBe("1 s left");
    expect(fmtEta(9 * 60)).toBe("9 min left");
    expect(fmtEta(80 * 60)).toBe("1 h 20 min left");
    expect(fmtEta(120 * 60)).toBe("2 h left");
    expect(fmtAgo(2)).toBe("just now");
    expect(fmtAgo(45)).toBe("45 s ago");
    expect(fmtAgo(14 * 60 + 30)).toBe("14 min ago");
    expect(fmtAgo(3 * 3600)).toBe("3 h ago");
    expect(fmtAgo(86400)).toBe("1 day ago");
    expect(fmtAgo(3 * 86400)).toBe("3 days ago");
  });
});
