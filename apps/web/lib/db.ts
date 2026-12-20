import "server-only";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * One SQLite file in DATA_DIR. node:sqlite is synchronous, which is fine here:
 * every query is tiny next to a page render. Every row of user data belongs to
 * a user (user_id directly, or through its session or track); see
 * docs/spec/accounts.md, "Authorisation rule".
 *
 * Migrations only add (tables, columns, indexes) so the previous image keeps
 * running on the same file if a release has to be rolled back. Migration 7
 * (accounts) also rebuilds tracks and layouts to change a UNIQUE constraint;
 * the previous image's queries still work on the rebuilt shapes.
 *
 * A migration is SQL, or a function for steps SQL can't do (hashing).
 */
export type Migration = string | ((d: DatabaseSync) => void);
export const MIGRATIONS: Migration[] = [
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
  // 7: accounts (docs/spec/accounts.md). Users, their own settings, 2FA and passkey
  // tables, mail outbox, audit log, share links; user_id on everything a user owns.
  (d) => accountsMigration(d),
  // 8: storage (docs/spec/accounts.md, "Storage, quota and retention"). A raw file the
  // server let go of keeps its row: deleted_at says when, drop_reason why ('retention',
  // 'user', 'settings', 'quota', 'disk', 'partial'). users.storage_used caches lib/quota's
  // sum (null = recompute); storage_warned_at is set while the 90 % mail has gone out.
  `
  ALTER TABLE files ADD COLUMN deleted_at INTEGER;
  ALTER TABLE files ADD COLUMN drop_reason TEXT;
  ALTER TABLE users ADD COLUMN storage_used INTEGER;
  ALTER TABLE users ADD COLUMN storage_warned_at INTEGER;
  CREATE INDEX files_kind ON files(kind, deleted_at);
  CREATE INDEX jobs_session ON jobs(session_id, kind, status);
  `,
  // 9: security review (docs/spec/accounts.md, "Security review fixes"). users is rebuilt with
  // AUTOINCREMENT so a deleted user's id is never handed out again, and gains session_salt
  // (random per user, carried in the session cookie). revoked_sessions holds signed-out
  // cookies' jti until they expire. shares.legacy marks live links from before the share sheet:
  // only those still open /live/<id>?share=.
  (d) => usersRebuildMigration(d),
  // 10: the unified admin (admin.aricummings.com, through /internal/admin/*). Its staff are not
  // Lapboard users: audit.actor_ext holds such an actor as JSON {"id","email"} (actor_id stays
  // null). view_as_tokens makes each view-as link work once (jti; unix seconds).
  `
  ALTER TABLE audit ADD COLUMN actor_ext TEXT NOT NULL DEFAULT '';
  CREATE TABLE view_as_tokens (
    jti        TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor      TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
  );
  `,
  // 11: mail abuse (docs/spec/accounts.md, "Mail abuse"). outbox.held_at marks mail the hourly
  // cap stopped (sent only when an admin releases it); outbox.kind names the message;
  // outbox.to_canon is the SHA-256 of the mailbox the per-address limits count (Gmail dots and
  // +tags removed), kept when an account is deleted and its mail is blanked; pow_used holds
  // spent proof-of-work challenges until they expire.
  (d) => {
    d.exec(`
    ALTER TABLE outbox ADD COLUMN held_at INTEGER;
    ALTER TABLE outbox ADD COLUMN kind TEXT NOT NULL DEFAULT '';
    ALTER TABLE outbox ADD COLUMN to_canon TEXT NOT NULL DEFAULT '';
    CREATE INDEX outbox_to ON outbox(to_canon, created_at);
    CREATE INDEX outbox_sent ON outbox(sent_at);
    CREATE TABLE pow_used (
      id         TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );
    `);
    const up = d.prepare("UPDATE outbox SET to_canon = ? WHERE id = ?");
    for (const r of d.prepare("SELECT id, to_addr FROM outbox").all() as { id: number; to_addr: string }[]) up.run(canonHash(r.to_addr), r.id);
  },
  // 12: sim racing (docs/spec/sim.md). A sim session is an ordinary session with kind = 'sim': it never
  // has a track_id/layout_id (those are real roads), so real boards, PBs and theoretical bests never
  // see it. sim_tracks/sim_cars are game content shared by every user (georef comes only from the
  // curated registry in lib/sim-georef.ts); track_links is per user: "this sim track is my real
  // track". traces.enc says how traces.data is stored ('json', or 'gzip' = base64 of gzipped JSON).
  // laps.valid (the sim's own cut detection; real laps are always 1) and laps.starred (kept by the driver).
  // devices.kind / pair_codes.kind: 'phone' or 'sim' (a PC running the Lapboard Sim companion).
  // shares is rebuilt to allow the 'simcompare' kind (its CHECK lists the kinds).
  (d) => simMigration(d),
];

