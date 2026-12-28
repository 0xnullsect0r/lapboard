# Handoff

State as of 2026-12-27 (v0.19.9: Blindspot engine 0.1.19; web pinned to v0.19.10-rc.1, which adds only the account page's storage from the quota accounting; the next plain release carries it to the app's release notes). Details live in `docs/spec/` and `PLAN-ANDROID-AUTO.md`.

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
  first lap, which the companion used to drop. One item left, for a
  person: drive Assetto Corsa on a real Windows PC with a GPU, Game audio on (with a second monitor if
  there is one), and check the lap video's picture, sound and sync. CI's Windows machines have no GPU
  or sound card, so real screen and sound capture never ran on Windows.

## Next unfinished

1. Android Auto: the owner's real-car drive in daylight (PLAN-ANDROID-AUTO.md step 7). The
   desktop head unit's day mode was checked 2026-12-27 (v0.19.9): idle map and Track screen.
2. Each plain release: bump `LAPBOARD_WEB_IMAGE` in the web LXC's `/opt/aricummings/deploy/.env`
   (back it up first) or delete the line so web follows `:latest` like the worker.
3. Play Alpha feedback: none reachable from here (no Lapboard Play key outside the GitHub secret,
   no tester reports); the server logs (web, worker) were clean for the 72 h to 2026-12-27.

## Checked 2026-12-27

- Timed laps on the emulator (`RecorderDebugActivity` replaying `scripts/loop-replay.py`'s 3-split loop at
  ×10, circuit mode, track from the CSV header): the recording screen's street map with the lap
  in blue, PB banner, predicted and sector cells; the session's laps, sector cells, best and
  theoretical readouts in Plex Mono, nothing clipped. (The 2026-12-26 "car didn't move" run was a
  stale RecorderDebugActivity instance taking the intent; a fresh start works.)
