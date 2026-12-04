import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { sub: string; mc: boolean; ep: number } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/session", async () => {
  const { NextResponse } = await import("next/server");
  return {
    getSession: async () => session.current,
    requireSession: async () => session.current ?? NextResponse.json({ error: "unauthorized" }, { status: 401 }),
  };
});

const ID = "Log-20261203-171500";
const T0 = 1_796_330_100_000;

/** A fake MP4 piece starting with box `type`, `n` bytes long. */
function box(type: string, n = 64, fill = 0): Uint8Array {
  const b = new Uint8Array(n).fill(fill);
  new DataView(b.buffer).setUint32(0, n);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  return b;
}

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-media-"));
  (await import("@/lib/db")).resetDb();
  const live = await import("@/lib/live");
  live.resetLive();
  const media = await import("@/lib/live-media");
  media.resetMedia();
  session.current = null;
  // a live session to watch (telemetry batch)
  const { LiveBatch } = await import("@/lib/live-shared");
  live.ingestBatch(
    LiveBatch.parse({ liveId: ID, seq: 1, startedAt: T0, mode: "circuit", trackId: null, trackName: "Willamina Loop", points: [], state: { events: [] }, ended: false }),
    T0,
  );
  return { live, media };
}

const initMeta = (epoch: number, quality = "720p30") => ({ kind: "init" as const, epoch, codecs: "avc1.64001f, mp4a.40.2", quality });
const fragMeta = (epoch: number, seq: number, durMs = 1000) => ({ kind: "frag" as const, epoch, seq, durMs });

describe("live media hub", () => {
  beforeEach(fresh);

  it("validates the POST query", async () => {
    const { parseMeta } = await import("@/lib/live-media");
    const q = (s: string) => parseMeta(new URLSearchParams(s));
    expect(q("kind=init&epoch=1&codecs=avc1.64001f,%20mp4a.40.2&quality=720p30")).toEqual(initMeta(1));
    expect(q("kind=init&epoch=1&codecs=mp4a.40.2&quality=audio")).toMatchObject({ codecs: "mp4a.40.2", quality: "audio" });
    expect(q("kind=frag&epoch=2&seq=5&dur=1001")).toEqual(fragMeta(2, 5, 1001));
    expect(q("kind=init&epoch=1&codecs=vp9&quality=720p30")).toBe("bad codecs");
    expect(q("kind=init&epoch=1&codecs=mp4a.40.2&quality=<script>")).toBe("bad quality");
    expect(q("kind=frag&epoch=-1&seq=1&dur=1")).toBe("bad epoch");
    expect(q("kind=frag&epoch=1&seq=x&dur=1")).toBe("bad seq");
    expect(q("kind=frag&epoch=1&seq=1&dur=99999")).toBe("bad dur");
    expect(q("kind=boom&epoch=1")).toBe("bad kind");
  });

  it("needs the init first, keeps fragments in order, and starts over on a new epoch", async () => {
    const { ingestMedia, mediaStart } = await import("@/lib/live-media");
    expect(ingestMedia(ID, fragMeta(1, 1), box("moof"))).toMatchObject({ ok: false, status: 409 });
    expect(ingestMedia(ID, initMeta(1), box("moof"))).toMatchObject({ ok: false, status: 400 });
    expect(ingestMedia(ID, initMeta(1), box("ftyp"))).toEqual({ ok: true, accepted: true });
    expect(ingestMedia(ID, fragMeta(1, 1), box("ftyp"))).toMatchObject({ ok: false, status: 400 });
    expect(ingestMedia(ID, fragMeta(1, 1), box("moof"))).toEqual({ ok: true, accepted: true });
    expect(ingestMedia(ID, fragMeta(1, 1), box("moof"))).toEqual({ ok: true, accepted: false }); // duplicate
    expect(ingestMedia(ID, fragMeta(1, 3), box("moof"))).toEqual({ ok: true, accepted: true }); // gaps are fine (phone dropped one)
    expect(ingestMedia(ID, fragMeta(1, 2), box("moof"))).toEqual({ ok: true, accepted: false }); // late
    expect(ingestMedia(ID, fragMeta(2, 1), box("moof"))).toMatchObject({ ok: false, status: 409 }); // its init didn't arrive
    // the phone re-sends the same init after a failed post: the ring stays
    expect(ingestMedia(ID, initMeta(1), box("ftyp"))).toEqual({ ok: true, accepted: false });
    expect(mediaStart(ID).frags.map((f) => f.seq)).toEqual([1, 3]);
    expect(ingestMedia(ID, initMeta(2, "480p30"), box("ftyp", 80))).toEqual({ ok: true, accepted: true });
    expect(mediaStart(ID)).toMatchObject({ init: { epoch: 2, quality: "480p30" }, frags: [] });
    expect(ingestMedia(ID, fragMeta(1, 9), box("moof"))).toEqual({ ok: true, accepted: false }); // old epoch
    expect(ingestMedia(ID, initMeta(1), box("ftyp"))).toEqual({ ok: true, accepted: false });
    expect(ingestMedia("../x", initMeta(1), box("ftyp"))).toMatchObject({ ok: false, status: 400 });
  });

  it("keeps a short ring: 8 fragments, 12 s, and gives a new viewer the newest 2", async () => {
    const { ingestMedia, mediaStart, RING_FRAGMENTS } = await import("@/lib/live-media");
    ingestMedia(ID, initMeta(1), box("ftyp"));
    for (let s = 1; s <= 20; s++) ingestMedia(ID, fragMeta(1, s), box("moof"));
    expect(mediaStart(ID).frags.map((f) => f.seq)).toEqual([19, 20]);
    const h = globalThis.__lapMedia!.entries.get(ID)!;
    expect(h.frags.length).toBe(RING_FRAGMENTS);
    for (let s = 21; s <= 23; s++) ingestMedia(ID, fragMeta(1, s, 5000), box("moof"));
    expect(h.frags.map((f) => f.seq)).toEqual([22, 23]); // 12 s cap
  });

  it("forgets idle entries after 2 minutes", async () => {
    const { ingestMedia, mediaStart } = await import("@/lib/live-media");
    ingestMedia(ID, initMeta(1), box("ftyp"), T0);
    ingestMedia("Log-20261203-090000", initMeta(1), box("ftyp"), T0 + 200_000); // sweeps on a new entry
    expect(mediaStart(ID).init).toBeNull();
  });
});

