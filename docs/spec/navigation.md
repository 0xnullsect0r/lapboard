# Navigation view, planned routes ("objective map"), split-pane recording screen

Owner request 2026-12-03. Extends recording-screen.md (where they differ, this wins).

## Why

Until now the phone's map was drawn from a driven lap: a new track only appears as you drive it,
so "the map is based on your run instead of your run being based on the map". A track now has a
**planned route**: the road line you are meant to drive, set before anyone drives it. The phone
navigates along it like Google Maps / a BMW cluster so you can see the next turns and plan for
them.

## Planned route (server)

Stored per track (not part of the timing definition: editing it never changes lap times and does
not bump the definition version).

Migration: table `track_routes (track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE
CASCADE, route TEXT NOT NULL, updated_at INTEGER NOT NULL)`; `route` is the JSON below.

```jsonc
{
  "points": [[lat, lon], …],          // the route, in driving order, ≤ 10 m spacing, ≤ 20 000 points
  "roadNames": [[fromIndex, "Rock Creek Rd"], …], // name of the road from that point on ("" = unnamed)
  "sideRoads": [ { "name": "SW Houser Rd", "paved": true, "points": [[lat, lon], …] }, … ],
                                        // other roads within ~400 m of the route, for drawing only
  "corners": [ { "n": 1, "distM": 812.4, "startM": 760, "endM": 880,
                 "dir": "L", "grade": 3, "apex": [lat, lon] }, … ],
  "lengthM": 23140.5,
  "source": "osm" | "lap" | "gpx" | "drawn",
  "updatedAt": 1796332631
}
```

- `distM` etc. are metres along `points` from its first point.
- **Corners** are computed from the route geometry (one algorithm, TypeScript in `lib/routes.ts`,
  run whenever the route is saved): curvature over a 30 m window, a corner where the heading
  changes by ≥ 20° within ≤ 250 m; merged when < 40 m apart; numbered from 1 in driving order.
  `grade` is a rally-style 1–6 from the tightest radius in the corner:
  6 = flat/slight (r > 400 m), 5 = easy (200–400), 4 = medium (100–200), 3 = tight (50–100),
  2 = sharp (25–50), 1 = hairpin (< 25 m). Turns at intersections (the route leaves one named
  road for another) are corners even when gentle, so the phone can call "left onto Red Prairie Rd".
- When a track has a route, the website's corner analysis uses the route's corners (projected onto
  each lap by nearest distance along the route) instead of detecting them on the best lap, so the
  phone and the website number every corner the same way. Tracks without a route keep the
  existing best-lap detection.

### API

- `GET /api/tracks/:id/route` (cookie) → `{ route | null }`
- `PUT /api/tracks/:id/route` (cookie) body `{ points, roadNames?, sideRoads?, source }` → server
  resamples to ≤ 10 m, computes `corners` and `lengthM`, stores, returns `{ route }`.
- `POST /api/tracks/:id/route/from-session` (cookie) `{ sessionId, lap }` → route from that lap's
  driven line (smoothed, resampled), `source: "lap"`.
- `POST /api/tracks/:id/route/side-roads` (cookie) → fetches the roads near the route from
  OpenStreetMap (Overpass API, server-side, one request, 60 s timeout, a `User-Agent` naming
  Lapboard) and fills `sideRoads` and `roadNames` (road name of the nearest OSM way at each route
  point). Failures return 502 with the reason; the route is kept.
- `DELETE /api/tracks/:id/route` (cookie).
- `GET /api/device/tracks/:id/route` (Bearer device token) → `{ route | null }`.
- `PUT /api/device/tracks/:id/route` (Bearer device token): same body and answer as the website's
  PUT, for `scripts/route-tool.py`.
- `GET /api/device/tracks` gains `routeUpdatedAt` (number | null) per track so the app knows when
  to refetch.
- `scripts/route-tool.py` (repo, owner use): builds a route on OSM roads through waypoints
  (paved only) and PUTs it — used to seed the owner's three loops.

### Website

- Track page / editor gets a **Route** panel: the route drawn on the satellite map (blue) with
  corner numbers and the side roads faint; length, corner count, source, updated time.
  Actions: "Use a lap" (session + lap picker), "Import GPX" (track/route points), "Fetch side roads
  and road names", "Delete route". The timing editor shows the route under the timing points so
  splits can be placed on it.
