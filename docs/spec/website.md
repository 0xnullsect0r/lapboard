# Website spec

Stack and login are unchanged (Next.js 16 App Router, node:sqlite, fleetboard single-user login).
Visuals follow [design.md](design.md). Every list below is the complete set of controls for that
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
Empty state (no tracks): "Pair the phone app or upload a TrackAddict recording" with links.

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

## Session `/sessions/:id`

Header: eyebrow (track link · date), title, right: status · id.

1. Failure banner (analysis failed): reason + **Retry analysis**.
2. **Overlay video** panel: player when ready (Download video, Re-render); otherwise the status
   card (analysing / waiting / queued / rendering with progress and worker / failed with log
   excerpt and Retry / no video).
3. Readouts: Best lap (purple if PB, else "+x vs PB"), Laps, Distance, Top speed.
4. **Map** panel: whole session line, timing points, radius circles; "n sectors" note.
5. **New data fields** panel (only when unconfigured extra CSV columns exist).
6. **Laps** panel: OUT/LAP n/IN rows, time, delta to session best, sector strip, top speed.
   Segment sessions say RUN instead of LAP.
7. **Compare laps** panel: A/B selects (PB reference from another session first), speed traces,
   running delta, hover readout.
8. **Details** panel: Title, **Track** select (all tracks + "None"; changing it re-times the
   session — confirm), Car select, Notes; Save.
9. **Files** panel: each file with size and download, Re-analyze, Delete original video (only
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