/** Migration 12. */
function simMigration(d: DatabaseSync) {
  d.exec(`
  ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'real';
  ALTER TABLE sessions ADD COLUMN sim TEXT;
  ALTER TABLE sessions ADD COLUMN sim_track_id INTEGER REFERENCES sim_tracks(id) ON DELETE SET NULL;
  ALTER TABLE sessions ADD COLUMN sim_car_id INTEGER REFERENCES sim_cars(id) ON DELETE SET NULL;
  ALTER TABLE sessions ADD COLUMN video_offset_s REAL NOT NULL DEFAULT 0;
  CREATE INDEX sessions_kind ON sessions(user_id, kind, sim_track_id, started_at);

  CREATE TABLE sim_tracks (
    id         INTEGER PRIMARY KEY,
    sim        TEXT NOT NULL,
    key        TEXT NOT NULL,
    layout     TEXT NOT NULL DEFAULT '',
    name       TEXT NOT NULL DEFAULT '',
    length_m   REAL,
    sectors    INTEGER,
    georef     TEXT,
    centerline TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (sim, key, layout)
  );
  CREATE TABLE sim_cars (
    id         INTEGER PRIMARY KEY,
    sim        TEXT NOT NULL,
    key        TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (sim, key)
  );
  CREATE TABLE track_links (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sim_track_id INTEGER NOT NULL REFERENCES sim_tracks(id) ON DELETE CASCADE,
    track_id     INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    method       TEXT NOT NULL CHECK (method IN ('georef','fit')),
    transform    TEXT NOT NULL DEFAULT '{}',
    residual_m   REAL,
    created_at   INTEGER NOT NULL,
    UNIQUE (user_id, sim_track_id)
  );
  CREATE INDEX track_links_track ON track_links(track_id);

  ALTER TABLE traces ADD COLUMN enc TEXT NOT NULL DEFAULT 'json';
  ALTER TABLE laps ADD COLUMN valid INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE laps ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'phone';
  ALTER TABLE pair_codes ADD COLUMN kind TEXT NOT NULL DEFAULT 'phone';

  CREATE TABLE shares_new (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash     TEXT NOT NULL UNIQUE,
    kind           TEXT NOT NULL CHECK (kind IN ('lap','session','track','profile','live','live_always','simcompare')),
    target         TEXT NOT NULL DEFAULT '',
    options        TEXT NOT NULL DEFAULT '{}',
    label          TEXT NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER,
    revoked_at     INTEGER,
    views          INTEGER NOT NULL DEFAULT 0,
    last_viewed_at INTEGER,
    legacy         INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO shares_new (id, user_id, token_hash, kind, target, options, label, created_at, expires_at, revoked_at, views, last_viewed_at, legacy)
    SELECT id, user_id, token_hash, kind, target, options, label, created_at, expires_at, revoked_at, views, last_viewed_at, legacy FROM shares;
  DROP TABLE shares;
  ALTER TABLE shares_new RENAME TO shares;
  CREATE INDEX shares_user ON shares(user_id, kind);
  `);
}

/** Columns of users as migrations 7 and 8 left them (migration 9 copies exactly these). */
const USER_COLS =
  "id, email, name, pass_hash, role, email_verified_at, disabled_at, epoch, totp_secret, totp_enabled_at, totp_last_step, quota_bytes, created_at, last_seen, last_ip, storage_used, storage_warned_at";

