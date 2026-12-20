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
   mixed with a TrackAddict csv, or sent with a real `trackId`.
2. The `analyze` job (no new job kind: workers keep `WORKER_KINDS=analyze,render`) sees the `sim` file
   and runs `analyze_sim`: georef, 10 Hz trace with x/y/z and channels, distance, laps (0 = out lap,
   the last partial lap open), sectors from the sim's splits, g forces (the sim's accelerometer when it
   agrees with the driven path, its sign fixed by correlation), vmax.
3. `storeSimAnalysis` (`lib/sim.ts`): upserts the sim track and car, writes the session
   (`kind='sim'`, no real track), laps with `valid`/`starred`, sectors, the gzipped trace, auto-links
   a georef course to the user's matching real track, and queues the render when there's video.

`GET /api/device/sim?sim&track&layout&car` gives the companion the user's PB on that track and car
(valid laps) and the site's `maxClips`, so it can choose which laps to upload.

## Linking and comparing

`lib/sim-link.ts`. One link per user and sim track.

* **Georef link**: identity transform. Offered (and made automatically after a drive) when the
  user's real track's best line lies within a 40 m median of the sim line; the residual is that gap.
* **Fit link**: `lib/simfit.ts`, ICP with Umeyama similarity steps (rotation, uniform scale,
  translation) started from 12 headings or the user's start/finish marks, trimming the worst 10 %.
  Over 15 m mean residual the page warns.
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

## Privacy

Sim sessions are private like real ones; share links work (session kind; `simcompare` for the
compare view). Export-all-my-data includes `.lbsim` files; account deletion removes sim sessions
(cascade). Capture records only while a sim session is running; only chosen lap clips leave the PC.
