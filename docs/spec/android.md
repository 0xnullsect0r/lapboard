# Android app spec (Lapboard: TrackAddict replacement)

Kotlin, Jetpack Compose (Material 3 as a base, styled per [design.md](design.md)), min SDK 29,
target 36. Package `dev.nullsect0r.lapboard`. Modules: `:core` (pure Kotlin/JVM, see
[core-api.md](core-api.md)) and `:app`. Existing uploader code (pairing, Shizuku import, upload
worker) is kept and folded into the new structure.

## Navigation

Bottom bar with four destinations (icons + labels, 48dp targets): **Record**, **Sessions**,
**Tracks**, **Settings**. First launch without pairing shows **Pair** first (skippable: recording
works offline; uploads wait until paired). Deep link `lapboard://pair?...` opens Pair.

The recording screen is full-screen landscape and hides the bottom bar.

## 1. Pair (exists; restyle)

Server URL field (prefilled `https://`), 8-char code field (auto-uppercase, monospace, 4-4
grouping), **Pair**, **Skip for now** (ghost). Errors inline. "Plain http" warning. Success →
Record tab with a toast "Paired as Pixel".

## 2. Record tab → Setup screen (portrait or landscape)

Top: title "Record", subtitle the selected mode.

**Mode picker** (horizontal segmented chips): Circuit · Point to point · Drag · Trail · Raw.
(Phase 0–2 ship Circuit and Raw enabled; the others show "Coming in a later update" and are
disabled with that reason.)

**Track card** (Circuit / Point to point):
- Shows the selected track's name, sector count, best lap, distance from you ("You're 2.1 km
  from the start/finish").
- **Auto** chip: when on (default), the app picks the nearest track whose finish is within 2 km
  when recording starts; the card says "Auto: Willamina Loop (nearest)".
- **Change** → Track picker sheet: search, list sorted by distance (name, distance, sectors,
  best lap), "New track here" (creates a track at your location → Track editor), "No track
  (just log)".
- No definition: card warns "This track has no timing points. Set them in Tracks, or tap at
  the line during your first lap" and enables **Tap-at-line** mode (TrackAddict behaviour: a big
  "MARK START/FINISH" button on the recording screen the first time; saved to the track).

**Video card**: camera preview thumbnail (16:9), **Video** toggle, resolution chips 1080p / 4K
(disabled if the camera can't), frame rate 30 / 60, **Stabilization** toggle, **Audio** toggle.
Shows "≈ 2.1 GB per 15 min · 54 GB free (6 h 20 min)".

**Readiness checklist** (each row: icon, text, state colour; tapping a failed row fixes it):
- Location permission (precise) → requests it.
- GPS fix: "Waiting for GPS…" → "GPS ready · ±4 m · 1 Hz" (green when accuracy ≤ 10 m).
- Camera + microphone permission (only if Video/Audio on).
- Notifications permission (for the recording notification).
- Storage free ≥ 2 GB (yellow under 5 GB).
- Battery ≥ 20 % or charging (warning only).
- Phone temperature (from PowerManager thermal status): warning at SEVERE.

**Start** button: big primary (full width, 64dp). Disabled until required rows pass; its label
explains ("Waiting for GPS"). Long-press not required. Also: volume-up hardware key starts and
stops recording when the setup or recording screen is in front (toggle in Settings).

## 3. Recording screen (landscape, full screen, screen kept on)

> **Superseded by [recording-screen.md](recording-screen.md)** (top bar, swipeable Map / Camera /
> Gauges, vector track map, customisation sheet, side readouts, fused lean / pitch). The layout
> below is the first version, kept for the parts v2 doesn't change (recording pipeline, Mark
> start/finish, hold-to-stop, background behaviour).

Layout (landscape 20:9 phone):
- **Left column (30 %)**: dashboard boxes stacked, 3 by default:
  1. Speed (big number + unit),
  2. Lap timer (current lap running time; segment: run time; drag: launch timer),
  3. Last lap (with delta vs best, coloured).
  Each box is configurable (Settings → Dashboard): Speed, Lap time, Last lap, Best lap,
  Predicted lap, Sector time, G-force (lat/long), Heading, Altitude, Accuracy, Clock, Distance.
