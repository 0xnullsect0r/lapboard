# Design language

One look across the website and the app: a motorsport **timing screen**. Cool graphite surfaces,
one signal colour (the overlay video's cyan), and data colours that mean something. It must read
as designed by a person who drives, not generated.

## Principles

1. **Numbers are the hero.** Lap times, deltas and sectors are the largest things on any screen,
   set in heavy italic condensed numerals. Labels are small, uppercase, quiet.
2. **Colour is information.** Cyan = interactive/current. Purple = personal best. Green = within
   the usual margin. Yellow = slower. Red = errors and "losing time". Nothing else gets colour.
3. **Glanceable in the car.** On the phone's recording screen, every readout is legible at arm's
   length in sunlight: min 28sp for secondary readouts, 56sp+ for the lap timer, 48dp+ targets,
   no essential control near the screen edge (gloves, mounts).
4. **Honest states.** Every async thing shows its real state: queued, uploading 43 %, rendering,
   failed with the reason. No spinners without words.
5. **No decoration that doesn't encode something.** No gradients, no glass, no blobs, no emoji,
   no stock illustrations. Slants and the checkered strip are the only ornaments, and both come
   from racing.

## Tokens (shared names; web CSS variables, Android `LapboardColors`)

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| bg | #080B0F | #EEF3F7 | Page / screen |
| panel | #0E1319 | #FFFFFF | Cards, sheets |
| panel-2 | #131A22 | #F3F7FA | Hover, nested surfaces |
| fg | #E6EEF5 | #0C141C | Text |
| muted | #7D8C9B | #5A6876 | Secondary text, labels |
| dim | #4B5866 | #93A1AE | Disabled, axis text |
| line | #1A232D | #DBE3EA | Borders |
| line-strong | #2A3744 | #C3CFD9 | Input borders, dividers |
| accent | #21D4ED | #0093A8 | Signal: active nav, primary button, current position |
| accent-ink | #04161A | #FFFFFF | Text on accent |
| crit | #FF4D5E | #D42C3E | Errors, losing time, destructive |
| pb | #B56CFF | #7D32C8 | Personal best |
| ok | #33E07A | #138A47 | Usual / gaining time |
| slow | #FFD23A | #9A7400 | Slower than usual |

Contrast: fg on bg 15:1, muted on bg 5.6:1, accent-ink on accent 9:1 (all ≥ 4.5:1). Data colours
never carry meaning alone: sector chips also show the time, the legend names the colours, and the
delta bar shows a signed number.

## Type

| Role | Web | Android | Notes |
| --- | --- | --- | --- |
| Timing numerals | Fira Sans Condensed 800 italic, tabular | same (bundled TTF) | `.timing` |
| Headings | Fira Sans Condensed 800 italic, uppercase | same | Page titles 40–48px |
| Labels / tags | Fira Sans Condensed 600–700, uppercase, +0.14em | same | 11–12px |
| Body | IBM Plex Sans 400/500 | IBM Plex Sans (bundled) | 14–16px, 1.5 line height |
| Code / ids | JetBrains Mono | — | Session ids, coordinates |

## Components

- **Panel**: radius 14, 1px `line` border, header row with a **tag** (cyan slanted bar + title)
  and optional right-aligned note. Body padding 20.
- **Readout**: label above, `.timing` value 30–40px, one-line sub.
- **Sector chip**: skewed −12°, radius 5, filled with the sector colour, label "S3" left and time
  right; striped and 60 % opacity when the sector covered a missed split.
- **Buttons**: primary = cyan fill, accent-ink text, condensed italic uppercase, soft cyan glow;
  ghost = line border, muted text, cyan on hover; danger = red border, fills red on hover, and
  destructive actions need a second click within 4 s ("Click again to delete").
- **Pills**: nav and filter chips, radius full, active = cyan fill.
- **Inputs**: radius 8, `line-strong` border, cyan focus ring, label above (never placeholder-only),
  inline error below linked with `aria-describedby`.
- **Map** (web Leaflet, app MapLibre/OSMDroid): satellite by default with a Street toggle; driven
  line in cyan shaded by speed; start/finish as a checkered square; splits as numbered circles;
  each point's trigger radius as a translucent circle; heading as a short arrow.
- **Checkered strip**: 6px under the top bar, 12 % opacity.
- **Empty states**: dashed border box, one sentence of what to do next with a link.

## Motion

Only where it explains: the map trace draws in once (1.4 s), progress bars ease (700 ms), the
live tick pulses. Button/hover transitions 150–200 ms. `prefers-reduced-motion` (web) and the
system animator scale (Android) turn all of it off. The in-car screen never animates numbers
(no tickers): values update in place.

## Copy

Plain, specific, short. Sentence case for messages, uppercase only for labels/tags. Say what
happened and what to do: "Upload paused: no Wi-Fi. It resumes when you're back on Wi-Fi." Never
"Oops", never "Something went wrong" without the reason.

## Accessibility checklist (both platforms)

Visible focus everywhere; keyboard reachable map controls (+/− buttons, coordinate inputs as the
non-drag alternative); labels on icon buttons; 48dp/24px targets; text scales to 200 % without
clipping on the web and with the system font scale on Android; reduced motion honoured.
