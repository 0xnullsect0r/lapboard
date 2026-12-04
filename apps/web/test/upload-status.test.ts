import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UploadsBody } from "@/lib/upload-progress";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/session", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireSession: async () => (auth.signedIn ? { sub: "me", mc: false, ep: 1 } : NextResponse.json({ error: "unauthorized" }, { status: 401 })),
    getSession: async () => null,
  };
});

const T0 = Date.UTC(2026, 11, 3, 18, 0, 0);
const NAME = "Log-20261203-100000 Test Track";
const get = async (q = "") => {
  const { GET } = await import("@/app/api/uploads/route");
  return GET(new Request(`http://x/api/uploads${q}`));
};
const body = async (q = "") => (await (await get(q)).json()) as UploadsBody;

describe("GET /api/uploads", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    auth.signedIn = true;
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    (await import("@/lib/db")).resetDb();
  });
  afterEach(() => vi.useRealTimers());

  /** Starts an upload and returns a function that PUTs `n` bytes of `kind` through the device chunk route. */
  async function phone(files: { name: string; size: number }[]) {
    const { createDevice } = await import("@/lib/tokens");
    const { startUpload } = await import("@/lib/ingest");
    const { PUT } = await import("@/app/api/device/uploads/[id]/[kind]/route");
    const { token } = createDevice("Phone");
    const s = startUpload({ name: NAME, files }, "device:Phone");
    const sent: Record<string, number> = {};
    const chunk = async (kind: string, n: number) => {
      const off = sent[kind] ?? 0;
      const r = await PUT(
        new Request(`http://x/api/device/uploads/${encodeURIComponent(s.session)}/${kind}?offset=${off}`, {
          method: "PUT",
          headers: { authorization: `Bearer ${token}` },
          body: new Uint8Array(n),
        }),
        { params: Promise.resolve({ id: encodeURIComponent(s.session), kind }) },
      );
      expect(r?.status).toBe(200);
      sent[kind] = off + n;
    };
    return { session: s.session, chunk };
  }

  it("needs a signed-in owner and a safe id", async () => {
    auth.signedIn = false;
    expect((await get()).status).toBe(401);
    auth.signedIn = true;
    expect((await get("?session=../etc")).status).toBe(400);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ now: Math.floor(T0 / 1000), autoRender: true, uploads: [] });
  });

  it("reports bytes, per-file rows, speed and time left from the chunks as they arrive", async () => {
    const { session, chunk } = await phone([
      { name: `${NAME}.mp4`, size: 4000 },
      { name: `${NAME}.csv`, size: 1000 },
    ]);

    let b = await body();
    expect(b.uploads).toHaveLength(1);
    expect(b.uploads[0]).toMatchObject({ id: session, title: "Test Track", size: 5000, received: 0, pct: 0, speed: null, eta: null, paused: false, done: false });
    expect(b.uploads[0].files.map((f) => f.kind)).toEqual(["csv", "video"]);

    await chunk("csv", 1000);
    vi.setSystemTime(T0 + 1000);
    await chunk("video", 1000);
    vi.setSystemTime(T0 + 3000);
    await chunk("video", 1000); // 1000 B in 2 s on the video
    vi.setSystemTime(T0 + 4000);

    b = await body(`?session=${encodeURIComponent(session)}`);
    const u = b.uploads[0];
    expect(u).toMatchObject({ received: 3000, size: 5000, pct: 60, done: false, paused: false });
    expect(u.speed).toBeCloseTo(500, 5);
    expect(u.eta).toBe(4); // 2000 B left at 500 B/s
    expect(u.lastAt).toBe(Math.floor((T0 + 3000) / 1000));
    expect(u.idle).toBe(1);
    const [csv, video] = u.files;
    expect(csv).toMatchObject({ kind: "csv", received: 1000, pct: 100, done: true, speed: null });
    expect(video).toMatchObject({ kind: "video", received: 2000, pct: 50, done: false, eta: 4 });

    // Another session is filtered out by ?session=, unknown ones give an empty list.
    expect((await body("?session=Log-19990101-000000")).uploads).toEqual([]);
  });

  it("goes paused after two minutes without data and keeps that across a restart", async () => {
    const { session, chunk } = await phone([{ name: `${NAME}.csv`, size: 1000 }]);
    await chunk("csv", 400);
    vi.setSystemTime(T0 + 119_000);
    expect((await body()).uploads[0].paused).toBe(false);
    vi.setSystemTime(T0 + 14 * 60_000);
    // A server restart: the speed samples are gone, the time of the last chunk is not.
    globalThis.__lapUploadRing = undefined;
    (await import("@/lib/db")).resetDb();
    const u = (await body()).uploads[0];
    expect(u).toMatchObject({ id: session, paused: true, idle: 14 * 60, speed: null, pct: 40 });
    expect(u.files[0].paused).toBe(true);
  });

  it("forgets a session once the upload completes, and restarts the count when a file is replaced", async () => {
    const { completeUpload, startUpload } = await import("@/lib/ingest");
    const { session, chunk } = await phone([{ name: `${NAME}.csv`, size: 1000 }]);
    await chunk("csv", 600);
    // The phone resumes with a different file: progress starts again from 0.
    startUpload({ name: NAME, files: [{ name: `${NAME}.csv`, size: 2000 }] }, "device:Phone");
    let u = (await body()).uploads[0];
    expect(u).toMatchObject({ received: 0, size: 2000, speed: null });

    const { setReceived } = await import("@/lib/ingest");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const { rawPath } = await import("@/lib/storage");
    mkdirSync(path.dirname(rawPath(session, "csv")), { recursive: true });
    writeFileSync(rawPath(session, "csv"), Buffer.alloc(2000));
    setReceived(session, "csv", 2000);
    u = (await body()).uploads[0];
    expect(u).toMatchObject({ done: true, pct: 100, paused: false });

    expect(completeUpload(session).ok).toBe(true);
    expect((await body()).uploads).toEqual([]);
  });
});
