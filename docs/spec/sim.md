# Sim racing

Lapboard's Sim Racing section (`/sim`): laps driven in a racing sim show up like real drives, with lap
video, the overlay, every channel the sim logs, and a comparison against real laps on the same road.
Free for every account. Assetto Corsa first; the data model and the companion are sim-agnostic so
BeamNG (and others) plug in as adapters. Plan and decisions: `PLAN-SIMRACING` (approved 2026-12-20).

```
 Assetto Corsa (Windows, or Proton on Linux)
   apps/python/lapboard ── UDP 127.0.0.1:9777, JSON, 20 Hz ──▶ Lapboard Sim companion (desktop)
   (ac API + acpmf_* shared memory)                             recorder · screen capture · lap clips
                                                                .lbsim + clips → resumable HTTPS upload
                                                                              │
                                                     web (/api/device/uploads) ┴─ jobs ─▶ worker (analyse, overlay)
```

## Data model

A sim session is an ordinary `sessions` row with `kind = 'sim'` (migration 12). It reuses laps,
sectors, traces, files, jobs, the overlay renderer, lap compare and corners. It never has a
`track_id`/`layout_id` (those are real roads), so real boards, PBs, theoretical bests and track
stats can't see it; the `TIMED` filter in `lib/data.ts` also tests `kind = 'real'`, and the session
lists (`searchSessions`, `listSessions`) show real sessions unless asked for `kind: 'sim' | 'all'`.

| Table / column | What |
| --- | --- |
| `sessions.kind` | `'real'` (default) or `'sim'`. |
| `sessions.sim`, `sim_track_id`, `sim_car_id` | Which sim, track and car. |
| `sessions.video_offset_s` | Telemetry vs video nudge (s, + = telemetry later); saving re-renders. |
| `sim_tracks` | Game content shared by every user: `(sim, key, layout)` unique, name, length, sector count, `georef` (only from the registry). |
| `sim_cars` | `(sim, key)` unique, display name. |
| `track_links` | Per user: sim track → one of their real tracks, `method` `georef`/`fit`, `transform`, `residual_m`. |
| `laps.valid`, `laps.starred` | The sim's own cut flag (real laps: always 1) and the driver's star. |
| `traces.enc` | `json`, or `gzip` (base64 of gzipped JSON) for sim traces, which carry world x/y/z and channels. Read through `lib/trace-store.ts`. |
| `devices.kind`, `pair_codes.kind` | `phone` or `sim` (a PC running the companion). |
| `shares.kind` | gains `simcompare` (the table is rebuilt; a backup is written first). |

Best lap, sim boards and theoretical bests use **valid** laps only. A sim track's board can be
filtered by car (`?car=`). Sector colours compare against valid laps on the same sim track and car.

## The `.lbsim` session file (v1)

gzip JSON written by the companion (`apps/sim/companion/lapboard_sim/recorder.py`), validated by
the worker (`apps/worker/lapboard_worker/sim.py`, limits below) and again by the web's analysis schema.

```
{ v:1, sim:"ac", simVersion, appVersion, companionVersion, id:<uuid>,
  track:{key, layout, name, lengthM, sectorCount}, car:{key, name}, startedAt:<unix s>, hz:20,
  t:[s], x:[m], y:[m], z:[m], spd:[m/s], ch:{<channel>:[…]},
  laps:[{num, startT, endT, timeS, valid, starred, sectors:[s…]}],
  clips:[{lap, videoStart, startT, dur}], video:{fps, w, h, backend, t0} }
```

