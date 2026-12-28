# Lapboard: Blindspot engine for Navigate, and Android Auto

Status: **approved by Ari 2026-12-13; building, phase by phase in the build order below.**
Repos: Lapboard `~/Projects/lapboard` (`apps/android`, `dev.nullsect0r.lapboard`), Blindspot
`~/Projects/route-planner` (`apps/android`, `dev.nullsect0r.blindspot`, 0.1.16). Both AGPL-3.0, both Ari's.

## Hard rules (apply to every phase)

1. **The phone screen does not change** unless Android Auto is connected **and** Settings → Android Auto
   is on. With either one false, every screen, pane and behaviour is byte-for-byte today's.
   The only exception is Part 1's Navigate engine swap, which changes only what Navigate needs
   (below), and is listed there explicitly.
2. Recording (video, audio, GPS, sensors, upload, live) is never paused, slowed or re-configured by
   anything in this plan. The car side only **reads** `RecordingState` and the trip state.
3. Everything new is a setting, default off (Android Auto) or default to today's behaviour.
4. No instrument-cluster work (decided). Main car screen only.
5. No duplicated engine code: Lapboard consumes Blindspot's modules; fixes go upstream into Blindspot.
6. UI: unified design guidelines (aricummings.com `design-system/shared/MASTER.md`, Lapboard
   `docs/spec/design.md`), Lapboard's dark-blue accent on the car screens; Blindspot's green stays
   Blindspot's.

---

## Part 1: Navigate on Blindspot's engine

### Today
- Lapboard Navigate (`docs/spec/navigate.md`): online OSRM (`routing.openstreetmap.de`) for routes,
  Nominatim for search, OpenFreeMap tiles; guidance in `core/trip.kt` + `nav/TripNavigator.kt`,
  services in `nav/TripServices.kt`, map in `nav/NavMap.kt`, setup in `nav/NavigateSetup.kt`.
- Blindspot: fully on-device. `:core` (pure Kotlin: geo, camera model/index, `AvoidancePlanner`,
  scoring, `Navigator`, alerts, Valhalla JSON, search parsing), `:engine-valhalla` (Android lib,
  valhalla-mobile MIT, in-process routing), `:car-contract` (pure Kotlin JSON contract). Region packs
  (`docs/spec/packs.md`): per US state, signed manifest (Ed25519), `valhalla.tar`, `basemap.pmtiles`,
  `search.sqlite`, `cameras.geojson.gz` + hourly deltas. Android-side glue (`PackStore`,
  `RoutingService`, `CameraRepo`, `NavService`, `Voice`, `SearchRepo`) lives in `:app`.

### Options for sharing

| | How | Pros | Cons |
|---|---|---|---|
| **A. Git submodule + Gradle composite build** (recommended) | Lapboard adds `third_party/blindspot` as a submodule pinned to a Blindspot release tag; `settings.gradle.kts` does `includeBuild("third_party/blindspot/apps/android")` with dependency substitution for `dev.nullsect0r.blindspot:*` | One source of truth, builds from source (F-Droid friendly, reproducible), no publishing infra, a bump is one commit | Lapboard CI must checkout submodules; Blindspot build must stay buildable as an included build |
| B. Maven artifacts (JitPack or a static Maven repo on aricummings.com) | Blindspot CI publishes `core`, `engine-valhalla`, `navkit` AARs per tag | Clean semver, faster Lapboard builds | Publishing infra, F-Droid wants source builds anyway, JitPack is a third party |
| C. Talk to the installed Blindspot app (bound service / `car-contract`) | Lapboard asks Blindspot for routes over IPC | Tiny Lapboard change, shares packs | Ari ruled out a hand-off; needs Blindspot installed; signatures differ so the existing signature-guarded service won't bind |

**Recommendation: A**, with a path to B later if build times hurt.