/** Migration 9. Ids are kept, so every user_id elsewhere still points at the same person. */
function usersRebuildMigration(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE users_new (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name              TEXT NOT NULL DEFAULT '',
    pass_hash         TEXT NOT NULL,
    role              TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    email_verified_at INTEGER,
    disabled_at       INTEGER,
    epoch             INTEGER NOT NULL DEFAULT 1,
    totp_secret       TEXT,
    totp_enabled_at   INTEGER,
    totp_last_step    INTEGER,
    quota_bytes       INTEGER NOT NULL DEFAULT 53687091200,
    created_at        INTEGER NOT NULL,
    last_seen         INTEGER,
    last_ip           TEXT,
    storage_used      INTEGER,
    storage_warned_at INTEGER,
    session_salt      TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
  );
  INSERT INTO users_new (${USER_COLS}) SELECT ${USER_COLS} FROM users;
  DROP TABLE users;
  ALTER TABLE users_new RENAME TO users;

  CREATE TABLE revoked_sessions (
    jti        TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX revoked_sessions_exp ON revoked_sessions(expires_at);

  ALTER TABLE shares ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0;
  UPDATE shares SET legacy = 1 WHERE kind = 'live' AND options = '{}';
  `);
  // Ids of users deleted before this migration are not handed out again either: the
  // sequence starts above every id the audit log has seen.
  const top = d
    .prepare(
      "SELECT MAX(x) AS m FROM (SELECT MAX(id) AS x FROM users UNION ALL SELECT MAX(actor_id) FROM audit UNION ALL SELECT MAX(target_user_id) FROM audit)",
    )
    .get() as { m: number | null };
  if (top.m != null) {
    d.prepare("DELETE FROM sqlite_sequence WHERE name = 'users'").run();
    d.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('users', ?)").run(top.m);
  }
}

/** Migration 7. Every existing row becomes user 1's; user 1 is the old single account. */
function accountsMigration(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE users (
    id                INTEGER PRIMARY KEY,
    email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name              TEXT NOT NULL DEFAULT '',
    pass_hash         TEXT NOT NULL,
    role              TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    email_verified_at INTEGER,
    disabled_at       INTEGER,
    epoch             INTEGER NOT NULL DEFAULT 1,
    totp_secret       TEXT,
    totp_enabled_at   INTEGER,
    totp_last_step    INTEGER,
    quota_bytes       INTEGER NOT NULL DEFAULT 53687091200,
    created_at        INTEGER NOT NULL,
    last_seen         INTEGER,
    last_ip           TEXT
  );
  CREATE TABLE user_settings (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key     TEXT NOT NULL,
    value   TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE user_channels (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    col     TEXT NOT NULL,
    config  TEXT NOT NULL,
    PRIMARY KEY (user_id, col)
  );
  CREATE TABLE passkeys (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter    INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '',
    name       TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_used  INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE recovery_codes (
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at   INTEGER,
    PRIMARY KEY (user_id, code_hash)
  );
  CREATE TABLE email_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('verify','reset','email_change')),
    new_email  TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
  );
  CREATE INDEX email_tokens_user ON email_tokens(user_id, kind);
  CREATE TABLE outbox (
    id         INTEGER PRIMARY KEY,
    to_addr    TEXT NOT NULL,
    subject    TEXT NOT NULL,
    text       TEXT NOT NULL,
    html       TEXT,
    created_at INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    next_at    INTEGER NOT NULL,
    sent_at    INTEGER,
    failed_at  INTEGER,
    last_error TEXT
  );
  CREATE INDEX outbox_due ON outbox(sent_at, failed_at, next_at);
  CREATE TABLE audit (
    id             INTEGER PRIMARY KEY,
    at             INTEGER NOT NULL,
    actor_id       INTEGER,
    target_user_id INTEGER,
    action         TEXT NOT NULL,
    detail         TEXT NOT NULL DEFAULT '',
    ip             TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX audit_at ON audit(at);
  CREATE INDEX audit_target ON audit(target_user_id, at);
  CREATE TABLE shares (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash     TEXT NOT NULL UNIQUE,
    kind           TEXT NOT NULL CHECK (kind IN ('lap','session','track','profile','live','live_always')),
    target         TEXT NOT NULL DEFAULT '',
    options        TEXT NOT NULL DEFAULT '{}',
    label          TEXT NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL,
    expires_at     INTEGER,
    revoked_at     INTEGER,
    views          INTEGER NOT NULL DEFAULT 0,
    last_viewed_at INTEGER
  );
  CREATE INDEX shares_user ON shares(user_id, kind);
  `);

  // User 1 = the old single account: admin, verified. A default credential that was
  // never replaced (must_change) is not carried over: the account is left without a
  // usable password, which sends the site to /setup to claim it.
  d.exec(`
  INSERT INTO users (id, email, pass_hash, role, email_verified_at, epoch, created_at)
    SELECT 1, email, CASE WHEN must_change = 1 THEN '' ELSE pass_hash END, 'admin', updated_at, epoch, updated_at FROM app_user WHERE id = 1;
  `);
  // Data but no account row (nobody ever signed in): still give it an owner for /setup to claim.
  const hasData = d
    .prepare(
      "SELECT EXISTS (SELECT 1 FROM tracks) OR EXISTS (SELECT 1 FROM sessions) OR EXISTS (SELECT 1 FROM cars) OR EXISTS (SELECT 1 FROM devices) OR EXISTS (SELECT 1 FROM live_sessions) AS x",
    )
    .get() as { x: number };
  const t = Math.floor(Date.now() / 1000);
  if (hasData.x) {
    d.prepare("INSERT OR IGNORE INTO users (id, email, pass_hash, role, email_verified_at, created_at) VALUES (1, 'owner@lapboard.local', '', 'admin', ?, ?)").run(t, t);
  }
  d.exec(`
  INSERT INTO user_settings (user_id, key, value) SELECT 1, key, value FROM settings WHERE EXISTS (SELECT 1 FROM users WHERE id = 1);
  INSERT INTO user_channels (user_id, col, config) SELECT 1, col, config FROM channels WHERE EXISTS (SELECT 1 FROM users WHERE id = 1);

  CREATE TABLE tracks_new (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL COLLATE NOCASE,
    notes       TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    definition  TEXT,
    def_version INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, name)
  );
  INSERT INTO tracks_new (id, user_id, name, notes, created_at, definition, def_version)
    SELECT id, 1, name, notes, created_at, definition, def_version FROM tracks;
  DROP TABLE tracks;
  ALTER TABLE tracks_new RENAME TO tracks;

  CREATE TABLE layouts_new (
    id         INTEGER PRIMARY KEY,
    track_id   INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    key        TEXT NOT NULL,
    label      TEXT NOT NULL DEFAULT '',
    finish     TEXT,
    splits     TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    definition TEXT,
    UNIQUE (track_id, key)
  );
  INSERT INTO layouts_new (id, track_id, key, label, finish, splits, created_at, definition)
    SELECT id, track_id, key, label, finish, splits, created_at, definition FROM layouts;
  DROP TABLE layouts;
  ALTER TABLE layouts_new RENAME TO layouts;

  ALTER TABLE cars ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE sessions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE sessions ADD COLUMN client_id TEXT;
  UPDATE sessions SET client_id = id;
  ALTER TABLE devices ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE pair_codes ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE live_sessions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE;

  CREATE INDEX tracks_user ON tracks(user_id);
  CREATE INDEX cars_user ON cars(user_id);
  CREATE UNIQUE INDEX sessions_client ON sessions(user_id, client_id);
  CREATE INDEX sessions_user ON sessions(user_id, created_at);
  CREATE INDEX devices_user ON devices(user_id);
  CREATE INDEX live_sessions_user ON live_sessions(user_id, last_seen);
  `);

  // Live share links move into shares, stored hashed. live_sessions.share_token stays
  // (the owner's live page shows the link again); viewers are checked against shares.
  const ins = d.prepare("INSERT OR IGNORE INTO shares (user_id, token_hash, kind, target, created_at) VALUES (?, ?, 'live', ?, ?)");
  const rows = d.prepare("SELECT id, user_id, share_token, COALESCE(started_at, last_seen) AS t FROM live_sessions WHERE share_token IS NOT NULL").all() as {
    id: string;
    user_id: number;
    share_token: string;
    t: number;
  }[];
  for (const r of rows) ins.run(r.user_id, hashToken(r.share_token), r.id, r.t);
}

