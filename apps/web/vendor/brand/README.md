# packages/brand

The shared design base of every site: `tokens.css` (the only token source), `brand.css` (base and
components, plain CSS), `tailwind.css` (the Tailwind 4 theme mapping), `fonts.css`, the React
components (CrossNav, Footer, LabelRule, Section, NumberedRows, ActionBox, FactsLine, SpecTable,
ButtonLink, Chip, TesterForm) and the fallback project list. Rules: `design-system/shared/MASTER.md`.

- Apps in this repo copy it with `node ../../packages/brand/sync.mjs src/brand` before `dev` and
  `build` (their package scripts do this) and git-ignore the copy.
- Lapboard vendors a pinned commit (`scripts/sync-brand.sh` in its repo); its CI fails on drift.
- An app needs `@fontsource/ibm-plex-mono` and `@fontsource/ibm-plex-sans` (5.3.0) and React 19.
- Change a colour: edit `tokens.css`, run `node scripts/tokens.mjs` (re-measures every pair and
  rewrites `tokens.json`; fails under 4.5:1), and update the table in MASTER.md.
- `node scripts/check-style.mjs <dir>...` is the CI style guard.
