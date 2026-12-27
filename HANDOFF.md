# Handoff

State as of 2026-12-26. Details live in `docs/spec/` and `PLAN-ANDROID-AUTO.md`.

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
  video dated by the wall clock, and a retry when the NVENC-on-GPU path fails. One item left, for a
  person: drive Assetto Corsa on a real Windows PC with a GPU, Game audio on (with a second monitor if
  there is one), and check the lap video's picture, sound and sync. CI's Windows machines have no GPU
  or sound card, so real screen and sound capture never ran on Windows.

## Next unfinished

1. Look at a session with real timed laps on a phone (the emulator's sessions had none; the
   replay debug harness didn't move the car with a synthetic loop CSV, not investigated).
2. Android Auto: a real-car check and a day-mode check on a real head unit (PLAN-ANDROID-AUTO.md
   step 7).
3. Next release: bump `lapboard-web` past the v0.19.5 pin on the web LXC (`.env`).