describe("POST /api/device/live/:id/media", () => {
  beforeEach(fresh);
  const ctx = { params: Promise.resolve({ id: ID }) };
  const post = (qs: string, body: Uint8Array, token?: string) =>
    new Request(`http://x/api/device/live/${ID}/media?${qs}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body as BodyInit,
    });

  it("needs a device token, validates, caps the body and feeds the hub", async () => {
    const { POST } = await import("@/app/api/device/live/[id]/media/route");
    const { createDevice } = await import("@/lib/tokens");
    const { mediaStart, MAX_MEDIA_BYTES } = await import("@/lib/live-media");
    const init = "kind=init&epoch=1&codecs=avc1.64001f&quality=1080p60";
    expect((await POST(post(init, box("ftyp")), ctx)).status).toBe(401);
    const { token } = createDevice("Phone");
    expect((await POST(post("kind=init&epoch=1", box("ftyp"), token), ctx)).status).toBe(400);
    expect((await POST(post("kind=frag&epoch=1&seq=1&dur=1000", box("moof"), token), ctx)).status).toBe(409);
    expect((await POST(post(init, box("ftyp", MAX_MEDIA_BYTES + 1), token), ctx)).status).toBe(413);
    const ok = await POST(post(init, box("ftyp"), token), ctx);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect((await POST(post("kind=frag&epoch=1&seq=1&dur=1000", box("moof", 2000, 7), token), ctx)).status).toBe(200);
    const st = mediaStart(ID);
    expect(st.init?.quality).toBe("1080p60");
    expect(st.frags[0].data.length).toBe(2000);
    expect(st.frags[0].data[100]).toBe(7);
  });
});

/** Reads frames until `until` matches one, or the stream ends. */
async function readFrames(reader: ReadableStreamDefaultReader<Uint8Array>, fr: import("@/lib/live-media-shared").FrameReader, until: (f: import("@/lib/live-media-shared").Frame) => boolean) {
  const out: import("@/lib/live-media-shared").Frame[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    for (const f of fr.push(value)) {
      out.push(f);
      if (until(f)) return out;
    }
  }
}

describe("GET /api/live/:id/media", () => {
  beforeEach(fresh);
  const ctx = { params: Promise.resolve({ id: ID }) };

  it("refuses without the owner's session or this session's share token; 404 for unknown sessions", async () => {
    const { GET } = await import("@/app/api/live/[id]/media/route");
    expect((await GET(new Request("http://x/m"), ctx)).status).toBe(401);
    expect((await GET(new Request("http://x/m?share=AAAAAAAAAAAAAAAAAAAAAA"), ctx)).status).toBe(401);
    session.current = { sub: "me", mc: false, ep: 1 };
    expect((await GET(new Request("http://x/m"), { params: Promise.resolve({ id: "Log-19990101-000000" }) })).status).toBe(404);
  });

  it("streams the init and newest fragments, then live ones, with headers that stop proxy buffering", async () => {
    const { live, media } = await fresh();
    const { FrameReader, FRAME } = await import("@/lib/live-media-shared");
    media.ingestMedia(ID, initMeta(1), box("ftyp", 100));
    for (let s = 1; s <= 4; s++) media.ingestMedia(ID, fragMeta(1, s), box("moof", 50 + s));
    const tok = live.createShare(ID)!;
    const { GET } = await import("@/app/api/live/[id]/media/route");
    const ac = new AbortController();
    const res = await GET(new Request(`http://x/m?share=${tok}`, { signal: ac.signal }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    const reader = res.body!.getReader();
    const fr = new FrameReader();
    const first = await readFrames(reader, fr, (f) => f.kind === FRAME.FRAG && f.meta.seq === 4);
    expect(first.map((f) => f.kind)).toEqual([FRAME.INIT, FRAME.FRAG, FRAME.FRAG]);
    expect(first[0].meta).toEqual({ epoch: 1, codecs: "avc1.64001f, mp4a.40.2", quality: "720p30" });
    expect(first[0].data.length).toBe(100);
    expect(first.slice(1).map((f) => (f.meta as { seq: number }).seq)).toEqual([3, 4]);
    expect(media.mediaListenerCount(ID)).toBe(1);

    media.ingestMedia(ID, fragMeta(1, 5), box("moof", 70));
    media.ingestMedia(ID, initMeta(2, "480p30"), box("ftyp", 90));
    const next = await readFrames(reader, fr, (f) => f.kind === FRAME.INIT);
    expect(next.map((f) => [f.kind, f.data.length])).toEqual([
      [FRAME.FRAG, 70],
      [FRAME.INIT, 90],
    ]);
    ac.abort();
    expect(media.mediaListenerCount(ID)).toBe(0);
  });

  it("sends heartbeats and cuts a share viewer off when the link is revoked", async () => {
    const { live, media } = await fresh();
    const { FrameReader, FRAME } = await import("@/lib/live-media-shared");
    const { liveMediaStream } = await import("@/lib/live-media-stream");
    const tok = live.createShare(ID)!;
    const owner = liveMediaStream(ID, { share: null, heartbeatMs: 20 }).getReader();
    const viewer = liveMediaStream(ID, { share: tok, heartbeatMs: 20 }).getReader();
    const ofr = new FrameReader();
    const vfr = new FrameReader();
    // nothing posted yet: an immediate heartbeat, then periodic ones
    await readFrames(owner, ofr, (f) => f.kind === FRAME.HEARTBEAT);
    expect((await readFrames(owner, ofr, (f) => f.kind === FRAME.HEARTBEAT)).at(-1)?.kind).toBe(FRAME.HEARTBEAT);
    await readFrames(viewer, vfr, (f) => f.kind === FRAME.HEARTBEAT);
    expect(media.mediaListenerCount(ID)).toBe(2);
    live.revokeShare(ID);
    await readFrames(viewer, vfr, () => false); // returns when the stream closes
    expect(media.mediaListenerCount(ID)).toBe(1);
    await owner.cancel();
    expect(media.mediaListenerCount(ID)).toBe(0);
  });
});

