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
    Not checked on a device or emulator yet.
- Sim racing: shipped in v0.19.3 (docs/spec/sim.md).

## Next unfinished

1. Screenshot pass of the restyled app on the emulator (Plex Mono is wider than Fira
   Condensed: look for clipped times in session, review and sessions lists), then a release.
2. Android Auto: a real-car check and a day-mode check on a real head unit (PLAN-ANDROID-AUTO.md
   step 7).
3. Next release: bump `lapboard-web` past the v0.19.5 pin on the web LXC (`.env`).
