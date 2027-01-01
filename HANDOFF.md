# Handoff

State as of 2026-12-28 (v0.19.11 released; website pinned to it; Blindspot engine 0.1.19). Details live in `docs/spec/` and `PLAN-ANDROID-AUTO.md`.

## Owner's standing requirements

- Nav shows the current street and the side streets around it with the route in blue, and a
  track status pill when off the track ("Not on track yet" / "Out lap" / "Off track").
  **Done** (street map in the Nav view and Navigate mode, docs/spec/navigate.md; TrackStatusTest).
- One aricummings.com style with Lapboard's darker-blue accent.
  - Website: **done** 2026-12-10 (vendored `packages/brand`, design.md).
  - Android colours: **done** 2026-12-26 (brand tokens, accent `#3C77E0` / bright `#6E98EE`,
    `BrandPaletteTest` guards drift and contrast). Type (IBM Plex Mono / Sans) and square
    corners: **done** 2026-12-26; the recording screen keeps Fira Sans Condensed (design.md).
    Emulator screenshot pass 2026-12-26 (Record, mode cards, Navigate setup, Sessions, session
    detail, Tracks, Settings, Pair): fixed the mode picker ("Point to point" lost its last word)
    and timing readouts (a long lap time clipped at 34 sp; now shrinks to fit, `FittedTiming`,
    tested). Released as v0.19.6.
- Sim racing: shipped in v0.19.3 (docs/spec/sim.md), checked against its plan 2026-12-26. v0.19.7
  brought the companion fixes: it records the monitor the game is on; on Windows, game audio, lap
  video dated by the wall clock, and a retry when the NVENC-on-GPU path fails. v0.19.10 keeps a race's
  first lap, which the companion used to drop. v0.19.11 adds AC's version and sector count (missing
  before), hybrid charge and lap position. One item left, for a
  person: drive Assetto Corsa on a real Windows PC with a GPU, Game audio on (with a second monitor if
  there is one), and check the lap video's picture, sound and sync. CI's Windows machines have no GPU
  or sound card, so real screen and sound capture never ran on Windows.

## Built-in tracks (2027-01-01)

`assets/tracks/builtin.json` ships tracks the app adds to the phone's track list once each
(`BuiltInTracks`, `Repo.seedBuiltInTracks` at app start; a deleted one isn't re-added, a same-name
track is left alone; a paired phone pushes them to the website). First: **Tail of the Dragon
(US-129)** northbound and southbound, point to point from the US 129 / NC 28 junction at Deals Gap
to the TN end near 35.531 N 83.991 W (12.4 mi of OpenStreetMap geometry; gates 40 m in from each
end, 25 m radius, with heading). `BuiltInTracksTest` drives the real geometry at 10 Hz and 1 Hz.
Each direction also ships its planned route (built by the web's `lib/routes.ts` `buildRoute` from
the same OSM data: 156 corners, side roads, road names), so the street map shows the run in blue
with turn calls even on an unpaired phone (`Repo.trackRoute` falls back to it).

v0.19.13 (2027-01-01) record-screen fixes found on the emulator: a long track name takes two lines
(the direction was cut off); "To the start" for point-to-point tracks; Nearest only picks a track
of the current mode (Circuit no longer picked the Dragon), and when only the other kind is near
the card says so with a "Switch to Point to point" / "Switch to Circuit" button; picking a track
of the other kind switches the mode.

v0.19.14 (2027-01-01): the car's Track map numbers only the next 5 corners on a long road (more
than 30 corners; the Dragon's 156 labels piled up), and the phone's run clock reads "To start"
with the distance to the start gate before a point-to-point run (it said "Run 1 —" while the car
said "Waiting for the start"). Smoke pass with the v0.19.13 release APK on the emulator and the
desktop head unit at Deals Gap: tracks seeded on upgrade, Nearest picks northbound in Point to
point, the car shows "Waiting for the start" with the route and corners, hold-to-stop ends the
recording and the car returns to "Not recording", the head unit reconnects. Volume-up start and
stop work on the phone alone (checked 2027-01-01 on the emulator); with Android Auto connected the
volume key went to the car's volume instead (the system routes it there), so the hold-to-stop
button is the way to stop while projecting. The "map draws as you drive" placeholder now sits
below the car's dot instead of under it (main, not yet released: cosmetic).

## Waiting on the owner (nothing else is open)

1. **Android Auto drive in a real car, in daylight.** Run Lapboard on the car's screen for a real
   drive (Navigate or a track recording). Look for the freeze seen only on the software-rendered
   emulator, and check day mode on a real head unit (PLAN-ANDROID-AUTO.md step 7). The desktop
   head unit's day mode was checked 2026-12-27 (v0.19.9): idle map and Track screen.
2. **Assetto Corsa drive on a Windows PC with a GPU.** Lapboard Sim companion from the latest
   release, Game audio on (a second monitor if there is one); check the lap video's picture, sound
   and sync on Lapboard (test sheet: `docs/sim-windows-test.md`). CI's Windows machines have no GPU or sound card.

Report either by telling Aetheris or opening a GitHub issue; the watcher below picks up issues.

## Watcher

systemd user timer `lapboard-watch.timer` on AriPC (every 3 h at :17, `Persistent=true`) runs
`scripts/watch/lapboard-watch.sh`: the site answers (`/api/health`, `lapboard.aricummings.com`),
CI on main, the latest release, open issues and PRs. It writes
`~/.local/state/lapboard-watch/STATUS.md`, and on any change appends to `watch.log` there and puts
up a desktop notification. Unit copies are in `scripts/watch/`. Remove once both drives are
reported: `systemctl --user disable --now lapboard-watch.timer`.

## Routine

- Each plain release: bump `LAPBOARD_WEB_IMAGE` in the web LXC's `/opt/aricummings/deploy/.env`
  (back it up first) or delete the line so web follows `:latest` like the worker.
- Play Alpha feedback: none reachable from here (Lapboard's Play key is only a GitHub secret; no
  tester reports so far). Server logs (web, worker) were clean for the 72 h to 2026-12-27.

## Checked 2026-12-28

- Accessibility: axe-core (WCAG 2.0/2.1 A and AA plus best practice) on the live public pages
  (home, sign-in, sign-up, forgot, privacy, terms, delete-account; /sim redirects to sign-in) at
  390 and 1440 px: 0 violations. The app's map zoom buttons now announce as buttons.

## Checked 2026-12-27

- Timed laps on the emulator (`RecorderDebugActivity` replaying `scripts/loop-replay.py`'s 3-split loop at
  ×10, circuit mode, track from the CSV header): the recording screen's street map with the lap
  in blue, PB banner, predicted and sector cells; the session's laps, sector cells, best and
  theoretical readouts in Plex Mono, nothing clipped. (The 2026-12-26 "car didn't move" run was a
  stale RecorderDebugActivity instance taking the intent; a fresh start works.)
