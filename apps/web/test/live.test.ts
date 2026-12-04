import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/session", () => import("./session-mock").then((m) => m.sessionModule()));
import { authState, signInAs } from "./session-mock";

const T0 = 1_796_330_100_000;
const pt = (i: number, t = T0 + i * 100): [number, number, number, number, number | null, number | null] => [t, 45.1 + i * 1e-5, -123.4, 20 + (i % 10), 90, 3];

function batch(seq: number, o: Record<string, unknown> = {}) {
  return {
    liveId: "Log-20261203-171500",
    seq,
    startedAt: T0,
    mode: "circuit",
    trackId: null,
    trackName: "Willamina Loop",
    points: [pt(seq * 2), pt(seq * 2 + 1)],
    state: { lap: 1, sector: 1, lapElapsedS: seq, bestLapS: null, events: [] },
    ended: false,
    ...o,
  };
}

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-live-"));
  (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  const live = await import("@/lib/live");
  live.resetLive();
  authState.user = null;
  return live;
}

const parse = async (b: unknown) => (await import("@/lib/live-shared")).LiveBatch.parse(b);

describe("live hub", () => {
  beforeEach(fresh);

  it("drops duplicate and old seqs, keeps fixes in time order", async () => {
    const live = await import("@/lib/live");
    expect(live.ingestBatch(1, await parse(batch(1)), T0)).toEqual({ ok: true, accepted: true });
    expect(live.ingestBatch(1, await parse(batch(1)), T0 + 500)).toEqual({ ok: true, accepted: false });
    expect(live.ingestBatch(1, await parse(batch(0)), T0 + 600)).toEqual({ ok: true, accepted: false });
    expect(live.ingestBatch(1, await parse(batch(2)), T0 + 1000)).toEqual({ ok: true, accepted: true });
    // a batch whose fixes overlap what we have only adds the newer ones
    expect(live.ingestBatch(1, await parse(batch(3, { points: [pt(4), pt(5), pt(6), pt(6)] })), T0 + 2000).ok).toBe(true);
    const s = live.liveSnapshot("Log-20261203-171500", T0 + 2000)!;
    expect(s.points.map((p) => p[0])).toEqual([2, 3, 4, 5, 6].map((i) => T0 + i * 100));
    expect(s.state?.lapElapsedS).toBe(3);
    expect(s.trackName).toBe("Willamina Loop");
  });

  it("is active until 15 s of silence or the last batch; lists active first, keeps ended ones 24 h", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)), T0);
    live.ingestBatch(1, await parse({ ...batch(1), liveId: "Log-20261203-090000", startedAt: T0 - 3600_000 }), T0);
    live.ingestBatch(1, await parse({ ...batch(2), liveId: "Log-20261203-090000", ended: true }), T0 + 1000);
    let l = live.listLive(1, T0 + 14_000);
    expect(l.map((x) => [x.liveId, x.active, x.ended])).toEqual([
      ["Log-20261203-171500", true, false],
      ["Log-20261203-090000", false, true],
    ]);
    expect(live.anyActive(1, T0 + 14_000)).toBe(true);
    l = live.listLive(1, T0 + 16_000);
    expect(l[0].active).toBe(false);
    expect(l[0].ended).toBe(false);
    // nothing after the last batch is taken
    expect(live.ingestBatch(1, await parse({ ...batch(3), liveId: "Log-20261203-090000" }), T0 + 2000)).toEqual({ ok: true, accepted: false });
    // after a restart, the table still lists both (no fixes)
    live.resetLive();
    l = live.listLive(1, T0 + 20_000);
    expect(l.length).toBe(2);
    expect(live.liveSnapshot("Log-20261203-090000", T0 + 20_000)?.ended).toBe(true);
    expect(live.liveSnapshot("Log-20261203-090000", T0 + 20_000)?.points).toEqual([]);
    // 24 h later they're gone from the list
    expect(live.listLive(1, T0 + 25 * 3600_000)).toEqual([]);
  });

  it("caps what it keeps: 20 000 fixes, two hours", async () => {
    const live = await import("@/lib/live");
    const { KEEP_POINTS } = await import("@/lib/live-shared");
    let seq = 0;
    let t = T0;
    for (let n = 0; n < KEEP_POINTS + 2000; n += 50) {
      const points = Array.from({ length: 50 }, (_, i) => pt(i, t + i * 10));
      t += 500;
      live.ingestBatch(1, await parse(batch(++seq, { points })), T0 + seq);
    }
    let s = live.liveSnapshot("Log-20261203-171500")!;
    expect(s.points.length).toBe(KEEP_POINTS);
    expect(s.points.at(-1)![0]).toBe(t - 500 + 490);
    // a fix three hours on pushes out everything older than two hours
    live.ingestBatch(1, await parse(batch(++seq, { points: [pt(0, t + 3 * 3600_000)] })), T0 + seq);
    s = live.liveSnapshot("Log-20261203-171500")!;
    expect(s.points.length).toBe(1);
  });

  it("validates batches: caps on fixes, events, ids and ranges", async () => {
    const { LiveBatch, MAX_BATCH_POINTS, MAX_BATCH_EVENTS } = await import("@/lib/live-shared");
    expect(LiveBatch.safeParse(batch(1, { points: Array.from({ length: MAX_BATCH_POINTS + 1 }, (_, i) => pt(i)) })).success).toBe(false);
    const ev = { type: "lap", lap: 1, timeS: 80 };
    expect(LiveBatch.safeParse(batch(1, { state: { events: Array(MAX_BATCH_EVENTS + 1).fill(ev) } })).success).toBe(false);
    expect(LiveBatch.safeParse(batch(1, { state: { events: [{ type: "boom" }] } })).success).toBe(false);
    expect(LiveBatch.safeParse(batch(1, { points: [[T0, 95, 0, 1, null, null]] })).success).toBe(false);
    expect(LiveBatch.safeParse(batch(1, { liveId: "x".repeat(121) })).success).toBe(false);
    expect(LiveBatch.safeParse(batch(-1)).success).toBe(false);
    const live = await import("@/lib/live");
    expect(live.ingestBatch(1, await parse(batch(1, { liveId: "../etc" })))).toMatchObject({ ok: false, status: 400 });
  });

  it("times events from the batch and keeps them", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, 
      await parse(batch(1, { state: { lap: 2, sector: 1, events: [{ type: "lap", lap: 1, timeS: 808.9, best: true }, { type: "sector", lap: 2, sector: 1, timeS: 141.2, colour: "pb" }] } })),
      T0,
    );
    const s = live.liveSnapshot("Log-20261203-171500")!;
    expect(s.events.map((e) => e.type)).toEqual(["lap", "sector"]);
    expect(s.events[0].t).toBe(pt(3)[0]);
  });

  it("keeps one copy of events the phone repeats across batches", async () => {
    const live = await import("@/lib/live");
    const lap = { type: "lap", lap: 1, timeS: 808.9, best: true };
    const s1 = { type: "sector", lap: 2, sector: 1, timeS: 141.2, colour: "pb" };
    const s2 = { type: "sector", lap: 2, sector: 2, timeS: 120.4, colour: "green" };
    live.ingestBatch(1, await parse(batch(1, { state: { lap: 2, sector: 2, events: [lap, s1] } })), T0);
    live.ingestBatch(1, await parse(batch(2, { state: { lap: 2, sector: 3, events: [lap, s1, s2] } })), T0 + 1000);
    const s = live.liveSnapshot("Log-20261203-171500")!;
    expect(s.events.map((e) => `${e.type}:${"sector" in e ? e.sector : ""}`)).toEqual(["lap:", "sector:1", "sector:2"]);
  });
});

