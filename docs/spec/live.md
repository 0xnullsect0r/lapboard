# Live telemetry

Follow a drive in real time on the website while the phone records. Owner-only by default, with
an optional share link for someone else (crew, family) to watch.

## App → server

While recording with **Settings → Live telemetry** on (off by default; works on mobile data,
about 1 KB/s), the recorder posts a batch once a second:

`POST /api/device/live` (Bearer device token)

```jsonc
{
  "liveId": "Log-20261203-171500",       // the session id the recording will upload as
  "seq": 42,                              // increases by 1 per batch; server drops duplicates/old
  "startedAt": 1796330100000,             // UTC ms, first batch only (sent on all, harmless)
  "mode": "circuit",
  "trackId": 1,                           // server track id or null
  "trackName": "Willamina Loop",
  "points": [ [utcMs, lat, lon, speedMps, headingDeg|null, rollDeg|null], … ],   // fixes since last batch (≤ 25)
  "state": {
    "lap": 3, "sector": 2,
    "lapElapsedS": 312.4, "lastLapS": 808.9, "bestLapS": 808.9,
    "predictedS": 806.2, "deltaS": -2.7, "sectorDeltaS": -0.42,
    "events": [ { "type": "lap", "lap": 2, "timeS": 808.9, "best": true },
                { "type": "sector", "lap": 3, "sector": 1, "timeS": 141.2, "colour": "pb" },
                { "type": "drag", "run": 1, "key": "quarter", "timeS": 13.2, "speedMps": 46.3 } ]
  },
  "ended": false                          // true on the last batch (Stop)
}
```

Response `{ ok: true }`. Failures are dropped by the app (no retries, no queueing: live is
best-effort; the full data arrives with the normal upload). Exception: the newest 10 timing events are repeated in
every batch, so a lap or sector from a dropped batch still arrives; the server keeps the first copy
of each (type + lap/run + sector/split). The app sends on a background
coroutine with a 3 s timeout; network trouble never affects recording.

## Server

- In-memory hub in the web process (single container): per liveId, the last 2 hours of points
  (cap 20 000), the latest state, events, and a `lastSeen` time. A live session is **active** while
  `lastSeen` < 15 s ago and not ended. Also persisted lightly: a `live_sessions` table (id,
  started_at, track_id, mode, ended_at, share_token) so the list and share links survive a
  restart; points are not persisted (the upload brings the real data).
- `GET /api/live` (session cookie) → `{ live: [{ liveId, trackName, mode, startedAt, active,
  lap, bestLapS }] }` (active first, then ended in the last 24 h).
- `GET /api/live/:liveId/stream` (session cookie, or `?share=<token>`) → Server-Sent Events:
  first event `snapshot` (all points + state), then `points` / `state` / `event` / `ended`
  events as batches arrive; a comment heartbeat every 15 s. Headers `Cache-Control: no-cache`,
  `X-Accel-Buffering: no` (Nginx Proxy Manager must not buffer it).
- `POST /api/live/:liveId/share` (cookie) → `{ url }` creates a share token (random 128-bit,
  base64url); `DELETE` revokes it. A share link only opens that one live session (read-only, no
  other pages, no nav), and stops working 24 h after the session ends.
- The proxy/auth gate lets `/live/:id?share=` and its stream through without a login, checking the
  token in the route itself.
- When the normal upload of the same id arrives, the live entry links to the session page
  ("Recording finished: open the session").

## Website

- Rail nav gets **Live** (a dot when a session is active). `/live` lists live and recent
  sessions; the board shows a "Live now" strip at the top while one is active.
