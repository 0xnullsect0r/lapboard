import { readdirSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildOldDb, OLD_DEVICE_TOKEN, OLD_EMAIL, OLD_PASSWORD, OLD_SESSIONS, OLD_SHARE_TOKEN } from "./fixtures/old-db";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

let dir = "";
async function oldDb(o: { mustChange?: boolean; noAccount?: boolean } = {}) {
  dir = mkdtempSync(path.join(tmpdir(), "lapboard-mig-"));
  process.env.DATA_DIR = dir;
  process.env.JWT_SECRET = "x".repeat(40);
  (await import("@/lib/db")).resetDb();
  await buildOldDb(path.join(dir, "lapboard.db"), o);
}

describe("migration 7 (accounts) on a single-owner database", () => {
  beforeEach(() => oldDb());

  it("backs the file up first, then gives everything to user 1 (admin, verified, same password)", async () => {
    const { db, one, all, getSettings, MIGRATIONS } = await import("@/lib/db");
    expect((db().prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);

    // the backup: a consistent copy at the old version, with the old data
    const backups = readdirSync(path.join(dir, "backups"));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^pre-accounts-.*\.db$/);
    const b = new DatabaseSync(path.join(dir, "backups", backups[0]), { readOnly: true });
    expect((b.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(6);
    expect((b.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBe(4);
    b.close();

    // no dangling references anywhere, with foreign keys back on
    expect(all("PRAGMA foreign_key_check")).toEqual([]);
    expect(one<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1);

    const u = one<{ id: number; email: string; role: string; email_verified_at: number | null; epoch: number }>("SELECT * FROM users")!;
    expect(u).toMatchObject({ id: 1, email: OLD_EMAIL, role: "admin", epoch: 3 });
    expect(u.email_verified_at).not.toBeNull();
    const { checkPassword, passHash } = await import("@/lib/users");
    expect(await checkPassword(passHash(1), OLD_PASSWORD)).toBe(true);

    // ids unchanged, all user 1's
    expect(all("SELECT id, user_id, name FROM tracks ORDER BY id")).toEqual([
      { id: 1, user_id: 1, name: "Willamina Loop" },
      { id: 2, user_id: 1, name: "Pacific Raceways" },
      { id: 3, user_id: 1, name: "Ridge Motorsports Park" },
    ]);
    expect(one<{ definition: string; def_version: number }>("SELECT definition, def_version FROM tracks WHERE id = 1")!.def_version).toBe(2);
    expect(all("SELECT id, track_id FROM layouts ORDER BY id")).toEqual([
      { id: 5, track_id: 1 },
      { id: 6, track_id: 2 },
    ]);
    expect(all("SELECT id, client_id, user_id, layout_id FROM sessions ORDER BY id")).toEqual(
      OLD_SESSIONS.map((id, i) => ({ id, client_id: id, user_id: 1, layout_id: i < 2 ? 5 : i === 2 ? 6 : null })),
    );
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM laps")!.n).toBeGreaterThan(0);
    expect(all("SELECT DISTINCT user_id FROM cars")).toEqual([{ user_id: 1 }]);
    expect(all("SELECT DISTINCT user_id FROM devices")).toEqual([{ user_id: 1 }]);
    expect(all("SELECT DISTINCT user_id FROM pair_codes")).toEqual([{ user_id: 1 }]);
    expect(all("SELECT DISTINCT user_id FROM live_sessions")).toEqual([{ user_id: 1 }]);
    expect(one<{ track_id: number }>("SELECT track_id FROM track_routes")!.track_id).toBe(1);

    // settings and channel choices are now user 1's; the old tables stay for a rollback
    expect(getSettings(1)).toMatchObject({ units: "metric", timezone: "Europe/Berlin", defaultTrackId: 2, defaultCarId: 1, autoRender: false, sectorMargin: 0.05 });
    expect(getSettings(2).units).toBe("imperial");
    const { channelConfigs } = await import("@/lib/ingest");
    expect(channelConfigs(1)["Engine Speed (RPM)"]).toMatchObject({ widget: "rpm", redline: 6500 });
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM settings")!.n).toBe(6);
    expect(one("SELECT 1 AS x FROM app_user WHERE id = 1")).toBeTruthy();

    // the live share link moved into shares (hashed) and still opens the live session
    const { hashToken } = await import("@/lib/db");
    expect(one("SELECT user_id, kind, target FROM shares WHERE token_hash = ?", hashToken(OLD_SHARE_TOKEN))).toEqual({
      user_id: 1,
      kind: "live",
      target: "Log-20261120-090000",
    });
    const live = await import("@/lib/live");
    live.resetLive();
    expect(live.shareValid("Log-20261120-090000", OLD_SHARE_TOKEN, 1_796_000_600_000 + 3600_000)).toBe(true);
    expect(live.shareValid("Log-20261120-090000", "x" + OLD_SHARE_TOKEN.slice(1), 1_796_000_600_000 + 3600_000)).toBe(false);
  });

  it("keeps the owner's site working: the paired phone, the session page, the old pairing code", async () => {
    const { deviceFromRequest, redeemPairCode } = await import("@/lib/tokens");
    const d = deviceFromRequest(new Request("http://x", { headers: { authorization: `Bearer ${OLD_DEVICE_TOKEN}` } }));
    expect(d).toMatchObject({ id: 1, name: "Pixel 9", user_id: 1, verified: true });
    const { sessionPageData, deviceSessionView } = await import("@/lib/session-view");
    const p = sessionPageData(1, OLD_SESSIONS[0])!;
    expect(p.x.track).toBe("Willamina Loop");
    expect(p.laps.length).toBeGreaterThan(0);
    expect(deviceSessionView(1, OLD_SESSIONS[0])!.session.id).toBe(OLD_SESSIONS[0]);
    expect(sessionPageData(2, OLD_SESSIONS[0])).toBeNull();
    // the code's expiry is long past; it is still the owner's row
    expect(redeemPairCode("ABCD-2345")).toBeNull();
  });

  it("allows the same track name for different users, still not twice for one", async () => {
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO users (id, email, pass_hash, created_at) VALUES (2, 'b@x.test', 'x', ?)", now());
    const { createTrack, TrackError } = await import("@/lib/tracks");
    expect(createTrack(2, { name: "Willamina Loop" }).id).toBeGreaterThan(3);
    expect(() => createTrack(1, { name: "willamina loop" })).toThrow(TrackError);
  });

  it("the previous image's writes still work on the migrated file (rollback), and land on user 1", async () => {
    const { db, one, run } = await import("@/lib/db");
    db();
    // statements as release 0.13 runs them
    run("INSERT INTO tracks (name, created_at) VALUES ('Old Image Track', 1)");
    run("INSERT INTO channels (col, config) VALUES ('Boost', '{}') ON CONFLICT(col) DO UPDATE SET config = excluded.config");
    run("INSERT INTO settings(key, value) VALUES('units', '\"imperial\"') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    run("INSERT INTO sessions (id, title, status, source, created_at, updated_at) VALUES ('Log-20261201-000000', 't', 'uploading', 'web', 1, 1)");
    run("INSERT INTO devices (name, token_hash, created_at) VALUES ('p', 'h', 1)");
    run("INSERT INTO live_sessions (id, started_at, track_id, track_name, mode, last_seen) VALUES ('L', 1, NULL, '', 'circuit', 1)");
    expect(one("SELECT user_id FROM tracks WHERE name = 'Old Image Track'")).toEqual({ user_id: 1 });
    expect(one("SELECT user_id, client_id FROM sessions WHERE id = 'Log-20261201-000000'")).toEqual({ user_id: 1, client_id: null });
    // the new image's next start fills the client id in
    const { resetDb } = await import("@/lib/db");
    resetDb();
    expect(one("SELECT client_id FROM sessions WHERE id = 'Log-20261201-000000'")).toEqual({ client_id: "Log-20261201-000000" });
  });

  it("is idempotent: opening the migrated file again changes nothing and makes no second backup", async () => {
    const { db, resetDb, one } = await import("@/lib/db");
    db();
    resetDb();
    db();
    expect(readdirSync(path.join(dir, "backups"))).toHaveLength(1);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM users")!.n).toBe(1);
  });
});

describe("migration 7 edge cases", () => {
  it("a default credential that was never replaced isn't carried over: /setup claims user 1 and its data", async () => {
    await oldDb({ mustChange: true });
    const { needsSetup, setupFirstAdmin, checkPassword, passHash } = await import("@/lib/users");
    expect(needsSetup()).toBe(true);
    const u = (await setupFirstAdmin({ email: "Real@Example.com", password: "a-proper-passphrase" }))!;
    expect(u).toMatchObject({ id: 1, email: "real@example.com", role: "admin" });
    expect(needsSetup()).toBe(false);
    expect(await checkPassword(passHash(1), "a-proper-passphrase")).toBe(true);
    expect(await setupFirstAdmin({ email: "x@y.z", password: "another-passphrase" })).toBeNull();
    const { one } = await import("@/lib/db");
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = 1")!.n).toBe(4);
  });

  it("data with no account row at all still gets an owner (user 1, for /setup to claim)", async () => {
    await oldDb({ noAccount: true });
    const { all } = await import("@/lib/db");
    expect(all("PRAGMA foreign_key_check")).toEqual([]);
    expect(all("SELECT id, pass_hash, role FROM users")).toEqual([{ id: 1, pass_hash: "", role: "admin" }]);
    expect((await import("@/lib/users")).needsSetup()).toBe(true);
  });

  it("a fresh install has no users, no backup, and needs /setup", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "lapboard-mig-"));
    process.env.DATA_DIR = dir;
    const { resetDb, all } = await import("@/lib/db");
    resetDb();
    expect(all("SELECT * FROM users")).toEqual([]);
    expect(() => readdirSync(path.join(dir, "backups"))).toThrow();
    expect((await import("@/lib/users")).needsSetup()).toBe(true);
  });
});