- Tracks list: a small "Route" tag when a track has one.

## Phone

### Track data

The tracks sync stores the route in `files/track-routes/<id>.json` (refetched when
`routeUpdatedAt` changes). The map, nav and overview all draw the **route when there is one**;
otherwise the best-lap line as before; otherwise draw-as-you-go.

### Route following (`:core`, pure, unit-tested)

`RouteFollower(route)`: fed each fix, keeps the car's progress `sM` along the route.
- Projects the fix onto route segments near the last progress (window −100 m … +400 m, so a loop
  that crosses itself or a road driven twice never jumps); at start / after losing the route it
  searches the whole route, preferring segments whose direction is within 60° of the GPS heading.
- `onRoute` = within 40 m of the route (25 m + GPS accuracy, capped 60 m). Off route for ≥ 5 s →
  "Off route" state; regained automatically.
- Gives: `sM`, `offRouteM`, current road name, next corners (from `sM`) with `distanceToM`,
  progress fraction, distance remaining.
- Circuit tracks: the route is a loop; progress wraps to 0 at the finish.

### Nav view (Google-Maps / BMW-cluster style)

- Heading-up, car fixed at ~72 % down the view, horizontally centred; the view rotates smoothly
  with the route direction (GPS course when moving > 3 m/s, else the route direction at `sM`).
- **Speed-based zoom**: the view shows about the next `navLookaheadS` seconds of driving
  (default 12 s, setting 6–30 s): visible distance ahead = max(150 m, speed × lookahead); zoom
  eases (no jumps).
- Optional **perspective tilt** (setting, default on, ~35°): the map is drawn tilted so the road
  ahead recedes, like the cluster.
- Drawing (vector, offline):
  - Background near-black `#05070B`, faint radial vignette.
  - Side roads: thin slate blue `#3A4A5E` (paved) / dashed darker (unpaved), road width scales
    with zoom.
  - Route **ahead**: bright blue `#2E9BFF` with a soft glow, wider than side roads.
  - Route **behind** (driven this lap/run): greyed blue `#4A5F7A`.
  - Sector colours (if the setting is on): the driven part takes the sector colours instead of
    greyed blue (same rules as the map view).
  - Start/finish and split ticks across the route.
  - Corner numbers in small rounded tags at each corner apex (setting, default on).
  - The car: Google-Maps-style blue arrow (chevron) inside a white-rimmed circle with a soft
    accuracy halo.
- **Next-turn banner** (top of the nav pane): arrow glyph bent by direction and grade, words
  ("Sharp left", "Hairpin right", "Easy left", "Left onto Red Prairie Rd"), corner number, and the
  distance countdown (ft/mi or m/km by the units setting), turning to "now" inside 30 m. When the
  next corner is close after this one, a small "then ↱ Medium right" line under it.
- **Road name** at the bottom centre of the pane, BMW-style (white, regular weight).
- "Off route" pill when off route; the view then follows the GPS course and draws the route
  without ahead/behind until it's regained.
- No route: the nav view uses the best-lap line, or with nothing at all, draws the driven trail
  heading-up (still useful) and says "No route for this track".

### Spoken turn calls

Setting **Speak turns** (off by default; obeys the video-audio rule in modes.md). Each corner is
called once, `callLeadS` (default 5 s, 3–10 s) before it at the current speed, at least 60 m
before: "Sharp left, 400" (distance in feet rounded to 50 / in metres rounded to 25 by the units
setting), "Hairpin right", "Left onto Red Prairie Road". Two corners closer than 4 s merge: "Three
left into two right". Never talks over a lap/sector call: queued behind it.

### Overview view

The whole route (or best-lap line) fitted to the pane, north-up (or heading-up per the existing
setting), sectors coloured as now, driven part highlighted, car dot. This is the existing Map view
renamed "Overview"; it now draws the route when there is one.

### Cluster view (BMW-inspired; no speedometer or tach)

