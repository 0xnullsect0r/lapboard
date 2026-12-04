import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
// Route handlers: act as the signed-in owner.
vi.mock("@/lib/session", () => import("./session-mock").then((m) => m.sessionModule()));
import { authState, signInAs } from "./session-mock";

const FIN = { lat: 45.1093, lon: -123.432089, radius: 20, heading: 92 };
const DEF = { mode: "circuit", finish: FIN, splits: [{ lat: 45.146349, lon: -123.464804 }] };

const json = (body: unknown, method = "POST", headers: Record<string, string> = {}) =>
  new Request("http://x/api", { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const ctx = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });

function analysis(track: string, key: string, trace: Record<string, unknown> = { hz: 1, t: [0], lat: [10], lon: [10], spd: [0] }) {
  return {
    track,
    started_at: 1796267797,
    duration_s: 100,
    distance_m: 1000,
    vmax: 80,
    unit: "MPH" as const,
    layout: { key, finish: [45, -123] as [number, number], splits: [] },
    laps: [{ num: 1, start_t: 5, end_t: 95, time_s: 90, vmax: 80 }],
    sectors: [],
    extra: [],
    trace,
    meta: {},
  };
}

async function session(name: string, opts: { video?: boolean; trackId?: number } = {}) {
  const { startUpload, completeUpload, setReceived } = await import("@/lib/ingest");
  const { rawPath } = await import("@/lib/storage");
  const files = [{ name: `${name}.csv`, size: 3 }, ...(opts.video ? [{ name: `${name}.mp4`, size: 4 }] : [])];
  const s = startUpload(1, { name, files, trackId: opts.trackId }, "web");
  for (const [kind, data] of [["csv", "abc"], ...(opts.video ? [["video", "vide"]] : [])] as const) {
    mkdirSync(path.dirname(rawPath(s.session, kind)), { recursive: true });
    writeFileSync(rawPath(s.session, kind), data);
    setReceived(s.session, kind, data.length);
  }
  completeUpload(s.session);
  return s.session;
}

