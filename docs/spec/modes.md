# Recording modes: Segment, Drag, Trail (parity Phase 3) and alerts/auto start-stop (Phase 5)

This is the shared contract between `:core`, `:app`, the worker and the website. Change it only
with all sides in mind.

## Mode in the CSV

The app writes one extra comment line right after the `# RaceRender Data:` line:

```
# Lapboard Mode: drag
```

Values: `circuit`, `segment`, `drag`, `trail`, `raw`. Files without the line (TrackAddict's,
older Lapboard builds) are `circuit` when the header has timing points, else `raw`. The upload
body also carries `mode` (same values, optional) and wins over the header when present. The
server stores it in `sessions.mode` (new column, TEXT NOT NULL DEFAULT 'circuit').

## Segment (point to point)

Timing already exists (`TrackMode.SEGMENT`, start + finish + splits). Additions:
- A run is opened by the start point. When the track has **no start point** in its definition
  (only possible on the app via tap-at-line), a run starts on movement: the first fix with speed
  ≥ 3 m/s after at least 2 s at < 1 m/s. (Server analysis does not need this rule: server-side
  segment definitions always have a start.)
- Several runs per session; each run is a "lap" row (`laps.lap` = run number) so every existing
  lap UI works. The website labels them "Run 1, Run 2…" when `sessions.mode = 'segment'`.

## Drag

Pure function of the fix stream (plus optional accelerometer), identical in Kotlin
(`:core`, `DragTimer` live + `Core.analyzeDrag(fixes, imu)` offline) and Python
(`apps/worker/lapboard_worker/drag.py`, `analyze_drag(rows)`):

- **Staged**: speed < 0.5 m/s for at least 1.0 s.
- **Launch time t0**: when staged, the first moment speed crosses 0.5 m/s, linearly interpolated
  between the two fixes around the crossing, then moved back by `0.5 / a` seconds where `a` is the
  acceleration between those fixes (m/s², clamped ≥ 0.5) — i.e. the extrapolated zero-speed
  time. When accelerometer data is present (live only), t0 is instead the first IMU sample after
  staging whose longitudinal-magnitude change `|a_horizontal| ≥ 0.15 g` sustained for 0.1 s, if
  that is within 1.0 s before the GPS-derived t0; otherwise the GPS t0 stands. Offline analysis on
  the server uses the GPS rule only (both must agree to within 0.1 s on real data).
- **Distance** from t0: integrate speed over time with the trapezoid rule using the fix speeds
  (speed 0 at t0). Distances inside a fix interval are found by assuming linear speed change
  across that interval (solve the quadratic for the crossing time).
- **Splits** (time from t0, and trap speed = interpolated speed at that moment):
  `60ft` 18.288 m, `330ft` 100.584 m, `eighth` 201.168 m, `1000ft` 304.8 m, `quarter` 402.336 m.
- **Speed splits** (time from t0 at which speed first reaches): `0-30mph` 13.4112 m/s,
  `0-60mph` 26.8224 m/s, `0-100kmh` 27.7778 m/s, `0-100mph` 44.704 m/s,
  plus `60-130mph` (time from 26.8224 to 58.1152 m/s) when reached.
- A run **ends** when speed drops below 0.5 m/s again, or 60 s after t0, or the quarter mile plus
  5 s, whichever comes first. A run that never reaches 60 ft is discarded.
- Result per run: `{ run, t0S (session time), splits: {key: {timeS, speedMps}}, speedSplits:
  {key: timeS}, vmaxMps, distanceM }`. Missing splits are absent (never null-filled).
- Live UI: big launch timer, speed, and each split as it's reached; the "staged" state shows
  "Ready: launch when you like" once staged.

## Trail (4x4)

Low speed, attitude. From the accelerometer (gravity vector, low-pass filtered with τ = 0.5 s):
- `pitchDeg` = atan2(-ax_fwd, sqrt(ay² + az²)) and `rollDeg` = atan2(ay_side, az) in the phone's
  mount frame. The mount frame is captured at start: the gravity vector averaged over the first
  2 s while stationary is "level". Pitch/roll are relative to it.