describe("frame reader", () => {
  it("reassembles frames split across any chunk boundaries", async () => {
    const { encodeFrame, FrameReader, FRAME } = await import("@/lib/live-media-shared");
    const a = encodeFrame(FRAME.INIT, { epoch: 1, codecs: "mp4a.40.2", quality: "audio" }, box("ftyp", 33));
    const b = encodeFrame(FRAME.FRAG, { epoch: 1, seq: 1, durMs: 1000 }, box("moof", 1000, 3));
    const all = new Uint8Array([...a, ...b]);
    for (const step of [1, 7, 100, all.length]) {
      const fr = new FrameReader();
      const got = [];
      for (let i = 0; i < all.length; i += step) got.push(...fr.push(all.subarray(i, i + step)));
      expect(got.map((f) => [f.kind, f.data.length])).toEqual([
        [FRAME.INIT, 33],
        [FRAME.FRAG, 1000],
      ]);
      expect(got[1].data[500]).toBe(3);
    }
  });
});

describe("proxy: live video share path", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "x".repeat(40);
  });
  it("lets GET /api/live/:id/media?share= through to the route's own check, nothing more", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string, method = "GET") => proxy(new NextRequest(`http://lapboard.test${url}`, { method }));
    expect((await go(`/api/live/${ID}/media?share=abc`)).headers.get("x-middleware-next")).toBe("1");
    expect((await go(`/api/live/${ID}/media`)).status).toBe(401);
    expect((await go(`/api/live/${ID}/media?share=abc`, "POST")).status).toBe(401);
    expect((await go(`/api/live/${ID}/media/x?share=abc`)).status).toBe(401);
    // the phone's route is under the device prefix (Bearer token checked in the handler)
    expect((await go(`/api/device/live/${ID}/media?kind=init`, "POST")).headers.get("x-middleware-next")).toBe("1");
  });
});