### What moves where (in Blindspot, no behaviour change for Blindspot)
1. Give every library module coordinates: `group = "dev.nullsect0r.blindspot"`, versioned with the app.
2. New Android library module **`:navkit`** extracted from Blindspot `:app`: `PackStore` + pack/delta
   workers, `RoutingService`, `CameraRepo`/`CameraIndex` loading, `SearchRepo`, the `Navigator`
   session loop from `NavService` (without the service/notification), `Voice` timing. Strings it
   needs move with it. Blindspot `:app` then depends on `:navkit` (pure refactor, its tests must
   pass unchanged).
3. New Android library module **`:carkit`** (Part 2 reuse): the reusable Android Auto pieces from
   `car/auto`: `CarMapSurface`/`CarMap` (MapLibre on the car surface, gestures, follow camera),
   `CarManeuvers`, `LaneImage`, `CarNavInfo`, the HUD drawing primitives from `CarHud`.
   Blindspot's screens stay in its `:app`.
4. A short `docs/spec/library.md` in Blindspot: the public API of `:core`/`:navkit`/`:carkit`, what is
   stable, and the rule "breaking changes bump the minor version and are noted in CHANGELOG".

### Lapboard side
- Replace OSRM routing + Nominatim search + `core/trip.kt` guidance with `:navkit` (Blindspot's
  `AvoidancePlanner`, on-device Valhalla, `Navigator`, camera alerts, pack search). Anything Lapboard's
  `trip.kt` does that Blindspot's `Navigator` doesn't (e.g. recording-tied lifecycle, `trip.json`,
  the "Arrived → Stop/Keep recording" flow) stays as a thin Lapboard adapter; guidance logic that
  is better in Lapboard is upstreamed into Blindspot first, then deleted from Lapboard.
- Keep Lapboard's map rendering (MapLibre, own dark style) and its track features
  (`TurnCalls`, `AlertPlanner`, `Alerts`, `TrackRoutes`) untouched: they are track/corner calls, not
  road routing.
- Data: Lapboard downloads its own packs from Blindspot's pack server (same signed contract,
  same `PackStore` code, `getExternalFilesDir`). Optional later: a read-only `ContentProvider` in
  Blindspot so Lapboard can reuse already-downloaded packs (caller allowlisted by package +
  signing-cert digest in code) to avoid a second ~300 MB download.
- The pack basemap (`basemap.pmtiles`) can serve as Lapboard's offline street map when present.

**Phone UI changes Navigate needs (the only phone changes in Part 1):**
1. Settings → Navigation → **Offline regions** (download / update / delete a state pack, size,
   build date): `:navkit` supplies the logic, Lapboard draws it in its own style.
2. Navigate setup: a route-option row **Fastest / Fewest cameras / Balanced** on the route preview
   (default from a setting) and, when the destination's region isn't installed, "Download Oregon
   (312 MB)" in place of the route.
3. Trip pane: the speed-camera alert chip ("Camera 400 m") and cameras on the route line, using
   Lapboard colours. Toggle in Settings → Navigation → Camera alerts.
Everything else on the Navigate screens stays as is.

### Licensing
- Both AGPL-3.0 with the same copyright holder: compatible, no relicensing needed. Lapboard's
  notices screen adds valhalla-mobile (MIT), bouncycastle (MIT-style), kotlinx-serialization
  (Apache-2.0), and the pack data: OSM ODbL ("© OpenStreetMap contributors"), Protomaps basemap,
  camera-feed sources per Blindspot `docs/spec/camera-feed.md`.
- Pack server usage by a second app: same owner, but note it in Blindspot's packs spec (traffic,
  `User-Agent: Lapboard/<v>` so usage is separable).

### Versioning
- Blindspot tags (`v0.1.x`) are the library versions; Lapboard pins the submodule to a tag, never a
  branch. Contracts already versioned (packs 1, car contract 1) keep their own numbers.
- Blindspot CI: builds `:core`, `:navkit`, `:carkit` and runs their JVM/Robolectric tests on every PR.
- Lapboard CI: `submodules: recursive` checkout; a bump PR runs Lapboard's full test suite.
- Bump flow: change in Blindspot → Blindspot release → Lapboard PR "Blindspot engine → v0.1.x".