A full-width composition in the look of the reference cluster: black background, thin glowing
blue arcs framing a central nav map, the left and right "wings" carrying big white condensed
numbers on thin horizontal lines instead of dials (left default: lap delta with predicted lap
under it; right default: lap clock with sector delta under it; each wing's two channels are
picked like top-bar cells), the next-turn banner at the top of the centre, and the road name +
clock along the bottom line. Speed may be picked for a wing but is not the default.

### Split panes (the configurable screen)

`RecLayout` gains:
- `panes`: 1 or 2 views, each one of **Nav, Overview, Cluster, Camera, Gauges** and, in Drag /
  Trail, the mode panel.
- `split`: fraction of the width for the left pane (0.3–0.7, default 0.5); the divider can be
  dragged while recording (and saved).
- `topBar`: shown / hidden (the cluster view hides it by itself; its wings carry the numbers).
- Per-view options: nav lookahead seconds, tilt, corner numbers, turn banner on/off, sector
  colours, overview orientation; cluster wing channels.
- `side` readouts stay (drawn over the left pane).
- Swipe on a pane cycles that pane's view; long-press opens the sheet.
- **Presets** at the top of the sheet: "Nav + Overview" (the new default), "Cluster", "Overview"
  (the v0.6 screen), "Nav", "Camera + Nav", "Gauges + Overview". Picking a preset then editing
  anything makes it "Custom".
- Default layout for new installs and for anyone still on the old default: Nav | Overview, top bar
  on. Drag and Trail open on their mode panel | Nav.

## As built: phone (2026-12-03)

- **Core**: `Route` / `Route.parse` (the route JSON or `{ route }`, tolerant of missing fields) and
  `RouteFollower` in `core/route.kt`. Within the window the match also weighs distance from where the
  car should be (speed × time) and penalises segments pointing the other way, so an out-and-back
  never swaps passes. While off route, progress is held where the car left; after 5 s the whole
  route is searched again. `CornerAhead.distanceToM` counts to the corner's start (0 inside it);
  the corner stays "next" until its apex is passed. A corner is a road turn (`onto`) when the road
  name 20 m after it is another road than 20 m before it ("Southwest Red Prairie Road" and
  "Red Prairie Rd" are the same road); a JSON `onto` field wins if the server ever sends one.
- **Sync**: `files/track-routes/<id>.json` + `<id>.updated` (the `routeUpdatedAt` fetched for);
  refetched only when it changes, deleted when it turns null, untouched when the server doesn't send
  the field.
- **Nav**: when on the route the view turns with the route's direction just ahead of the car
  (smoother than 1 Hz GPS course); GPS course only off route. Between fixes the car moves along
  the route at its speed. With the turn banner up, the look-ahead distance ends at the banner's
  lower edge (so the next corner shows below it); car at 78 % down. Tilt is drawn by the view's own
  perspective maths (35°), so tags, ticks and the car stay upright and exact; roads taper with depth.
  Road turns read "Left onto W Main St", tight ones "Hairpin right onto Salmon River Hwy".
- **Turn calls**: setting "Call corners up to grade" (1–6, default 4): gentler corners are shown but
  not said; road turns are always said. Merged calls name the second corner by grade ("Three left
  into two right, 400"); a road turn merges as "…, then sharp right". Alerts speak one utterance
  at a time from their own queue; a turn call whose turn comes when the car is under 1.5 s from the
  corner's start (or past it, or off route) is dropped.
- **Stop**: a compact 64 dp round hold-to-stop button; "Hold" shows beside it only while pressed.
- **Layout**: presets store `preset`; any edit (including a pane swipe or the divider) makes it
  Custom. Two camera panes can't happen (one preview). Drag / Trail open on panel | Nav and their
  swipes aren't saved. The road name moves above the stop button / status strip in a narrow pane.
- **Debug**: `RecorderDebugActivity` takes `route_file`, `track_file`, `route_drive` (a synthetic
  drive from the route's curvature), `sim_time`, `synth_ref` and layout extras; see its comment.


## Street map and track status (2026-12-09)

The Nav pane can draw on a real street map (every surrounding street, the route in blue), and
shows "Not on track yet" / "Out lap" / "Off track" instead of track-position info when the car
isn't on the track: see [navigate.md](navigate.md) "Street map in the Nav view" and "Track status".