describe("share links", () => {
  beforeEach(fresh);

  it("are 128-bit, only open their own session, and expire 24 h after it ends", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)), T0);
    live.ingestBatch(1, await parse({ ...batch(1), liveId: "Log-20261203-090000" }), T0);
    expect(live.createShare(1, "Log-19990101-000000")).toBeNull();
    const tok = live.createShare(1, "Log-20261203-171500")!;
    expect(tok).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(tok, "base64url").length).toBe(16);
    expect(live.createShare(1, "Log-20261203-171500")).toBe(tok); // same link until revoked
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 1000)).toBe(true);
    expect(live.shareValid("Log-20261203-090000", tok, T0 + 1000)).toBe(false);
    expect(live.shareValid("Log-20261203-171500", tok.slice(0, -1) + (tok.endsWith("A") ? "B" : "A"), T0 + 1000)).toBe(false);
    expect(live.shareValid("Log-20261203-171500", tok + "x", T0 + 1000)).toBe(false);
    expect(live.shareValid("Log-20261203-171500", null, T0 + 1000)).toBe(false);

    live.ingestBatch(1, await parse(batch(2, { ended: true })), T0 + 60_000);
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 60_000 + 23 * 3600_000)).toBe(true);
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 60_000 + 24 * 3600_000 + 1)).toBe(false);
    // survives a restart (from the table)
    live.resetLive();
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 60_000 + 3600_000)).toBe(true);

    expect(live.revokeShare(1, "Log-20261203-171500")).toBe(true);
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 60_000 + 3600_000)).toBe(false);
    expect(live.createShare(1, "Log-20261203-171500")).not.toBe(tok);
  });

  it("a session that went quiet without ending counts from its last batch", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)), T0);
    const tok = live.createShare(1, "Log-20261203-171500")!;
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 23 * 3600_000)).toBe(true);
    expect(live.shareValid("Log-20261203-171500", tok, T0 + 24 * 3600_000 + 1)).toBe(false);
  });

  it("POST/DELETE /api/live/:id/share need the owner's session", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)));
    const { POST, DELETE } = await import("@/app/api/live/[id]/share/route");
    const ctx = { params: Promise.resolve({ id: encodeURIComponent("Log-20261203-171500") }) };
    const req = (method: string) => new Request("http://lapboard.test/api/live/x/share", { method, headers: { "x-forwarded-proto": "https", host: "lapboard.test" } });
    expect((await POST(req("POST"), ctx)).status).toBe(401);
    await signInAs(1);
    // Links use PUBLIC_URL, never the Host header (lib/mail publicUrl).
    process.env.PUBLIC_URL = "https://lapboard.test";
    const r = await POST(req("POST"), ctx);
    expect(r.status).toBe(200);
    const { url } = await r.json();
    expect(url).toMatch(/^https:\/\/lapboard\.test\/live\/Log-20261203-171500\?share=[A-Za-z0-9_-]{22}$/);
    expect(live.shareValid("Log-20261203-171500", new URL(url).searchParams.get("share"))).toBe(true);
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(200);
    expect(live.currentShare(1, "Log-20261203-171500")).toBeNull();
    delete process.env.PUBLIC_URL;
    const none = { params: Promise.resolve({ id: "Log-19990101-000000" }) };
    expect((await POST(req("POST"), none)).status).toBe(404);
  });
});

