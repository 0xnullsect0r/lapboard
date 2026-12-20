# LAPBOARD

A self-hosted logbook for TrackAddict drives: lap and sector times per track, personal bests,
and a telemetry overlay video rendered on the server for every session.

```
 phone (Lapboard app) ──upload──┐                     ┌──── server (docker compose) ────┐
 browser /upload ───────────────┼──▶ reverse proxy ──▶│ web (Next.js + SQLite) ◀──┐      │
 laptop racerender.py push ─────┘                     │   │ /data                 │ jobs │
                                                      │ worker (analysis, ffmpeg) ─┘      │
                                                      │ updater (follows GHCR releases)   │
                                                      └───────────────────────────────────┘
```

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js app: board, tracks, sessions, upload, settings, accounts, device, worker and internal admin APIs. |
| `apps/worker` | Python worker: lap/sector analysis and the overlay renderer (pycairo + ffmpeg), the same code `/racerender` uses. |
| `apps/sim` | Lapboard Sim: the Assetto Corsa app (`ac-app`), the desktop companion (`companion`), release packaging. |
| `apps/android` | Lapboard for Android: pairs with the site, lists TrackAddict recordings, uploads them (resumable), optional auto-upload over Wi-Fi. |
| `infra/` | Dockerfiles. |
| `docs/upload-protocol.md` | Pairing, chunked uploads, workers. |

## What it does

- **Board** for the default track: best lap, theoretical best (sum of best sectors), sector bests
  and usual times, best-lap progress chart, fastest laps as timing strips, recent sessions.
- **Tracks** come from the name TrackAddict gives each recording; several tracks, one default.
  A new set of split points starts a new timing layout, since its sector times aren't comparable.
- **Sector colours**, the same in the video and on the site: purple = personal best, green = within
  the margin (3% by default) of your usual time, yellow = slower, grey = nothing to compare or a missed split.
- **Session page**: the overlay video, laps with sector strips, map, lap compare (speed and running
  delta by distance, against your PB from another session), notes and car.
- **Overlay video** rendered automatically after upload: speedometer, G-force, track map, lap timer,
  sectors, elevation. New data fields (OBD-II, external GPS…) are detected; the session page asks once
  how to show each, and the render waits for that answer.
- **Phone app**: one tap per recording; with Shizuku it reads TrackAddict's folder directly and can
  upload finished drives by itself on Wi-Fi. Without Shizuku, share the files from TrackAddict to Lapboard.
- **Sim Racing** (`/sim`): the free Lapboard Sim kit (an Assetto Corsa app plus a desktop companion
  for Windows and Linux) records sim laps with video and every channel; they show up with the
  overlay, inputs and tyre tabs, sim track boards (valid laps only), and a **Sim vs real** comparison
  against your real laps on the same road (exact for Lapboard Courses like Willamina Loop, fitted for
  any other track). Sim sessions never touch your real boards. See [docs/spec/sim.md](docs/spec/sim.md).
- **Navigate** (phone app): swipe to Navigate on the Record tab, pick a destination, Go. Turn-by-turn on
  an OpenStreetMap street map (MapLibre, our own dark style, OSRM routes, Nominatim search, all
  self-hostable) while the dashcam, GPS and sensors record as usual. The trip stays on the phone.
  See [docs/spec/navigate.md](docs/spec/navigate.md).

## Deploy

```sh
mkdir lapboard && cd lapboard
curl -fsSLO https://github.com/0xnullsect0r/lapboard/releases/latest/download/docker-compose.yml
curl -fsSL https://github.com/0xnullsect0r/lapboard/releases/latest/download/default.env.example -o .env
# edit .env: SECRET_KEY and WORKER_TOKEN (openssl rand -hex 32 each), PUBLIC_URL, SMTP_*, BIND_ADDR, APP_PORT
docker compose up -d                      # data lives in the lapboard_data volume
```

