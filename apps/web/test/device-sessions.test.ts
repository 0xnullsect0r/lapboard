import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const ctx = (id: string) => ({ params: Promise.resolve({ id: encodeURIComponent(id) }) });
const del = (token?: string) => new Request("http://x/api", { method: "DELETE", headers: token ? { authorization: `Bearer ${token}` } : {} });

describe("DELETE /api/device/sessions/:id", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  });

  it("needs a device token, 404s unknown ids, and removes the session with its files", async () => {
    const { DELETE } = await import("@/app/api/device/sessions/[id]/route");
    const { createDevice } = await import("@/lib/tokens");
    const { startUpload, setReceived, completeUpload } = await import("@/lib/ingest");
    const { rawPath, sessionDir } = await import("@/lib/storage");
    const { one } = await import("@/lib/db");

    const name = "Log-20261202-191636 Test Track";
    const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 3 }] }, "device:test");
    mkdirSync(path.dirname(rawPath(s.session, "csv")), { recursive: true });
    writeFileSync(rawPath(s.session, "csv"), "abc");
    setReceived(s.session, "csv", 3);
    expect(completeUpload(s.session).ok).toBe(true);

    expect((await DELETE(del(), ctx(s.session))).status).toBe(401);
    expect((await DELETE(del("nope"), ctx(s.session))).status).toBe(401);

    const { token } = createDevice(1, "Phone");
    expect((await DELETE(del(token), ctx("Log-19990101-000000"))).status).toBe(404);
    expect((await DELETE(del(token), ctx("../etc"))).status).toBe(404);
    expect(one("SELECT 1 AS x FROM sessions WHERE id = ?", s.session)).toBeTruthy();

    const res = await DELETE(del(token), ctx(s.session));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(one("SELECT 1 AS x FROM sessions WHERE id = ?", s.session)).toBeFalsy();
    expect(one("SELECT 1 AS x FROM files WHERE session_id = ?", s.session)).toBeFalsy();
    expect(one("SELECT 1 AS x FROM jobs WHERE session_id = ?", s.session)).toBeFalsy();
    expect(existsSync(sessionDir(s.session))).toBe(false);

    expect((await DELETE(del(token), ctx(s.session))).status).toBe(404);
  });
});
