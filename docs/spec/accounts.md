# Lapboard as a free public service (accounts)

Owner request 2026-12-04. Lapboard stops being a one-owner server and becomes a free service at
**https://lapboard.nullsect0r.dev** where anyone can make an account and gets every feature, as if
it were their own instance. Where this differs from website.md / server-api.md / android.md, this
wins. Auth, admin, mail-outbox and security patterns follow the owner's web playbook
(`~/.claude/skills/web-design/references/admin-and-cms.md`, `security.md`) adapted to this
Next.js + node:sqlite app. The stack does not change.

## Decisions (owner, 2026-12-04)

| Topic | Decision |
|---|---|
| Address | lapboard.nullsect0r.dev (unchanged). The owner's existing data becomes account #1 (admin). |
| Sign-up | Open. Email + password, **email must be verified** before uploads/pairing. Optional **TOTP** and **passkeys (WebAuthn)**. Password reset by email. |
| Mail | Proton SMTP (smtp.protonmail.ch:587 STARTTLS, token), from a Proton address on the owner's account. Outbox table with retries. |
| Storage | Telemetry (CSV, laps, traces) kept forever, no limit. **Raw video deleted 4 days after its overlay render is ready**; overlay video kept forever. The phone keeps its own copy forever. **Quota 50 GB per user** (raw + overlay), admin can change it per user. |
| Tracks | Private per account. Session/live share links keep working. Optional later: publish a track to a public library. No cross-user leaderboards. |
| App | Locked to lapboard.nullsect0r.dev. Hidden "custom server" (tap Version 7 times) for testing/self-host. Repo stays self-hostable. |
| Admin | Users + quotas, system health, audit log, **view any user's data** (read-only "view as", audited). |

## Data model

Migration 7 (one transaction; a copy of `lapboard.db` is written to `/data/backups/pre-accounts-<ts>.db` first):

- `users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  email_verified_at INTEGER, disabled_at INTEGER, epoch INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT, totp_enabled_at INTEGER, quota_bytes INTEGER NOT NULL DEFAULT 53687091200,
  created_at INTEGER NOT NULL, last_seen INTEGER, last_ip TEXT)`.
  Seeded from `app_user` row 1 as id 1, role admin, verified. `app_user` is left in place (unused) so
  the previous image can still start.
- `user_settings (user_id, key, value, PRIMARY KEY (user_id, key))`. The global `settings` rows
  (units, timezone, …) are copied to user 1. `settings` keeps site-wide keys only.
- `passkeys (id TEXT PRIMARY KEY /* credential id b64url */, user_id, public_key BLOB, counter INTEGER,
  transports TEXT, name TEXT, created_at, last_used)`.
- `recovery_codes (user_id, code_hash, used_at)` — 10 one-time codes when 2FA is turned on.
- `email_tokens (token_hash TEXT PRIMARY KEY, user_id, kind TEXT CHECK (kind IN ('verify','reset','email_change')),
  new_email TEXT, expires_at, used_at)` — verify 48 h, reset 1 h, single use.
- `outbox (id, to_addr, subject, text, html, created_at, attempts, next_at, sent_at, last_error)`.
- `audit (id, at, actor_id, target_user_id, action TEXT, detail TEXT, ip TEXT)`.
- `user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE` added to **tracks, cars,
  sessions, devices, pair_codes, live_sessions, channels(if per-user)**. Child tables (layouts, laps,
  sectors, traces, files, jobs, track_routes) inherit ownership through their parent.
- `tracks.name` is `UNIQUE` globally today → table rebuild so it is `UNIQUE (user_id, name)`
  (SQLite cannot drop a constraint; rebuild inside the migration with foreign keys off, then
  `foreign_key_check`).
- `sessions.client_id TEXT` — the id the phone/file uses ("Log-20261203-192502"). Server ids stay
  globally unique: user 1 keeps `id = client_id` (no URL or storage move); other users get
  `id = 'u<uid>-' || client_id`. `UNIQUE (user_id, client_id)`. Device APIs speak client ids only.

All existing rows get `user_id = 1`.

## Authorisation rule

