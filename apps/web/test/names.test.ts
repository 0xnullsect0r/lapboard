import { describe, expect, it } from "vitest";
import { isSafeId, kindOf, parseName } from "@/lib/names";

describe("TrackAddict names", () => {
  it("parses id, track and lap", () => {
    const p = parseName("Log-20261202-191636 Willamina Loop - 13.28.937.mp4");
    expect(p).toEqual({ id: "Log-20261202-191636", track: "Willamina Loop", lap: "13.28.937", startedAt: "2026-12-02T19:16:36" });
  });
  it("handles names without a lap", () => {
    expect(parseName("Log-20261202-191636 Some Road").track).toBe("Some Road");
  });
  it("sanitises unknown names into safe ids", () => {
    const p = parseName("../../etc/passwd");
    expect(isSafeId(p.id)).toBe(true);
    expect(p.id).not.toContain("/");
  });
  it("rejects unsafe ids and maps kinds", () => {
    expect(isSafeId("..")).toBe(false);
    expect(isSafeId("a/b")).toBe(false);
    expect(isSafeId("Log-20261202-191636")).toBe(true);
    expect(kindOf("x.CSV")).toBe("csv");
    expect(kindOf("x.mov")).toBe("video");
    expect(kindOf("x.exe")).toBeNull();
  });
});
