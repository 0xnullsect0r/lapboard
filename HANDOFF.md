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
- Sim racing: shipped in v0.19.3 (docs/spec/sim.md). Checked against its plan 2026-12-26: the pages,
  data model, compare, overlay and release assets are there. On main since (needs a release), all in
  the companion: it records the monitor the game is on, not the first one; game audio on Windows
  (WASAPI loopback); Windows recordings are dated by the wall clock, so lap video is in sync (it was
  a rough estimate); Windows capture retries when the NVENC-on-GPU path fails. Left:
  - A drive with AC on a real Windows PC with a GPU, sound on, and one on a multi-monitor PC. CI's
    Windows machines have no GPU or sound card, so real screen and sound capture never ran on Windows
    (loopback ran under Wine).
  - Sound in lap clips leads the picture by up to 0.05 s; re-encoding it in `video.cut` would fix that.

## Next unfinished

1. Look at a session with real timed laps on a phone (the emulator's sessions had none; the
   replay debug harness didn't move the car with a synthetic loop CSV, not investigated).
2. Android Auto: a real-car check and a day-mode check on a real head unit (PLAN-ANDROID-AUTO.md
   step 7).
3. Next release: bump `lapboard-web` past the v0.19.5 pin on the web LXC (`.env`).