* `t` is the companion's monotonic clock from the first sample. A lap's `startT`/`endT` are the
  line crossings on that clock (receipt time − the sim's "time since the line"), `timeS` is the
  sim's own lap time, unchanged: website lap times equal the sim's to the millisecond.
* AC world axes: x east, y up, z south.
* Channels are a shared registry, `lib/sim-channels.ts` (names, units, overlay column, widget) and
  its Python mirror in `lapboard_worker/sim.py` (`test/sim.test.ts` checks they agree): inputs
  (`thr brk clu` 0..1, `steer` °), `gear` (−1 R, 0 N), `rpm`, `boost`, `fuel`, g (`glat glong gvert`),
  `heading`, aids (`abs tc drs ers`), `spline`, `pit`, `offtrack`, `damage`, and per wheel
  (`FL FR RL RR`) `tyreTemp tyrePress tyreWear slip load brakeTemp susp`.
* `clips`: the uploaded video is the chosen lap clips joined; `videoStart` is where each starts in it,
  `startT` its first frame on the telemetry clock.

Validation (worker): gzip ≤ 256 MB, JSON ≤ 1 GB, every array the same length and finite, time never
goes backwards, ≤ 6 h, ≤ 2,000 laps, ≤ 50 clips, known sim. Web: the analysis schema (`SimBlock` in
`lib/sim.ts`) and the usual upload size caps (`sim` files ≤ 256 MB).

## Georef

`lib/sim-georef.ts` (and `GEOREF` in the worker) is a curated, code-only registry: a sim track there
maps every sample to a real latitude/longitude/altitude, so the map, corners, speed map and compare
work unchanged and the session page shows the line on satellite imagery. Users can never set it.

* `ac:willamina_loop:` UTM 10N: east = x + 463230, north = 4995500 − z, alt = y + 63
  (`willamina-loop/build/geom.json`). UTM maths: `lib/utm.ts` / `sim.py`, identical formulas.
  Tests: the AC origin maps to the UTM origin; the track's own AI line lands on the averaged real GPS
  line (median < 3 m; the road centre is 1.6 m from the driven line).

Tracks without georef get a flat stand-in (`lat = −z/111320`, `lon = x/111320`, `trace.geo = false`):
the SVG maps work, the satellite speed map is hidden, nothing is compared with real laps until the
track is linked.

## Ingest and analysis

1. The companion pairs as a `sim` device and uploads `<name>.lbsim` (+ `<name>.mp4`, the joined lap
   clips) through the normal upload protocol (`docs/upload-protocol.md`), session name
   `Sim-YYYYMMDD-HHMMSS-<uuid8>`. A `.lbsim` can also be dropped on `/upload`. A sim file can't be
   mixed with a TrackAddict csv, or sent with a real `trackId`. A session never changes kind: a
   `.lbsim` under an existing real session's name, or a csv/tad under a sim session's name, is refused
   (400) before any file row is touched.
2. The `analyze` job (no new job kind: workers keep `WORKER_KINDS=analyze,render`) sees the `sim` file
   and runs `analyze_sim`: georef, 10 Hz trace with x/y/z and channels, distance, laps (0 = out lap,
   the last partial lap open), sectors from the sim's splits, g forces (the sim's accelerometer when it
   agrees with the driven path, its sign fixed by correlation), vmax.
3. `storeSimAnalysis` (`lib/sim.ts`): upserts the sim track and car, writes the session
   (`kind='sim'`, no real track), laps with `valid`/`starred`, sectors, the gzipped trace, auto-links
   a georef course to the user's matching real track, and queues the render when there's video.
   A re-analysis keeps stars set on the website (a lap is starred if the `.lbsim` or the site says so).
   **Validation** (web, `Analysis` in `lib/ingest.ts`, matching the worker's `MAX_DURATION`): every
   number finite (zod 4 refuses NaN/±Infinity); for sim analyses `duration_s` ≤ 6 h (21,600 s), lap
   and sector times in (0, 6 h], laps inside the session, the trace columns `t/lat/lon/spd/x/y/z`
   arrays of finite numbers and `t` spanning at most 6 h; at most 2,000 laps. Real analyses keep no
   duration cap.

`GET /api/device/sim?sim&track&layout&car` gives the companion the user's PB on that track and car
(valid laps) and the site's `maxClips`, so it can choose which laps to upload.

## Linking and comparing

`lib/sim-link.ts`. One link per user and sim track.

* **Georef link**: identity transform. Offered (and made automatically after a drive) when the
  user's real track's best line lies within a 40 m median of the sim line; the residual is that gap.
* **Fit link**: `lib/simfit.ts`, ICP with Umeyama similarity steps (rotation, uniform scale,
  translation) started from 12 headings or the user's start/finish marks, trimming the worst 10 %.
  Over 15 m mean residual the page warns.
* **Linking UI** (`SimLinkPanel` on `/sim/tracks/[id]`): pick the real track → **Next** loads both
  lines (`GET /api/sim/tracks/[id]/link?track=`: the sim best lap and the real reference line,
  thinned to 600 points, start/finish first, in driving order; `lib/sim-link-lines.ts`). Both are drawn
  side by side (`LinePick`) with direction chevrons and a start/finish flag.
  - Georef: the flags are pre-filled (the start of each lap); the user confirms both go the same way
    round → `POST {trackId, method:"georef"}`.
  - Fit (any other track, or "Fit instead"): the user clicks each map (arrow keys nudge) to put the
    flag on the start/finish and confirms the direction → `POST {trackId, method:"fit", marks:{sim:[x,z],
    real:[lat,lon]}}`. The result step shows the mean gap and warns above 15 m; **Mark again** redoes
    it, and a linked fit track offers **Re-mark**.
* `geoTrace()` gives a sim trace real coordinates (georef as is, fit through the transform), after
  which lap compare, corners and sector layout run on the real track's distance axis.

## Website

* Nav **Sim Racing** (`/sim`, desktop nav; the phone tab bar keeps its five sections).
* `/sim`: recent sim sessions, sim tracks, the kit card until a sim PC is paired.
* `/sim/tracks`, `/sim/tracks/[id]`: like a real track's board (best, theoretical, sectors,
  progress, fastest laps, cars filter) plus the real-track link panel.
