# Design language

## The website: the shared design system (Decided, owner, 2026-12-10)

Since 2026-12-10 the **website** follows the one style guide of all of Ari's sites (www,
admin, Slate Rain, Lapboard, Enclave, MultiForge, Aetheris, INIS Online): `design-system/shared/MASTER.md`
in the aricummings.com repository is the rule book, and its `packages/brand` is the only
source of colours, fonts, radii and shared components. Lapboard vendors that package at a
pinned commit in `apps/web/vendor/brand/` (`scripts/sync-brand.sh <commit>`; `PINNED` holds
the commit and a hash, and CI fails on drift). Never edit the copy; change `packages/brand`
there and sync again. The only per-site difference is the accent pair.

What that means here:

- `<html data-project="lapboard">`: accent `#3C77E0` (fills, `--ink` text on it) and bright
  `#6E98EE` (text, links, hover, focus ring), both from `tokens.css`. Accents go on actions and
  links only, never on headings, rules or chart lines.
- IBM Plex Mono (name, headings, nav, labels, every number) and IBM Plex Sans (body), through
  `@fontsource`. Dark only. 0 radius, 1px borders, no shadows, no glow, no gradients.
- The CrossNav of Ari's sites above Lapboard's header, the shared footer below every page
  (`components/brand/Chrome.tsx`). The site list is `GET https://www.aricummings.com/api/projects`,
  read server-side and kept 10 minutes (`lib/projects.ts`), else the list baked into the copy.
- Sections are the label on a rule (`— FASTEST LAPS —`, `Panel`), lists are numbered rows,
  tables have a mono head on an edge rule. Desktop navigation is a two-row sticky header; phones
  keep the top bar and the five-item tab bar.
- **Timing colours are data.** `--data-best` (purple), `--data-usual` (green) and
  `--data-slow` (yellow) are shared tokens, the same on every site, and appear only inside
  timing strips, charts and map lines. On the chrome a personal best is bold bone and a word
  ("Best", "PB"), a warning is bone with a hollow mark or `--danger`.
- Values that can't be a CSS variable (Leaflet paths, QR codes, the share preview image) come
  from `vendor/brand/tokens.json` via `lib/brand-colors.ts`; the speed, braking and lean ramps
  are mixed from the data tokens there and keep their monotonic lightness (tested).
- The guard: `node apps/web/vendor/brand/scripts/check-style.mjs apps/web` fails CI on any
  colour, `font-family`, radius, Tailwind palette colour or shadow outside the vendored copy.
- Screenshots of every page at 390 and 1440 px, before and after the move:
  `docs/restyle/before/`, `docs/restyle/after/` (`apps/web/e2e/restyle-shots.mjs`, seeded by
  `apps/web/scripts/seed-demo.mjs`).

## The Android app's colours: the same tokens (owner, 2026-12-26)

Since 2026-12-26 the app's palette (`ui/theme/Theme.kt` `DarkColors`; the recording screen's
`RecorderColors` reads it) is the brand's: ink / ink-2 / ink-3 grounds, bone / paper / label
text, the brand's lines and danger, and Lapboard's darker-blue accent pair: `accent` `#3C77E0`
for fills, lines and markers (ink text on a fill) and `accentBright` `#6E98EE` for accent
text, links, icons and selected marks. Timing colours stay the shared data tokens.
`BrandPaletteTest` fails when the app drifts from `apps/web/vendor/brand/tokens.json` or an
accent/text pair drops under 4.5:1. The map's route line stays its own bright blue (`#2E9BFF`,
a map line, not an accent; brighter reads better on a dark street map in a car).

Type and shape followed the same day: IBM Plex Mono (`PlexMono`: the wordmark, headings,
section titles, labels, controls and every number in `LbType`) and IBM Plex Sans (`PlexSans`:
body text), bundled under `res/font/plex_*` (OFL, listed in Settings → About). Controls,
surfaces, sector cells and Material's own components are square (`ControlShape`,
`SurfaceShape`, `CellShape`, the theme's `Shapes`). The recording screen (`RecorderType`)
keeps Fira Sans Condensed on purpose: its big timing numerals are sized for a condensed face
at arm's length, and Plex Mono is wider. Round dots and pills stay round. Big readouts
(`Readout`, the speed map's cells) go through `FittedTiming`: Plex Mono's figures are 0.6 em,
so the size steps down just enough to fit the column instead of clipping a long lap time.

Everything below this section is the **Android app's** earlier design language (type, layout,
components still apply; its colour table is replaced by the section above), and the website's
history before the shared system. The overlay video keeps its own look.

## Why Lapboard looked the way it did (Android app, and the website before 2026-12-10)

