# packages/brand

The shared design base of every site: `tokens.css` (the only token source), `brand.css` (base and
components, plain CSS), `tailwind.css` (the Tailwind 4 theme mapping), `fonts.css`, the React
components (CrossNav, Footer, LabelRule, Section, NumberedRows, ActionBox, FactsLine, SpecTable,
ButtonLink, Chip, TesterForm) and the fallback project list. Rules: `design-system/shared/MASTER.md`.

- Apps in this repo copy it with `node ../../packages/brand/sync.mjs src/brand` before `dev` and
  `build` (their package scripts do this, then `sync.mjs --check src/brand`) and git-ignore the copy.
  The main site's build also writes `public/brand.json` (`--manifest`): the current hash, served at
  https://www.aricummings.com/brand.json.
- Lapboard and Aetheris (aetheris-app) vendor a pinned commit (`scripts/sync-brand.sh` in their
  repos). Their `--check` (CI and every release) fails when the copy was edited or differs from
  brand.json, so a stale copy can't be deployed.
- **After any change here** (commit and push it first): `deploy/tools/brand-sync-all.sh`. It tags a
  release of this repo if needed, syncs, commits, pushes and releases Lapboard and Aetheris, waits
  for Web's updater, and checks every live site's cross-nav names every project.
  `--check` reports drift only; `--dry-run` changes nothing.
- An app needs `@fontsource/ibm-plex-mono` and `@fontsource/ibm-plex-sans` (5.3.0) and React 19.
- Change a colour: edit `tokens.css`, run `node scripts/tokens.mjs` (re-measures every pair and
  rewrites `tokens.json`; fails under 4.5:1), and update the table in MASTER.md.
- `node scripts/check-style.mjs <dir>...` is the CI style guard.