/**
 * The outbox's per-address key: SHA-256 of the mailbox an address reaches (lowercased; for
 * Gmail without dots and +tags, googlemail.com = gmail.com; elsewhere without a +tag).
 */
export function canonHash(email: string): string {
  const a = email.trim().toLowerCase();
  const i = a.lastIndexOf("@");
  let local = i > 0 ? a.slice(0, i) : a;
  let dom = i > 0 ? a.slice(i + 1) : "";
  if (dom === "googlemail.com") dom = "gmail.com";
  local = local.split("+")[0];
  if (dom === "gmail.com") local = local.replace(/\./g, "");
  return createHash("sha256").update(`${local}@${dom}`).digest("hex");
}

/** SHA-256 hex of a token (share link, email link): only the hash is stored. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

declare global {
  var __lapDb: DatabaseSync | undefined;
}

export const dataDir = () => process.env.DATA_DIR ?? path.resolve(process.cwd(), ".data");

/** The schema version that moved to accounts: an older file is copied aside before it runs. */
export const ACCOUNTS_VERSION = 7;
/** Migrations that rebuild tables (7: accounts, 9: users, 12: shares): a file older than one is copied aside first. */
const REBUILDS = [ACCOUNTS_VERSION, 9, 12]; // 12 rebuilds shares (sim racing)
/** Parent tables migration 7 rebuilt or added: a dangling reference to one of these fails it. */
const CHECKED_PARENTS = new Set(["users", "tracks", "layouts"]); // 9 rebuilds users again

