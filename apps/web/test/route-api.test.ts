import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/session", () => import("./session-mock").then((m) => m.sessionModule()));
import { authState, signInAs } from "./session-mock";

const LAT0 = 45.1;
const LON0 = -123.4;
const KX = Math.cos((LAT0 * Math.PI) / 180);
const ll = (x: number, y: number): [number, number] => [LAT0 + y / 111320, LON0 + x / (111320 * KX)];
/** 400 m north, a 90° left of radius 30 m, 400 m west. */
function lShape(): [number, number][] {
  const pts: [number, number][] = [];
  for (let y = 0; y <= 400; y += 20) pts.push(ll(0, y));
  for (let k = 1; k <= 10; k++) {
    const a = (k / 10) * (Math.PI / 2);
    pts.push(ll(-30 + 30 * Math.cos(a), 400 + 30 * Math.sin(a)));
  }
  for (let x = -50; x >= -430; x -= 20) pts.push(ll(x, 430));
  return pts;
}

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api", { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });
const DEF = { mode: "circuit", finish: { lat: 45.1, lon: -123.4, radius: 20, heading: null }, splits: [] };

describe("proxy: route endpoints", () => {
  it("gates the cookie routes like other track routes and leaves the device ones to their Bearer check", async () => {
    process.env.JWT_SECRET = "x".repeat(40);
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string, method = "GET") => proxy(new NextRequest(`http://lapboard.test${url}`, { method }));
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    for (const [u, m] of [
      ["/api/tracks/1/route", "GET"],
      ["/api/tracks/1/route", "PUT"],
      ["/api/tracks/1/route", "DELETE"],
      ["/api/tracks/1/route/from-session", "POST"],
      ["/api/tracks/1/route/side-roads", "POST"],
    ]) {
      expect((await go(u, m)).status, `${m} ${u}`).toBe(401);
    }
    expect(passed(await go("/api/device/tracks/1/route"))).toBe(true);
    expect(passed(await go("/api/device/tracks/1/route", "PUT"))).toBe(true);
  });
});

