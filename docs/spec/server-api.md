# Server API additions

All existing endpoints stay. JSON in/out. Session-cookie routes are same-origin only (the proxy
already checks Origin). Device routes use `Authorization: Bearer <device token>`.

## Track definition model

Stored as JSON in `tracks.definition` (new nullable TEXT column, migration 2, additive).

```jsonc
{
  "mode": "circuit",            // "circuit" | "segment"
  "start": null,                // segment only: TimingPoint
  "finish": { "lat": 45.1093, "lon": -123.432089, "radius": 20, "heading": 92 },
  "splits": [ { "lat": ..., "lon": ..., "radius": 20, "heading": null } ],
  "version": 3,                 // bumped on every save
  "updatedAt": 1796300000
}
```

`TimingPoint`: `lat` (−90..90), `lon` (−180..180), `radius` metres (5..200, default 20),
`heading` degrees 0..359 or null (null = any direction). Validation: circuit needs `finish`;
segment needs `start` and `finish`; at most 30 splits; points at least 10 m apart.

The definition's **layout key** is `def:` + `mode|start|finish|split…` with coordinates rounded to
5 decimals (matches the worker's `definition_key`). Sessions timed with it share one layout row.

## Website routes (session cookie)

| Method | Path | Body / query | Result |
| --- | --- | --- | --- |
| POST | /api/tracks | `{ name, notes?, definition? , makeDefault? }` | `{ id }` (409 if the name exists) |
| PATCH | /api/tracks/:id | `{ name?, notes?, makeDefault?, definition? (null clears) }` | `{ ok, version }` |
| DELETE | /api/tracks/:id | — | 409 unless it has no sessions; `{ ok }` |
| POST | /api/tracks/:id/retime | `{ render?: boolean }` | Queues analysis for every session of the track (and a render for each whose original video is still on the server when `render` is true). `{ queued: n }` |
| GET | /api/tracks/:id/reference | `?sessions=5` | Decimated driven lines of the last n sessions on the track for the editor: `{ lines: [{ sessionId, startedAt, points: [[lat,lon], …] }] }` |
| GET | /api/tracks/:id/suggest | — | Starting points for the editor when the track has no definition: TrackAddict's points from the newest session's CSV header `{ finish, splits }` or `null` |
| PATCH | /api/sessions/:id | adds `track_id: number \| null` | Re-assigning a track re-queues analysis |
| GET | /api/uploads | `?session=<id>` (optional) | Uploads in progress, see [Upload status](#upload-status): `{ now, autoRender, uploads: [UploadProgress] }`, sessions still `uploading`, newest first; `?session=` narrows to one (empty list when it isn't uploading). 400 on an unsafe id. `Cache-Control: no-store` |
| GET | /api/tracks/:id/route | — | `{ route \| null }` (the planned route, [navigation.md](navigation.md)); 404 unknown track |
| PUT | /api/tracks/:id/route | `{ points, roadNames?, sideRoads?, source }` | Resampled to ≤ 10 m (400 when over 20 000 points / 200 km, or two points over 5 km apart), `lengthM` and `corners` computed, stored: `{ route }`. Never touches the timing definition or its version. Body ≤ 12 MB (413) |
| DELETE | /api/tracks/:id/route | — | `{ ok }`; 404 unknown track |
| POST | /api/tracks/:id/route/from-session | `{ sessionId, lap }` | Route from that lap's driven line (smoothed over ±8 m, resampled), `source: "lap"`: `{ route }`; 404 unknown session/lap, 400 unfinished lap |
| POST | /api/tracks/:id/route/side-roads | — | One Overpass request (`OVERPASS_URL`, default overpass-api.de; 60 s timeout; `User-Agent: Lapboard route tool`) for car roads within 400 m of the route; fills `sideRoads` (clipped to the corridor, without the route's own road) and `roadNames` (nearest way running along each point, run-length encoded), recomputes `corners`: `{ route }`. 502 with the reason on failure, the route kept; 404 when there is no route |

## Device routes (Bearer)

| Method | Path | Result |
| --- | --- | --- |
| GET | /api/device/tracks | `{ tracks: [{ id, name, definition, version, isDefault, routeUpdatedAt }] }` — the app caches these for live timing; `routeUpdatedAt` (unix s, or null with no route) changes on every route save, so the app refetches the route when it moves |
| GET | /api/device/tracks/:id/route | `{ route \| null }` (navigation.md); 404 `{ error: "not found" }` for an unknown track |
| PUT | /api/device/tracks/:id/route | Same body, rules and answer as the website's PUT (`scripts/route-tool.py put` uses it) |
| POST | /api/device/tracks | `{ name, definition }` → `{ id, version }` (app-created tracks) |
| PUT | /api/device/tracks/:id | `{ definition, baseVersion }` → 409 with the server copy if `baseVersion` is stale |
| DELETE | /api/device/tracks/:id | Deletes a track with no sessions (409 if it has any, 404 if unknown): `{ ok }` |
| GET | /api/device/tracks/:id/line | The recording screen's track line (below); 404 `{ error: "not found" }` for an unknown track |
| GET | /api/device/sessions | `{ total, sessions: [...] }`, newest first (up to 500). Optional query, the same as the website's `/sessions`: `track` (id), `q` (title or notes), `sort` (`newest` \| `fastest`), `n` (1..5000). Each row: `id, title, notes, status, video_status, best_lap_s, track_id, track` (name), `car_id, car, laps_done, started_at, created_at` (unix s), `mode, source, duration_s, distance_m, vmax_mps, theoretical_s, files: { kind: { size, received } }`. Older apps read only `id, status, video_status, best_lap_s, track_id, laps_done, files`, which are unchanged |
| GET | /api/device/sessions/:id/view | Everything the website's session page shows, as one JSON bundle (below). 404 `{ error: "not found" }` for an unknown or unsafe id |
| GET | /api/device/sessions/:id/file/:kind | `kind` = `render` (the overlay video), `video`, `csv`, `tad`: the same bytes and headers as the website's `/api/sessions/:id/file/:kind` (`?download` adds `Content-Disposition` to the videos; CSV and TAD always have it). `Accept-Ranges: bytes`; `Range: bytes=a-b` answers 206 with `Content-Range` (ExoPlayer seeks with it), 416 when unsatisfiable; 404 when the file is gone |
| PATCH | /api/device/sessions/:id | `{ title?, notes?, car_id? (null clears), track_id? (null clears) }`, the website's Details form (same code, `lib/session-edit.ts`): 400 with the first problem (empty title, unknown car or track); a different track re-times the session. `{ ok }`, 404 if unknown |
| DELETE | /api/device/sessions/:id | Deletes the session (laps, jobs, files) and its folder: the app's "Delete from server too". `{ ok }`, 404 if unknown |

### Session view

`GET /api/device/sessions/:id/view` comes from `lib/session-view.ts`: `sessionPageData()` is what
the session page itself renders from, and `deviceSessionView()` turns it into JSON, so the phone
and the website show the same numbers. Speeds are m/s, distances metres, times seconds (session
seconds unless said otherwise), unix seconds for dates.

```jsonc
{
  "version": 1,
  "session": { "id", "title", "notes", "trackId", "track", "carId", "car", "layoutId", "layoutLabel",
               "startedAt", "createdAt", "durationS", "distanceM", "vmaxMps", "unit",  // the CSV's MPH | KM/H
               "status", "statusNote", "videoStatus", "mode", "source",
               "timed", "segment", "lapWord" },                                       // "Lap" | "Run"
  "settings": { "units": "imperial", "timezone": "America/Los_Angeles" },          // the website's
  "best": 81.42,                     // session best lap
  "pb": { "sessionId", "lap", "timeS", "startedAt", "thisSession" } | null,        // the layout's PB
  "theoretical": 80.97 | null,       // this session's best sectors summed (every sector needed)
  "layoutTheoretical": 80.5 | null,  // best sectors of every session on the layout
  "sectorCount": 3,
  "laps": [{ "num", "timeS", "startT", "endT", "vmaxMps",
             "sectors": [{ "sector", "timeS", "complete", "color" }] }],          // purple | green | yellow | grey
  "map": { "trace": { "t", "lat", "lon", "v", "d", "altFt"?, "roll"?, "glat"?, "glong"? } | null,  // ≤ 2500 points
           "finish": [lat, lon] | null, "splits": [[lat, lon]], "zones": [{ "lat", "lon", "radius", "heading" }] },
  "speedMap": {                      // timed sessions with a timed lap, else null
    "initial": "2", "bestKey": "pb", "source": "route" | "lap", "spacing": 6.1,
    "corners": [ /* lib/corners.ts Corner: n, dir, angle, from, turnIn, apex, turnOut, to, lat, lon, out, grade? */ ],
    "runs": { "<line key>": [ /* CornerRun | null, per corner */ ] },
    "lines": [{ "key", "num", "label", "time", "t", "d", "lat", "lon", "v",
                "a",                 // longitudinal g per sample (longAccel), for Braking / throttle
                "roll"?, "altFt"?,   // per sample, when the trace has them
                "startT" }]          // session seconds of the first sample (null for the PB from another session);
                                     // ≤ 3000 points each, thinned after the runs were measured
  } | null,
  "compare": { "laps": [{ "num", "time", "d", "t", "v" }], "reference": { …, "label": "PB Dec 1, 2026, 7:16 PM" } | null } | null,
  "drag": { "runs": [ /* DragRun */ ], "best": 2, "series": [{ "run", "d", "v" }] } | null,
  "trail": { "summary": { "maxPitchDeg", "minPitchDeg", "maxRollDeg", "minRollDeg", "climbM", "descentM" } | null,
             "elevation": { "d", "altFt" } | null } | null,
  "files": [{ "kind", "name", "size", "received", "complete", "url" }],             // url: the device file route
  "video": { "status", "url": "/api/device/sessions/…/file/render" | null, "hasRaw", "jobs": [{ "kind", "status", "progress", "error" }] },
  "cars": [{ "id", "name" }], "tracks": [{ "id", "name" }]                          // for the Details form
}
```

The app keeps the list and each bundle it has opened under `files/server-cache/` and shows them
offline; `version` lets a newer server add fields without breaking it.

### Track line

```jsonc
{
  "trackId": 3,
  "sessionId": "Log-20261202-191636",  // the best lap's session
  "lap": 2,
  "lapTimeS": 808.937,
  "layoutKey": "def:circuit||45.10930,-123.43209|…",
  "points": [[45.109301, -123.432089, 1], …],   // [lat, lon, sector], sector 1-based
  "t": [0, 0.75, …],                           // seconds from the lap's start, one per point
  "sectorHistory": { "1": [212.402, …], "2": [198.113, …] }
}
```

- **Best lap**: the fastest timed lap on the track, from sessions on the track's current layout
  (the definition's layout key) when it has a definition and such a lap exists; else the fastest
  on any of the track's sessions.
- **Points**: that lap's stretch of the session trace (trace `t` and lap `start_t`/`end_t` are
  both session seconds), dropping points under 5 m from the previous kept one (first and last
  always kept), then thinned evenly to at most 2000. lat/lon 6 dp, `t` 2 dp.
- **Sector per point**: from the lap's sector rows when its session is on the current layout (or
  the track has no definition): the sector whose start is the latest at or before the point
  (1 before the first). Otherwise from the current definition's splits: walking the line, sector
  k+1 starts at the point nearest split k (searching forward only). No definition: all 1.
- **sectorHistory**: complete sector times (3 dp) of every session on the track's current layout
  (no definition: the best lap's layout), oldest first, the newest 100 per sector.
- No timed lap: `{ trackId, sessionId: null, lap: null, lapTimeS: null, layoutKey: null,
  points: [], t: [], sectorHistory: {} }`.

## Upload changes

`POST /api/device/uploads` accepts optional `trackId` (the app knows which track it timed
against). The server sets `sessions.track_id` from it before analysis.

## Upload status

What the website's progress bars read (`GET /api/uploads`). Code: `lib/upload-progress.ts`
(pure maths, shared with the client), `lib/upload-status.ts` (server).

- Bytes come from `files.size` / `files.received`. `files.updated_at` (migration 6, unix
  seconds) is set by every chunk (`setReceived`) and by a start/resume of the file; older rows
  fall back to `created_at`.
- Speed: the chunk route also records `{ t, bytes }` in an in-memory ring per file (≤ 32
  samples, 150 s). Speed = bytes between the oldest and newest of the last 8 samples within
  120 s, over the time between them; unknown (`null`) with fewer than two samples, or when the
  newest sample is older than max(20 s, 2 × the usual gap between chunks). A count that goes
  backwards (file restarted) starts the ring afresh; start/resume, complete and delete clear it.
  After a server restart the speed comes back after two chunks.
- A session's speed is the sum over its files; `eta` = bytes missing ÷ speed, rounded up
  (`null` without a speed). `pct` is floored and only reaches 100 at the last byte.
- **Paused**: something is missing and no chunk for more than 120 s (`STALL_SEC`); `idle` is the
  seconds since the last chunk. Phones pause on lost signal and with Wi-Fi only.
- `done`: every byte is in but the phone has not called `complete` yet.

```ts
UploadProgress = { id, title, size, received, pct, speed: number | null /* B/s */, eta: number | null /* s */,
  lastAt: number | null, idle: number | null, paused, done, files: FileProgress[] }
FileProgress = { kind, name, size, received, pct, done, speed, eta, lastAt, idle, paused } // csv first, then video, tad, txt
```

## Analysis changes

- Worker claim for `analyze` and `render` includes `track: { name, definition } | null`
  (the session's track; for a new upload, the track whose name matches TrackAddict's, or the
  app's `trackId`).
- `storeAnalysis` keeps a session's existing `track_id` instead of re-deriving it from the name.
- Proximity match: a session with no track whose driven line passes within 150 m of a defined
  track's finish point is assigned that track and re-analysed once with its definition.

## Live telemetry ([live.md](live.md))

In-memory hub in the web process (`lib/live.ts`), plus a `live_sessions` table (migration 4:
`id, started_at, track_id, track_name, mode, last_seen, ended_at, lap, best_lap_s, share_token`,
unix seconds) so the list and share links survive a restart. Fixes are memory only: per live id the
last 2 h, at most 20 000.

| Method | Path | Auth | Body / query | Result |
| --- | --- | --- | --- | --- |
| POST | /api/device/live | Bearer device | One batch (below) | `{ ok: true }`; 401 bad token, 400 invalid (first zod issue as `error`), 413 body over 64 KB. A `seq` ≤ the last accepted one, or any batch after `ended: true`, is dropped quietly (still `{ ok: true }`). |
| GET | /api/live | cookie | — | `{ live: [{ liveId, trackName, mode, startedAt, active, ended, lastSeen, lap, bestLapS, sessionId }] }`: active first, then those that ended (or went quiet) in the last 24 h. Times in UTC ms. `sessionId` is set once the normal upload of the same id has completed. |
| GET | /api/live/:liveId/stream | cookie, or `?share=<token>` | — | `text/event-stream` (below). 401 without the owner's session or a valid token for this id; 404 unknown id. |
| POST | /api/live/:liveId/share | cookie | — | `{ url }`: the read-only link `/live/:liveId?share=<token>` on the address the request came in on (X-Forwarded-Host/Proto). Returns the existing link until it is revoked. 404 unknown id. |
| DELETE | /api/live/:liveId/share | cookie | — | `{ ok }`; share-link streams for it close at once. |

**Batch** (zod, `lib/live-shared.ts`): `liveId` (session-id alphabet, ≤ 120), `seq` (int ≥ 0),
`startedAt?`, `mode`, `trackId?`, `trackName?`, `points` (≤ 60 per batch, each
`[utcMs, lat, lon, speedMps 0–200, headingDeg|null, rollDeg|null]`), `state` (`lap`, `sector`,
`lapElapsedS`, `lastLapS`, `bestLapS`, `predictedS`, `deltaS`, `sectorDeltaS`, optional
`pitchDeg` for trail, `events` ≤ 20), `ended`. Events: `lap {lap, timeS, best?}`,
`sector {lap, sector, timeS, colour}` (colour `pb`/`green`/`yellow`, anything else reads as no
reference), `drag {run, key, timeS, speedMps?}`. The server adds `t` to each event: the batch fix
nearest the event's gate (when the track has Lapboard points), else the batch's last fix.

**Stream**: `retry: 3000`, then `event: snapshot` (`{ liveId, trackName, mode, trackId, startedAt,
points, state, events, ageMs, ended, track: {mode, start, finish, splits} | null, sessionId }`),
then `points {points}`, `state {state}`, `event {…}`, `ended {endedAt}`, `session {sessionId}`
(owner only) as they happen, and a `: hb` comment every 15 s. Headers: `Content-Type:
text/event-stream`, `Cache-Control: no-cache, no-transform` (no gzip), `X-Accel-Buffering: no`.
A share-link stream is closed when the token is revoked or expires (checked at each heartbeat).
Watchers are released when the client disconnects.

**Share tokens**: 16 random bytes, base64url (22 chars), stored with the live session, compared in
constant time against that session's own token only. Valid while the session is active and until
24 h after it ended (or after its last batch, if it never sent `ended`). The proxy lets exactly
two unauthenticated GETs through when `?share=` is present: `/live/:id` and
`/api/live/:id/stream`; both check the token themselves. Nothing else accepts it.

**Reverse proxy (Nginx Proxy Manager)**: the app sends `X-Accel-Buffering: no`, which turns off
Nginx's response buffering for the stream; heartbeats every 15 s stay well inside Nginx's default
60 s `proxy_read_timeout`. No extra NPM config is needed unless gzip has been enabled for
`text/event-stream` there (it isn't by default) or HTTP/2 push/caching options were added.