Every query that reads or writes user data takes a `uid` and filters by it (directly or through the
owning session/track). There is no "current user" global. `lib/data.ts` etc. functions gain a first
`uid` parameter; route handlers get it from `requireUser()` / the device token's `user_id`.
A missing or foreign id is **404**, never 403 (don't confirm existence). Cross-user (IDOR) tests
cover every API route: user B gets 404 for each of user A's sessions, tracks, cars, files, jobs,
live streams, devices, routes.

Admin "view as": `/admin/users/:id/view/...` renders the normal pages read-only with `uid` = the
target and a banner; every view is written to `audit`. No admin write to another user's data except
quota, disable, delete, resend verification, reset 2FA.

## Accounts (website)

Pages (logged out): `/` landing (what Lapboard is, screenshots, "Create a free account", "Get the
app"), `/signup`, `/login`, `/verify?token=`, `/forgot`, `/reset?token=`, `/terms`, `/privacy`
(drafts marked for the owner's review).

- Sign-up: email, password (≥ 10 chars, checked against a small common-password list), name
  optional; argon2id hash. Sends the verify mail. Until verified the user can sign in and look
  around but can't pair a phone, upload or go live (banner with "Resend").
- Login: email + password → if TOTP or passkeys are on, second step (TOTP code, recovery code, or
  passkey). Passkey-only sign-in ("Sign in with a passkey") as well. Generic error text; rate
  limited per IP and per account (8 / 5 min, then exponential delay); audit on failures.
- Session cookie: the existing JWT (HS256, httpOnly, Secure, SameSite=Lax) now carries `uid`, `ep`
  (the user's epoch), `adm`. Password change, reset, 2FA change, "sign out everywhere" bump epoch.
  `last_seen` updated at most once a minute.
- `/account`: name, email change (verify new address), password, TOTP (QR + manual key, confirm with
  a code, recovery codes), passkeys (add/rename/remove), paired phones (existing devices page),
  storage used / quota with a breakdown (raw video, overlays, telemetry), **export all my data**
  (zip of CSVs + overlays list) and **delete my account** (password/2FA re-auth, deletes files and
  rows, audit keeps the email hash only).
- Old `/first-run` and the default `admin@lapboard.local` credential go away for the public
  instance; a fresh self-hosted install with no users shows `/setup` to create the first admin
  (only while `users` is empty).

Libraries: `@simplewebauthn/server` + `@simplewebauthn/browser` (passkeys), `nodemailer` (SMTP),
`qrcode` (TOTP QR, rendered server-side to SVG). TOTP itself is RFC 6238 on node:crypto (SHA-1, 6
digits, 30 s, ±1 step, replay of the last used step refused). TOTP secrets are encrypted at rest with
AES-256-GCM under `SECRET_KEY` (new env var; derived sub-key).

## Mail

`lib/mail.ts`: `queueMail()` writes `outbox`; a loop in the web process sends due rows via
nodemailer (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM env), backoff 1 m → 6 h, gives
up after 24 h and shows in admin health. Mails: verify, reset, email-changed notice to the old
address, 2FA turned on/off, new passkey, account deleted, storage at 90 %. Limits: "Mail abuse"
below.
Without SMTP configured (self-host/dev), mails are logged and verification links printed to the
server log; admin can mark a user verified.

### Mail abuse (2026-12-17)

From 2026-12-16 bots on Tor exits (and two VPS addresses) used the open sign-up and "forgot
password" forms to make Lapboard mail strangers: about 107 confirmation and reset mails to 59
addresses, including carriers' email-to-SMS gateways and dotted Gmail variants, about 6 an
hour, which hurt nullsect0r.dev's sender reputation. What stops it now:

- **The forms** (`lib/abuse.ts`, `lib/pow.ts`, `lib/tor.ts`): sign-up and forgot refuse Tor
  exits (the Tor Project's bulk exit list, hourly, kept in DATA_DIR; `TOR_BLOCK=false` turns it
  off), allow 3/h and 6/day (sign-up) or 5/h and 10/day (forgot) per client address, and need a
  solved proof-of-work challenge (`GET /api/auth/pow?for=signup|forgot`; the browser finds a
  nonce for `POW_BITS` zero bits, default 18, in `public/pow-worker.js`; single use, 10 minutes;
  `POW_BITS=0` turns it off).
- **Addresses** (`lib/maildomains.ts`): sign-up and email change refuse email-to-SMS gateways
  and throwaway inboxes, and the outbox drops anything addressed to them.
- **Confirmation first**: an address that belongs to an unconfirmed account gets its
  confirmation link (at most 2 a day) and nothing else. Forgot mails a reset link only to a
  confirmed, enabled account; an unknown or unconfirmed address gets nothing (the old "no
  account with this address" mail is gone). A second sign-up with an unconfirmed address mails
  nothing; with a confirmed one, the "someone tried to sign up" note. The form's answer is the
  same in every case. Changing the email needs a confirmed current address.
- **Per address** (`queueMail`, `outbox.to_canon`): mail a stranger can cause (verify, reset,
  signup-exists, email-taken, email-change) is limited to `MAIL_PER_ADDRESS_HOUR` (2) and
  `MAIL_PER_ADDRESS_DAY` (4) per mailbox; Gmail dots and `+tags` count as one mailbox. The key is
  a SHA-256, kept (with the text blanked) when an account is deleted, so deleting doesn't reset it.
- **Hourly cap**: once `MAIL_HOURLY_CAP` (20) mails went out in the last hour, further mail is
  held, not sent; the server log, the audit log (`mail.cap_reached`) and `MAIL_ALERT_TO` get one
  alert an hour. Admin health shows `held`, `sentLastHour` and `hourlyCap`;
  `POST /internal/admin/mail/release` or `/drop` decides.
- **Tidy-up** (hourly): an account never confirmed in 7 days that holds nothing (no recordings,
  no paired phone) is deleted; outbox rows go after 30 days.
- At the proxy (Nginx Proxy Manager, proxy host 61) requests whose User-Agent starts with a
  literal `"` (every abusive request had one) get 403.
- **Own sender** (2026-12-18): production mail goes out as `Lapboard <noreply@lapboard.nullsect0r.dev>` with
  its own Proton SMTP token (Pass: "SMTP Lapboard (noreply@lapboard.nullsect0r.dev)"); the subdomain has its own
  SPF, DKIM (three Proton CNAMEs), DMARC (p=quarantine) and MX in Constellix, so Lapboard's reputation is
  separate from nullsect0r.dev's and every other project's. The old lapboard@nullsect0r.dev token is revoked.

## Storage, quota and retention

- `lib/quota.ts`: bytes used per user = files (raw csv/video, received bytes) + renders + exports.
  Cached per user, recomputed on upload chunk / render done / delete.
- Upload start (`POST /api/device/uploads`, `/api/uploads`) checks declared sizes: video over the
  remaining quota → `507 {"error":"Your 50 GB of storage is full…", "quota":…}`; telemetry is
  refused only past the quota + 1 GB (see "Security review fixes"). Global guard: any upload refused
  when disk free < its size + 10 GB (507 "The server is short of space"); admin health turns red
  below 20 GB.
- Retention job (hourly, in the web process): raw video whose session's overlay render is `ready`
  for ≥ 4 days is deleted; `files.kind='video'` row gets `deleted_at` and the session page says
  "Original video removed after 4 days; the overlay video is kept. Your phone still has the
  original." Raw video with no successful render is kept up to 14 days, then deleted the same way
  (the user is told on the session page from day 10). Re-render needs the raw video, so the page
  explains that re-rendering is only possible within those 4 days (or by re-uploading from the phone,
  which the app offers).
- The phone app's Sessions sync already treats a server-dropped video with a ready render as
  complete; it must not re-upload raw video after retention deletes it.

## Worker

Unchanged protocol. Job claim order becomes fair: oldest job of the user with the fewest running
jobs first, so one user's ten renders don't block everyone. Render output counts toward the owner
user's quota.

## Admin (`/admin`, role admin only, separate nav group)

- **Users**: email, name, verified, 2FA, created, last seen, sessions, storage used / quota; search;
  per user: change quota, disable / enable (bumps epoch, revokes device tokens), delete (typed
  confirmation), resend verification, mark verified, reset 2FA, **view as** (read-only, audited).
- **Health**: disk total/free (data volume), DB size, storage by kind, worker queue (queued /
  running / failed last 24 h, per user), live streams now, outbox (pending / failed), signups and
  active users per day (30 days), recent server errors.
- **Audit log**: filterable list (login ok/fail, 2FA changes, passkeys, password resets, email
  changes, admin actions, deletions, view-as).

## Phone app

- Server address fixed to `https://lapboard.nullsect0r.dev` (BuildConfig `DEFAULT_SERVER`). The
  pairing screen loses the server field; hidden custom server: tap "Version" 7 times in Settings →
  About → "Server address (advanced)".
- Pairing: unchanged flow (website shows a code/QR for the signed-in, verified user; the device
  token belongs to that user). Pair screen gains "No account? Create one free" → opens /signup, and
  explains the code is on lapboard.nullsect0r.dev → Phones.
- Upload errors map the new 507 quota/space messages to plain text ("Your 50 GB is full: delete
  old videos on the website or the phone keeps them") and stop retrying video for quota (telemetry
  still goes).
- Sessions tab: server sessions are the user's own (already scoped by token). Shows "original
  video removed (kept on phone)" state.

### As built: phone (2026-12-04)

Pure rules in `:core` `account.kt` (`ServerAddress`, `VersionTaps`, `UploadRules`, `SyncRules`,
`ServerErrors`, `ShareKind` / `ShareRequest` / `Shares`), tested in `AccountTest`; app side in
`AccountsAppTest`.

- **Server lock.** `BuildConfig.DEFAULT_SERVER = "https://lapboard.nullsect0r.dev"`. The `server`
  pref now holds a custom server only (empty = default); `Prefs.server` is the effective one, and
  `paired` = token present. Installs paired before the lock keep their stored server (same host as
  the default = not custom; a different one = custom, and the advanced row shows so it can be
  reset). Settings → About → Version tapped 7 times (≤ 2 s apart) unlocks "Server address
  (advanced)": a dialog, blank = default; changing the server in use unpairs. A pairing link's
  `server=` is followed only when it's the server in use or custom servers are unlocked.
- **Pair screen.** No server field. Text points to <host> → Phones; "No account? Create one free"
  opens `<server>/signup`. 403 with `code: "email_unverified"` (or an `error` mentioning
  verifying) on pair, upload or live shows "Verify your email first (check your inbox), then try
  again" (pair error, failed-upload chip, a note above "Share live" on the recording screen).
- **507.** Upload start answering 507 while a video is declared: the video is marked "storage full"
  for that session (the server's `error` text kept per session id), the start is repeated with the
  CSV only, and the upload finishes. A 507 on a video chunk does the same (CSV is always sent
  first). A 507 without a video is retried (server disk). The session's chip reads "Video not
  uploaded: <server text>"; auto-upload and TrackAddict auto-sync don't retry it; tapping Upload
  tries the video once more.
- **Retention.** A session counts as complete when the server says `videoRemoved: true`
  (`video_removed` accepted) or `files.video` carries `deleted: true` / `deleted_at`, whatever the
  render status. The video is then never re-sent (also not by "Change track" re-uploads). The
  Sessions row shows "Original video removed on the server after 4 days — kept on this phone"
  when the phone still has the file. Room DB v2 adds `sessions.serverVideoRemoved` (migration, so
  unsynced phone tracks survive).
- **Share.** Share icon on the session review header (local and server sessions), a share icon on
  each timed lap row, and "Share live" on the recording screen while livestreaming (kinds: this
  drive = `live`, always = `live_always`). Sheet: include video, hide start and end (default on
  for `track` / `live_always`), expiry never / 24 h / 7 d / 30 d, then the link with Copy, Android
  share and a QR code (zxing core). Session/lap links need the session on the server ("Upload
  first" otherwise).

**Contract the phone assumes (web side to match):**

| Call | Phone sends / expects |
|---|---|
| `GET /api/device/sessions` | per session `videoRemoved: true` once retention deleted the raw video, and `files.video` left out (or present with `deleted: true` / `deleted_at`). Ids are client ids. |
| Any device call, unverified account | `403 {"error": "…verify…", "code": "email_unverified"}` |
| `POST /api/device/uploads` | `507 {"error": "<plain sentence for the user>", "quota": …}` when a declared video won't fit; the same body without the video must then succeed. Telemetry is 507 for quota only past the quota + 1 GB; `429 {"code": "uploads"}` with 5 uploads already open; `507 {"code": "disk"}` when the disk is short. |
| `PUT /api/device/uploads/:s/video` | may answer `507 {"error": …}`; the phone stops sending that video and calls `/complete`, which must accept the session with the video partial (mark it dropped). |
| `POST /api/device/shares` | body `{"kind": "session"\|"lap"\|"live"\|"live_always"\|"track", "target": "<client session id>" \| "<client session id>:<lap no>" \| "<live id = client session id>" \| "" \| "<track id>", "options": {"video": bool, "hideEnds": bool}, "expiresDays": null\|1\|7\|30}` → `200 {"url": "https://…/s/<token>" (absolute, or a path the phone prefixes with the server), "id": …}`. `404` with a JSON `error` = target not found; `404` without JSON (no route) = "Sharing needs a newer server". |

## Sharing (owner request 2026-12-04)

Read-only public links, no login needed, made from a **Share** button wherever the thing is shown.
One table replaces the per-live-session share tokens (those keep working; migrated into it):

`shares (id INTEGER PRIMARY KEY, user_id, token_hash TEXT UNIQUE, kind TEXT CHECK (kind IN
('lap','session','track','profile','live','live_always')), target TEXT /* session id + lap no,
session id, track id, live session id, or '' */, options TEXT /* JSON */, label TEXT,
created_at, expires_at, revoked_at, views INTEGER DEFAULT 0, last_viewed_at)`.

Kinds and what the viewer sees at `/s/<token>`:
- **lap**: one lap: time, sectors, speed trace and map, the overlay video cued to that lap if
  there is one, car and track names. A clean "share card" layout that also renders an OG image
  (`/s/<token>/og.png`) so the link previews nicely in messages.
- **session**: the session page read-only (laps, sectors, map, replay, charts, overlay video).
- **track**: the track with every session the owner drives on it, best laps, progress chart,
  route map; new sessions appear automatically.
- **profile** ("everything"): all the owner's tracks and sessions, read-only, updating as they add.
- **live**: one live session (as today), with video if it's on.
- **live_always**: a permanent link that always shows the owner's *current* live session, and a
  "not live right now; last drive was …" page when they aren't, so friends can keep one link.

Options per link (chosen in the share sheet): include video (default on), include the
overlay/raw video download (off), show car (on), **hide the first and last 500 m of every trace**
(default on for profile/track/live_always, so home/start locations aren't exposed), expiry (never /
24 h / 7 days / 30 days). The share sheet shows the link, copy, system share, QR code.

`/account/shares` lists every link with kind, label, views, last viewed, expiry; revoke or change
options. Revoking is immediate. Links are 32-byte random tokens stored hashed; the viewer can't
reach anything outside what the link covers (every share route resolves the share first and serves
only its target, under the owner's uid). Share pages are `noindex` and rate-limited per IP.
The phone app gets the same Share button on a session, a lap and the live screen (creates the link
through the device API: `POST /api/device/shares`).

## Security checklist

- Proxy: public paths = landing, signup, login, verify, forgot, reset, terms, privacy, auth APIs,
  device/worker APIs (own token checks), share links. Everything else needs a session; `/admin*` and
  `/api/admin/*` need `adm` **and** a DB role check in the handler.
- CSRF: existing same-origin check on cookie writes stays; SameSite=Lax cookie.
- Rate limits: signup 5/h/IP, login 8/5 min/IP+account, forgot 3/h/account, verify resend 3/h,
  pair code 10/h/user, TOTP 5 tries per login step.
- No user enumeration: signup with an existing email sends "someone tried to sign up" mail to that
  address and shows the same "check your email" page; forgot always says "if an account exists…".
- Secrets in env: `SECRET_KEY` (JWT + encryption), SMTP creds. Not in images or the repo.
- Session ids in URLs are not secrets; all access is checked by uid.
- Share links unchanged (per-object tokens).
- Fixes from the independent security review: see "Security review fixes" at the end.
- Independent security review (agent, fresh context) before release; IDOR test suite in CI.

## Rollout

1. Build + test locally (web unit tests, IDOR suite, Playwright on signup → verify → pair → upload
   against a local server with a mail catcher).
2. Back up live DB (copy inside the volume) and the compose `.env`; add `SECRET_KEY`, SMTP vars.
3. Release v0.14.0 (web + worker + app). Migration runs on start; owner signs in with the existing
   email/password (account #1, admin). Verify the owner's sessions, tracks, renders, live, phone
   token all still work.
4. Owner installs app 0.14.0 via the in-app updater.

## Needs a person

- Proton: an address for sending (e.g. `lapboard@…`) and an SMTP token (Claude can create these in
  the owner's browser when they ask; a custom-domain address needs DNS on the domain).
- Terms and privacy wording (drafts provided; GPS traces are personal data).
- Disk: 50 GB × users outgrows the 128 GB Web disk quickly; health shows it, the owner grows it.

## As built: foundation (2026-12-04)

What exists after the foundation pass, for the agents building account/2FA/passkeys/reset UI,
admin + quota + retention, sharing and the landing page on top of it.

### Database (migration 7, `apps/web/lib/db.ts`)

- Before migration 7 runs on an existing file, `VACUUM INTO DATA_DIR/backups/pre-accounts-<ts>.db`
  (a consistent single-file copy, WAL included). The runner now executes every migration with
  foreign keys off and runs `PRAGMA foreign_key_check` before COMMIT; a dangling reference to
  `users`, `tracks` or `layouts` fails the migration (and rolls it back). Older, unrelated
  violations are ignored rather than blocking start-up.
- Tables as in "Data model", plus: `users.totp_last_step` (TOTP replay guard),
  `email_tokens.created_at`, `outbox.failed_at` (set when it gives up after 24 h).
- User 1 is seeded from `app_user` (admin, verified, same argon2 hash and epoch, so the owner signs
  in with the existing email/password). **Deviation:** if `app_user.must_change = 1` (the default
  credential was never replaced) the hash is not copied (`pass_hash = ''`), and if there is data but
  no `app_user` row a placeholder user 1 is made; either way the site shows `/setup`, which claims
  user 1 and its data. `needsSetup()` = no user with a usable password.
- **Deviation:** channel display choices move to a new `user_channels (user_id, col, config)` table
  instead of adding user_id to `channels` (its `PRIMARY KEY (col)` upsert is what the previous image
  runs; leaving `channels` intact keeps rollback working). Same pattern as `settings` →
  `user_settings`.
- **Deviation:** `layouts` is rebuilt too: `layouts.key` was globally UNIQUE, which would hand one
  user's layout to another user with the same timing points. Now `UNIQUE (track_id, key)`; ids kept.
- `sessions.client_id` + `UNIQUE (user_id, client_id)`. On start-up the web process fills
  `client_id = id` for user-1 rows the previous image may have written after a rollback.
- Live share tokens are copied into `shares` (kind `live`, target = live id, sha256 hex of the
  token). `live_sessions.share_token` keeps the plaintext of the current link so the owner's live
  page can show it again; viewers are checked against `shares` only (`lib/live.ts shareValid`).
  The sharing work can drop the plaintext once the share sheet exists.
- Tested on a realistic schema-6 database built with the release's own migrations 1–6
  (`test/fixtures/old-db.ts`: account, settings, 3 tracks incl. a definition and route, layouts,
  car, sessions with laps/sectors/traces/files/jobs, phone, pairing code, OBD channel, live session
  with share link): `test/migration.test.ts` checks the backup, ids, ownership, settings/channels,
  share link, the old password and phone token still working, `foreign_key_check` clean, the
  previous image's INSERTs still working on the migrated file, idempotence, and the
  must_change / no-account / fresh-install cases. Not run against the live database itself.

### Ids

- `lib/ids.ts`: `serverIdFor(uid, clientId)` = client id for user 1, else `u<uid>-<client id>` (a
  user-1 client id that looks like `u<n>-…` is prefixed too). Live sessions use the same rule
  (`live.liveServerId`). `SAFE_ID` allows 140 chars. Helpers: `ownedSession(uid, raw)` (website,
  server id), `sessionByClientId(uid, raw)` (device APIs), `clientIdOf`, `ownsTrack`, `ownsCar`,
  `sessionOwner`.
- Device APIs take and return client ids: `/api/device/sessions` list `id`, the `/view` bundle
  (`session.id`, `pb.sessionId`, file URLs), `/tracks/:id/line` `sessionId`, upload start/chunk/
  complete (`session`), live batch `liveId` and `/api/device/live/:id/media`. `complete` also
  returns `url: /sessions/<server id>`. Website URLs and the worker API use server ids.

### Auth (`lib/users.ts`, `lib/session.ts`, `lib/jwt.ts`, `lib/secret.ts`, `lib/ratelimit.ts`, `lib/mail.ts`)

- JWT claims `{ sub: String(uid), uid, adm, ep }`, HS256 with the HKDF sub-key
  `subKey("lapboard:jwt")` of `SECRET_KEY` (falls back to `JWT_SECRET`). Use
  `subKey("lapboard:encrypt")` for TOTP secrets (context `totp:<uid>`). Old cookies (no uid) are
  invalid: everyone signs in again once after the release.
- `getUser()` / `requireUser()` / `requireVerifiedUser()` / `requireAdmin()` (DB role check, 404
  otherwise) / `pageUser()` / `issueSession(res, user)`. Every request loads the user: disabled or
  epoch-mismatched cookies are refused. `last_seen`/`last_ip` written at most once a minute.
- `users.ts`: `createUser`, `findUserByEmail` (NOCASE), `getUserById`, `hashPassword` /
  `checkPassword` (argon2id m=19456 t=2 p=1, 4 concurrent, dummy verify for unknown accounts),
  `passHash`, `setPassword` (bumps epoch), `bumpEpoch` ("sign out everywhere"), `markVerified`,
  `needsSetup`, `setupFirstAdmin`, `issueEmailToken(uid, kind, newEmail?)` (replaces unused older
  ones; TTL verify 48 h / reset 1 h / email_change 48 h), `consumeEmailToken(token, kind)` (single
  use via `UPDATE … WHERE used_at IS NULL`), `audit(action, {actor, target, detail, ip})`,
  `recentAudit`. Audit actions so far: `auth.login`, `auth.login_failed`, `auth.signup`,
  `auth.signup_existing`, `auth.verified`, `auth.setup`, `auth.password_changed`,
  `auth.password_change_failed`, `device.revoked`.
- `passwords.ts`: `passwordProblem(pw, email)`: at least 10 chars, small common list, at least 5
  distinct characters, not containing the email's local part.
- `ratelimit.ts`: `allowAttempt(key, max, windowMs)` (then a doubling lockout), `isLimited`,
  `countAttempt`, `clientKey(req)` (IPv6 by /64), `resetLimits()` for tests. In place: login 8/5 min
  per IP and per account (failures), signup 5/h/IP and 3 mails/h/address, verify resend 3/h/user,
  pair code 10/h/user, pair redeem 10/5 min/IP, password change per user and IP, setup.
- `mail.ts`: `queueMail({to, subject, text, html?})` (header-safe), a send loop every minute in the
  web process (nodemailer when `SMTP_HOST` is set, else the mail and its links go to the log),
  backoff 1 min doubling to 6 h, `failed_at` after 24 h, `outboxStats()` for admin health,
  `publicUrl(req)` (uses `PUBLIC_URL`; set it in production so reset links can't be redirected by
  a forged Host header), `setMailTransport()` for tests. Templates so far: `verifyMail`,
  `signupExistsMail`. New env: `SECRET_KEY`, `PUBLIC_URL`, `SMTP_HOST/PORT/USER/PASS`, `MAIL_FROM`
  (docker-compose.yml, .env.example); `BOOTSTRAP_PASSWORD` is gone.
- Routes: `POST /api/auth/signup` {email, password, name?} → always `{ok, message}` (an existing
  address gets the "someone tried" mail; same hashing time), `POST /api/auth/login` {email,
  password} → cookie and `{ok, verified}` (401 generic; `setup: true` while setup is needed; **no
  second factor yet**: the TOTP/passkey step hooks in here), `POST /api/auth/logout`,
  `GET /api/auth/me` → {id, email, name, role, verified}, `POST /api/auth/change` {newPassword,
  currentPassword} (password only; an email change is refused until the account page does it with
  verification), `POST /api/auth/setup` (404 once anyone can sign in), `POST
  /api/auth/verify/resend`. Pages: `/login`, `/signup`, `/verify?token=` (consumed in the server
  component), `/setup`. `/first-run` and the default credential are gone (`/first-run` redirects to
  `/`). Unverified users see a banner with Resend (`components/VerifyBanner.tsx`); Settings →
  Devices disables pairing for them.
- Proxy: public pages `/login /signup /verify /setup /forgot /reset /terms /privacy` (the last four
  don't exist yet), `/api/auth/*`, device/worker APIs, live share views. `/admin*` and
  `/api/admin/*` need the `adm` claim (404 for APIs, redirect for pages) **and** `requireAdmin()` in
  the handler. The logged-out pages redirect signed-in users themselves (no loop on a stale
  cookie). `/` still redirects logged-out visitors to `/login` (no landing page yet).

### Devices and unverified accounts

- `devices.user_id`, `pair_codes.user_id`. `deviceFromRequest()` returns `{…device, user_id,
  verified}` and refuses devices of disabled users; `requireDevice(req)`,
  `requireVerifiedDevice(req)`; `uploaderFromRequest()` returns `{uid, source}` or a response.
  `createPairCode(uid, name)`, `redeemPairCode(code)` (`"unverified"` → 403), `listDevices(uid)`,
  `revokeDevice(uid, id)`, `revokeAllDevices(uid)` (for disable/delete). `GET /api/device/me` adds
  `account: {email, name, verified}`.
- Unverified: `POST /api/devices` (pair code), `POST /api/device/pair`, every upload route (device
  or browser) and `POST /api/device/live` / live media → 403
  `{"error": "Please verify your email address first…", "code": "email_unverified"}`.

### Scoping

Every function in `lib/` that reads or writes user data takes `uid` first (data.ts, tracks.ts,
route-store.ts, session-view.ts, session-edit.ts, lapanalysis.ts, ingest.ts start/channels/
deleteSession, jobs.ts sessionJobs/activeJobs, live.ts, upload-status.ts, route-http.ts
handlePut, db.ts getSettings/setSettings). Foreign or missing ids are 404 everywhere (including
another user's live session for a signed-in viewer); patching a session with another user's car or
track is 400 "No such car/track"; settings refuse another user's default car/track. Worker routes
have no user: `claimTrack`, `storeAnalysis`, `renderDone` and the claim use the session's owner
(`sessionOwner(id)`) for tracks, layouts, settings, channels and sector history. `GET /api/export`
dumps only the user's rows. Live: `liveAccess(uid, id, token)` → "owner" | "share" | null;
`listLive(uid)`, `anyActive(uid)`, `createShare/revokeShare/currentShare(uid, id)`.

### Tests

`test/idor.test.ts` (17): real route handlers and the real `lib/session` with signed cookies;
user B (cookie and device token) against user A's sessions (status, edit, actions, files incl.
Range and download), tracks (read/edit/layout labels/delete/reference/suggest/retime), routes
(get/put/delete/from-session/side roads), cars, settings and channels, jobs/live/uploads/devices/
export lists, live stream/media/share, device sessions/view/files/edit/delete, device tracks/
line/route, upload resume/chunk/complete and track ids, device live and media namespaces, and the
lib functions behind the server pages; the worker claim uses the owner's settings; unverified
403s. B also owns a session with the **same client id** as A's, which must stay separate.
`test/auth.test.ts` (8): sign-up without enumeration + mails, verify link single use, login generic
errors + per-account limit + audit, epoch/disable, pre-accounts cookies, `/setup` once, proxy
public/admin rules, outbox backoff/give-up/header safety. `test/migration.test.ts` (8). Existing
tests moved to uid 1.

### Not done here (for the later work)

- TOTP, passkeys, recovery codes, `/account`, email change, `/forgot` + `/reset`, delete account,
  sign out everywhere UI (schema and helpers exist).
- Admin pages/APIs, view-as, quota (`lib/quota.ts`), 507 on upload start/chunks, `/complete`
  accepting a partly received video, the retention job, `videoRemoved` in `/api/device/sessions`,
  fair job claim order.
- Sharing (`/s/<token>`, `POST /api/device/shares`, `/account/shares`); the `shares` table is ready.
- Landing page, `/terms`, `/privacy`; mails for 2FA/passkey/email change/deletion/storage.
- Not verified against the live database or a real SMTP server.

## As built: account security and recovery (2026-12-04)

No schema change (migration 7 already has everything). New deps: `@simplewebauthn/server` +
`/browser` 14, `qrcode`, `fflate` (export zip).

- **Second step.** `POST /api/auth/login` with TOTP or any passkey on the account answers
  `{ok: false, second: {totp, passkey}}` and sets `lb_pending` (HS256 JWT, audience `lapboard-2fa`,
  key `subKey("lapboard:pending")`, uid + epoch + jti, 5 min, httpOnly, SameSite=Strict, path
  `/api/auth`). `POST /api/auth/login/second {code}` takes a TOTP or recovery code; 5 wrong tries
  end that pending sign-in (jti remembered in memory), plus 10 failures / 15 min per account. A
  password change (epoch) kills pending sign-ins too.
- **Passkeys** (`lib/passkeys.ts`): RP ID = host of `PUBLIC_URL` (else the request host), origin =
  its origin; discoverable, UV required, attestation none, Ed25519/ES256/RS256. Challenges in
  `lb_webauthn` (JWT, audience `lapboard-webauthn`, 5 min, path `/api`), purpose-bound
  (`register` / `login` / `second` / `reauth`), single use (spent set in memory: one web process).
  Counter must grow once it has counted; update conditional on the stored value.
  `POST /api/auth/passkey/options|verify {purpose: "login"|"second"}`, `GET/POST
  /api/account/passkeys` (`step: options|finish`), `PATCH/DELETE /api/account/passkeys/:id`
  (removal bumps epoch), `POST /api/account/reauth` (passkey options for re-auth).
- **TOTP** (`lib/totp.ts` pure, `lib/mfa.ts`): secret sealed by `lib/seal.ts` (`v1.<iv>.<tag>.<body>`,
  AES-256-GCM, `subKey("lapboard:encrypt")`, AAD `totp:<uid>`) — permanent format. Pending until a
  code confirms it; `totp_last_step` conditional UPDATE refuses replays. `POST /api/account/totp
  {action: setup|enable|disable}`; enable/disable bump epoch, re-issue this browser's cookie, mail.
  Recovery codes: 10, `xxxxx-xxxxx`, SHA-256 stored, made on TOTP enable or the first passkey,
  `POST /api/account/recovery {password}` regenerates.
- **Reset:** `POST /api/auth/forgot` (same answer always; unknown address gets a "no account" mail;
  10/h/IP, 3 mails/h/address), `/reset?token=` page posts `POST /api/auth/reset` (weak password
  doesn't spend the link; bumps epoch, marks verified, notice mail; does **not** sign in, so a reset
  never skips 2FA).
- **Email change:** `POST /api/account/email {newEmail, password}` → link to the new address,
  `/confirm-email?token=` (public page) switches it and mails the old address. A taken address gets
  a note instead; same answer.
- **/account** page (rail link + Settings → Account): name, email, password (`/api/auth/change`, now
  mails), authenticator app, recovery codes, passkeys, paired phones (Settings' `DevicesPanel`),
  storage (`storageUsed()` in `lib/account.ts` reads `lib/quota.ts`'s `computeUsage`, the same
  bytes uploads are refused at), sign out everywhere (`POST /api/account/signout`, this browser too), export
  (`GET /api/account/export`: zip with account/tracks/cars/sessions JSON + `csv/<client id>.csv`, no
  video), delete (`POST /api/account/delete {confirm: email, password, code? | passkey?}`; the last
  admin can't; cascades from `users`, removes session folders, drops outbox rows to the address,
  audit `account.deleted` with `email_sha256:` only, then a confirmation mail).
- Audit actions added: `auth.password_ok`, `auth.second_step_failed`, `auth.login` detail = method,
  `auth.reauth_failed`, `auth.totp_enabled/disabled`, `auth.recovery_regenerated`,
  `auth.passkey_added/removed`, `auth.reset_requested`, `auth.password_reset`,
  `auth.signout_everywhere`, `account.email_change_requested`, `account.email_changed`,
  `account.exported`, `account.deleted`.
- Tests: `test/account.test.ts` (20). Passkey ceremonies are only tested up to options/challenges
  and refusal of bad assertions; not yet tried with a real phone or security key.
## As built: admin, storage and the device upload contract (2026-12-04)

- **Migration 8** (additive): `files.deleted_at`, `files.drop_reason` (`retention` | `user` |
  `settings` | `quota` | `disk` | `partial`), `users.storage_used` (cache), `users.storage_warned_at`
  (90 % mail sent), indexes `files_kind`, `jobs_session`. A dropped raw file keeps its row.
- **`lib/quota.ts`**: `computeUsage` (raw received + render size, dropped files excluded; exports
  are streamed, so 0), `usedBytes` (cached), `recomputeUsage` (after each chunk, render done, drop,
  session delete; queues the 90 % mail once per upward crossing, re-armed below 90 %),
  `checkUploadStart` / `checkChunk` (507 `{error, code: "quota", quota: {usedBytes, quotaBytes}}` or
  `{error, code: "disk"}`; disk = `statfs(DATA_DIR)` free < bytes still to come + 10 GB;
  `setDiskProbe()` for tests), `dropVideo`, `runRetention(t)` (the test hook), `startRetention()`
  (hourly + 30 s after start, from `instrumentation.ts`, which also starts the mail loop and
  records request errors for admin health), `rawVideoState()` (session page text).
- **Uploads**: `POST /api/device/uploads` (also the browser's uploader) refuses only a declared
  video, before creating anything; a CSV-only retry succeeds. Chunk PUT may 507 (video only).
  `/complete` accepts a session whose video is partly received: the video is dropped
  (`drop_reason = 'partial'`, file deleted), telemetry analysed, answer has `videoDropped: true`.
  A start that declares a video the server dropped brings it back (deliberate re-upload).
- **Retention**: raw video deleted 4 days after the render file's time (`files.updated_at`, now set
  by `renderDone`), else 14 days after its last chunk; a queued/running render postpones it. The
  session page shows the spec's texts, a day-10 warning, and a disabled Re-render with the reason.
  "Delete original video" and `keepRawVideo = false` mark `user` / `settings`.
- **`GET /api/device/sessions`**: `videoRemoved: true` and no `files.video` for
  `retention`/`user`/`settings` drops; a `quota`/`disk`/`partial` drop is listed as
  `files.video: {size, received: 0, dropped: true, reason}` (the owner may retry). The `/view`
  bundle's files carry `deleted: true`.
- **Fair claim** (`lib/jobs.ts claim`): fewest running jobs per user, then analysis first, then
  oldest. Worker unchanged.
- **Admin** (`lib/admin.ts`, `pageAdmin()` / `requireAdmin()` everywhere): `/admin` (users, search),
  `/admin/users/:id` (quota, disable/enable = epoch bump + `revokeAllDevices`, delete with the
  email typed, resend verification, mark verified, reset 2FA; can't disable/delete yourself or the
  last admin), `/admin/health`, `/admin/audit` (action prefix, user id/email, 50 per page). APIs:
  `GET /api/admin/users`, `GET|PATCH|POST|DELETE /api/admin/users/:id`, `GET /api/admin/health`,
  `GET /api/admin/audit`. Audit actions `admin.quota`, `admin.disable`, `admin.enable`,
  `admin.delete_user` (detail = email SHA-256 only), `admin.resend_verification`,
  `admin.mark_verified`, `admin.reset_2fa`, `admin.view_as`.
- **View as**: `/admin/users/:id/view` (sessions), `…/view/sessions/:sid`, `…/view/tracks`,
  `…/view/tracks/:tid`: purpose-built read-only pages (no forms or buttons) over the same lib
  data, with a banner; each render writes `admin.view_as`. The overlay plays through
  `GET /api/admin/users/:id/sessions/:sid/file/render` (overlay only). The normal write APIs stay
  scoped to the admin's own uid, so the user's ids are 404 there.
- Health "active users per day" is approximate (logins in the audit log, `last_seen`, phone
  contact, uploads); "recent server errors" is an in-memory list since the last restart plus
  failed jobs in 24 h.
- Tests: `test/storage.test.ts`, `test/admin.test.ts`, admin routes added to `test/idor.test.ts`.
## As built: sharing and landing (2026-12-04)

No migration: the `shares` table from migration 7 is used as is.

- **Library.** `lib/shares.ts`: `createShare(uid, {kind, target, options, label, expiresDays})`
  (checks the target is the user's; 32-byte base64url token, only `sha256` hex stored; returns
  the token once), `listShares`, `updateShare` (options, label, expiry from now), `revokeShareById`
  (also clears the old `live_sessions.share_token` and cuts live viewers), `resolveShare(token)`
  (not revoked, not expired, owner not disabled), `noteView`, and the scope checks
  `sessionInScope` / `trackInScope` / `liveTarget`. Kinds and default options in
  `lib/share-kinds.ts` (client-safe). Targets are server ids: lap `"<sid>:<n>"`, session `sid`,
  track id, live id, `""`.
- **hideEnds** (`lib/share-trim.ts`) cuts the trace itself, by distance along the path, before
  anything is derived: `sessionPageData(uid, id, {transform, others, route})` applies it to every
  trace it reads (incl. the PB reference); lap/session links use `others: false` (no PB lap from
  another session, no layout theoretical). Track routes are cut the same way; with hideEnds the
  route-based corners are not used. Live: the stream drops fixes until the car is 500 m along the
  path from the first fix it has, and on `ended` sends a fresh snapshot without the last 500 m.
  **The overlay and live video are not cut** (the sheet and privacy notice say so).
- **Public routes.** Pages `/s/<token>` (lap card, session, track, profile, live, live_always),
  `/s/<token>/sessions/<id>` (track/profile links), `/s/<token>/tracks/<id>` (profile),
  `/s/<token>/og.png` (lap/session, `next/og`). APIs `/api/s/<token>` (kind; current live id for
  live links), `/api/s/<token>/file/<sid>/<render|video>` (render: options.video, `?download`
  needs options.download; raw video: download only; nothing else), `/api/s/<token>/live/stream`
  and `/media` (re-check the link every heartbeat). Rate limit per client address: 60 page
  loads/min, 600 API requests/min (video seeking). `noindex` via metadata and `X-Robots-Tag`.
  The proxy lets `/s/*` and `/api/s/*` through for GET/HEAD only (405 otherwise), and `/` signed
  out.
- **Owner side.** `GET/POST /api/shares`, `PATCH/DELETE /api/shares/:id` (POST needs a verified
  email; returns `{id, url, path, qr (SVG data URL), share}`). Share button + sheet
  (`components/share/ShareButton.tsx`) on the session page header, each timed lap row, the track
  page header and the owner's live page; `/shares` (nav: "Shared links") lists links with kind,
  label, views, last viewed, expiry, edit, revoke, and makes "Share everything" and the
  "Always-live link". **Meant to move to `/account/shares`** once the account pages land.
- **Phone.** `POST /api/device/shares` per the contract above (client ids in, `{url, id}` out,
  `404 {error}` for a missing target, `403 email_unverified`), `GET /api/device/shares` (list,
  targets in client ids), `DELETE /api/device/shares/:id`.
- **Old live links** keep working on `/live/:id?share=` (unchanged check, kind `live`) and also open
  at `/s/<old token>`. `/api/live/:id/share` stays for old clients; the owner's live page now shows
  the new share sheet.
- **Landing.** `app/page.tsx`: signed in → the board (moved to `components/Board.tsx`), signed
  out → `components/landing/Landing.tsx` (no screenshots: none in the repo), fresh install →
  `/setup`. `/terms` and `/privacy` are drafts with a banner and `[to be filled in]` placeholders
  (operator contact, backup period, hosting provider, liability/governing law). Landing, terms
  and privacy are indexable; everything else stays `noindex`.
- **Tests.** `test/shares.test.ts` (17): pure trimming, token storage/resolution, expiry and
  revoke at once (also via the file route), disabled owner, foreign targets refused, each kind
  against the owner's other sessions/tracks and another user's (routes and pages → 404), links in
  rendered share pages stay under `/s/`, hideEnds in the session data and the live stream, device
  contract, website APIs cross-user, old live links, rate limit, landing + proxy.

## Security review fixes (2026-12-04)

An independent review of the accounts code found the issues below; each fix has a regression test
in `apps/web/test/security-review.test.ts` (it failed on the code before the fix).

- **Ids are never reused (critical).** `users.id` had no AUTOINCREMENT, so deleting the newest user
  handed its id to the next sign-up, and the deleted user's cookie `{uid, ep}` signed into the new
  account. **Migration 9** rebuilds `users` with `INTEGER PRIMARY KEY AUTOINCREMENT` keeping every
  id (foreign keys off, `foreign_key_check` before commit, a `pre-v9-<time>.db` backup like
  migration 7's) and starts the sequence above every id the audit log has seen. `users.session_salt`
  (16 random bytes hex, a column default, so every new or migrated user has one) is carried in the
  session cookie (`ss`) and the pending sign-in token and checked on every request; `deleteAccount`
  and admin delete rotate it before the row goes. Deleting an account also drops its live sessions
  from the in-memory hub and the video relay and closes their streams (`forgetLiveUser`).
  Cookies from before this release (no `ss`/`jti`) are invalid: everyone signs in once more.
- **Telemetry counts against quota and the disk reserve (high).** `checkUploadStart` /
  `checkChunk` now count every file kind. Video: refused when it doesn't fit the remaining quota.
  Telemetry (CSV, .tad, .txt): accepted up to the quota **+ 1 GB** (`TELEMETRY_GRACE`), then
  `507 {code: "quota"}` with a sentence for the user. Every kind: `507 {code: "disk"}` when the disk
  would keep less than 10 GB. Per-file limits are now csv 128 MB, tad 128 MB, txt 4 MB (a 27-minute
  drive's CSV is 4.6 MB). At most 5 open uploads per user (started, a file short, touched in the
  last day): a 6th new one is `429 {code: "uploads"}`; resuming an open one is fine. Quota race:
  bytes other open uploads declared but haven't sent are reserved (`reservedBytes`), so parallel
  starts can't each see the same free room.
- **Client address (high).** One helper, `lib/ratelimit.ts clientIp(headers)`: with `TRUST_PROXY`
  (default) `X-Real-IP` (Nginx Proxy Manager sets it from the connection), else the **rightmost**
  `X-Forwarded-For` hop; never the leftmost. `TRUST_PROXY=false` believes no header. Used by every
  rate limit (`clientKey`), `last_ip`, the audit log and admin "view as".
- **Live share options (medium).** `/live/<id>?share=` and `/api/live/<id>/stream|media` accept only
  old-style links: `shares.legacy = 1` (set by migration 9 for kind `live` rows with options `{}`,
  and by `/api/live/<id>/share`). Share-sheet links (which may hide the ends or the video) only work
  at `/s/<token>`, which applies their options. Changing an old link's options in the share sheet
  clears `legacy`.
- **Re-authentication (medium).** Adding a passkey (the `options` step), removing one, and setting
  up the authenticator app need `reauth()`: the password, plus a second factor (TOTP or recovery
  code, or a passkey assertion for purpose `reauth`) when the account has one. A pairing code needs
  a session issued less than 15 minutes ago, else the same re-authentication
  (`403 {code: "reauth_required"}`; the Phones panel then asks for the password).
- **Devices on reset and sign out everywhere (medium).** A password reset unpairs every phone and
  mails "Check what can sign in to your Lapboard account", listing the passkeys (kept) and the
  unpaired phones with a link to `/account`. "Sign out everywhere" also unpairs every phone (the
  confirm text says so). `POST /api/device/shares` only makes `session`, `lap`, `live`, `track`
  and `live_always` links; `profile` (or anything unknown) is `400` and creates nothing.
- **PUBLIC_URL (medium).** `lib/mail.ts publicUrl()` never reads `Host`/`X-Forwarded-Host`. In
  production (`NODE_ENV=production`) without a valid `PUBLIC_URL` it throws: no mail is sent, the
  passkey relying party isn't built, admin → Health shows the problem in red and the server logs it
  at start. In development it falls back to `http://localhost:<PORT>`. `.env.example`,
  `docker-compose.yml` and the README say it is required.
- **Pre-hijack (low/medium).** An unverified account can't set up TOTP or add passkeys (403
  `email_unverified`). The first verification of an address (verify link, reset link, email change,
  admin "mark verified") wipes any TOTP, passkeys, recovery codes and phones the account already had
  and bumps the epoch (`markVerified`, audited as `auth.factors_wiped_on_verify`).
- **Open redirect (low).** `lib/safe-next.ts safeNext(next, origin)`: only a path starting with one
  `/` (not `//`, no backslash or control characters) that resolves to this origin; else `/`. The
  login form uses it; no other page takes a redirect parameter (`data.redirect` in JSON answers
  comes from our own routes).
- **Minor.** `/setup` on a site that already has users or data (nobody can sign in) needs
  `SETUP_TOKEN` (16+ characters, in `.env`) entered on the form; without it set, setup is refused.
  A truly empty install needs no token. The share preview image (`/s/<token>/og.png`) is
  `cache-control: private, no-store`. Plain sign-out records the cookie's `jti` in
  `revoked_sessions` until it would expire, so a copy of that cookie stops working while other
  browsers stay signed in.

## Google Play closed test: /app, banner, final legal pages (2026-12-04)

- **`/app`** (public): the app is a Google Play closed test anyone can join: (1) join the
  `lapboard-testers` Google Group, (2) opt in at Play's testing URL, (3) install from the Play
  listing; or the APK from GitHub releases (updates itself). FAQ: 12 testers × 14 days rule, free,
  needs an account, Android only. URLs live in `components/landing/PublicFrame.tsx`.
- **Install banner** (`components/InstallBanner.tsx`): "Get the Android app — join the beta on
  Google Play" → `/app`. On the signed-out landing and in `AppShell`; hidden on `/app`, `/s/*`,
  `/live/<id>` and `/admin*` (`installBannerHidden`), and on iOS. Closing it sets
  `localStorage["lapboard.installBanner.dismissed"]`; it renders nothing until mounted (no inline
  script, CSP untouched). The landing's "Get the Android app" buttons go to `/app`.
- **`/privacy`, `/terms`**: final (no draft banner or placeholders), "Last updated: 2026-12-04".
  Operator Ari Cummings, Oregon; Play developer Artistech Endeavors; contact
  lapboard@nullsect0r.dev; single self-hosted server in Oregon, no off-site backups; processors
  Proton (mail), Esri (tiles; OpenStreetMap for the website's street layer), GitHub (APK), Google
  Play; 18+; Oregon law.
- **`/delete-account`** (public; Play's deletion URL): steps, email fallback, what is deleted and
  kept (email hash in the audit log), `#data` for partial deletion.
- Proxy: `/app` and `/delete-account` are public. Footer: App, Privacy, Terms, Delete account.
- Tests: `test/public-pages.test.ts`.

## The unified admin and two domains (2026-12-10)

Lapboard joins Ari's unified stack (aricummings.com `docs/unification.md`, milestone M3).

- **Two domains, one instance.** `lapboard.aricummings.com` (canonical) and
  `lapboard.nullsect0r.dev` serve the same container and data. `PUBLIC_URL` (the canonical one)
  drives every mail, share and pairing link; every page names it in `<link rel=canonical>`;
  no URL is built from the request's Host (the proxy's redirects are relative). Sessions are per
  host. Passkeys keep the RP ID `lapboard.nullsect0r.dev`; `GET /.well-known/webauthn` lists
  `https://lapboard.aricummings.com` as a related origin and verification accepts both origins
  (`WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `WEBAUTHN_RELATED_ORIGINS`; `lib/passkeys.ts`).
- **Internal admin API** (`/internal/admin/*`, `lib/internal-admin.ts`) for admin.aricummings.com
  on the private network: Bearer `LAPBOARD_ADMIN_TOKEN`, constant-time; no token, every route 404;
  any request that came through a proxy is 404 (X-Real-IP, Forwarded, or an X-Forwarded-For other
  than the single private/loopback address Next's server writes for a direct caller). Routes:
  `GET users?q=&limit=&cursor=`, `GET users/:id`, `POST users/:id/{disable,delete,verify-email,
  reset-2fa,view-as}`, `GET audit?before=&limit=`, `GET health`, `GET stats`. Dates are ISO 8601;
  `sessionCount` is recorded drive sessions; cursors are opaque strings. Every write takes
  `{actor: {id, email}}` and is audited with it (`audit.actor_ext`, migration 10).
- **View as from the unified admin.** `POST users/:id/view-as` → `{url, expiresAt}`: a signed
  token (HS256, sub-key `lapboard:view-as`), 60 seconds, single use (`view_as_tokens`), always on
  PUBLIC_URL's origin (503 `public_url` without it). Opening `PUBLIC_URL/admin-view?t=…` (GET/HEAD,
  as link scanners do) only checks it and shows one button; the button POSTs the token
  (same-origin only), which spends it. The browser then gets a 30-minute session whose cookie carries `va`
  (the staff member); a banner shows on every page; the proxy refuses every write except sign-out,
  the data exports and browser uploads; it never updates the user's last-seen. Issue, redemption
  and refusals are audited; a replayed or expired link gets a plain refusal page.
- **`/admin`** redirects (302) to `LAPBOARD_ADMIN_REDIRECT` when set
  (`https://admin.aricummings.com/lapboard`); unset, Lapboard's own admin works as before.
- **Closed test.** `/test` and the top of `/app` carry the shared TesterForm, which posts to
  `POST /api/testers`; that relays the JSON (≤ 8 KB) to `${ARI_API_INTERNAL}/internal/projects/
  lapboard/testers` with the shared token and `X-Client-IP`, and relays the answer (502 `upstream`
  after 5 s). Nothing about testers is stored in Lapboard.