- **Centre/right (70 %)**: camera preview when video is on, otherwise the live map.
  Over it, top: **delta bar** (horizontal, centre = 0, green bar growing left = ahead, red right =
  behind, signed number "−0.82"), and the **predicted lap** "PRED 13:27.9" in timing font.
  Bottom-right: mini map (track outline, your dot, start/finish, splits), 120dp.
- **Status strip** (top edge, small): REC dot + elapsed recording time, GPS accuracy, storage
  left, temperature warning, upload paused icon.
- **Sector toasts**: on each split, a chip slides in under the delta bar for 3 s:
  "S3 2:26.3" coloured purple/green/yellow against your history (from the server cache and this
  session).
- **Lap complete banner**: 4 s, "LAP 2 · 13:28.937", purple + "PERSONAL BEST" when it is.
- **Stop**: a 64dp button bottom-left with "Hold to stop" (long-press 1 s, ring fills) so a bump
  can't end the recording; the volume key also stops (if enabled).
- **Mark start/finish** (Tap-at-line mode only): huge button until tapped once.
- Rotation locked to landscape; the level indicator (thin line) shows device roll for mounting.

Recording keeps going if the screen turns off, the app is backgrounded or a call comes in
(foreground service with location + camera + microphone types). If video can't continue in the
background (camera taken), data logging continues and the session notes "video stopped at 12:31".

## 4. Session summary (after Stop)

Full screen, portrait allowed. Title "Willamina Loop · 13:28.937" (best) or "Drive saved".
- Laps list with sector strips (same component as review).
- Buttons: **Upload now** (primary; or "Uploads on Wi-Fi" note when auto-upload is set), **View
  session** (→ review), **Done** (→ Record setup).
- Warnings: "GPS accuracy was poor for 2 min" / "Video stopped at 12:31 (camera taken by another app)".

## 5. Sessions tab

- Header: "Sessions", filter chip row (All, each track), sort (Newest / Fastest).
- Storage bar at top: "Using 12.4 GB of 54 GB free" → Storage settings.
- List rows: date, track, best lap (timing font), laps, duration, upload state chip:
  ON PHONE, WAITING FOR WI-FI, UPLOADING 43 %, UPLOADED, RENDERING ON SERVER, VIDEO READY,
  FAILED (reason). Swipe left: Delete (confirm dialog, option "Delete from server too").
- Multi-select (long-press): Upload, Export, Delete.
- **Import from TrackAddict** (overflow menu): the existing Shizuku import and share-sheet flow,
  for old TrackAddict recordings.

## 6. Session review

Top app bar: back, title (track · date), overflow: Rename, Change track (re-times locally and on
the server), Export…, Delete.
Tabs: **Laps** · **Map** · **Graphs** · **Video**.
- Laps: readouts (best, theoretical, laps, distance, top speed), lap rows with sector strips;
  tap a lap → select it for Map/Graphs/Video.
- Map: line of the selected lap(s) shaded by speed, points, radius circles; tap the line to see
  speed/time at that spot.
- Graphs: speed vs distance and delta for two selected laps (A/B pickers like the website).
- Video: ExoPlayer with a live-drawn overlay (speed, lap time, delta, mini map) synced to the CSV;
  scrub bar shows lap markers; **Open server render** button when the server's overlay video
  is ready (streams it).
Bottom action: **Upload** / upload status.

Export sheet: RaceRender CSV, GPX, KML, VBO, Video (original file) → Android share sheet.

## 7. Tracks tab

