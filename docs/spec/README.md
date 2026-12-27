# Lapboard spec

The full plan for the website and the phone app. Each file is written so a builder can work
from it alone. Decisions the owner made are marked **Decided**.

| File | What |
| --- | --- |
| [design.md](design.md) | Visual language for both web and Android: tokens, type, components, motion, copy rules |
| [website.md](website.md) | Every page, panel, button and state of the website |
| [android.md](android.md) | Every screen, button and state of the phone app (TrackAddict replacement) |
| [sim.md](sim.md) | Sim racing: the Lapboard Sim kit (AC app, companion), .lbsim, georef, linking, sim vs real compare |
| [core-api.md](core-api.md) | The shared Kotlin `:core` module (timing engine, file formats) and its API |
| [server-api.md](server-api.md) | Server API additions: track definitions, device track sync, re-timing |
| [updates.md](updates.md) | Phone app self-update from GitHub releases |
| [navigate.md](navigate.md) | Navigate mode (A → B trip over a recording), the street map, track status, map/routing providers |
| [play.md](play.md) | Google Play: store flavours, AAB release, signing, policy audit, Data safety, listing |
| [design-research.md](design-research.md) | Raw UI UX Pro Max search output that informed design.md |

## Decisions

- **Decided (owner):** priority order is website track editor + timing first, then the phone
  recorder core (Phase 0 recorder, Phase 1 live Circuit timing with video, Phase 2 review and
  auto-upload). Other modes and polish after.
- **Decided:** satellite tiles from Esri World Imagery (no key, attribution shown) with an
  OpenStreetMap street layer.
- **Decided (owner, 2026-12-09):** Navigate and the in-car street map use a fully open,
  self-hostable stack: MapLibre Native, OpenMapTiles-schema vector tiles (OpenFreeMap, or PMTiles),
  our own dark style, OSRM routing, Nominatim search; never the openstreetmap.org standard tiles.
  Both builds ship it (navigate.md "Providers").
- **Decided:** release to the live site whenever unit tests, a container smoke test and
  screenshots pass; each `v*` tag deploys through the updater and publishes the APK.
- **Decided:** test the app on an Android emulator (the owner's phone isn't connected). Real GPS,
  camera and heat behaviour are unproven until the owner drives with it; say so in reports.
- **Decided:** OBD-II, external GPS, external cameras and live telemetry come later.
- **Decided:** cyan timing-screen look (v0.2.0), distinct from fleetboard; no generic "AI" styling.
  Superseded: the website (2026-12-10) and the app's colours (2026-12-26) use the aricummings.com
  brand with Lapboard's darker-blue accent (design.md).
- Lapboard times laps itself from its own track definitions (start/finish, splits, radius,
  heading). TrackAddict's CSV columns are only used when a track has no definition yet.
- The app writes TrackAddict's RaceRender CSV format so the server worker, the overlay and every
  past session stay compatible.

## Scope by phase (from docs/trackaddict-parity-plan.md)

| Phase | Website | App |
| --- | --- | --- |
| A (now) | Track editor, definitions, re-timing, session track assignment, segment display | — |
| 0 | Device track sync API | Recorder service, sensors, GPS, CSV writer, Raw mode, crash-safe files |
| 1 | Live-ish session state from the app (optional) | Circuit live timing, predictive lap, delta bar, live sectors, dash, CameraX video |
| 2 | — | Session list and review, lap compare, exports, native upload, track picker |
| 3 | Drag/segment session views | Segment, Drag, Trail modes, auto start/stop |
| 4 | — | On-phone track editor (same model as the web) |
| 5 | — | Alerts, spoken lap times, storage, heat management |