* `/sim/sessions/[id]`: video with per-lap jump buttons and the sync nudge, readouts, driven line,
  laps with the Invalid badge and ★, the **Telemetry** tabs (inputs, tyres, brakes, fuel, car &
  setup; small multiples by distance, one crosshair, a second lap dashed), the satellite speed map
  and corners on georef tracks, lap compare against the sim PB. `/sessions/[id]` redirects here.
* Settings → Devices: **Pair a sim PC** next to Pair a phone.
* `SessionList` links sim rows to `/sim/sessions/…` with a SIM tag.
* Board `/`: a **Sim racing** tile (`SimHomeTile`, data `homeSimTile()`), only when the user has sim
  sessions: the newest three with the SIM tag, track, date, car, laps and best lap, and a link to
  `/sim`. The real track board above it is unchanged.

## Assetto Corsa app and UDP protocol

`apps/sim/ac-app/lapboard/` (Python 3.3, no CSP needed). AC's embedded Python lacks `_socket`, so the
app ships CPython 3.3.5's `_socket.pyd` in `stdlib64/`; it also aliases the `idna` codec to ASCII
(socket encodes every host with idna, whose `unicodedata` dependency AC lacks). It reads the `ac` API
(position, speed, inputs, gear, rpm, g, lap count, current lap time, splits, LapInvalidated) and the
`acpmf_physics/graphics/static` shared memory with `mmap` + `struct` (tyres, brakes, fuel, aids,
damage, sector count, AC version), and sends JSON datagrams to `127.0.0.1:9777`:

| `m` | When | Fields |
| --- | --- | --- |
| `hello` | every 2 s (heartbeat) | `v sid app sim simVersion track layout trackName lengthM car carName sectors` |
| `f` | 20 Hz while live | `sid q lap lt pos inv x y z spd ch{…}` (`lt` = ms since the line) |
| `lap` | lap completed | `sid num timeS sectors valid lt` |
| `star` | "Keep this lap" button | `sid lap` |
| `end` | app shutdown | `sid` |

The companion answers each hello with `{"m":"ack","rec","paired","video","msg"}`; the in-game widget
shows "Companion not running" without one. A lap is invalid if the app's flag or any sample of the
lap carried AC's invalid flag. Tested live on AriPC (Proton GE 11, CSP 0.3.1, Magione): lap times on
Lapboard equal AC's to the millisecond (90.186 / 89.802), sector splits sum exactly.

Test-only: `apps/sim/ac-app/test/lapboard_autotest` (CSP Lua) turns on CSP autopilot so a session
drives itself; AC can run in an isolated KWin session with `PROTON_ENABLE_WAYLAND=1`.

## Companion