- List: name, sectors, best lap, distance from you, "Synced" / "Not synced" chip.
- FAB **New track** → editor at current location.
- Track editor (Phase 4 full; Phase 2 minimal): MapLibre satellite map (Esri tiles), same model
  as the website: mode, start/finish, splits, radius slider, direction; place by tapping the map
  or **Here** (current GPS position). Save → syncs to the server
  (`PUT /api/device/tracks/:id` with baseVersion; on 409 shows "Changed on the website" with
  Keep mine / Use website's).
- Pull to refresh = sync from server.

## 8. Settings tab

Sections, each a list of rows:
- **Server**: URL, device name, paired status, **Unpair** (danger), **Open website**.
- **Uploads**: Auto-upload after recording (on), Wi-Fi only (on), Only while charging (off),
  Include video (on), Delete from phone after the server has rendered it (off).
- **Recording**: Units (mph / km/h), Default mode, Auto-detect track (on), Volume keys start/stop
  (on), Keep screen on (on, locked during recording), Auto start (Circuit: start logging at
  10 mph; off by default), Auto stop (stop 2 min after stopping at the start/finish; off).
- **Recording screen** (was Dashboard): main view, the three top-bar cells, 0–3 side readouts, map
  orientation and sector colours ([recording-screen.md](recording-screen.md)); the same editor
  opens over the live screen on a long-press. The app is dark only: there is no Theme setting.
- **Video**: default resolution, frame rate, stabilization, audio, max file size (split at 4 GB).
- **Alerts**: tone on lap complete, tone on new best, spoken lap time (TTS), spoken sector deltas
  (off) — Phase 5.
- **Storage**: used / free, "Delete uploaded sessions older than…" (Never / 7 / 30 days).
- **Import**: TrackAddict import via Shizuku (existing).
- **About**: version, licenses (Fira Sans OFL, IBM Plex OFL), source link.

## Recording pipeline

- Foreground service `RecordingService` (types `location|camera|microphone`), started from the
  Start button, owns: `LocationManager` GPS provider updates at the fastest interval (min time 0,
  min distance 0, `requestLocationUpdates(GPS_PROVIDER, …)`), `SensorManager` accelerometer
  (TYPE_ACCELEROMETER), gyroscope, pressure at `SENSOR_DELAY_GAME` (~50 Hz), CameraX
  `VideoCapture<Recorder>` writing MP4 to app-specific storage, and the `:core` `LiveTimer`.
- Clock: everything on `SystemClock.elapsedRealtimeNanos()`; fix times from
  `Location.getElapsedRealtimeNanos()`; video start from the first `VideoRecordEvent.Status`
  frame timestamp. CSV time 0 = first video frame (or recording start without video).
- CSV rows at 20 Hz (TrackAddict layout), each with the latest GPS (GPS_Update = 1 on a new fix),
  smoothed accel in g, calculated brake, pressure; flushed every second; file names
  `Log-YYYYMMDD-HHMMSS <Track> - <best lap>` (renamed with the best lap on stop).
- State flows to the UI via a `StateFlow<RecordingState>` from a bound service.
- Process death: the service is sticky; files are valid up to the last flush; on next launch an
  interrupted session is listed with "Recording interrupted at 12:31".

## Storage layout (app-specific external storage, visible to USB)

`Android/data/dev.nullsect0r.lapboard/files/sessions/<Log-id>/` with `.csv`, `.mp4`, `session.json`
(app metadata: track id, upload state, notes). Room database `lapboard.db` indexes sessions and
cached tracks.

## Upload

Reuses the resumable protocol (docs/upload-protocol.md) with `trackId`. WorkManager job per
session, constraints from Settings, foreground notification with progress, auto-enqueued on stop
when auto-upload is on. Server state polled from `/api/device/sessions` on the Sessions tab.

## Permissions

ACCESS_FINE_LOCATION (+ background not needed: the foreground service holds it), CAMERA,
RECORD_AUDIO, POST_NOTIFICATIONS, FOREGROUND_SERVICE(_LOCATION/_CAMERA/_MICROPHONE/_DATA_SYNC),
WAKE_LOCK, INTERNET. Each requested in context from the readiness checklist, never at launch.

## Testing

- `:core`: JUnit tests; golden tests replay the owner's real TrackAddict CSVs from
  `~/TrackAddict` when present (skipped otherwise — they are private and never committed) and
  must match TrackAddict lap times within 0.05 s; synthetic tests (generated circle track) always run.
- `:app`: Compose UI tests for Setup/Recording/Sessions with a fake location source; an emulator
  run that replays the Dec 2 drive's GPS as a mock location provider (test-only build flag) and
  checks live laps.
- Not provable on the emulator: real GPS quality, camera on a real mount, heat. Reports must say so.