describe("tracks", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    process.env.WORKER_TOKEN = "w".repeat(40);
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
    await signInAs(1);
  });

  it("creates, renames, defines, clears and deletes through the API", async () => {
    const list = await import("@/app/api/tracks/route");
    const one = await import("@/app/api/tracks/[id]/route");
    const r = await list.POST(json({ name: "Willamina Loop", definition: DEF }));
    expect(r.status).toBe(200);
    const { id, version } = await r.json();
    expect(version).toBe(1);
    expect((await list.POST(json({ name: "willamina loop" }))).status).toBe(409);
    expect((await list.POST(json({ name: "Bad", definition: { mode: "circuit", finish: { ...FIN, radius: 300 } } }))).status).toBe(400);

    let p = await one.PATCH(json({ definition: { ...DEF, splits: [] } }, "PATCH"), ctx(id));
    expect(await p.json()).toEqual({ ok: true, version: 2 });
    const got = await (await one.GET(new Request("http://x"), ctx(id))).json();
    expect(got.definition.version).toBe(2);
    expect(got.definition.finish.heading).toBe(92);
    expect(got.definition.updatedAt).toBeGreaterThan(0);

    p = await one.PATCH(json({ definition: null, name: "Loop", notes: "n" }, "PATCH"), ctx(id));
    expect((await p.json()).version).toBe(3);
    const cleared = await (await one.GET(new Request("http://x"), ctx(id))).json();
    expect(cleared).toMatchObject({ name: "Loop", notes: "n", definition: null, version: 3 });
    const seg = await one.PATCH(json({ definition: { mode: "segment", finish: FIN } }, "PATCH"), ctx(id));
    expect(seg.status).toBe(400);
    expect((await seg.json()).error).toMatch(/start point/);

    await session("Log-20261202-191636 Loop - 13.28.937", { trackId: id });
    const del = await one.DELETE(new Request("http://x", { method: "DELETE" }), ctx(id));
    expect(del.status).toBe(409);
    expect((await del.json()).error).toBe("Move or delete its 1 session first.");
    const other = (await (await list.POST(json({ name: "Empty" }))).json()).id;
    expect((await one.DELETE(new Request("http://x", { method: "DELETE" }), ctx(other))).status).toBe(200);
  });

  it("re-time queues analysis for every session, and renders only where the original video is kept", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { all } = await import("@/lib/db");
    const { claim, finish } = await import("@/lib/jobs");
    const retime = await import("@/app/api/tracks/[id]/retime/route");
    const { id } = createTrack(1, { name: "T", definition: null });
    const a = await session("Log-20261201-195733 T - 14.07.287", { trackId: id, video: true });
    const b = await session("Log-20261202-191636 T - 13.28.937", { trackId: id });
    // one analysis already running with the old points: the re-time must queue another
    const running = claim("w", ["analyze"])!;
    expect(running.session_id).toBe(a);
    const r = await retime.POST(json({ render: true }), ctx(id));
    expect(await r.json()).toEqual({ queued: 2, renders: 1 });
    const q = all<{ session_id: string; opts: string }>("SELECT session_id, opts FROM jobs WHERE kind = 'analyze' AND status = 'queued' ORDER BY session_id");
    expect(q.map((j) => [j.session_id, JSON.parse(j.opts).render])).toEqual([
      [a, true],
      [b, false],
    ]);
    finish(running.id, "done");
  });

  it("storeAnalysis keeps a chosen track and honours the job's render option", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { storeAnalysis } = await import("@/lib/ingest");
    const { one, all } = await import("@/lib/db");
    const { id: chosen } = createTrack(1, { name: "Chosen", definition: null });
    const sid = await session("Log-20261202-191636 Willamina Loop - 13.28.937", { trackId: chosen, video: true });
    const r = storeAnalysis(sid, analysis("Willamina Loop", "k1"), { render: false });
    expect(r.render).toBe("none");
    expect(one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", sid)!.track_id).toBe(chosen);
    expect(one("SELECT 1 FROM tracks WHERE name = 'Willamina Loop'")).toBeUndefined();
    expect(all("SELECT 1 FROM jobs WHERE kind = 'render'")).toHaveLength(0);
    expect(storeAnalysis(sid, analysis("Willamina Loop", "k1"), { render: true }).render).toBe("queued");
  });

  it("stores the layout of a definition with its points", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { storeAnalysis } = await import("@/lib/ingest");
    const { definitionKey, DefinitionInput } = await import("@/lib/trackdef");
    const { one } = await import("@/lib/db");
    const def = DefinitionInput.parse(DEF);
    const { id } = createTrack(1, { name: "Defined", definition: def });
    const sid = await session("Log-20261202-191636 Defined - 13.28.937");
    storeAnalysis(sid, analysis("Defined", definitionKey(def)));
    const lay = one<{ track_id: number; finish: string; splits: string; definition: string; label: string }>("SELECT * FROM layouts");
    expect(lay!.track_id).toBe(id);
    expect(JSON.parse(lay!.finish)).toEqual([FIN.lat, FIN.lon]);
    expect(JSON.parse(lay!.splits)).toEqual([[45.146349, -123.464804]]);
    expect(JSON.parse(lay!.definition).finish.radius).toBe(20);
    expect(lay!.label).toBe("Lapboard v1");
  });

  it("a worker claim carries the track and its definition, for analysis and render", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { storeAnalysis } = await import("@/lib/ingest");
    const { DefinitionInput } = await import("@/lib/trackdef");
    const claimRoute = await import("@/app/api/worker/claim/route");
    const { finish } = await import("@/lib/jobs");
    createTrack(1, { name: "Willamina Loop", definition: DefinitionInput.parse(DEF) });
    // new upload with no trackId: matched by TrackAddict's name
    const sid = await session("Log-20261202-191636 Willamina Loop - 13.28.937", { video: true });
    const auth = { authorization: `Bearer ${"w".repeat(40)}` };
    const c = await (await claimRoute.POST(json({ worker: "w", kinds: ["analyze", "render"] }, "POST", auth))).json();
    expect(c.job.kind).toBe("analyze");
    expect(c.track.name).toBe("Willamina Loop");
    expect(c.track.definition).toMatchObject({ mode: "circuit", version: 1, finish: FIN });
    storeAnalysis(sid, analysis("Willamina Loop", "def:x"));
    finish(c.job.id, "done");
    const r = await (await claimRoute.POST(json({ worker: "w", kinds: ["render"] }, "POST", auth))).json();
    expect(r.job.kind).toBe("render");
    expect(r.track.definition.finish).toEqual(FIN);
    expect(r.render.track).toBe("Willamina Loop");

    // a session with no matching track gets track: null
    await session("Log-20261203-100000 Nowhere - 1.00.000");
    const n = await (await claimRoute.POST(json({ worker: "w", kinds: ["analyze"] }, "POST", auth))).json();
    expect(n.track).toBeNull();
  });

  it("matches a defined track by position once, then keeps it", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { storeAnalysis } = await import("@/lib/ingest");
    const { DefinitionInput, definitionKey } = await import("@/lib/trackdef");
    const { all, one } = await import("@/lib/db");
    const def = DefinitionInput.parse(DEF);
    const { id } = createTrack(1, { name: "Willamina Loop", definition: def });
    const sid = await session("Log-20261204-090000 Somewhere Else - 13.00.000");
    // passes ~100 m north of the finish
    const near = { hz: 1, t: [0, 1, 2], lat: [45.2, FIN.lat + 0.0009, 45.0], lon: [FIN.lon, FIN.lon, FIN.lon], spd: [0, 50, 0] };
    const r1 = storeAnalysis(sid, analysis("Somewhere Else", "-|"), {});
    // first: no defined track nearby (default trace far away) → new track from the name
    expect(r1.requeued).toBeUndefined();
    expect(one<{ name: string }>("SELECT t.name FROM sessions s JOIN tracks t ON t.id = s.track_id WHERE s.id = ?", sid)!.name).toBe("Somewhere Else");

    const sid2 = await session("Log-20261205-090000 Mystery Road - 12.00.000");
    const r2 = storeAnalysis(sid2, analysis("Mystery Road", "-|", near), {});
    expect(r2.requeued).toBe(true);
    expect(one<{ track_id: number; status: string }>("SELECT track_id, status FROM sessions WHERE id = ?", sid2)).toEqual({ track_id: id, status: "analyzing" });
    const again = all<{ opts: string }>("SELECT opts FROM jobs WHERE session_id = ? AND kind = 'analyze' AND status = 'queued'", sid2);
    expect(again.length).toBe(1);
    expect(JSON.parse(again[0].opts).matched).toBe(true);
    expect(one("SELECT 1 FROM tracks WHERE name = 'Mystery Road'")).toBeUndefined();
    // the second analysis (timed with the definition) settles it, no loop
    const r3 = storeAnalysis(sid2, analysis("Willamina Loop", definitionKey(def), near), { matched: true });
    expect(r3.requeued).toBeUndefined();
    expect(one<{ status: string }>("SELECT status FROM sessions WHERE id = ?", sid2)!.status).toBe("ready");
  });

  it("the owner can move a session to another track or to none, which re-times it", async () => {
    const { createTrack } = await import("@/lib/tracks");
    const { storeAnalysis } = await import("@/lib/ingest");
    const { one, run } = await import("@/lib/db");
    const route = await import("@/app/api/sessions/[id]/route");
    const sid = await session("Log-20261202-191636 Willamina Loop - 13.28.937");
    storeAnalysis(sid, analysis("Willamina Loop", "k"));
    run("UPDATE jobs SET status = 'done'");
    const { id: other } = createTrack(1, { name: "Other" });
    expect((await route.PATCH(json({ track_id: other }, "PATCH"), ctx(sid))).status).toBe(200);
    expect(one<{ track_id: number; status: string }>("SELECT track_id, status FROM sessions")).toEqual({ track_id: other, status: "analyzing" });
    expect(one("SELECT 1 FROM jobs WHERE status = 'queued' AND kind = 'analyze'")).toBeTruthy();
    expect((await route.PATCH(json({ track_id: 999 }, "PATCH"), ctx(sid))).status).toBe(400);
    await route.PATCH(json({ track_id: null }, "PATCH"), ctx(sid));
    storeAnalysis(sid, analysis("Willamina Loop", "k"));
    expect(one<{ track_id: number | null; layout_id: number | null }>("SELECT track_id, layout_id FROM sessions")).toEqual({ track_id: null, layout_id: null });
  });

  it("device routes list, create and sync definitions with a version check", async () => {
    const { createDevice } = await import("@/lib/tokens");
    const list = await import("@/app/api/device/tracks/route");
    const put = await import("@/app/api/device/tracks/[id]/route");
    const sessions = await import("@/app/api/device/sessions/route");
    const { token } = createDevice(1, "Pixel");
    const auth = { authorization: `Bearer ${token}` };
    expect((await list.GET(new Request("http://x"))).status).toBe(401);
    const c = await (await list.POST(json({ name: "Phone Track", definition: DEF }, "POST", auth))).json();
    expect(c).toMatchObject({ version: 1 });
    const g = await (await list.GET(new Request("http://x", { headers: auth }))).json();
    expect(g.tracks).toEqual([expect.objectContaining({ id: c.id, name: "Phone Track", version: 1, isDefault: true })]);
    expect(g.tracks[0].definition.finish).toEqual(FIN);
    const ok = await put.PUT(json({ definition: DEF, baseVersion: 1 }, "PUT", auth), ctx(c.id));
    expect(await ok.json()).toEqual({ id: c.id, version: 2 });
    const stale = await put.PUT(json({ definition: DEF, baseVersion: 1 }, "PUT", auth), ctx(c.id));
    expect(stale.status).toBe(409);
    expect((await stale.json()).track.version).toBe(2);
    await session("Log-20261202-191636 Phone Track - 13.28.937", { trackId: c.id });
    const s = await (await sessions.GET(new Request("http://x", { headers: auth }))).json();
    expect(s.sessions[0]).toMatchObject({ track_id: c.id, laps_done: 0, best_lap_s: null });
    // delete: refused while it has sessions, fine for an unused track, 401 without a token
    const del = (id: number, h: Record<string, string> = auth) => put.DELETE(new Request("http://x", { method: "DELETE", headers: h }), ctx(id));
    expect((await del(c.id)).status).toBe(409);
    const spare = await (await list.POST(json({ name: "Spare", definition: DEF }, "POST", auth))).json();
    expect((await del(spare.id, {})).status).toBe(401);
    expect(await (await del(spare.id)).json()).toEqual({ ok: true });
    expect((await del(spare.id)).status).toBe(404);
  });

  it("reads TrackAddict's points from a CSV header for the editor", async () => {
    const { createTrack, suggestPoints } = await import("@/lib/tracks");
    const { rawPath } = await import("@/lib/storage");
    const { id } = createTrack(1, { name: "W" });
    const sid = await session("Log-20261202-191636 W - 13.28.937", { trackId: id });
    writeFileSync(
      rawPath(sid, "csv"),
      "# RaceRender Data: TrackAddict 5.0.5\n# End Point: 45.109300, -123.432089  @ -1.00 deg\n# Split Point 2: 45.144604, -123.492302  @ 92.00 deg\n# Split Point 1: 45.146349, -123.464804  @ -1.00 deg\n\"Time\"\n0\n",
    );
    expect(suggestPoints(1, id)).toEqual({
      sessionId: sid,
      finish: { lat: 45.1093, lon: -123.432089, radius: 20, heading: null },
      splits: [
        { lat: 45.146349, lon: -123.464804, radius: 20, heading: null },
        { lat: 45.144604, lon: -123.492302, radius: 20, heading: 92 },
      ],
    });
  });
});
