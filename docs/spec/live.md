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
