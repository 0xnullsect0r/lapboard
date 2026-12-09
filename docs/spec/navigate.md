# Navigate mode, the street map, track status

Owner requests 2026-12-09. Extends android.md, recording-screen.md and navigation.md (where they
differ, this wins for Navigate and the street map).

## What it is

A one-off A → B trip with turn-by-turn on a street map, on top of a normal recording. The
recording is a **Raw** session in every respect (video, audio, GPS, sensors, CSV, upload, live
stream): Navigate never writes to the recorder, it only reads its fixes. The server's session
modes stay `circuit | segment | drag | trail | raw`; a Navigate drive uploads as `raw`.

## Home (Record tab)

The mode is a swipeable card under the mode buttons, with dots: swipe for the next mode,
**Circuit → Point to point → Drag → Navigate → Trail → Raw** (the usual pager direction: the next
card comes in from the right). The buttons stay and keep in step with the card; everything else on
the Record tab is unchanged for the other modes.

Navigate replaces the Track section with **Destination**:

- **From**: Current location (the GPS fix, else the last known position). *Change* → the next tap
  on the map sets the start; *Use my location* goes back.
- **To**: search (submitted with the keyboard's search key or the button, never per keystroke) or a
  tap on the map ("Dropped pin"). Results show their distance from here.
- The route is fetched as soon as both ends are known: spinner "Finding a route…", then distance,
  time and turn count on the map preview; on failure the reason, **Retry**, and a note that Go
  still works with a straight-line pointer.
- The plan (and the chosen mode) is kept while the app runs: rotating the phone or coming back
  from a recording keeps the destination; the route is planned again from where the phone is.
- **Go: record and navigate** starts the recording (Raw, with the Video section's settings) and
  the trip. Disabled with a reason: "Choose a destination", "Finding a route…", "Waiting for GPS",
  or the usual readiness blocker. Volume-up doesn't start a trip (it still stops the recording).

## Recording screen

The trip pane is the recording's mode panel (like Drag's and Trail's): it opens as
**Trip | Camera** with video on, **Trip** alone without. Swiping a pane cycles views as usual.

Trip pane: the street map heading-up and tilted behind the car (no map gestures: a swipe goes to
the pane), the route ahead in blue, the driven part in slate, the destination pin. Over it:

- the maneuver banner: glyph, distance counting down ("Now" inside 30 m), "Turn left onto …";
- chips: Voice on/off, End trip, "Rerouting…" / "Off route", a routing error with Retry;
- speed (top right; the top bar shows it too);
- arrival time, time left, distance left (bottom, right of the stop button);
- no route: a straight-line arrow, distance and compass direction to the destination;
- arrival: **Arrived** with **Stop recording** / **Keep recording** (ends the trip only).

The recording screen stays landscape-locked like every recording (unchanged); the trip pane
adapts to a half or full pane.

## Guidance (`core/trip.kt`, unit-tested)

- Following: each fix is projected onto the trip line near the last position (−100 m … +600 m),
  going backwards costs a little so a road driven twice keeps the current pass; the whole line is
  searched when that window loses the car.
- Off route: more than 50 m (+ GPS accuracy, ≤ 40 m) from the line for 4 s. Then the trip
  reroutes from the car, heading-biased, at most every 12 s. A failed reroute leaves the old
  route and shows the error with Retry.
- The next maneuver only moves forward, 12 m past the maneuver point.
- Arrival: within 30 m of the destination, or the end of the line within 30 m while on it.
- Voice (Android TextToSpeech, Settings → Navigation → Spoken directions, toggle on the pane):
  once early (≈ 25 s out, ≥ 300 m), once close (≈ 8 s, ≥ 60 m), once at it; "Rerouting"; "You
  have arrived". Navigation-guidance audio attributes with transient may-duck focus: music dips,
  the recording's microphone is never paused.
- Threads: fixes, routing results and screen actions (End trip, Voice, Retry) are handled one at
  a time; a routing answer that arrives after its trip ended (or a newer one began) is dropped. A
  cancelled request (the ends changed) is never shown as an error.
- Background: the trip runs in the app process, which the recorder's foreground service keeps
  alive, so guidance and speech continue with the screen off. It ends when the recording stops.

## Saved with the session

`sessions/<id>/trip.json`, on the phone only (not part of the upload):

```jsonc
{ "start": {"name": "Current location", "lat": 45.5, "lon": -122.6},
  "destination": {"name": "Portland International Raceway", "lat": 45.59, "lon": -122.69},
  "routeDistanceM": 13747.7, "routeDurationS": 1646,
  "drivenDistanceM": 1574.4, "drivenDurationS": 216.8,
  "arrived": true, "reroutes": 1, "startedAt": 1796839328092,
  "route": "<polyline6 of the last route>" }
```

The session summary shows it as **Trip** (from → to, driven, time, route, reroutes).

## Street map in the Nav view (track recordings)

Recording screen → Nav → **Street map** (default on): the Nav pane draws the track on the same
street map (every street around, labelled) instead of the vector-only view. The route ahead is
blue; on a circuit the whole lap is blue from the car round; on a point-to-point route the driven
part is slate. The turn banner, corner calls and road name work as before. Off: the vector view
(offline, no tiles). The Cluster keeps the vector view.

### Track status

Shown as a pill instead of track-position info (navigation.md's "Join the route" / "Off route"):

| Status | When | Shown |
| --- | --- | --- |
| Not on track yet | a route exists and the car hasn't been on it this recording (driving there, paddock) | pill; no corner numbers, no turn banner |
| Out lap | circuit, on the route, no lap being timed yet (pit exit, out lap) | pill; turn banner still shows |
| Off track | was on the route, now off it (pits, run-off) | amber pill |
| — | on track and timing | nothing extra |

## Providers (decided 2026-12-09)

Owner's direction: fully open source, OSM data, not the openstreetmap.org standard tiles; MapLibre
Native with OpenMapTiles / Protomaps vector tiles (PMTiles, self-hostable or offline-capable), our
own dark style; an open routing engine; route in blue. Both builds (GitHub and Play) ship it.

| Piece | Choice | Licence | Default server | Self-host |
| --- | --- | --- | --- | --- |
| Map renderer | MapLibre Native Android 13.8 | BSD-2-Clause | — | — |
| Tiles | OpenMapTiles schema vector tiles | data ODbL (© OpenStreetMap contributors), schema CC-BY 4.0 (© OpenMapTiles) | OpenFreeMap (`tiles.openfreemap.org/planet`, free, no key) | OpenFreeMap or Planetiler → PMTiles |
| Offline | PMTiles (`pmtiles://https://…`, `pmtiles://file://…`) | BSD-3 (format) | — | any static file host, or a file on the phone |
| Fonts | OpenFreeMap's glyphs (Noto Sans) | OFL | `tiles.openfreemap.org/fonts/…` | static files |
| Style | `assets/map/lapboard-dark.json`, our own | Lapboard's | bundled | — |
| Routing | OSRM HTTP API (`route/v1/driving`, polyline6, steps) | BSD-2-Clause | FOSSGIS `routing.openstreetmap.de/routed-car` | OSRM docker image |
| Search | Nominatim (`/search?format=jsonv2`) | GPL-2.0 (server; the app only calls its API) | `nominatim.openstreetmap.org` | Nominatim docker image |

Why these: MapLibre is the open fork of Mapbox GL with no key or telemetry, renders vector tiles
on the GPU and reads PMTiles natively; OpenFreeMap is the only free, keyless, OpenMapTiles-schema
host, and the same tiles can be self-hosted or bundled as PMTiles, so the style never changes.
OSRM's car profile and API give polyline + maneuvers in one call; Valhalla would also fit (richer
instructions, more setup) and could be added behind the same setting.

Play compatibility: all are permissively licensed or used as remote services (no GPL code in the
APK); no Google Play Services, no API keys, no tracking SDKs. MapLibre ships its own R8 rules (the
play release builds and runs with R8: checked on an emulator). Native code adds roughly 4–5 MB
per ABI; Play's bundle delivers one ABI per phone (the AAB is 29 MB).

Usage policies: OpenFreeMap asks for attribution and no abuse; FOSSGIS OSRM and OSM Nominatim are
free for moderate use with a real User-Agent; Nominatim allows at most 1 request a second and no
search-as-you-type. The app sends `Lapboard-Android/<version> (+repo URL)` (no user or device
details), searches on submit only and queues searches 1.1 s apart. For a large user base, host
OSRM and Nominatim (and the tiles) ourselves and change the defaults in `NavServers`.

Attribution "© OpenMapTiles © OpenStreetMap contributors" is always visible on every street map.

## Settings → Navigation

Spoken directions; Map tiles (TileJSON or pmtiles:// URL), Map fonts, Routing server, Search
server (empty = the defaults above); the privacy note below.

## Privacy

- Searches go to the search server; the start and end of a route (and reroutes from the car's
  position) go to the routing server; map tiles for the area shown go to the tile server. The
  requests carry the app's name and version, never the account, the device token or the session.
- The trip (`trip.json`) stays on the phone. Uploading the session uploads the Raw recording as
  before (its GPS track included), not the trip file.
- Website privacy page lists the three services. **Play Data safety:** see play.md.

## Tested

Unit: polyline decode / encode (Google's reference string), OSRM parsing (synthetic and a real
FOSSGIS response), Nominatim parsing, follower (maneuver advancement, off-route timing, arrival,
road driven twice), straight line, voice stages, phrases, trip.json round trip, track status,
line splitting and loops.

Emulator (Android 15, play release build with R8): swipe Circuit → Point to point → Drag →
Navigate, search and pick, route preview, Go, guidance with mock GPS (maneuvers advance, ETA and
distance count down), detour and reroute, arrival, Stop / Keep recording, trip on the summary;
Demo drive shows Out lap, then Lap 1 with the whole circuit blue. The emulator's GPS has no
bearing, so heading-up rotation was not seen there; it follows `Location.bearing` on a phone.
Speech was not heard (headless emulator). Real driving is unproven until the owner drives with it.

Screenshots (emulator, play release build): [Record → Navigate](navigate/record-navigate.png),
[route preview](navigate/route-preview.png), [guidance](navigate/trip-guidance.png),
[arrived](navigate/arrived.png), [summary](navigate/summary-trip.png),
[demo drive: out lap](navigate/track-out-lap.png), [lap 1](navigate/track-lap1.png).
