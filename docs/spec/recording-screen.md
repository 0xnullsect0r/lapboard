# Recording screen v2, angle sensing, dark-only app

Owner requests (2026-12-03). Supersedes the recording-screen layout in android.md §3 where they
differ.

## Dark only

The app is dark mode only. Remove the Theme setting (Settings → Recording → Theme) and the light
palette; `Prefs.theme` is ignored. System bars dark. The website keeps its themes.

## Layout (landscape, full screen)

```
┌───────────────────────────────────────────────────────────────┐
│ S3  −0.42      │      PRED 13:27.9       │   LAP 4  6:12.4     │  ← top bar
├───────────────────────────────────────────────────────────────┤
│                                                               │
│                    MAIN VIEW (default: map)                   │
│                                                               │
│ [side readouts, optional]                     [status strip]  │
└───────────────────────────────────────────────────────────────┘
```

**Top bar** (always shown; three cells, timing numerals, large enough to read at arm's length):
- **Left: sector delta.** The current sector's live delta against the best time for that sector
  (this session's best, else the reference from the server/previous runs), by distance within
  the sector. Label "S3", value signed ("−0.42" green when ahead, "+0.31" red when behind).
  When a sector completes, the cell holds that sector's final delta for 3 s, coloured
  purple/green/yellow (sector colours as elsewhere), then moves on to the next sector.
- **Middle: predicted lap time** ("PRED 13:27.9"), coloured by the lap delta (green ahead of
  best, red behind); "—" until a reference exists.
- **Right: current lap clock** ("LAP 4  6:12.4"), running.
- Segment mode: left = sector delta, middle = predicted run, right = run clock. Drag and Trail
  keep their own mode layouts (top bar shows their primary numbers instead). Raw: speed, clock,
  distance.

**Main view: map (default).**
- Existing track: the track drawn from the best previous lap's driven line (local sessions on
  the phone; else fetched from the server via `GET /api/device/tracks/:id/line` →
  `{ points: [[lat, lon, sector], …] }`, the decimated line of the track's best lap with the
  sector each point belongs to; new device route, Bearer). The line is split by sector.
  - Sectors not yet driven on the current lap: grey.
  - Each sector, once completed on the current lap: its colour (purple = best ever / personal
    best, green = within 3% of median, yellow = slower) — same rules as the website.
  - The sector being driven: drawn in the foreground colour with the car dot.
  - On a new lap, all sectors reset to grey; the previous lap's colours fade out over 1 s.
  - Start/finish and split markers drawn as short perpendicular ticks.
- New track (no definition / no previous line): the line draws as you go, in the foreground
  colour; after the first lap is timed it becomes the reference and colours apply.
- The map is not a tile map (no network while driving): a vector drawing on the dark background,
  auto-fitted to the track's bounds with padding; north-up by default, "heading-up" option.
  Car dot with a short heading tick.

**Other main views** (swipe left/right on the main area to switch, dots indicator; the last used
view is remembered): Map, Camera (preview when video is on), Gauges (big speed + readout grid).

**Customizable** (Settings → "Recording screen", plus a long-press on the top bar or main view
while recording opens the same sheet over the live screen):
- Default main view: Map / Camera / Gauges.
- Top bar cells: each of the three slots picks a channel: Sector delta, Predicted lap, Lap clock,
  Lap delta, Speed, Last lap, Best lap, Lean angle, Clock. Defaults as above.
- Side readouts: 0–3 boxes over the main view's left edge, each a channel (Speed, Lean angle,
  Pitch, G-force, Altitude, GPS accuracy, Distance, Last lap, Best lap). Default: 1 box, Speed.
- Map orientation: North-up / Heading-up. Map: show sector colours on/off.
- Status strip (REC, elapsed, GPS, storage, heat) stays, small, bottom right.
- Stop stays hold-to-stop (and volume key).

## Angle / bank sensing and recording (all modes)

- SensorHub fuses accelerometer + gyroscope (complementary filter, α ≈ 0.98 at 50–100 Hz;
  gravity reference from the accelerometer, low-passed) into **roll** (bank/lean, degrees,
  + = right side down) and **pitch** (+ = nose up), relative to the mount frame captured while
  stationary at the start (same as Trail; reuse/extend TrailTracker's level capture). If the car
  is moving at start, use the gravity average of the first 2 s and say so in the summary.
  Lateral acceleration in turns must not be read as roll: the filter uses the gyro for
  short-term changes and only trusts the accelerometer when |a| ≈ 1 g (within ±0.1 g) and speed
  is low or the yaw rate is near zero.
- Recorded in every CSV as two extra columns after the existing ones:
  `"Roll (deg)"`, `"Pitch (deg)"` (one decimal). The reader and the worker treat them as extra
  channels (the worker's `extra` list already passes unknown columns through, so the website's
  channel picker shows them).
- Live channels "Lean angle" (roll) and "Pitch" for the top bar and side readouts.
- Session summary/review: max lean left/right, max pitch up/down.

## As built (2026-12-03)

- **Top bar** channel picker: Sector delta, Predicted lap, Lap clock, Lap delta, Speed, Last lap,
  Best lap, Lean angle, Clock. Labels are sentence case ("Predicted", "Lap 4", "S3"); numbers are
  the bold upright condensed numerals. The held sector value is the sector's delta against its
  reference (or its time when there is no reference), in its purple / green / yellow / grey.
  Drag: speed, launch timer, run distance. Trail: speed, altitude, climb. Raw: speed, recording
  time, distance.
- **Main views**: Circuit / Segment / Raw swipe Map, Camera, Gauges; Drag and Trail put their own
  panel first (then Map, Camera, Gauges) and open on it. The view swiped to is saved as the
  layout's main view, so "default" and "last used" are one setting.
- **Reference**: the Record tab loads it for the chosen track before Start (`TrackReferences`):
  the fastest timed lap of the phone's own circuit sessions on that track (newest 12 read), else
  the server line cached by the tracks sync in `files/track-lines/<id>.json`. Sector history for
  the colours = the server's history plus local sessions the server hasn't got. The reference is
  only used when the mode times the track with its own definition (circuit on a circuit track).
- **Colours**: the website rule against every earlier complete time of that sector (history plus
  this session's earlier laps): purple below all of them, green within 3 % of their median,
  yellow slower, light grey (`muted`) when there is nothing to compare with or a split was missed.
  Not yet driven on this lap: `#465060` grey. The sector being driven: foreground, drawn on top.
- **Map**: north-up fits the line's bounding box; heading-up rotates about the track's centre and
  fits its bounding circle, so turning never clips the track. Start/finish tick bold in the
  foreground colour, split ticks thinner and muted, both perpendicular to the line at the nearest
  line point (skipped when the point is over 80 m from the drawn line).
- **Sheet**: a side panel over a scrim on the live screen (landscape); the same editor is the
  Settings → Recording screen group. Changes apply at once and are saved.
- **Server**: the website treats "Roll (deg)" and "Pitch (deg)" as built-in channels (hidden in
  the overlay video until the owner picks a readout in Settings), so they never hold a render.