`apps/sim/companion` (Python 3.12, standard library plus optional pystray/pillow/keyring): adapter →
`Recorder` (sessions start on the first sample after a hello, end on `end`, a new `sid`/car/track,
or 20 s of silence) → capture → lap clips → `.lbsim` → `UploadQueue` (one folder per session under
the data dir, resumable, backs off to 5 min while offline, 4xx shown as failed, folders and the
local recording deleted `keep_days` after upload). Window: Status (pair, sim, recording, last lap,
★), Sessions (queue, open on Lapboard, push other laps' video, retry), Settings. `--headless` for no window.

## Video

**Capture** (`lapboard_sim/capture/`), one file per session, started on the session's first sample
and stopped when it ends. Each backend dates the first frame on the telemetry clock (`t0`):

| Backend | OS | How t0 is known |
| --- | --- | --- |
| `gsr` gpu-screen-recorder | Linux (Wayland/X11, KMS, NVENC/VAAPI) | `-write-first-frame-ts`: the first frame's CLOCK_MONOTONIC, exact |
| `ddagrab` ffmpeg desktop duplication | Windows | `-use_wallclock_as_timestamps 1 -copyts`: the file's start is the first frame's wall time; minus the companion's wall−monotonic offset |
| `x11grab` ffmpeg | X11 Linux | same as ddagrab |
| `obs` OBS websocket v5 | any | `GetRecordStatus.outputDuration` right after `StartRecord` |

Recordings are H.264, keyframe every second, 8 Mbps, 1080p60 by default (720p/30 selectable; the
site's admin limits cap them). `sync.py` cross-checks the picture's sideways motion against the
car's yaw rate and corrects only clocks the backend is unsure of (OBS, old gsr), on a clear match.

**Clips** (`video.py`): each chosen lap is cut with `ffmpeg -c copy` from the keyframe at or before
(lap start − 1 s) to lap end + 1 s; the real start is measured from the copy (ffmpeg may land a
keyframe earlier than asked, which would put the overlay a second off). Clips are joined into
`<name>.mp4`; the `.lbsim` clip table says where each lap sits. Which laps: `policy.py` (best valid,
faster than the PB from `/api/device/sim`, starred; at most `maxClips`; with no valid lap, the
fastest). The full recording stays on the PC `keep_days` so other laps can be pushed later
(Sessions → Push laps; the re-upload sends `replace: true`, since a changed `.lbsim` can keep its size).

**Render** (`do_render_sim` in the worker): the joined video is split back into clips; each gets a
telemetry CSV (`sim.clip_csv`: Time 0 = its first frame, `video_offset_s` applied, the clip's lap
numbered as itself, the padding before it as an out lap, lap boundary rows at their exact times) and
the normal overlay, then the rendered clips are joined into `overlay.mp4`. Sim columns are
pre-declared channels (`simChannelConfigs`), so a sim render never waits for a display choice; gear
and RPM get the usual tiles, and the overlay adds an **Inputs** panel (throttle/brake/clutch bars,
steering wheel, ABS/TC lights) and a **Tyres** panel (four corners, core temperature and pressure).
Raw video retention (4 days after the overlay), quota and the disk guard are the normal ones: the
joined clips are the session's `video` file.

Each backend also has a `display_latency`: how long before its capture time the captured frame was
drawn. Composited captures (gsr KMS, OBS) read the screen after the compositor: 50 ms; x11grab reads
the X server directly: 0. Override with `extra.latency_ms` in the companion settings.

Tested against AC's own HUD lap timer in the same video frame:
* AriPC, AC in an isolated KWin session on a rootful Xwayland, x11grab, Willamina Loop (9-minute
  lap): overlay 4:57.392, HUD 4:57.398 (6 ms).
* Laptop, Hyprland, AC fullscreen under Proton GE, gpu-screen-recorder (KMS), Magione: 58 ms before
  the latency correction, 8 ms after (the motion check agreed with the gsr clock to 8 ms).

## Admin

Admin → Health → **Sim racing**: sim sessions, drivers, sim render queue, sim raw/overlay/telemetry
storage, and the switches (`lib/sim-settings.ts`, global `settings` rows `sim.*`): sim video on/off,
max resolution (1080/720) and frame rate (60/30), lap clips per session (default 5), and the
**auto-throttle** threshold `autoThrottleQueue` (default 5, 0 = off): a sim clip render queued
(`enqueueSimRender`: after analysis, the offset nudge, or Render again) while more than that many sim
renders are already waiting gets `maxFps: 30` in its job `opts`. The worker claim sends sim renders
`render.maxFps` = min(admin max frame rate, the job's `maxFps`); the worker renders at most that. Health
shows "auto-throttle on: new renders at 30 fps" while the queue is over the threshold.
The offset nudge re-renders only while the raw clip is kept; after retention it saves and says the
overlay can't be re-rendered (`rerender: false` from `POST /api/sim/sessions/[id]`).
Settings → **Sim racing**: the user's upload policy, which the companion follows when its own is
`auto` (the default).

## Distribution

`release.yml` builds, on a `v*` tag: `lapboard-sim-ac-app.zip` (`packaging/build_ac_zip.sh`, version
stamped), `LapboardSim-windows-x64.exe` (PyInstaller on windows-latest, BtbN ffmpeg/ffprobe bundled,
unsigned, smoke test) and `LapboardSim-x86_64.AppImage` (PyInstaller + appimagetool, smoke test),
attached to the GitHub Release; `/sim/download` links to `releases/latest/download/<asset>`. The
course zips (`willamina_loop.zip`, `packaging/build_course_zip.sh`; its source repo isn't on GitHub)
live on the `courses` release (not marked latest) and the release job copies them into every
release, so `releases/latest/download/willamina_loop.zip` keeps working. The companion checks the latest release on start (`updater.py`).

The Android app lists sim sessions (`GET /api/device/sessions?kind=all`) with a SIM badge and an
All / Real / Sim filter; they open like real sessions. Older apps get real sessions only.

## Privacy

Sim sessions are private like real ones; share links work (session kind; `simcompare` for the
compare view). A `simcompare` link shows exactly the two shared laps: when either is gone or the real
lap is no longer on the linked track (re-link, move, delete) it says "no longer available" and never
falls back to another lap. Export-all-my-data includes `.lbsim` files, the sessions' `kind`, `sim`,
`sim_track_id`, `sim_car_id`, `video_offset_s`, and the user's `track_links` (in tracks.json); account deletion removes sim sessions
(cascade). Capture records only while a sim session is running; only chosen lap clips leave the PC.