- `/live/:liveId`:
  - Header: track, mode, "Live" status with time since last update ("Live · 1 s ago"; "Signal
    lost · 42 s ago" in the slow colour after 15 s; "Finished" when ended).
  - Top bar mirroring the phone: sector delta, predicted lap, lap clock (the clock runs locally
    between batches from lapElapsedS + time since it arrived).
  - Big map (Leaflet + Esri imagery, as the track editor): the driven line, the car marker with
    heading, start/finish and split points, the current lap's sectors coloured as on the phone
    (grey until driven, then purple/green/yellow).
  - Side: speed, lean angle, lap table filling in as laps complete (with sector colours), events
    feed ("Lap 2 · 13:28.9 · personal best").
  - Drag mode: run list with splits as they arrive. Trail: pitch/roll.
  - Share button (owner): create/copy/revoke the link.
- Works on a phone browser (the crew case): the map on top, numbers below.

# Live video and audio

The owner's ask: "with the live view, also include a live camera/mic feed … try for 1080p 60,
downgrade the res to 720 if that's too much, then to 30fps, then 480p30", and "make the live
video a selection in the settings on the record page, along with if it livestreams at all."

## Record tab (Setup screen)

Pinned just above Start (portrait: in the bottom bar with Start; landscape: right column, above
Start), so it is seen every time a drive begins:

- **Livestream** (main switch). The same pref as Settings → Live telemetry (`liveTelemetry`), so
  turning it on here turns on the existing 1 Hz telemetry. Sub-line: "Website Live page", or
  "Pair first" (disabled) when the phone isn't paired.
- Only while Livestream is on, indented under it:
  - **Live video** (sub-switch, `liveVideo`, default on). When on, a compact picker under it:
    **Auto / 1080p60 / 720p60 / 720p30 / 480p30** (`liveQuality`, default Auto).
  - **Live mic** (sub-switch, `liveMic`, default on).
  - One muted note line: the data use ("Live video up to 6 Mbps on mobile data, about 2.7 GB an
    hour" at Auto / 1080p60, scaled for the fixed choices), or, when the local recording is 30 fps
    and a 60 fps choice is made, **"Live video limited to 30 fps by the 30 fps recording."**
- Settings → Uploads shows the same three prefs (Live telemetry renamed **Livestream**, with Live
  video, Live quality and Live mic under it). Both screens read and write the same `Prefs` keys.
- Readiness: live video needs the camera permission and live mic the mic permission, even with
  local video off; the checklist asks for them like it does for local video.

## Phone pipeline

Nothing here may touch timing or logging: the stream runs on its own threads (GL, encoder drain,
audio, upload) and every failure ends in "live video stopped" without affecting the recording.

- **Camera.** When live video is on, the recorder binds the Preview use case with a CameraX
  `CameraEffect` (target PREVIEW) whose `SurfaceProcessor` is ours (OpenGL ES 2, one EGL context on
  a "lapboard-live-gl" thread). It takes the camera's preview stream (16:9, up to 1920×1080) and
  draws each frame to (a) the screen's preview surface when a screen is showing, and (b) the
  stream encoder's input surface, scaled and rotated upright for landscape. The local
  `VideoCapture` keeps its own camera stream and is not part of the effect, so the local 4K/1080p
  file is untouched. With no screen showing, the Preview gets a draining `ImageReader` sink so the
  camera keeps feeding the effect. With live video off, the binding is exactly as before.
- **Frame rate.** The camera runs one frame rate per session. With local video on it is the
  recording's (30 or 60) and the stream's fps is capped at it: at 30 fps the ladder is
  1080p30 → 720p30 → 480p30 and the Setup note above is shown. With local video off the camera is
  set to the stream's top rate (60 for Auto / 60 fps choices, else 30). Lower stream rates drop
  frames in the GL thread (by timestamp, not every other frame).
- **Encoders.** `MediaCodec` H.264 (High profile if the encoder has it, no B-frames, CBR/VBR at
  the step's bitrate, a keyframe every 1 s) from the input surface, and AAC-LC 48 kHz mono
  80 kbps from its own `AudioRecord` (CAMCORDER source, like CameraX). Mic-only (live video off or
  no camera) runs just the audio side; video-only runs without audio. Timestamps for both come
  from one clock (the camera's timestamp source is detected: realtime or monotonic), relative to
  the stream's start, so audio and video stay in sync and the timeline runs on across quality
  changes.
- **Muxer** (`:core`, `dev.nullsect0r.lapboard.core.live`): fragmented MP4 (CMAF style).
  `init` = `ftyp` (iso6, cmfc) + `moov` (`mvhd`, one `trak` per stream with `tkhd`/`mdia`/`minf`/
  `stbl` with empty sample tables, `avc1`+`avcC` built from the encoder's SPS/PPS or
  `mp4a`+`esds` from its AudioSpecificConfig, `mvex`/`trex`). Each fragment = `moof` (`mfhd`
  sequence, one `traf` per stream: `tfhd` default-base-is-moof, `tfdt` 64-bit decode time, `trun`
  with data offset, per-sample duration, size and flags) + one `mdat`. Video timescale 90 000,
  audio timescale = sample rate. Annex-B NAL units from MediaCodec are rewritten as 4-byte
  length-prefixed. A fragment starts at each video keyframe (about 1 s); audio-only fragments are
  cut every 1 s. The codec string for the website (`avc1.PPCCLL`, `mp4a.40.2`) comes from the SPS.
- **Upload.** One background sender thread posts in order, 5 s timeout per post:
  `POST /api/device/live/:liveId/media?kind=init|frag&epoch=E&seq=N&dur=MS&quality=720p30&codecs=…`
  (Bearer device token, body = the bytes). `epoch` increases on every re-init (quality change,
  encoder restart); `seq` counts fragments within the epoch. The init of the current epoch is
  re-sent after any failed post so a server restart heals.
- **Latency.** The unsent backlog (queued fragment durations) is capped: when it goes over 3 s,
  queued fragments are dropped oldest-first down to the newest one, so the website stays within
  about 3 to 5 s of real time instead of falling further behind.
- **Ladder** (`:core` `LiveLadder`, pure): `Auto` starts at the top step (1080p60, or 1080p30
  with a 30 fps camera) and drops one step when the upload falls behind: the backlog passes 3 s,
  which in practice means a second in which the queue had to drop fragments or a post failed (the
  queue itself never holds more than 3 s). At most once per 6 s, so a new step gets a chance, in the order 1080p60 → 720p60 → 720p30 → 480p30. It tries one step up
  after 60 s of a clear link: nothing waiting behind the post in flight and the posts taking under half of each second (`LinkLoad`; the in-flight fragment alone would otherwise always look like 1 s of backlog). A fixed choice stays put (it still drops
  fragments to keep latency). Bitrates: 1080p60 6 Mbps, 1080p30 4.5, 720p60 3.5, 720p30 2.5,
  480p30 1.2, audio 80 kbps. Each change re-creates the video encoder and sends a new init.
- **Heat.** Thermal SEVERE caps the stream at 480p30; CRITICAL stops live video (live mic and
  telemetry carry on). The local recording's own heat rules (docs/spec/modes.md) are unchanged.
- **Recording screen.** The status strip's "Live" item adds the stream step while video is
  flowing ("Live · 720p30").

## Server

- `lib/live-media.ts`: in memory only, per liveId: the current epoch's init segment (with its
  codec string and quality label) and a ring of the newest fragments (at most 8, at most 12 s, at
  most 8 MB in all). Nothing is persisted: the normal upload brings the real video. Entries with no
  post for 2 minutes are forgotten; at most 20 live media entries are kept.
- `POST /api/device/live/:liveId/media` (Bearer device token; through the proxy's open
  `/api/device/` prefix). Body cap 4 MB. Old epochs and duplicate or old seqs are dropped; an
  init starts a new epoch and clears the ring. → `{ ok: true }`.
- `GET /api/live/:liveId/media` (owner cookie, or `?share=` for this session, the same rule as
  the SSE stream; the proxy's share paths include it). A chunked `application/octet-stream`
  response of frames: `[kind u8][metaLen u16 BE][dataLen u32 BE][meta JSON][data]`, kind 1 = init
  (meta `{ epoch, codecs, quality }`), 2 = fragment (meta `{ epoch, seq, durMs }`), 0 = heartbeat
  every 10 s (meta `{}`). On connect the viewer gets the current init and the newest 2 fragments.
  Headers `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no` so Nginx Proxy Manager
  passes it straight through. A share viewer is cut off when the link is revoked or expires.
  (Binary chunked HTTP rather than SSE: SSE would base64 every fragment, a third bigger.)

## Website

- `/live/:id` gets a video panel at the top of the main column, above the map (on a phone it is
  the first thing under the header), 16:9:
  - MSE: a `MediaSource` with one `SourceBuffer` for `video/mp4; codecs="avc1…, mp4a.40.2"`;
    each init is appended (with `changeType` when the codec string changes), then fragments in
    order. Old media is trimmed to the last 30 s.
  - Live edge: when the play position is more than 3 s behind the newest buffered time, it jumps
    to 0.5 s behind it; when it sits in a gap (a dropped fragment), it jumps over it.
  - Starts muted (browsers only autoplay muted); a **Mute / Unmute** button. Quality shown as
    "720p30 · live". With no fragment for 4 s: "Video paused (signal)". Audio-only streams show
    "Live audio" with the mute button. Before anything arrives: "Waiting for live video…"; when
    the drive ended without any video the panel isn't shown.
  - Works the same through a share link.
- `scripts/live-video-sim.mjs` pushes an fMP4 test stream (ffmpeg `testsrc` + `sine`, or any fMP4
  file such as the Kotlin muxer's test output) to the media route at real-time pace, for local
  end-to-end checks together with `scripts/live-sim.mjs`.

## Unproven until a real phone

Concurrent capture by CameraX's recorder and the live `AudioRecord` (Android 10+ allows it within
one app, but devices vary), whether a phone's camera can run Preview at 1080p alongside a 4K
`VideoCapture` at 60 fps, real encoder bitrates and heat, and mobile-data behaviour.
