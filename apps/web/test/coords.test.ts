import { describe, expect, it } from "vitest";
import { parseCoords } from "@/lib/coords";

describe("coordinate search", () => {
  it.each([
    ["45.1093, -123.4320", 45.1093, -123.432],
    ["45.1093 -123.4320", 45.1093, -123.432],
    ["45.1093 N 123.4320 W", 45.1093, -123.432],
    ["45°06.558' N, 123°25.92' W", 45.1093, -123.432],
    [`45°06'33.48"N 123°25'55.2"W`, 45.1093, -123.432],
    ["-33.8688, 151.2093", -33.8688, 151.2093],
  ])("reads %s", (s, lat, lon) => {
    const r = parseCoords(s)!;
    expect(r.lat).toBeCloseTo(lat, 4);
    expect(r.lon).toBeCloseTo(lon, 4);
  });

  it.each(["", "Willamina", "95, 10", "45, 190", "45 N 10 N", "45°70' N 10 W", "1, 2, 3"])("refuses %j", (s) => {
    expect(parseCoords(s)).toBeNull();
  });
});
