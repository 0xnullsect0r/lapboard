# Handoff

State as of 2026-12-26. Details live in `docs/spec/` and `PLAN-ANDROID-AUTO.md`.

## Owner's standing requirements

- Nav shows the current street and the side streets around it with the route in blue, and a
  track status pill when off the track ("Not on track yet" / "Out lap" / "Off track").
  **Done** (street map in the Nav view and Navigate mode, docs/spec/navigate.md; TrackStatusTest).
- One aricummings.com style with Lapboard's darker-blue accent.
  - Website: **done** 2026-12-10 (vendored `packages/brand`, design.md).
  - Android colours: **done** 2026-12-26 (brand tokens, accent `#3C77E0` / bright `#6E98EE`,
    `BrandPaletteTest` guards drift and contrast). Not checked on a device or emulator yet.
- Sim racing: shipped in v0.19.3 (docs/spec/sim.md). Checked against its plan 2026-12-26: the pages,
  data model, compare, overlay and release assets are there. Added since (needs a release): the
  companion records the monitor the game is on, not the first one, and records game audio on
  Windows (WASAPI loopback). Left: a drive with AC on a real Windows PC (sound on), and one on a
  multi-monitor PC; both changes are only covered by tests and CI, whose runners have no sound card.

## Next unfinished

1. Android type and shape to the brand: IBM Plex Mono (numbers, labels, headings) and IBM Plex
   Sans (body) instead of Fira; square corners instead of the 6–8 dp radii. Needs the Plex
   fonts bundled (OFL) and a screenshot pass on the emulator (DHU/emulator notes in memory).
2. Android Auto: a real-car check and a day-mode check on a real head unit (PLAN-ANDROID-AUTO.md
   step 7).
3. Next release: bump `lapboard-web` past the v0.19.5 pin on the web LXC (`.env`).
