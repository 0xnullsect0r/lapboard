/**
 * A database as the single-owner release (schema 6) left it, shaped like the
 * live one: the owner's account, settings, three tracks (one with Lapboard
 * timing points and a route), a car, sessions with laps/sectors/traces/files/
 * jobs, a paired phone, an open pairing code, an OBD channel choice and a live
 * session with a share link. Built with the release's own migrations 1–6.
 */
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { hash } from "@node-rs/argon2";
import { MIGRATIONS } from "@/lib/db";
import { loopAnalysis } from "./loop";

export const OLD_EMAIL = "owner@example.com";
export const OLD_PASSWORD = "the-owners-old-password";
export const OLD_DEVICE_TOKEN = "lbd_" + "A".repeat(43);
export const OLD_SHARE_TOKEN = "Bq3xY7lM0pQ2rS4tU6vW8x";
export const OLD_SESSIONS = ["Log-20261101-100000", "Log-20261102-100000", "Log-20261115-120000", "Log-20261120-090000"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function buildOldDb(file: string, o: { mustChange?: boolean; noAccount?: boolean } = {}) {
  const d = new DatabaseSync(file);
  d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  for (let v = 0; v < 6; v++) {
    d.exec("BEGIN");
    d.exec(MIGRATIONS[v] as string);
    d.exec(`PRAGMA user_version = ${v + 1}`);
    d.exec("COMMIT");
  }
  const t = 1_796_000_000;
  if (!o.noAccount) {
    d.prepare("INSERT INTO app_user (id, email, pass_hash, must_change, epoch, updated_at) VALUES (1, ?, ?, ?, 3, ?)").run(
      OLD_EMAIL,
      await hash(OLD_PASSWORD),
      o.mustChange ? 1 : 0,
      t,
    );
  }
  const set = d.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries({ units: "metric", timezone: "Europe/Berlin", defaultTrackId: 2, defaultCarId: 1, autoRender: false, sectorMargin: 0.05 })) set.run(k, JSON.stringify(v));

  const def = {
    mode: "circuit",
    finish: { lat: 45.1, lon: -123.4, radius: 20, heading: null },
    splits: [{ lat: 45.101, lon: -123.4, radius: 20, heading: null }],
    version: 2,
    updatedAt: t,
  };
  d.prepare("INSERT INTO tracks (id, name, notes, created_at, definition, def_version) VALUES (1, 'Willamina Loop', 'gravel', ?, ?, 2)").run(t, JSON.stringify(def));
  d.prepare("INSERT INTO tracks (id, name, notes, created_at) VALUES (2, 'Pacific Raceways', '', ?)").run(t);
  d.prepare("INSERT INTO tracks (id, name, notes, created_at) VALUES (3, 'Ridge Motorsports Park', '', ?)").run(t);
  d.prepare("INSERT INTO layouts (id, track_id, key, label, finish, splits, created_at) VALUES (5, 1, 'ta:45.1,-123.4', 'Main', '[45.1,-123.4]', '[[45.101,-123.4]]', ?)").run(t);
  d.prepare("INSERT INTO layouts (id, track_id, key, label, finish, splits, created_at) VALUES (6, 2, 'ta:47.25,-122.14', 'Main', '[47.25,-122.14]', '[]', ?)").run(t);
  d.prepare("INSERT INTO cars (id, name, notes, created_at) VALUES (1, 'WRX', '', ?)").run(t);
  d.prepare("INSERT INTO track_routes (track_id, route, updated_at) VALUES (1, ?, ?)").run(JSON.stringify({ points: [[45.1, -123.4], [45.101, -123.4]], source: "drawn", updatedAt: t, lengthM: 111, corners: [], roadNames: [], sideRoads: [] }), t);

  const a = loopAnalysis({ pace: [60, 58, 59], track: "Willamina Loop", startedAt: t });
  OLD_SESSIONS.forEach((id, i) => {
    const track = i < 2 ? 1 : i === 2 ? 2 : null;
    const layout = i < 2 ? 5 : i === 2 ? 6 : null;
    d.prepare(
      `INSERT INTO sessions (id, title, track_id, layout_id, car_id, started_at, duration_s, distance_m, vmax, unit, best_lap_s, laps_done, status, video_status, extra, meta, source, created_at, updated_at, mode)
       VALUES (?, ?, ?, ?, 1, ?, 600, 5000, 80, 'MPH', 58, 3, 'ready', ?, ?, '{}', 'phone', ?, ?, 'circuit')`,
    ).run(id, `Drive ${i}`, track, layout, t + i * 86400, i === 0 ? "ready" : "none", i === 1 ? '[{"col":"Engine Speed (RPM)","min":800,"max":6900}]' : "[]", t + i, t + i);
    if (layout) {
      for (const l of a.laps) d.prepare("INSERT INTO laps (session_id, num, time_s, start_t, end_t, vmax) VALUES (?, ?, ?, ?, ?, ?)").run(id, l.num, l.time_s, l.start_t, l.end_t, l.vmax);
      for (const x of a.sectors) {
        d.prepare("INSERT INTO sectors (session_id, lap, sector, time_s, start_t, end_t, complete) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, x.lap, x.sector, x.time_s, x.start_t, x.end_t, x.complete ? 1 : 0);
      }
      d.prepare("INSERT INTO traces (session_id, data) VALUES (?, ?)").run(id, JSON.stringify(a.trace));
    }
    d.prepare("INSERT INTO files (session_id, kind, name, size, received, created_at, updated_at) VALUES (?, 'csv', ?, 3, 3, ?, ?)").run(id, `${id} Willamina Loop.csv`, t, t);
    if (i === 0) d.prepare("INSERT INTO files (session_id, kind, name, size, received, created_at) VALUES (?, 'render', 'overlay.mp4', 10, 10, ?)").run(id, t);
    d.prepare("INSERT INTO jobs (kind, session_id, status, created_at, updated_at) VALUES ('analyze', ?, 'done', ?, ?)").run(id, t, t);
  });
  d.prepare("INSERT INTO devices (id, name, token_hash, created_at, last_seen) VALUES (1, 'Pixel 9', ?, ?, ?)").run(sha(OLD_DEVICE_TOKEN), t, t);
  d.prepare("INSERT INTO pair_codes (code_hash, name, expires_at) VALUES (?, 'Tablet', ?)").run(sha("ABCD2345"), t + 600);
  d.prepare("INSERT INTO channels (col, config) VALUES ('Engine Speed (RPM)', ?)").run(JSON.stringify({ widget: "rpm", max: 7000, redline: 6500 }));
  d.prepare("INSERT INTO live_sessions (id, started_at, track_id, track_name, mode, last_seen, ended_at, lap, best_lap_s, share_token) VALUES ('Log-20261120-090000', ?, NULL, 'Willamina Loop', 'circuit', ?, NULL, 3, 58, ?)").run(
    t,
    t + 600,
    OLD_SHARE_TOKEN,
  );
  d.close();
}
