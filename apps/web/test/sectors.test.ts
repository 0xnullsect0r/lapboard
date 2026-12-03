import { describe, expect, it } from "vitest";
import { colorSession, fmtLap, median, sectorColor, type SectorRow } from "@/lib/sectors";

describe("sector colours", () => {
  it("purple beats every earlier time, green within margin of median, yellow slower", () => {
    expect(sectorColor(99, true, [100, 101, 110], 0.03)).toBe("purple");
    expect(sectorColor(103, true, [100, 101, 110], 0.03)).toBe("green");
    expect(sectorColor(105, true, [100, 101, 110], 0.03)).toBe("yellow");
  });
  it("grey without references or across a missed split", () => {
    expect(sectorColor(99, true, [], 0.03)).toBe("grey");
    expect(sectorColor(99, false, [100], 0.03)).toBe("grey");
  });
  it("only compares with earlier sessions and earlier laps of the same session", () => {
    const rows: SectorRow[] = [
      { session_id: "old", started_at: 1, lap: 1, sector: 1, time_s: 100, complete: 1 },
      { session_id: "new", started_at: 2, lap: 1, sector: 1, time_s: 102, complete: 1 },
      { session_id: "new", started_at: 2, lap: 2, sector: 1, time_s: 99, complete: 1 },
      { session_id: "later", started_at: 3, lap: 1, sector: 1, time_s: 50, complete: 1 },
    ];
    const c = colorSession("new", rows, 0.03);
    expect(c.get("1:1")).toBe("green");
    expect(c.get("2:1")).toBe("purple");
  });
  it("median and lap formatting", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(fmtLap(808.937)).toBe("13:28.937");
    expect(fmtLap(58.2)).toBe("58.200");
    expect(fmtLap(0.569)).toBe("0.569");
    expect(fmtLap(null)).toBe("—");
  });
});
