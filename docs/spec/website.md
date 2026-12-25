# Website spec

Stack and login are unchanged (Next.js 16 App Router, node:sqlite, fleetboard single-user login).
Visuals follow [design.md](design.md) (since 2026-12-10 the shared design system; colour and type notes below that predate it are superseded). Every list below is the complete set of controls for that
screen; anything not listed doesn't exist.

## Global chrome

**Top bar** (sticky, blurred bg, checkered strip under it)
- Logo mark + "LAPBOARD" wordmark → `/`.
- Nav pills: Board `/`, Tracks `/tracks`, Sessions `/sessions`, Upload `/upload`, Settings `/settings`.
  Active pill filled cyan. On < 640px the pills scroll horizontally in one row (no hamburger: 5
  items fit with scroll; nothing hidden).
- Track switcher (select, only when there are 2+ tracks): jumps to `/tracks/:id`.
- Queue indicator: "IDLE", "QUEUED n", "RENDERING 43 %" or "ANALYZING", with a pulsing dot while
  active; tooltip names the session. Polls `/api/jobs` every 5 s; pauses while the tab is hidden.
- Log out (form POST).

**Toasts** (new): bottom-right on desktop, bottom on phone; for saves, queued jobs and errors;
auto-dismiss 4 s, errors stay until closed; `role="status"` / `role="alert"`.

## Board `/`

The default track's page (same component as `/tracks/:id`, eyebrow "DEFAULT TRACK").
While a phone is uploading, a small "1 upload in progress · 43%" note above it links to that
session (to `/sessions` when there are several; "paused" when every one is stalled).
Empty state (no tracks): "Pair the phone app or upload a TrackAddict recording" with links.
Below the track board (or the empty state), only for a user with sim sessions: the **Sim racing**
tile, the newest three sim sessions (track, SIM tag, date · car · laps, best lap) with
"N sessions · all sim racing" linking to `/sim` (docs/spec/sim.md). Then the drag bests.

## Tracks `/tracks`

- Header: title "Tracks", **Add track** primary button (→ `/tracks/new`).
- Card grid (1 / 2 / 3 columns): track name, DEFAULT pill, best lap (purple), sessions count,
  last driven date, a small static outline of the track (fastest lap trace, SVG), and a status
  line: "Timed by Lapboard · 6 sectors" or "Timed by TrackAddict's points — set yours" (link to
  the editor).
- Empty: "No tracks yet. Add one, or they appear from your recordings."

## Track page `/tracks/:id`

Header: eyebrow (DEFAULT TRACK / TRACK), name, buttons **Edit timing** (→ `/tracks/:id/edit`)
and **Settings** (→ `/tracks/:id/settings`).