### Risks (Part 1)
- **APK size**: valhalla-mobile natives add ~20 MB per ABI (Blindspot arm64 APK is ~33 MB). Lapboard
  should ship ABI splits on GitHub (Play's AAB splits itself).
- **Offline-first changes behaviour**: without a downloaded region there is no route. Mitigation
  options in open questions (keep OSRM as fallback or not).
- **US-only packs**: Blindspot packs are US states. Tracks outside the US get no Navigate routing
  unless OSRM fallback stays.
- Refactoring Blindspot `:app` into `:navkit` touches a shipping app; do it behind its own tests and
  a Blindspot release before Lapboard consumes it.
- Two nav apps on one phone: if both Blindspot and Lapboard navigate, only one owns Android Auto
  navigation at a time (the host stops the other).

---

## Part 2: Lapboard as an Android Auto app

(Feasibility facts verified against current Google docs: see "Platform facts" below.)

### Shape
- Phone: unchanged (rule 1). It stays on the dash recording video, exactly as today.
- Car main screen: a second display fed by the same process. `LapboardCarAppService` (category
  `NAVIGATION`, permissions `NAVIGATION_TEMPLATES` + `ACCESS_SURFACE`), built on `:carkit`.
- The car side reads `RecordingState` (phase, `SectorBoard`, `TrackReference.line` with sectors,
  `gps.lastFix`, timing events) and the Navigate trip state. It never writes to the recorder.

### Car screens

| Screen | When | Map surface (we draw) | Template overlay |
|---|---|---|---|
| **Idle** | not recording | street map around the car, Lapboard style | message "Start a recording on the phone" (no recording controls on the car: decision 2) |
| **Track** | Circuit / Point-to-point recording with a track | whole-track overview fitted to the safe area, sectors coloured (purple / green / yellow from `SectorBoard`, grey not yet driven; colour changes are instant, no fades), start/finish and sector lines, car dot, corner numbers | `MapWithContentTemplate` (nav category, Car API 7) with a `PaneTemplate`: fixed row titles ("Delta", "Lap 4", "Last", "Best", "S1 S2 S3"), changing values only in the row text so updates count as refreshes, not steps. The next corner from `TurnCalls` goes through `NavigationManager` so the car's own next-turn display gets it. **Times are template text, not drawn on the map** (NF-2: only map content and drive info belong on the surface) |
| **Navigate** | Navigate trip active | Blindspot-style follow map, route, cameras | full turn-by-turn via `NavigationManager.updateTrip` (maneuver, lanes, distance, ETA), reroute status |
| **Route preview** | "navigate to X" or Search on the car | the routes on the map (loading and no-route states there too) | `RoutePreviewNavigationTemplate`: one row per route option, led by its travel time (`DurationSpan`), then distance and cameras; navigate action "Go · records GPS" starts a car-started Navigate trip (a GPS-only recording). No route: a message, Go guides in a straight line |
| **Road leg to a track** | Navigate to a track's location | as Navigate | as Navigate, then switches to Track on the first crossing |
| Drag / Trail / Raw | those modes | street map + simple HUD (Drag: last run times; Trail/Raw: speed, elapsed) | message only |

Map action strip (allowed while driving): recenter/overview toggle, zoom ±, voice mute.

### Settings → Android Auto (new section)
- **Use Android Auto** (master, default off). Off = the car app shows only "Turn on Android Auto in
  Lapboard's settings" and the phone is untouched.
- Track view: sector colours on/off, delta on/off, which times (last / best / sectors), corner
  numbers on/off, map: overview or follow-the-car.
- Navigate on the car: on/off; spoken directions from phone or car (same TTS, audio routes to the
  car either way).
- Units follow the existing Lapboard setting.
- **Phone while connected** (only these, each default off, each only active while connected + enabled):
  e.g. "Hide the Nav pane on the phone when the car shows it" (gives the camera more room). v1 ships
  none of them unless Ari asks.

### Not feasible / ruled out (and why)
- **Video on the car screen** (live camera preview or replay): Android Auto forbids video in
  non-video categories and while driving; recording stays phone-only.
- **Review / graphs / session list** browsing: lists are capped and locked while moving; no value
  at the wheel. Possibly a parked-only "Last session summary" list later.
- **Free-form UI** outside the navigation category: Play builds can't draw outside the surface
  templates; only the nav category (and limited others, see facts) gets a drawable map.
- **Instrument cluster**: decided against.
- **Text entry while moving** (destination search): blocked by the host; voice ("navigate to …
  with Lapboard") works via the `NAVIGATE` intent, as Blindspot does.
- **Recording controls on the car**: none (decision 2, Ari: the car screen is view-only). Recordings
  are started and stopped on the phone.

### Platform facts (checked against Google's docs, 2026-12-13)
- Car App Library stable **1.7.0** (1.8 in RC). Categories: navigation, POI, IoT, weather, media,
  messaging, calling; video, games and browsers are parked-only.
- Only **navigation, POI and weather** apps may draw a map. Navigation uses `NAVIGATION_TEMPLATES`
  (`NavigationTemplate`, `MapWithContentTemplate`). POI and weather use `MAP_TEMPLATES`, and declaring
  both gets an app rejected. Lapboard is not a POI or weather app, so **navigation is the only
  category that gives it a track map**.
- Navigation-category requirements:
  - NF-1: real turn-by-turn.
  - NF-2: the surface shows map content plus drive info in the safe area.
  - NF-3 to NF-7: navigation notifications, next-turn info for the car's own displays through
    `NavigationManager` (this is not drawing to the cluster), yielding to other navigation apps,
    handling navigation intents, and a test-drive mode (`onAutoDriveEnabled`).
- Driving rules:
  - no video, no animated graphics, no auto-scrolling text
  - tasks fit in 5 screens
  - row text supports colour, distance and duration spans only
  - row limits come from `ConstraintManager` at run time
- Recording the phone camera while connected isn't covered by any car doc. Recording keeps
  starting from the phone's own UI (which it already does), and phase 4 tests it on the DHU.
- Play review: internal testing gets no Android Auto review, closed testing gets a non-blocking
  review, and open testing and production get a blocking one. The DHU (2.x) runs on Linux.

### Play policy risk
Lapboard would declare the navigation category. NF-1 is met by Navigate's real turn-by-turn and by
track corner calls; PC-1 ("strictly implement features within a permitted category") is the
reviewer's judgement call for the Track view. Mitigations:
- Navigate is a first-class car feature, not a fig leaf.
- Times stay in templates, never drawn on the map.
- Test-drive mode replays a demo drive with `DemoDrive`.
- Review notes explain the track-guidance use.
- Closed testing goes first, since its review is non-blocking, so the verdict arrives before
  anything blocks.

If rejected: Android Auto ships in the GitHub build only while appealing. Sideloaded apps need
"Unknown sources" turned on in Android Auto's developer settings.

---

## Build order

1. **Blindspot library split** (Blindspot repo): coordinates, `:navkit`, `:carkit`, `library.md`,
   tests green, Blindspot behaviour unchanged, released as 0.1.17.
2. **Lapboard consumes it**: submodule + composite build, CI, licences screen, APK splits.
3. **Navigate on navkit**: packs settings screen, routing/search/guidance swap, option row, camera
   alerts, `trip.json` kept compatible (add `option`, `cameras`). OSRM/Nominatim is kept as the online
   fallback only (decision 1). Emulator drive with `DemoDrive`/`ReplayLocationSource`.
4. **Android Auto skeleton**: service, manifest, Settings → Android Auto (master toggle), Idle screen,
   DHU testing; verify the phone is unchanged with AA connected + toggle off and with toggle on.
5. **Navigate on the car**: trip via `NavigationManager`, maneuvers, lanes, voice.
6. **Track view on the car**: overview map, sectors, car dot, corner calls, HUD (times, delta).
7. **Polish + release**:
   - the navigation-category obligations: notifications, yielding to other nav apps, navigation
     intents, and a test-drive mode that runs `DemoDrive`
   - accessibility and contrast in day and night
   - screenshots
   - the Play declaration for Android Auto, closed track first

## Progress (2026-12-24)

| Phase | State |
|---|---|
| 1 Blindspot library split | Done: merged into Blindspot's main and released as v0.1.17 (4ff3c02) |
| 2 Lapboard consumes it | Done (submodule pinned to `v0.1.19`) |
| 3 Navigate on navkit | Done |
| 4 Skeleton | Done |
| 5 Navigate on the car | Done, checked on the DHU (turn card, next step, ETA, reroute; trip to NavigationManager) |
| 6 Track view on the car | Done, checked on the DHU with Demo drive (sector colours as each sector ends, PB purple, delta colour, corner calls on the host's turn card) |
| 7 Polish | In progress. Done: yielding to other navigation apps (NF-5); navigate intents (NF-6) and Search on the car lead to results and a route preview on the car (`RoutePreviewNavigationTemplate`, checked on the DHU 2026-12-24), Go starts a car-started Navigate trip, End trip on the car ends guidance only; test-drive mode (NF-7) drives the next car-started trip with a simulated car along its route (a demo recording, nothing kept); turn notifications on the car while another app has the screen (NF-3; Coolwalk keeps Lapboard in its side panel, so they rarely show). Car screenshots in `apps/android/store/`; review notes in `apps/android/store/android-auto.md`. **v0.18.0 released 2026-12-16** (GitHub + Play Alpha; Play reviews the car app from the manifest, no console switch). Play's verdict 2026-12-22: approved with two warnings, fixed (store notes, review history). Shipped through v0.19.9 (2026-12-27, Blindspot engine 0.1.19). Day mode on the desktop head unit checked 2026-12-27 with the v0.19.9 release APK: the idle map and the Track screen during a Demo drive (pane, next-turn card, coloured track, corner numbers) draw in the light map style, and night → day switches the map live. **Left:** one real-car drive in daylight (owner): the freeze seen only on the software-rendered emulator, and day mode on a real head unit. |

## Acceptance checks
- With AA disconnected, or connected with the toggle off: screenshots of every phone screen match
  the previous release (instrumented screenshot diff), and a recording's files are identical in
  shape.
- With AA connected + on: recording continues at the configured resolution/fps with no dropped
  segments over a 20-minute DHU session.
- Navigate: a demo drive in Oregon routes offline with packs only (airplane mode), reroutes, calls
  cameras, and arrives; `trip.json` written.
- Blindspot 0.1.17: all existing tests pass; its APK behaves identically (Blindspot's own emulator
  checks).
- Car Track view: sector colours match the phone's `SectorBoard` at each sector crossing in a replayed
  session; delta matches the phone's delta within 0.05 s.
- DHU: no template-step-limit errors over a full session; all controls usable while "driving".

## Decisions (Ari approved the plan with these, 2026-12-13)
1. **Fallback routing: kept.** Online OSRM/Nominatim stays as a fallback only, used where no
   Blindspot pack is installed or outside the US, with no camera avoidance there. The route preview
   says "Online route, no camera avoidance". Step 3 keeps `TripServices` for this path and deletes
   only Lapboard's own guidance code in `trip.kt` (guidance always runs on Blindspot's `Navigator`).
2. **The car screen is view-only** (Ari, 2026-12-13), amended 2026-12-24: Play's Android Auto review
   requires "navigate to X" to lead to a route and guidance on the car, so the car can start a Navigate
   trip (a GPS-only recording) and end a trip it started. Other recordings still
   are always started (and stopped) from the phone.
3. **Play rejection fallback: ship GitHub-only while appealing.** Closed testing goes first.

## Still open for Ari
- Nothing. Blindspot 0.1.17 (the library split) is released only after 0.1.16 clears Play review.