/**
 * Brings a database up to date. Each migration runs in its own transaction with
 * foreign keys off (SQLite can't toggle them inside one, and a table rebuild
 * needs them off); before it commits, `foreign_key_check` must find nothing
 * pointing at a table the accounts migration made or rebuilt. Before the
 * accounts migration runs on an existing file, a consistent copy is written to
 * `backupDir`/pre-accounts-<time>.db (VACUUM INTO, so WAL contents are included).
 */
export function migrate(d: DatabaseSync, backupDir?: string): { from: number; to: number; backup: string | null } {
  const version = (d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version >= MIGRATIONS.length) return { from: version, to: version, backup: null };
  let backup: string | null = null;
  if (backupDir && version >= 1 && REBUILDS.some((r) => version < r && r <= MIGRATIONS.length)) {
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const what = version < ACCOUNTS_VERSION ? "pre-accounts" : `pre-v${REBUILDS.find((r) => version < r)}`;
    backup = path.join(backupDir, `${what}-${stamp}.db`);
    for (let i = 1; existsSync(backup); i++) backup = path.join(backupDir, `${what}-${stamp}-${i}.db`);
    d.prepare("VACUUM INTO ?").run(backup);
  }
  d.exec("PRAGMA foreign_keys = OFF");
  try {
    for (let v = version; v < MIGRATIONS.length; v++) {
      d.exec("BEGIN");
      try {
        const m = MIGRATIONS[v];
        if (typeof m === "string") d.exec(m);
        else m(d);
        const bad = (d.prepare("PRAGMA foreign_key_check").all() as { table: string; rowid: number; parent: string }[]).filter((r) => CHECKED_PARENTS.has(r.parent));
        if (bad.length) {
          const parents = [...new Set(bad.map((b) => b.parent))].join(", ");
          throw new Error(`migration ${v + 1}: ${bad.length} rows point at missing ${parents} (first: ${bad[0].table} rowid ${bad[0].rowid})`);
        }
        d.exec(`PRAGMA user_version = ${v + 1}`);
        d.exec("COMMIT");
      } catch (e) {
        d.exec("ROLLBACK");
        throw e;
      }
    }
  } finally {
    d.exec("PRAGMA foreign_keys = ON");
  }
  return { from: version, to: MIGRATIONS.length, backup };
}

function open(): DatabaseSync {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const d = new DatabaseSync(path.join(dir, "lapboard.db"));
  d.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const m = migrate(d, path.join(dir, "backups"));
  if (m.backup) console.log(`lapboard: database copied to ${m.backup} before migrating from version ${m.from}`);
  d.exec("PRAGMA foreign_keys = ON");
  // Sessions the previous image wrote after a rollback have no client_id: theirs is their id.
  d.exec("UPDATE sessions SET client_id = id WHERE client_id IS NULL AND user_id = 1");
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
  /** Which sim laps' video the Lapboard Sim companion uploads when it's set to follow the website. */
  simUpload: "best" as "best" | "all" | "none",
};
export type Settings = typeof DEFAULT_SETTINGS;

/** One user's settings (user_settings). The global `settings` table keeps site-wide keys only. */
export function getSettings(uid: number): Settings {
  const rows = all<{ key: string; value: string }>("SELECT key, value FROM user_settings WHERE user_id = ?", uid);
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) s[r.key] = JSON.parse(r.value);
  return s as Settings;
}

export function setSettings(uid: number, patch: Partial<Settings>) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS) || v === undefined) continue;
    run(
      "INSERT INTO user_settings(user_id, key, value) VALUES(?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value",
      uid,
      k,
      JSON.stringify(v),
    );
  }
}
