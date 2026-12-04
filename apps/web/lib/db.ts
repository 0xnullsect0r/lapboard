import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * One SQLite file in DATA_DIR. node:sqlite is synchronous, which is fine for a
 * single-user app: every query here is tiny next to a page render.
 *
 * Migrations only add (tables, columns, indexes) so the previous image keeps
 * running on the same file if a release has to be rolled back.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE app_user (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    email       TEXT NOT NULL,
    pass_hash   TEXT NOT NULL,
    must_change INTEGER NOT NULL DEFAULT 1,
    epoch       INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE tracks (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    notes      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE layouts (
    id         INTEGER PRIMARY KEY,
    track_id   INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    key        TEXT NOT NULL UNIQUE,
    label      TEXT NOT NULL DEFAULT '',
    finish     TEXT,
    splits     TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE cars (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    notes      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    track_id      INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
    layout_id     INTEGER REFERENCES layouts(id) ON DELETE SET NULL,
    car_id        INTEGER REFERENCES cars(id) ON DELETE SET NULL,
    started_at    INTEGER,
    duration_s    REAL,
    distance_m    REAL,
    vmax          REAL,
    unit          TEXT NOT NULL DEFAULT 'MPH',
    best_lap_s    REAL,
    laps_done     INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'uploading',
    status_note   TEXT NOT NULL DEFAULT '',
    video_status  TEXT NOT NULL DEFAULT 'none',
    extra         TEXT NOT NULL DEFAULT '[]',
    meta          TEXT NOT NULL DEFAULT '{}',
    notes         TEXT NOT NULL DEFAULT '',
    source        TEXT NOT NULL DEFAULT 'web',
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );
  CREATE INDEX sessions_track ON sessions(track_id, started_at);

  CREATE TABLE laps (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    num        INTEGER NOT NULL,
    time_s     REAL,
    start_t    REAL NOT NULL,
    end_t      REAL,
    vmax       REAL,
    PRIMARY KEY (session_id, num)
  );
  CREATE TABLE sectors (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    lap        INTEGER NOT NULL,
    sector     INTEGER NOT NULL,
    time_s     REAL NOT NULL,
    start_t    REAL NOT NULL,
    end_t      REAL NOT NULL,
    complete   INTEGER NOT NULL,
    PRIMARY KEY (session_id, lap, sector)
  );
  CREATE TABLE traces (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, data TEXT NOT NULL);

  CREATE TABLE files (
    id         INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    name       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    received   INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (session_id, kind)
  );

  CREATE TABLE jobs (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    status      TEXT NOT NULL DEFAULT 'queued',
    attempts    INTEGER NOT NULL DEFAULT 0,
    worker      TEXT NOT NULL DEFAULT '',
    progress    REAL NOT NULL DEFAULT 0,
    error       TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    heartbeat   INTEGER
  );
  CREATE INDEX jobs_queue ON jobs(status, kind, id);

  CREATE TABLE devices (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_seen  INTEGER
  );
  CREATE TABLE pair_codes (
    code_hash  TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE channels (col TEXT PRIMARY KEY, config TEXT NOT NULL);
  `,
  // 2: Lapboard's own timing points. A track's definition (JSON, see
  // docs/spec/server-api.md) and its save counter; the layout a definition
  // produced keeps a copy so maps can draw radii and headings; jobs carry
  // options (re-render or not after a re-time); track_set marks a track the
  // owner or the app chose, which analysis must not re-derive from the name.
  `
  ALTER TABLE tracks ADD COLUMN definition TEXT;
  ALTER TABLE tracks ADD COLUMN def_version INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE layouts ADD COLUMN definition TEXT;
  ALTER TABLE jobs ADD COLUMN opts TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE sessions ADD COLUMN track_set INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX sessions_created ON sessions(created_at);
  `,
  // 3: recording modes (docs/spec/modes.md). mode_set marks a mode the phone
  // app declared with the upload, which wins over the CSV header line.
  `
  ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'circuit';
  ALTER TABLE sessions ADD COLUMN mode_set INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX sessions_mode ON sessions(mode);
  `,
  // 4: live telemetry (docs/spec/live.md). Just enough for the live list and
  // share links to survive a restart; the fixes stay in memory. Times are unix
  // seconds like every other table. share_token is the link's 128-bit secret
  // (kept so the owner can copy the link again); null when there is none.
  `
  CREATE TABLE live_sessions (
    id          TEXT PRIMARY KEY,
    started_at  INTEGER,
    track_id    INTEGER,
    track_name  TEXT NOT NULL DEFAULT '',
    mode        TEXT NOT NULL DEFAULT 'circuit',
    last_seen   INTEGER NOT NULL,
    ended_at    INTEGER,
    lap         INTEGER,
    best_lap_s  REAL,
    share_token TEXT
  );
  CREATE INDEX live_sessions_seen ON live_sessions(last_seen);
  `,
  // 5: a track's planned route (docs/spec/navigation.md). Separate from the timing
  // definition: saving a route never bumps def_version or changes lap times.
  // route is the JSON in lib/routes.ts; updated_at is unix seconds.
  `
  CREATE TABLE track_routes (
    track_id   INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    route      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // 6: upload status on the website. When the last chunk of each file arrived
  // (unix seconds; null on rows from before, which fall back to created_at),
  // so a stalled phone upload shows "Paused · last data 14 min ago".
  `
  ALTER TABLE files ADD COLUMN updated_at INTEGER;
  `,
];

declare global {
  var __lapDb: DatabaseSync | undefined;
}

export const dataDir = () => process.env.DATA_DIR ?? path.resolve(process.cwd(), ".data");

function open(): DatabaseSync {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const d = new DatabaseSync(path.join(dir, "lapboard.db"));
  d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const version = (d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    d.exec("BEGIN");
    try {
      d.exec(MIGRATIONS[v]);
      d.exec(`PRAGMA user_version = ${v + 1}`);
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
  }
  return d;
}

export function db(): DatabaseSync {
  globalThis.__lapDb ??= open();
  return globalThis.__lapDb;
}

/** For tests: drop the cached handle so the next db() opens DATA_DIR afresh. */
export function resetDb() {
  globalThis.__lapDb?.close();
  globalThis.__lapDb = undefined;
}

type P = SQLInputValue;
// node:sqlite rows have a null prototype; copy them into plain objects so they
// can cross into client components and JSON like any other value.
export const all = <T>(sql: string, ...p: P[]) => db().prepare(sql).all(...p).map((r) => ({ ...r })) as T[];
export const one = <T>(sql: string, ...p: P[]) => {
  const r = db().prepare(sql).get(...p);
  return (r ? { ...r } : undefined) as T | undefined;
};
export const run = (sql: string, ...p: P[]) => db().prepare(sql).run(...p);

export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

/** Typed key/value settings with defaults. */
export const DEFAULT_SETTINGS = {
  defaultTrackId: null as number | null,
  defaultCarId: null as number | null,
  units: "imperial" as "imperial" | "metric",
  sectorMargin: 0.03,
  renderQuality: "balanced" as "fast" | "balanced" | "high",
  autoRender: true,
  keepRawVideo: true,
  timezone: "America/Los_Angeles",
};
export type Settings = typeof DEFAULT_SETTINGS;

export function getSettings(): Settings {
  const rows = all<{ key: string; value: string }>("SELECT key, value FROM settings");
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) s[r.key] = JSON.parse(r.value);
  return s as Settings;
}

export function setSettings(patch: Partial<Settings>) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS) || v === undefined) continue;
    run("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, JSON.stringify(v));
  }
}