describe("POST /api/device/live", () => {
  beforeEach(fresh);

  const post = (body: unknown, token?: string) =>
    new Request("http://x/api/device/live", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("needs a device token, validates and caps the batch, and feeds the hub", async () => {
    const { POST } = await import("@/app/api/device/live/route");
    const { createDevice } = await import("@/lib/tokens");
    const live = await import("@/lib/live");
    expect((await POST(post(batch(1)))).status).toBe(401);
    expect((await POST(post(batch(1), "lbd_nope"))).status).toBe(401);
    const { token } = createDevice(1, "Phone");
    expect((await POST(post("{not json", token))).status).toBe(400);
    expect((await POST(post({ ...batch(1), points: "x" }, token))).status).toBe(400);
    expect((await POST(post({ ...batch(1), liveId: "a/b" }, token))).status).toBe(400);
    expect((await POST(post("x".repeat(70 * 1024), token))).status).toBe(413);
    const ok = await POST(post(batch(1), token));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect((await POST(post(batch(1), token))).status).toBe(200); // duplicate: dropped quietly
    expect(live.liveSnapshot("Log-20261203-171500")?.points.length).toBe(2);
  });
});

/** Reads SSE frames from a stream until `until` matches one. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, buf: { s: string }, until: (frame: string) => boolean): Promise<string[]> {
  const dec = new TextDecoder();
  const frames: string[] = [];
  for (;;) {
    let i: number;
    while ((i = buf.s.indexOf("\n\n")) >= 0) {
      const f = buf.s.slice(0, i);
      buf.s = buf.s.slice(i + 2);
      frames.push(f);
      if (until(f)) return frames;
    }
    const { done, value } = await reader.read();
    if (done) return frames;
    buf.s += dec.decode(value, { stream: true });
  }
}
const data = (f: string) => JSON.parse(f.split("\n").find((l) => l.startsWith("data: "))!.slice(6));

describe("GET /api/live/:id/stream", () => {
  beforeEach(fresh);
  const ctx = { params: Promise.resolve({ id: encodeURIComponent("Log-20261203-171500") }) };

  it("refuses without the owner's session or this session's share token", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)));
    live.ingestBatch(1, await parse({ ...batch(1), liveId: "Log-20261203-090000" }));
    const other = live.createShare(1, "Log-20261203-090000")!;
    const { GET } = await import("@/app/api/live/[id]/stream/route");
    expect((await GET(new Request("http://x/api/live/x/stream"), ctx)).status).toBe(401);
    expect((await GET(new Request(`http://x/api/live/x/stream?share=${other}`), ctx)).status).toBe(401);
    expect((await GET(new Request("http://x/api/live/x/stream?share=AAAAAAAAAAAAAAAAAAAAAA"), ctx)).status).toBe(401);
  });

  it("streams a snapshot, then batches as they arrive, and lets go when the client leaves", async () => {
    const live = await import("@/lib/live");
    live.ingestBatch(1, await parse(batch(1)));
    const tok = live.createShare(1, "Log-20261203-171500")!;
    const { GET } = await import("@/app/api/live/[id]/stream/route");
    const ac = new AbortController();
    const res = await GET(new Request(`http://x/api/live/x/stream?share=${tok}`, { signal: ac.signal }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toContain("no-cache");
    const reader = res.body!.getReader();
    const buf = { s: "" };
    const first = await readUntil(reader, buf, (f) => f.startsWith("event: snapshot"));
    const snap = data(first.at(-1)!);
    expect(snap.points.length).toBe(2);
    expect(snap.sessionId).toBeNull();
    expect(live.listenerCount("Log-20261203-171500")).toBe(1);

    live.ingestBatch(1, await parse(batch(2, { state: { lap: 1, sector: 2, events: [{ type: "sector", lap: 1, sector: 1, timeS: 141.2, colour: "pb" }] } })));
    const next = await readUntil(reader, buf, (f) => f.startsWith("event: event"));
    expect(next.map((f) => f.split("\n")[0])).toEqual(["event: points", "event: state", "event: event"]);
    expect(data(next[0]).points.length).toBe(2);
    expect(data(next[2])).toMatchObject({ type: "sector", sector: 1, colour: "pb" });

    live.ingestBatch(1, await parse(batch(3, { ended: true })));
    const end = await readUntil(reader, buf, (f) => f.startsWith("event: ended"));
    expect(end.at(-1)).toMatch(/^event: ended/);

    ac.abort();
    expect(live.listenerCount("Log-20261203-171500")).toBe(0);
  });

  it("sends heartbeats, and cuts a share viewer off when the link is revoked", async () => {
    const live = await import("@/lib/live");
    const { liveStream } = await import("@/lib/live-stream");
    live.ingestBatch(1, await parse(batch(1)));
    const tok = live.createShare(1, "Log-20261203-171500")!;
    const owner = liveStream("Log-20261203-171500", { share: null, heartbeatMs: 20 })!;
    const viewer = liveStream("Log-20261203-171500", { share: tok, heartbeatMs: 20 })!;
    const o = owner.getReader();
    const v = viewer.getReader();
    const ob = { s: "" };
    const vb = { s: "" };
    expect((await readUntil(o, ob, (f) => f === ": hb")).at(-1)).toBe(": hb");
    await readUntil(v, vb, (f) => f === ": hb");
    expect(live.listenerCount("Log-20261203-171500")).toBe(2);

    live.revokeShare(1, "Log-20261203-171500");
    await readUntil(v, vb, () => false); // returns when the stream closes
    expect(live.listenerCount("Log-20261203-171500")).toBe(1);

    await o.cancel();
    expect(live.listenerCount("Log-20261203-171500")).toBe(0);
  });

  it("tells the owner (not a share viewer) when the upload of the same id arrives", async () => {
    const live = await import("@/lib/live");
    const { liveStream } = await import("@/lib/live-stream");
    live.ingestBatch(1, await parse(batch(1)));
    const owner = liveStream("Log-20261203-171500", { share: null })!.getReader();
    const ob = { s: "" };
    await readUntil(owner, ob, (f) => f.startsWith("event: snapshot"));
    live.liveUploaded("Log-20261203-171500");
    const f = await readUntil(owner, ob, (x) => x.startsWith("event: session"));
    expect(data(f.at(-1)!)).toEqual({ sessionId: "Log-20261203-171500" });
    await owner.cancel();
  });
});

describe("proxy: share links", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "x".repeat(40);
  });

  it("lets only the live page and its stream through with ?share=, and nothing else", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string, method = "GET") => proxy(new NextRequest(`http://lapboard.test${url}`, { method }));
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    expect(passed(await go("/live/Log-20261203-171500?share=abc"))).toBe(true);
    expect(passed(await go("/api/live/Log-20261203-171500/stream?share=abc"))).toBe(true);
    expect((await go("/live/Log-20261203-171500")).status).toBe(307);
    expect((await go("/api/live/Log-20261203-171500/stream")).status).toBe(401);
    expect((await go("/api/live?share=abc")).status).toBe(401);
    expect((await go("/live?share=abc")).status).toBe(307);
    expect((await go("/api/live/Log-20261203-171500/share?share=abc", "POST")).status).toBe(401);
    expect((await go("/live/Log-20261203-171500/x?share=abc")).status).toBe(307);
    expect((await go("/sessions?share=abc")).status).toBe(307);
    expect((await go("/api/live/Log-20261203-171500/stream?share=abc", "POST")).status).toBe(401);
  });
});