`PUBLIC_URL` is required (e.g. `https://lapboard.example.com`): links in mail, share links and
every page's canonical address use it and never the request's Host header. Without it the server
sends no mail and passkeys are off, and admin → Health shows why. Passkeys are bound to their RP ID
(`WEBAUTHN_RP_ID`, by default PUBLIC_URL's host): changing that later makes stored passkeys
unusable. Behind Nginx Proxy Manager keep `TRUST_PROXY=true`: the client address is taken from
`X-Real-IP` (or the rightmost `X-Forwarded-For` hop), which NPM sets from the connection.

Point the reverse proxy at `http://<BIND_ADDR>:<APP_PORT>` and serve it over HTTPS (the session
cookie is `Secure`). Allow large request bodies or at least 64 MB per request: uploads are sent in
8 MB chunks, so no long timeouts are needed.

**First login:** a new install shows `/setup`, where you make the first account (the admin). It is
only there while nobody can sign in, so do it before opening the proxy to the internet. A site that
already holds data nobody can sign in to (an old install whose default login was never changed)
is only claimed with `SETUP_TOKEN` from `.env`; set it, restart, enter it on `/setup`, then remove it. Everyone
else signs up at `/signup` and confirms their email (without SMTP settings the confirmation link is
printed to the web container's log). See docs/spec/accounts.md.

**Images:** make the GHCR packages `lapboard-web` and `lapboard-worker` public, or `docker login ghcr.io` on the server.

### Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `SECRET_KEY` | (required) | Signs sessions, encrypts 2FA secrets (≥ 32 characters; `JWT_SECRET` is its older name). |
| `WORKER_TOKEN` | (required) | Shared secret between web and the render worker(s). |
| `PUBLIC_URL` | (required in production) | The site's canonical address. Mail, share and pairing links, `<link rel=canonical>` on every page, the view-as link. Never the request's Host. |
| `WEBAUTHN_RP_ID` | see below | The passkey relying party ID (a host name). |
| `WEBAUTHN_ORIGINS` | see below | Origins allowed to use those passkeys, comma-separated. |
| `WEBAUTHN_RELATED_ORIGINS` | see below | Origins served at `/.well-known/webauthn` (WebAuthn Related Origin Requests), comma-separated; `none` = none (404). |
| `LAPBOARD_ADMIN_TOKEN` | unset | Bearer token of the internal admin API (`/internal/admin/*`) and of the tester sign-up relay (≥ 32 characters, `openssl rand -hex 32`). Unset: those routes are 404 / 503. |
| `LAPBOARD_ADMIN_TOKEN_FILE` | unset | A file holding that token (Docker secrets), read when `LAPBOARD_ADMIN_TOKEN` is unset. |
| `LAPBOARD_ADMIN_REDIRECT` | unset | When set, `/admin` and `/admin/*` redirect (302) there (e.g. `https://admin.aricummings.com/lapboard`); unset, Lapboard's own admin works. |
| `ARI_API_INTERNAL` | `http://api:8082` | The main site's API on the private network; `POST /api/testers` forwards closed-test sign-ups to its `/internal/projects/lapboard/testers`. |
| `PROJECTS_URL` | `https://www.aricummings.com/api/projects` | Where the CrossNav's list of sites is read (cached 10 min); `off` uses the list in `vendor/brand/projects.ts`. |
| `SETUP_TOKEN`, `SMTP_*`, `MAIL_FROM`, `TRUST_PROXY`, `COOKIE_SECURE`, `TZ` | | As in `.env.example`. |

**Passkey defaults.** With `PUBLIC_URL` on `lapboard.aricummings.com` or `lapboard.nullsect0r.dev`
and the three `WEBAUTHN_*` unset or empty: RP ID `lapboard.nullsect0r.dev` (where the existing passkeys were
made), origins `https://lapboard.nullsect0r.dev,https://lapboard.aricummings.com`, related origin
`https://lapboard.aricummings.com`. On any other host: PUBLIC_URL's host and origin, nothing related.

### Two domains, one instance

`lapboard.aricummings.com` (canonical, `PUBLIC_URL`) and `lapboard.nullsect0r.dev` are the same
container and data; point both proxy hosts at it. Sessions are per host. Every page names the
canonical address. Existing passkeys work on lapboard.nullsect0r.dev, and on
lapboard.aricummings.com in browsers with Related Origin Requests; password + TOTP works everywhere.

### The unified admin

admin.aricummings.com manages Lapboard's users through `/internal/admin/*` on the private Docker
network (`http://lapboard-web:3000`), with `Authorization: Bearer $LAPBOARD_ADMIN_TOKEN`. A request
that came through a reverse proxy (X-Real-IP, Forwarded, or a proxy's X-Forwarded-For) is refused,
so the API is never reachable through the public host. Routes and shapes: docs/spec/accounts.md,
"The unified admin and two domains". Every write is in Lapboard's audit log with the staff member.

### Look

The website uses the shared design system of Ari's sites (aricummings.com `packages/brand`,
vendored at a pinned commit in `apps/web/vendor/brand`; `scripts/sync-brand.sh <commit>` updates it,
CI checks the pin and runs the shared style guard). See docs/spec/design.md.

### Updates

Like fleetboard: push a `v*` tag and the release workflow tests everything, publishes both images to
GHCR, builds the signed APK and cuts a GitHub Release. The `updater` service checks GHCR every
`UPDATE_INTERVAL` seconds and recreates web and worker when `:latest` moves. Database migrations
only add, and run when web starts. Pin a version with `LAPBOARD_TAG=v0.2.0`.

### Rendering

The bundled worker renders on the CPU (libx264). `WORKER_CPUS` caps it; `RENDER_JOBS` sets parallel
segments. Quality and whether to keep the original phone video are in Settings. A faster machine can
take render jobs too: run the worker there with `LAPBOARD_URL`, the same `WORKER_TOKEN` and
`WORKER_KINDS=render`; it uses NVENC when present.

## Phone app

Install `Lapboard-<version>.apk` from the latest release. Open the site's Settings → Devices,
tap **Pair a phone**, then enter the address and code in the app (or tap **Open in the Lapboard app**
on the phone). Android keeps `Android/data` private, so for one-tap and automatic uploads start
[Shizuku](https://shizuku.rikka.app/) (Wireless debugging, once per reboot) and allow Lapboard in it.

## Develop

```sh
cd apps/web && pnpm install && pnpm dev            # needs .env.local: SECRET_KEY, WORKER_TOKEN, COOKIE_SECURE=false
node scripts/seed-demo.mjs --url http://localhost:3000   # demo data on a fresh instance (WORKER_TOKEN in the env)
cd apps/worker && LAPBOARD_URL=http://localhost:3000 WORKER_TOKEN=… LAPBOARD_DATA=../web/.data python3 -m lapboard_worker.worker
cd apps/android && ./gradlew assembleDebug
```

Tests: `pnpm test` (web), `python -m pytest apps/worker/tests` (golden lap times from real logs, skipped
without them), `docker compose -f docker-compose.yml -f docker-compose.build.yml up` for the full stack.