1. **Readouts row**: Best lap (purple), Theoretical best (cyan, "−0.569 vs best · sum of best
   sectors" or "needs every sector timed (4/6)"), Sessions ("3 timed laps"), Last driven ("6 sectors").
2. **Track map panel**: fastest lap shaded by speed; start/finish + splits + radius circles;
   note "fastest lap, shaded by speed".
3. **Sectors panel**: table Sector | Best (purple, links to that session) | Usual | Spread | Times;
   SUM row. Uses the track's current timing setup only.
4. **Progress panel**: best lap per session over time (all setups), purple dots = new best at the
   time; hover/focus a dot shows date + time; click opens the session.
5. **Fastest laps panel**: top 10 laps across all setups, each as rank, time, sector strip in
   that session's own sectors, date · lap · car. Legend on the panel header.
6. **Recent sessions panel**: 12 most recent, "All →" link to `/sessions?track=id`.

Removed: layout tabs/buttons (owner request).

## Track timing editor `/tracks/new` and `/tracks/:id/edit`

The main new screen. Two-column on ≥ 1024px (map left 65 %, inspector right 35 %), stacked on
smaller screens (map 60vh, inspector below).

**Map** (Leaflet):
- Base layers: Satellite (Esri World Imagery, default) / Street (OSM) toggle, top-right.
  Attribution bottom-right (required).
- Zoom +/− buttons, keyboard pan/zoom on, scale bar (metric + imperial).
- Reference lines: driven lines of the last 5 sessions on this track (thin cyan, 40 % opacity,
  newest brightest). Toggle "Show my driving" in the inspector.
- Points: start/finish = checkered square marker; segment start = green flag marker "A", finish
  "B"; splits = numbered circles "1"… in order; selected point has a cyan ring. Each point draws
  its trigger radius (translucent circle, cyan border) and, if a heading is set, an arrow.
- Interaction: the inspector's **Place** mode decides what a map click does:
  - "Click map to place start/finish" (or start / finish for segment),
  - "Click map to add split" (inserts after the selected split, or at the end),
  - "Move selected point".
  Markers are draggable (drag = move). Clicking a marker selects it. Esc cancels place mode.
- Auto heading: when a point is placed or moved within 25 m of a reference line, its heading is
  set from that line's direction of travel (shown as "Heading 92° (from your driving)"). Manual
  edits win.
- "Use my location" button (browser geolocation; places at the current position for the active
  place mode). Disabled with a tooltip when the browser denies location.
- Search box: "Go to coordinates or place" — accepts `45.1093, -123.4320` (and degree/minute
  formats); place names are out of scope (no geocoder key).

**Inspector**:
- Track name (input; required, unique), Notes (textarea, collapsed under "Notes").
- **Mode** segmented control: Circuit (laps) / Point to point (segment). Switching keeps points
  where possible (circuit finish ↔ segment finish).
- **Points list** (ordered): Start (segment only), each Split, Finish. Each row:
  - name ("Start/finish", "Split 1"…), coordinates (mono, 6 decimals),
  - **Radius** slider 5–100 m + number input (default 20),
  - **Direction**: "Any" or degrees 0–359 with a compass dial; "Use my driving" resets to auto,
  - buttons: Select (zoom to it), Move up/down (splits), Delete (splits; second click confirms).
  - Lat/lon inputs (edit precisely; validated live, error inline).
- Hint under the list: "Sectors: n" and warnings, live:
  - "Split 2 is 8 m from Split 3 — points need 10 m between them" (blocks save),
  - "Split 4: none of your recent laps came within its radius (closest 24 m)" (warning only),
  - "Radius 100 m may trigger on nearby roads" (warning, > 60 m).
- **Preview** box: re-times the newest session in the browser with the edited points (JS port of
  the worker's crossing logic over the reference line at 4 Hz — approximate) and shows "Lap 1
  15:19.3 · Lap 2 13:28.9 · 6/6 sectors" so the owner sees the effect before saving. Labelled
  "Preview (approximate; saving re-times exactly)".
- Footer buttons: **Save** (primary), **Save and re-time sessions** (primary, only when the track
  has sessions; opens a confirm: "Re-time n sessions? Lap times and sector colours update.
  [x] Re-render overlay videos that still have their original (≈ x min of rendering)"),
  **Cancel** (ghost, back to the track; warns if unsaved). On `/tracks/new`: **Create track**.
- **Start from TrackAddict's points** (ghost, only when the track has no definition and a session
  has CSV header points): fills the list from `/api/tracks/:id/suggest`.
- Unsaved-changes guard (beforeunload + in-app links).

## Track settings `/tracks/:id/settings`

Name, notes, Make default (checkbox), **Delete track** (danger; disabled with reason when it has
sessions: "Move or delete its 3 sessions first"). Replaces the old edit page's name/notes form.

## Sessions `/sessions`

- Filter pills: All + one per track; search box (title/notes); sort select (Newest / Fastest lap).
- Rows: date+time, track · laps · duration · car, best lap (timing font), status, video status.
- Video status chips: NO VIDEO, UPLOADING, RENDER QUEUED, RENDERING 43 %, VIDEO READY, RENDER
  FAILED, NEEDS CHANNEL SETUP.
- Pagination: 50 per page with "Show more".
- Upload status: a session still uploading gets a slim bar under its date and one line:
  "Uploading · 43% · 1.6 of 3.8 GB · 2.4 MB/s · 9 min left"; with no chunk for over 2 minutes,
  grey: "Paused · last data 14 min ago · 43% · 1.6 of 3.8 GB". The header shows "n uploads in
  progress". Same component on the board's recent sessions.

## Upload status (live)

Data from `GET /api/uploads` (server-api.md, "Upload status"); components in
`components/UploadStatus.tsx`. Every component on a page shares one poller per URL that runs
every 4 s only while something is uploading and the tab is visible. When an upload finishes
the sessions list re-renders (`router.refresh()`) and the session page reloads, so the video
panel picks up the analysis. Bars: accent while moving, grey (`dim`) while paused, green per
finished file.

## Session `/sessions/:id`

Header: eyebrow (track link · date), title, right: status · id.

0. **Upload panel** (only while the session is uploading): overall bar and line, then one row per
   file (CSV, video, …) with bar, %, "1.6 of 3.8 GB", speed and time left, "Done", or "Paused ·
   last data 14 min ago" in grey. A note says what happens next, as `lib/ingest.ts` does it:
   analysis starts once every file is in (the video included); the overlay renders right after
   (or "start the render from this page" when auto-render is off). The header's video chip
   reads "Video uploading" and the video card says the video is still uploading.
1. Failure banner (analysis failed): reason + **Retry analysis**.
2. **Overlay video** panel: player when ready (Download video, Re-render); otherwise the status
   card (analysing / waiting / queued / rendering with progress and worker / failed with log
   excerpt and Retry / no video).
3. Readouts: Best lap (purple if PB, else "+x vs PB"), Laps, Distance, Top speed.
4. **Map** panel: whole session line, timing points, radius circles; "n sectors" note.
5. **New data fields** panel (only when unconfigured extra CSV columns exist).
6. **Laps** panel: OUT/LAP n/IN rows, time, delta to session best, sector strip, top speed.
   Segment sessions say RUN instead of LAP.
7. **Speed map and corners** panel (timed sessions with at least one timed lap; TrackAddict's
   analysis map). Code: `lib/corners.ts` (pure), `lib/lapanalysis.ts` (server), `components/speedmap/`.
   - Controls: **Lap** select (this session's timed laps, plus the track's PB lap from another
     session as "PB Dec 1"), **Compare** select (None or any other lap; default the best lap, or
     the next fastest when the selected lap is the best), **Colour** segmented control: Speed /
     Braking / throttle / Lean (Lean only when the trace has a roll channel, i.e. Lapboard app CSVs).
   - Map (Leaflet, Esri satellite default, Street toggle, scale bar): the selected lap's line on a
     dark casing, coloured per segment. Speed: red → orange → yellow → pale green, slow → fast,
     lightness rising the whole way (reads in greyscale / red-green colour blindness); range is the
     lap's 2nd percentile .. max, or the corner window's min .. max when zoomed in. Braking /
     throttle: longitudinal g from the speed's time derivative; ≤ −0.1 g red (deeper to 0.6 g),
     ≥ +0.1 g green (deeper to 0.4 g), grey between. Lean: blue left, amber right, near-white upright.
     Legend under the map with the numbers. The replay below (not a hover popup) reads out speed,
     distance into the lap, lap clock, gap to the best lap at that point (matched by share of the
     lap), and g or lean in those modes.
   - Corners: found on the best lap (the PB from another session when there is one, else the
     session's fastest) from the heading change per metre (2 m grid; a bend reaches 0.3 °/m, its
     ends are where it drops below 0.12 °/m; same-direction bends within 40 m merge; at least 25°
     of heading change). Numbered C1..Cn in driving order, markers on the map outside each bend.
     Every other lap is mapped onto them by position (nearest point within 30 m, travelling the same
     way, searching forward), so a corner keeps its number across laps and sessions; a lap that
     never passes (detour, ended early) shows "Not driven on this lap".
   - Per corner and lap: entry speed (where braking starts, else at the window start), braking
     point (first of a ≥ 10 m run of ≤ −0.1 g before the slowest point, gaps ≤ 8 m bridged),
     braking distance / time / peak g, slowest speed and where, exit speed, time through the
     window (from just before the best lap's braking point to 40 m past turn-out, same places on
     every lap).
   - Side column (below the map on phones), whole lap: lap time, gap to best (or corner count on
     the best lap), slowest and fastest speed, the three corners that lost and gained most against
     the best lap (buttons), how to zoom; a note when the trace is coarse (> 15 m between points).
   - **Corners** table: Corner (button) | Turn (left/right and degrees) | Entry | Braking (distance)
     | Min | Exit | Time | vs best | vs the comparison lap, gaps green (quicker by ≥ 0.05 s) / red;
     row click zooms in. Turn and the comparison column hide on phones, Braking below md.
   - Corner view (marker or row): the map fits the corner window; markers for the braking point
     ("Brake 75"), slowest point ("Min 41") and exit ("Out 48"), with the comparison lap's line
     dashed white on top and its braking / slowest points as hollow rings (toggle "Show Lap 1's
     line and trace"). Side column: "Corner 4 of 32", direction, angle, distance into the lap;
     previous / next / Whole lap buttons (← / → keys, Esc); time through and the gap to the
     comparison lap (and to the best lap when that is a third lap); a table of entry, brakes before
     turn-in, braking distance and time, peak braking, slowest, exit for both laps with the
     difference; a speed-by-distance chart of the window, selected lap cyan and comparison dashed
     muted, braking zone shaded, slowest points marked, pointer / arrow-key readout.
   - **Replay** (Slopes-style; the app has the same, android.md §6): under the map a play / pause
     button, a scrubber covering this session's timed laps end to end in session time (lap ticks
     with "L2" labels; drag with mouse or finger, arrow keys, Home / End), the clock, speed 1× /
     2× / 5× / 10× / 30×, and "Follow on the map". A position marker (cyan dot with a white heading
     chevron) moves along the line, updated straight on the Leaflet layer, not by a React render.
     Readouts follow it: speed, lap time, distance into the lap, gap to the best lap at that point
     (matched by share of the lap), braking / accelerating g, lean and altitude when the trace has
     them. A speed chart (Elevation toggle when there is altitude) over the same range sits under
     it; dragging on the chart moves the marker and the scrubber moves the chart cursor. Crossing
     into another lap selects it; the Lap select and the "Lap n" links in the Laps panel
     (`#replay-n`) jump to that lap's start. Clicking the line snaps the replay to that point (no
     popup). In the corner view the scrubber and chart cover only that corner's window.
     Logic: `lib/replay.ts` (pure, tested); UI: `components/speedmap/Replay.tsx`.
   - Data: the stored trace, nothing new in the database. The worker stores it at 4 Hz for phone
     GPS (≈ 1 Hz fixes, so PCHIP already oversamples) and at 10 Hz when the fixes come faster than
     2.5 Hz, plus a `roll` channel when the CSV has "Roll (deg)". Older sessions work as they are
     (no lean); Re-analyse refreshes a session's trace.
8. **Compare laps** panel: A/B selects (PB reference from another session first), speed traces,
   running delta, hover readout.
9. **Details** panel: Title, **Track** select (all tracks + "None"; changing it re-times the
   session — confirm), Car select, Notes; Save.
10. **Files** panel: each file with size and download, Re-analyze, Delete original video (only
   when rendered), Delete session (double-confirm); job log (collapsed).

## Upload `/upload`

Unchanged behaviour (drop zone, per-recording progress, resume). Add: **Track** select
("Auto-detect" default, or a track) applied to the uploads.

## Settings `/settings`

Unchanged sections (Preferences, Overlay rendering, Devices, Data fields, Cars, Account, Data).
Overlay rendering: "Keep the original phone video" defaults on. Devices shows the app version
each device last reported (from a `User-Agent: Lapboard/<ver>` header).

## Not building (web)

Multi-user, public sharing pages (beyond a live session's share link), geocoding search. Live telemetry: see [live.md](live.md).
