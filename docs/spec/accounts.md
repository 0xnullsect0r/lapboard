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
address, 2FA turned on/off, new passkey, account deleted, storage at 90 %.
Without SMTP configured (self-host/dev), mails are logged and verification links printed to the
server log; admin can mark a user verified.

## Storage, quota and retention

- `lib/quota.ts`: bytes used per user = files (raw csv/video, received bytes) + renders + exports.
  Cached per user, recomputed on upload chunk / render done / delete.
- Upload start (`POST /api/device/uploads`, `/api/uploads`) checks declared sizes: video over the
  remaining quota → `507 {"error":"Your 50 GB of storage is full…", "quota":…}`; telemetry is never
  refused for quota. Global guard: video refused when disk free < its size + 10 GB (507 "The server
  is short of space"); admin health turns red below 20 GB.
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
| `POST /api/device/uploads` | `507 {"error": "<plain sentence for the user>", "quota": …}` when a declared video won't fit; the same body without the video must then succeed. Telemetry never 507 for quota. |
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