describe("track route API", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
    await signInAs(1);
  });
  afterEach(() => vi.unstubAllGlobals());

  async function track(name = "Loop") {
    const { createTrack } = await import("@/lib/tracks");
    return createTrack(1, { name, definition: DEF as never }).id;
  }

  it("PUT resamples and finds corners, GET returns it, DELETE removes it; the timing version never moves", async () => {
    const api = await import("@/app/api/tracks/[id]/route/route");
    const { getTrackFull } = await import("@/lib/tracks");
    const id = await track();
    const v0 = getTrackFull(1, id)!.version;

    expect(await (await api.GET(req("GET"), ctx(id))).json()).toEqual({ route: null });
    expect((await api.GET(req("GET"), ctx(999))).status).toBe(404);

    const res = await api.PUT(req("PUT", { points: lShape(), source: "gpx" }), ctx(id));
    expect(res.status).toBe(200);
    const { route } = await res.json();
    expect(route.source).toBe("gpx");
    expect(route.lengthM).toBeGreaterThan(820);
    expect(route.lengthM).toBeLessThan(900);
    expect(route.points.length).toBeGreaterThanOrEqual(Math.ceil(route.lengthM / 10) + 1);
    expect(route.corners).toHaveLength(1);
    expect(route.corners[0]).toMatchObject({ n: 1, dir: "L", grade: 2 });
    expect(route.roadNames).toEqual([]);
    expect(route.sideRoads).toEqual([]);

    const got = await (await api.GET(req("GET"), ctx(id))).json();
    expect(got.route.updatedAt).toBe(route.updatedAt);
    expect(getTrackFull(1, id)!.version).toBe(v0);

    // a second save in the same second still moves updatedAt on
    const again = await (await api.PUT(req("PUT", { points: lShape(), source: "drawn" }), ctx(id))).json();
    expect(again.route.updatedAt).toBeGreaterThan(route.updatedAt);

    expect((await api.PUT(req("PUT", { points: [[1, 2]], source: "gpx" }), ctx(id))).status).toBe(400);
    expect((await api.PUT(req("PUT", { points: lShape(), source: "gpx" }), ctx(999))).status).toBe(404);
    const bad = await api.PUT(new Request("http://x/api", { method: "PUT", body: "{nope" }), ctx(id));
    expect(bad.status).toBe(400);

    expect((await api.DELETE(req("DELETE"), ctx(id))).status).toBe(200);
    expect(await (await api.GET(req("GET"), ctx(id))).json()).toEqual({ route: null });
    expect((await api.DELETE(req("DELETE"), ctx(999))).status).toBe(404);
  });

  it("device routes: Bearer only, same PUT, and routeUpdatedAt in the track list", async () => {
    const dev = await import("@/app/api/device/tracks/[id]/route/route");
    const list = await import("@/app/api/device/tracks/route");
    const { createDevice } = await import("@/lib/tokens");
    const id = await track();
    const other = await track("Other");
    const { token } = createDevice(1, "Phone");
    const auth = { authorization: `Bearer ${token}` };

    expect((await dev.GET(req("GET"), ctx(id))).status).toBe(401);
    expect((await dev.PUT(req("PUT", { points: lShape(), source: "osm" }, { authorization: "Bearer nope" }), ctx(id))).status).toBe(401);
    expect(await (await dev.GET(req("GET", undefined, auth), ctx(id))).json()).toEqual({ route: null });
    expect((await dev.GET(req("GET", undefined, auth), ctx(12345))).status).toBe(404);

    const put = await dev.PUT(req("PUT", { points: lShape(), roadNames: [[0, "Rock Creek Rd"]], source: "osm" }, auth), ctx(id));
    expect(put.status).toBe(200);
    const { route } = await put.json();
    expect(route.roadNames).toEqual([[0, "Rock Creek Rd"]]);
    expect((await (await dev.GET(req("GET", undefined, auth), ctx(id))).json()).route.lengthM).toBe(route.lengthM);

    const tracks = (await (await list.GET(req("GET", undefined, auth))).json()).tracks as { id: number; routeUpdatedAt: number | null }[];
    expect(tracks.find((t) => t.id === id)!.routeUpdatedAt).toBe(route.updatedAt);
    expect(tracks.find((t) => t.id === other)!.routeUpdatedAt).toBeNull();
  });

  it("from-session makes a smoothed route from one lap's line", async () => {
    const api = await import("@/app/api/tracks/[id]/route/from-session/route");
    const { run } = await import("@/lib/db");
    const id = await track();
    const pts = lShape();
    // densify to ~4 m and drive it at 1 sample per 4 m
    const lat: number[] = [];
    const lon: number[] = [];
    for (let i = 0; i + 1 < pts.length; i++)
      for (let k = 0; k < 5; k++) {
        lat.push(pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * k) / 5);
        lon.push(pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * k) / 5);
      }
    const t = lat.map((_, i) => i * 0.25);
    run("INSERT INTO sessions (id, title, track_id, unit, status, created_at, updated_at) VALUES (?, ?, ?, 'MPH', 'ready', 1, 1)", "Log-20261201-120000", "Test", id);
    run("INSERT INTO laps (session_id, num, time_s, start_t, end_t) VALUES (?, 1, ?, 0, ?)", "Log-20261201-120000", t[t.length - 1], t[t.length - 1]);
    run("INSERT INTO traces (session_id, data) VALUES (?, ?)", "Log-20261201-120000", JSON.stringify({ hz: 4, t, lat, lon, spd: t.map(() => 40) }));

    const res = await api.POST(req("POST", { sessionId: "Log-20261201-120000", lap: 1 }), ctx(id));
    expect(res.status).toBe(200);
    const { route } = await res.json();
    expect(route.source).toBe("lap");
    expect(route.corners).toHaveLength(1);
    expect(route.corners[0].dir).toBe("L");
    expect((await api.POST(req("POST", { sessionId: "Log-20261201-120000", lap: 7 }), ctx(id))).status).toBe(404);
    expect((await api.POST(req("POST", { sessionId: "../x", lap: 1 }), ctx(id))).status).toBe(404);
    expect((await api.POST(req("POST", { lap: 1 }), ctx(id))).status).toBe(400);
  });

  it("side roads: one Overpass request with a Lapboard User-Agent; a failure is a 502 and keeps the route", async () => {
    const api = await import("@/app/api/tracks/[id]/route/side-roads/route");
    const { putRoute, getRoute } = await import("@/lib/route-store");
    const id = await track();
    expect((await api.POST(req("POST"), ctx(id))).status).toBe(404);
    const before = putRoute(1, id, { points: lShape(), source: "gpx" });

    const geom = (p: [number, number][]) => p.map(([lat, lon]) => ({ lat, lon }));
    const answer = {
      elements: [
        { type: "way", id: 1, tags: { highway: "secondary", name: "Rock Creek Rd" }, geometry: geom([ll(0, -50), ll(0, 400), ll(-30, 430)]) },
        { type: "way", id: 2, tags: { highway: "tertiary", name: "Red Prairie Rd" }, geometry: geom([ll(-30, 430), ll(-500, 430)]) },
        { type: "way", id: 3, tags: { highway: "track", surface: "dirt" }, geometry: geom([ll(0, 200), ll(300, 200)]) },
      ],
    };
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const res = await api.POST(req("POST"), ctx(id));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect((calls[0].init.headers as Record<string, string>)["user-agent"]).toBe("Lapboard route tool");
    expect(String(calls[0].init.body)).toContain("around%3A400");
    const { route } = await res.json();
    expect(route.roadNames.map((r: [number, string]) => r[1])).toEqual(["Rock Creek Rd", "Red Prairie Rd"]);
    expect(route.sideRoads.length).toBeGreaterThan(0);
    expect(route.sideRoads.some((s: { paved: boolean }) => !s.paved)).toBe(true);
    expect(route.updatedAt).toBeGreaterThan(before.updatedAt);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 429 })));
    const fail = await api.POST(req("POST"), ctx(id));
    expect(fail.status).toBe(502);
    expect((await fail.json()).error).toMatch(/Overpass/);
    expect(getRoute(1, id)!.updatedAt).toBe(route.updatedAt);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }),
    );
    const slow = await api.POST(req("POST"), ctx(id));
    expect(slow.status).toBe(502);
    expect((await slow.json()).error).toMatch(/60 s/);
  });
});