- Live UI: pitch and roll gauges (numbers + a simple tilting horizon), speed, altitude, elevation
  gain since start, max pitch/roll seen.
- Stored: the CSV's existing accel columns carry the data; the session summary gets
  `{ maxPitchDeg, minPitchDeg, maxRollDeg, minRollDeg, climbM, descentM }`. The worker computes
  the same from the CSV accel columns (`trail.py`), using the first 2 s of near-zero speed as
  level (or the whole-session median when there is none).

## Server storage and API

- Migration: `sessions.mode TEXT NOT NULL DEFAULT 'circuit'`; analysis results for drag/trail go
  in `sessions.meta` under `drag: { runs: [...] }` and `trail: {...}` (the existing JSON column).
- `POST /api/device/uploads` accepts `mode`.
- Worker `analysis` payload adds optional `mode`, `drag`, `trail`; `analyze.py` reads the header
  line and runs `drag.py` / `trail.py` for those modes. Drag sessions have no laps.
- Website session page by mode:
  - circuit: unchanged.
  - segment: "Runs" table instead of "Laps" (same component, relabelled), best run as headline.
  - drag: a runs table with columns 60 ft, 330 ft, 1/8 (time @ trap), 1000 ft, 1/4 (time @ trap),
    0-60, 0-100 km/h; best of each column highlighted (purple); a speed-vs-distance chart of the
    runs.
  - trail: readouts (max pitch up/down, max roll L/R, climb, descent, top speed) and an elevation
    chart.
  - raw: no laps section, just map, stats and video.
- Sessions list shows a small mode tag for non-circuit sessions; the board's leaderboards only
  use circuit sessions; a "Drag" section on the board lists the best 60 ft, 1/8, 1/4 and 0-60 of
  all time when any drag session exists.

## Alerts (app, Phase 5)

Settings already store `toneLap`, `toneBest`, `speakLap`, `speakSectors`.
- Tones via `ToneGenerator(STREAM_NOTIFICATION or ALARM)`: lap complete = one short beep
  (TONE_PROP_BEEP), new best = two rising beeps (TONE_PROP_BEEP2), drag split = one short beep.
- Speech via `TextToSpeech` (initialised when recording starts, shut down at stop), audio focus
  `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`, words: "Lap 3, 1 28 point 9" / "Best lap, 1 28 point 9,
  by 0 point 6" / sector deltas "Sector 2, up 0 point 3" (only if speakSectors). Drag: "Quarter,
  13 point 2 at 104". Segment: "Run 2, 45 point 1".
- Nothing is spoken while video audio is recording unless the user turned it on anyway (they hear
  it in the video; that's their call). Volume follows the stream's volume.

## Auto start / stop (app, Phase 5)

- Auto start (Circuit and Segment): the Setup screen arms recording; it starts when GPS speed
  ≥ 10 mph (4.47 m/s) for 2 consecutive fixes. The Setup screen shows "Armed: starts at 10 mph"
  with Cancel.
- Auto stop (Circuit): after at least one lap, stop when speed < 1 m/s for 120 s within 100 m
  of the finish point. Segment: stop 30 s after a run finishes with speed < 1 m/s. Drag: never.
- Both are off by default (Settings).

## Storage cleanup (app, Phase 5)

`cleanupDays` > 0: a daily WorkManager job deletes local session folders whose server state is
uploaded (and video ready, if the session had video) and that are older than N days. Never
deletes a session that isn't confirmed on the server.

## Heat (app, Phase 5)

When `PowerManager` thermal status reaches SEVERE during a 4K recording, the recorder ends the
current video file and continues in 1080p (a new file part, like the 4 GB split), adds the
warning "Switched to 1080p at 12:31 (phone too hot)". At CRITICAL it stops video and keeps
logging. Data logging never stops because of heat.