Lapboard is a timing logbook: lap times, sectors, maps and overlay videos for one driver. It should
look like an instrument a person built for themselves, in the family of real timing software
(F1's live timing tower, Racelogic Circuit Tools, AiM Race Studio, MoTeC i2, Garmin Catalyst),
not like a generated "racing-themed" landing page. Those tools share a few traits we copy: a
neutral dark canvas, plain sans-serif chrome, condensed tabular numerals for every time, flat
purple/green/yellow sector cells, dense tables with hairline rows, and colour only where it means
something. None of them use italic uppercase everywhere, glow, or decorative slants.

## Direction in five lines

1. Neutral graphite, flat surfaces, one signal colour (the overlay video's cyan) for what you can act on.
2. Two typographic voices: Fira Sans for the interface, Fira Sans Condensed (upright, tabular) for every number.
3. Data is dense and tabular (real tables, aligned decimals, gap columns); everything else gets whitespace.
4. Structure from type, spacing and hairlines, not from a card around every block.
5. Colour is information: purple / green / yellow sectors, red for errors and lost time; nothing decorative.

## How this was decided (ui-ux-pro-max)

Searches run with `~/.claude/skills/ui-ux-pro-max/scripts/search.py`:

| Query | Result | Used? |
| --- | --- | --- |
| `--design-system "motorsport lap timing data logbook dark"` | Minimalism & Swiss Style; trust-blue + orange palette; Orbitron / JetBrains Mono | Style **used** (grid, essential elements, no shadows/gradients). Palette rejected: generic SaaS blue/orange would erase the brand cyan and fight the sector colours. Orbitron rejected: sci-fi display face, the exact "AI racing" look we are removing. |
| `--design-system "telemetry analysis tool data-dense dark"` | HUD / Sci-Fi FUI, Exo / Roboto Mono, "glow effects, scanning animations" | **Rejected** entirely: glow, neon and scan-lines are the tells the owner called "AI-y"; the skill itself rates its accessibility risk high. |
| `--design-system "personal sports performance log tables maps"` | Vibrant & Block-based, team red, Bebas Neue | **Rejected**: marketing/fan-site energy, red as primary would collide with "losing time". |
| `--design-system "analytics dashboard professional tool dark data-dense" --variance 3 --density 8` | Minimalism & Swiss; **Fira Code / Fira Sans** ("Dashboard Data: Fira family cohesion"); dense 8–32 px spacing | Typography direction **used**, adapted: Fira Sans for UI and Fira Sans Condensed (already the overlay video's face) for numerals instead of a code font, so the site and the rendered video share one family. Fira Mono only for ids and coordinates. Density dial **used** for tables. |
| `"data-dense dashboard dark" --domain style` | Data-Dense Dashboard: tables, minimal padding, sticky headers, 36 px rows, row hover | **Used** for tables and the board layout. KPI-card grid **rejected**: readouts sit in one ruled strip, not in boxes. |
| `"dark analytics data tool" --domain color` | Analytics blue/amber; Developer-tool slate/green | Rejected as palettes; used the developer-tool idea of a near-neutral dark slate (less blue than before). |
| `"time series comparison trend" --domain chart` | Line chart; distinct line styles + direct labels, never hue alone; table fallback | **Used** for Progress (line + dashed PB step) and Compare (solid/muted lines, labelled axes, text summary as `aria-label`). |
| `"map keyboard no drag" --domain ux` | Keep keyboard handler, zoom buttons, coordinate input | Already true in the editor; kept. |
| `"data table dense sortable" --domain ux` | Horizontal scroll or card layout on mobile | Used as "fold secondary columns into a line under the date" on phones. |
| `"fonts self-host layout" --stack nextjs` | `next/font`, applied in the root layout | **Used**. |

The quick-reference and pro-rules checklists were run against every page (see the end of this file).

## What read as "AI-y" before, and what replaced it

| Tell | Now |
| --- | --- |
| Heavy italic condensed uppercase on headings, buttons, nav, labels, tags | Sentence case everywhere. Condensed is reserved for numbers and is upright. The only uppercase is the LAPBOARD wordmark. |
| Glowing cyan buttons with skewed shapes | Flat 36 px buttons, 6 px radius. One primary per screen; secondary actions are bordered. |
| Pill nav with a filled cyan active pill | Left rail on desktop (icon + label, 3 px cyan edge on the active item); five-item bottom tab bar on phones. |
| Dotted radial-gradient page background, checkered strip under the header | Flat background. The checkered motif survives only where it means "finish": the logo mark and the start/finish markers. |
| Every block a rounded card with a slanted "tag" header | Sections are a heading and content, separated by space and hairlines. Frames only around real surfaces: map, video, inspector, dialogs. |
| Skewed sector chips, slanted legend squares | Flat 3 px-radius sector cells, like a timing tower. |
| Uniform 24 px gaps everywhere | Tight rows in tables (8–12 px), generous gaps between sections (40–48 px), asymmetric board (wide data column, narrow map/sector column). |
| Tiny 10–11 px tracked-out labels | 12 px minimum, normal tracking, muted colour. |
| Chart with three unlabelled ticks, text shrinking with the viewBox | Charts measure their width and keep 11–12 px text; real time ticks, date axis, distance axis with units, "faster ↑", shaded gain/loss. |

## Tokens (shared names; web CSS variables, Android `LapboardColors`)

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| bg | #0C0E11 | #F5F6F8 | Page |
| panel | #13161B | #FFFFFF | Framed surfaces, inputs on panels |
| panel-2 | #1A1E24 | #ECEEF1 | Hover, active nav, nested surfaces |
| fg | #E8EBEF | #121519 | Text |
| muted | #9AA3AE | #535C67 | Secondary text, labels, column headers |
| dim | #7A838F | #67707B | Placeholders, idle dots, chart secondary line |
| line | #22272E | #E0E3E7 | Row hairlines, borders |
| line-strong | #313842 | #C6CCD3 | Input borders, table header rule |
| accent | #2CC9DE | #007A8C | Signal: primary button, active nav edge, focus ring, links, driven line |
| accent-ink | #03161A | #FFFFFF | Text on accent |
| crit | #F2555A | #C42A3A | Errors, losing time, destructive |
| pb | #B57BFF | #7634C4 | Personal best |
| ok | #3DD68C | #11794A | Usual / gaining time |
| slow | #F2C94C | #8A6700 | Slower than usual, warnings, unsaved |

Contrast (WCAG): fg on bg ≈ 16:1 / 17:1; muted on bg ≈ 7.7:1 / 6.6:1; dim on bg ≈ 5.0:1 / 4.7:1;
accent-ink on accent ≥ 4.9:1 in both; every data colour ≥ 4.5:1 as text on its theme's
background, and the page background colour on each sector fill ≥ 4.5:1. Data colours never carry
meaning alone: sector cells carry "S3 · 2:26.3 · usual" as text (visible when there is room, always
for screen readers and on hover), the legend names the colours, deltas are signed numbers, statuses
have a word and a shape (round dot vs. diamond for failures).

## Type

| Role | Web | Android | Notes |
| --- | --- | --- | --- |
| Timing numerals | Fira Sans Condensed 600, upright, tabular lining figures | same (bundled) | `.timing`. Best lap 34–44 px, table times 14–19 px |
| Page title | Fira Sans 600, 26–30 px, sentence case | Fira Sans | One per page, with a muted eyebrow (context or back link) and meta line |
| Section heading | Fira Sans 600, 15 px | | |
| Body / controls | Fira Sans 400/500, 14 px (16 px inputs on phones to avoid zoom) | | line height 1.5 |
| Labels, column heads | Fira Sans 500, 12 px, muted, sentence case | | `.label`, `.dtable th` |
| Ids, coordinates, code | Fira Mono 400/500 | — | Session ids, lat/lon, pairing code |
| Wordmark | Fira Sans Condensed 600, uppercase, +0.14em | same | The only uppercase text |

All three are self-hosted through `next/font`. Fira Sans Condensed stays loaded because it is the
overlay video's face; the site now uses it for numbers only.

## Layout

- **Shell**: desktop (≥1024 px) has a 224 px left rail: wordmark, five sections, "jump to track"
  when there are several, worker status and log out pinned at the bottom (separated from nav).
  Phones get a 52 px top bar (wordmark, worker status, log-out icon) and a five-item bottom tab bar
  (icon + label, 56 px tall, safe-area aware). Content max width 1360 px.
- **Spacing**: 4 px base. Rows 8–12 px, groups 16–24 px, sections 40–48 px.
- **Radii**: 3 px sector cells, 6 px controls, 8 px surfaces. No pills except status dots.
- **Board**: title + meta + secondary actions; a ruled readout strip (best, theoretical, sessions,
  last driven); then a wide column (fastest laps tower with gap column and sector strips, progress
  chart, recent sessions table) beside a narrow one (map, sector table with a sum row).
- **Settings pages**: two columns per group: title and a sentence of why on the left, controls on
  the right, groups separated by hairlines.

## Components

- **Section** (`Panel`): heading + optional muted note on the right; no frame.
- **Readout**: `<dt>` label above, `.timing` value, one-line note. Always inside a `<dl>`.
- **Data table** (`.dtable`): header row with a strong rule, hairline rows, right-aligned numeric
  columns, row hover. Session rows are fully clickable (stretched link); secondary columns fold
  under the date on phones.
- **Sector strip**: flat cells sized by share of the lap, 24 px tall, 3 px gaps, label and time
  shown by container query when the cell is wide enough; hatched and 60 % opacity for a missed split.
- **Buttons**: primary (accent fill), secondary (bordered panel), danger (red text, red edge on
  hover; destructive actions need a second click within 4 s), text link. 36 px tall (44 px on auth pages).
- **Inputs**: 6 px radius, `line-strong` border, accent border + soft ring on focus, label above in
  13 px medium (never placeholder-only), hint or error below linked with `aria-describedby`.
- **Status**: word + small shape (`Status`), e.g. "● Ready", "◆ Render failed".
- **Toasts**: bottom right (above the tab bar on phones), panel surface, check or alert icon,
  confirmations auto-dismiss in 4 s, errors stay until closed.
- **Map** (web Leaflet, app MapLibre/OSMDroid): satellite by default with a Street toggle; driven
  line in cyan, brighter = faster; start/finish as a checkered square; splits as numbered circles;
  trigger radius as a translucent circle; heading as a short arrow. Map markers use fixed colours
  because they sit on imagery, not on the theme. The session's speed map is the one place the line
  carries a data ramp (TrackAddict's convention): speed red → yellow → pale green with lightness
  rising monotonically (`lib/ramps.ts`, tested), braking red / coasting grey / throttle green at
  ±0.1 g, on a dark casing; corner numbers are dark 4 px-radius tags outside each bend (cyan when
  selected), corner markers are dots with a short timing-numeral label ("Brake 75").
- **Charts**: measured width so text stays at real px; labelled axes with units; Progress shows
  best lap per session plus a dashed purple personal-best step; Compare shows A muted / B cyan speed
  traces and the running delta with green (B ahead) and red (B behind) fill, arrow-key readout.
- **Empty states**: a quiet bordered note that says why it is empty and links to the next step.

## Android app

The app is **dark only** (owner request, [recording-screen.md](recording-screen.md)): one palette
(the Dark column above), dark system bars, no Theme setting. The website keeps both themes.

The app uses the same tokens (`ui/theme/Theme.kt`), the same two voices (Fira Sans Regular /
Medium / SemiBold and upright Fira Sans Condensed, both bundled under the OFL) and the website's
Lucide icon shapes (`ui/theme/Icons.kt`). Phones get a four-item bottom tab bar (icon + label,
2 dp accent edge on the active tab); landscape gets an 80 dp rail with the mark on top. Top-level
screens open with a sentence-case title and a muted meta line; sections are a heading and content
on hairlines; settings use the web's Group (title and why, then the controls; side by side in
landscape). Pills became segmented controls (accent-soft fill + 2 dp accent edge on the chosen
option). Lists are tables: a strong rule under 12 sp column heads, hairline rows, timing numerals
right-aligned. Purple in the app's lap tables means best in that session (the phone analyses one
session at a time), so its legend says "Session best".

The in-car recording screen is always dark and uses Fira Sans Condensed **Bold, upright**: at arm's
length an upright figure keeps its shape (a slanted 1 and 7 run together) and tabular widths stop
numbers jumping; weight carries the emphasis instead of a slant. Readouts sit on hairlines without
boxes, the sector toast is a flat cell with the time and a word ("best", "usual", "slower"), and the
lap banner is flat (purple fill only for a personal best).

## Motion

Only where it explains: the map trace draws in once (1.4 s), progress bars ease (700 ms), the live
worker tick pulses, the "placing" hint dot pulses in the editor. Hover/press transitions 150 ms on
colour only (no layout shift). `prefers-reduced-motion` (web) and the system animator scale
(Android) turn all of it off. The in-car screen never animates numbers.

## Copy

Plain, specific, short, sentence case. Say what happened and what to do: "Upload paused: no
Wi-Fi. It resumes when you're back on Wi-Fi." Never "Oops", never "Something went wrong" without
the reason.

## Accessibility checklist (both platforms)

Visible focus everywhere (2 px accent outline); skip link to content; keyboard-reachable map
controls (+/− buttons, arrow-key panning, coordinate inputs as the non-drag alternative); compare
chart readable with arrow keys; labels on icon buttons; 24 px+ targets on the web (36 px buttons,
56 px tabs), 48 dp on Android; 12 px minimum text; text scales to 200 % without clipping;
reduced motion honoured; colour never the only signal.

Pre-delivery checklist (ui-ux-pro-max `references/pro-rules.md`), checked on every page at 1440
and 390 px in dark and light: no emoji icons (one Lucide-style stroke set at 1.75); consistent
semantic tokens, no per-page hex; pressed/hover states change colour only; disabled controls use
the `disabled` attribute plus reduced opacity; primary and secondary text ≥ 4.5:1 in both themes;
dividers visible in both themes; dialog scrim measured on the real background; bottom tab bar and
toasts respect safe areas and do not cover focused content; forms keep labels, hints and inline
errors; destructive actions are separated from navigation and confirmed.
