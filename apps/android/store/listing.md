# Google Play store listing (Lapboard)

Paste into Play Console → Grow → Store presence → Main store listing. Limits are Play's; the
counts were checked when this was written (`store/tools/check_listing.py`). See
[docs/spec/play.md](../../../docs/spec/play.md) for the release side.

## App name (≤ 30)

Lapboard: Lap Timer & Video

## Short description (≤ 80)

Lap timer with live delta, sectors, video and a free web account for your laps.

## Full description (≤ 4000)

Lapboard turns your phone into a lap timer and in-car camera for track days, autocross, time
attack and drives on closed courses. It times laps and sectors from GPS while it records video,
then keeps every session on a free Lapboard account where you can review it on a big screen.

ON THE PHONE

• Live lap timing: lap clock, predicted lap, the delta to your best lap and sector times coloured
  purple, green or yellow as you drive.
• Modes for circuits, point-to-point stages, drag runs (60 ft, 1/8 and 1/4 mile), trails and plain
  logging.
• A recording screen you set up yourself: a cluster-style view, a heading-up nav view with the
  next corner called out ("Hairpin left, 400 ft"), an overview of the whole track, the camera or
  gauges, alone or side by side.
• Navigate: turn-by-turn to any destination while you record. Download a US state (Settings →
  Navigation → Offline regions) to route on the phone, offline, and pick the fastest route or the
  one past the fewest speed and licence-plate cameras; elsewhere it routes online.
• Video from the phone's camera at 1080p or 4K, with the telemetry saved next to it.
• Optional spoken lap times, sector deltas and turn calls, and tones for a new best.
• Session review: laps and sectors, a speed-coloured map with a replay you can scrub, corner by
  corner comparisons, speed and delta graphs between two laps, and the video with a live overlay.
• Exports: RaceRender CSV, GPX, KML and VBO, or the original video.
• Tracks: set the start/finish line and split points on a satellite map, or tap at the line on
  your first lap.
• Recording works offline. Nothing needs an account until you want to upload.
• Demo drive: Settings → About → "Demo drive (simulated)" shows the recording screen with a
  simulated car on a made-up circuit, so you can try it without a car. Nothing is saved.

ON THE WEBSITE (FREE ACCOUNT)

Create a free account at lapboard.nullsect0r.dev and pair the phone with a code. Sessions then
upload on Wi-Fi (or when you choose) and the website:
• renders an overlay video for each session (speed, lap timer, sectors, G-force, track map),
• shows every lap, sector and corner with comparisons against your personal bests,
• keeps your tracks and timing points in sync with the phone,
• can show a drive live while you record, and makes share links you control (with the start
  and end of a drive hidden if you like).

TRACKADDICT IMPORT (OPTIONAL)

If you used TrackAddict, Lapboard can import its recordings. Share a recording's files to
Lapboard from TrackAddict's menu, or, for one-tap imports, use the separate Shizuku app to let
Lapboard read TrackAddict's recordings folder (read-only, that folder only). Shizuku is never
required.

PRIVACY

• No ads, no analytics, no trackers.
• Your GPS traces, video and audio stay on the phone unless you pair it and upload, or turn on
  the live stream. On the server only you can see them, unless you make a share link.
• The phone asks for location, camera, microphone and notification permission when you start
  using the feature that needs it. Location is used while the Record screen is open (to find
  your track and check the GPS) and during a recording, which shows a notification.
• Delete your account and everything uploaded to it from Settings → Account → Delete account
  (or lapboard.nullsect0r.dev/account).
• Privacy policy: https://lapboard.nullsect0r.dev/privacy

Lapboard is open source (AGPL-3.0): github.com/0xnullsect0r/lapboard

Use it only where it's legal and safe: mount the phone, set the screen up before you drive, and
don't handle the phone while moving. GPS lap times are as accurate as the phone's GPS.

## Category

Primary: **Auto & Vehicles**. (Alternative: Sports.)

Tags to pick in Console (if offered): Racing, Car, Sports tracker.

## Contact details

- Email: lapboard@nullsect0r.dev
- Website: https://lapboard.nullsect0r.dev
- Privacy policy: https://lapboard.nullsect0r.dev/privacy

## Graphics (this folder)

| File | Play slot | Size |
| --- | --- | --- |
| `icon-512.png` | App icon | 512 × 512, opaque |
| `feature-graphic.png` | Feature graphic | 1024 × 500, opaque |
| `screenshots/phone-*.png` | Phone screenshots (in order) | 1080 × 1920 or 1920 × 1080 |

All screenshots are from an emulator with synthetic data only: the "Demo Circuit" is a made-up
course (`tools/demo_circuit.py`) on open desert, driven by a simulated car. The
camera frames are the emulator's virtual camera. The icon and the feature graphic come from the
brand repository (0xnullsect0r/nullsector-brand, `logos/lapboard/`): `scripts/sync-icons.sh`.

Screenshots, in order: 1 recording screen (nav + overview), 2 cluster view (during a Demo drive,
its banner visible), 3 session laps and sectors, 4 speed map and replay, 5 lap compare graphs,
6 video with the live overlay (the emulator's test-pattern camera: replace with a real mount
shot when there is one; not uploaded), 7 share sheet, 8 Navigate's route preview (Oregon offline
region, Portland: Fastest past 2 cameras or Fewest cameras with none). `car-*.png` are Android Auto
screens from the desktop head unit (Play has no slot for them; see android-auto.md). No Live page shot: it needs a paired account on the
server, and screenshots must not use the owner's account; add one from a demo account later.
