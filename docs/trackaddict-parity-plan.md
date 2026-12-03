# Lapboard app as a TrackAddict replacement: parity plan

Goal: the Lapboard Android app records drives itself, with feature parity with TrackAddict,
so no TrackAddict, no Shizuku and no export step. OBD-II and external GPS come later (as does
anything else that needs extra hardware).

Sources: HP Tuners support docs, racerender.com TrackAddict pages (Features, Getting Started,
Track List), and the user's own TrackAddict 5.0.5 logs. Items TrackAddict doesn't document
(delta bar, exact video options, dashboard channel list) are scoped from what the app visibly does.

## What TrackAddict does, and what we build

| Area | TrackAddict | Lapboard plan | Phase |
| --- | --- | --- | --- |
| Circuit mode | Lap timing at a start/finish line, sector splits, manual "tap at the line" when a track has no points | Same, plus line-crossing interpolation between GPS fixes (our post-processing already matches TrackAddict to 7 ms) | 1 |
| Segment mode | Point A to B (autocross, rally, drift), auto-start on movement when there's no start line | Same | 3 |
| Drag mode | Launch from a stop, 0-60/0-100, 60 ft / 330 ft / 1/8 / 1000 ft / 1/4 mile times and trap speeds, accelerometer auto-start | Same | 3 |
| 4x4 Trail | Low speed, pitch and roll | Same (from the accelerometer and gyro) | 3 |
| Raw data | Plain logging, no timers | Same | 0 |
| Live display | Configurable dashboard boxes, running timer, predicted lap (vs session best), theoretical best, best-lap flash, track map, video preview, landscape only | Same, plus a live **delta bar** against your all-time PB from the server (not just the session best) and sector colours (purple/green/yellow) in real time | 1 |
| Alerts | Configurable audible alerts | Tones plus optional spoken lap times ("13:28.9, PB by 0.6") | 5 |
| Video | Phone camera, resolution choice, file split at 4 GB, landscape level indicator | CameraX: 1080p/4K, 30/60 fps, stabilisation on/off, audio on/off, split at 4 GB | 1 |
| Logging | GPS (phone up to 20 Hz, usually 1 Hz), accelerometer, calculated brake, barometric pressure | GPS + accelerometer + gyroscope + barometer at 50-100 Hz, calculated brake; written in the same RaceRender CSV layout, so the server worker needs no changes | 0 |
| Tracks | 1000+ predefined circuits, proximity match when adding, set start/finish/sectors by GPS or satellite map, headings per point | Your tracks synced from the server, a map editor to place start/finish, splits and headings, and nearest-track auto-detect. TrackAddict's database can't be copied (it's their data); seed from OpenStreetMap raceways and add the rest on the map | 4 |
| Session review | Lap/sector times, fastest sector highlight, theoretical best, acceleration times, stats, graphs, map, lap compare, video playback with overlays | Same screens in the app, plus the full website view. Overlay playback draws live over the video; the burned-in video still comes from the server render | 2 |
| Export | CSV (RaceRender), GPX, KML, VBO, overlay video (iOS), WiFi/USB transfer | CSV, GPX, KML, VBO via the share sheet, and **automatic upload to Lapboard** (the reason for all this) | 2 |
| Storage | Internal / external / SD, Android/data folder | App storage with a size readout and "delete after upload and render" | 5 |
| Settings | Units, auto start/stop per mode, storage, dashboard, alerts | Same | 5 |
| Live telemetry | Premium: stream to Live.RaceRender.com, follow others | Stream to a live page on your Lapboard server | Later |
| External cameras | GoPro/VIRB/360fly start/stop over WiFi | Later (extra hardware) | Later |
| OBD-II, NBP, external GPS | Many adapters, DTC scan, channels | Later, as you asked. The website and worker already handle the extra channels | Later |

## Phases

Estimates are in working sessions like the one that built Lapboard (a few hours each), plus test
drives. The driving is the real schedule: timing logic is only proven on the road.

**Phase 0: recorder core (2-3 sessions).**
Foreground service (camera + location + data sync), wake lock, sensor capture at 50-100 Hz,
GPS from the platform's GPS provider (raw `LocationManager`, not the fused one, for timestamps),
writing the RaceRender CSV and header exactly as TrackAddict does, crash-safe (flush every second;
a killed recording keeps everything up to the kill). Raw mode works at the end of this phase.
*Test:* one drive logged by both apps side by side, then the CSVs compared.

**Phase 1: Circuit mode and the live dash (4-6 sessions, 2-3 drives).**
Line-crossing detection with heading checks and interpolation, sector splits, predicted lap and
delta bar (distance-based against a reference lap), best-lap flash, dashboard boxes, live map,
CameraX recording with preview, landscape layout, the 4 GB split. This is the bulk of the work,
and the part where TrackAddict is hardest to beat.
*Test:* Willamina Loop laps timed by both apps at once; target within 0.05 s of TrackAddict.

**Phase 2: review, export, upload (2-3 sessions).**
Session list, laps and sectors with colours, graphs, map, lap compare, video playback with a
drawn overlay, exports (CSV/GPX/KML/VBO), and native upload to Lapboard with no Shizuku,
resumable on Wi-Fi, with "render on server" status. The current uploader screens fold into this.

**Phase 3: the other modes (2-3 sessions, 1-2 drives).**
Segment, Drag (with accelerometer auto-start and trap speeds), 4x4 Trail, and auto start/stop
per mode. The website gets drag/segment views (run times, 0-60, traps) at the same time.

**Phase 4: tracks (2-3 sessions).**
Map editor (MapLibre; satellite tiles need a provider key, e.g. MapTiler's free tier), track sync
both ways with the server, nearest-track detection when you start recording, OSM raceway seed list.

**Phase 5: polish (2-3 sessions).**
Tones and spoken lap times, settings, storage management, battery and heat (4K recording plus GPS
for 30 minutes heats phones; fall back to 1080p if thermal status climbs), accessibility, and the
first Play-style release build.

**Later:** OBD-II (Bluetooth/BLE ELM327/STN, OBDLink), external Bluetooth GPS (NMEA over SPP,
10-25 Hz), GoPro control, live telemetry, NBP.

**Total: roughly 15-21 sessions plus 5-8 test drives.** At a few evenings a week that's about
4-8 weeks to drop TrackAddict, with phases 0-2 alone (about 9-12 sessions) already replacing it
for your Circuit use on Willamina Loop.

## Risks

- **Phone GPS is 1 Hz.** TrackAddict has the same limit; interpolation is what makes timing
  accurate, and our math already does it after the drive. Doing it live with one fix per second
  is the core risk of Phase 1. An external 10 Hz GPS (later) removes it.
- **Recording reliability.** Camera plus GPS plus sensors in a foreground service for 30+ minutes
  must survive the screen turning off, calls, heat and low memory. Plan for crash-safe files from
  day one (Phase 0).
- **Video and sensor sync.** The overlay needs CSV time 0 = first video frame, which TrackAddict
  guarantees. We use the camera's frame timestamps against the sensor clock (both are
  `elapsedRealtimeNanos`) to keep it exact.
- **Track data.** We can't reuse TrackAddict's track list. For your own driving this doesn't
  matter (you set the points once); for "1000+ tracks" parity it's an OSM-plus-manual effort.
- **Android limits.** Android 14+ foreground-service types (camera, location) need declarations
  and runtime prompts; a "dataSync" upload is capped at 6 hours a day on Android 15. Neither
  blocks the plan.

## What stays the same

The website, the worker, the overlay renderer and the upload protocol don't change: the app writes
TrackAddict's CSV format, so every past and future session renders the same way.
