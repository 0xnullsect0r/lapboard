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

## Device routes (Bearer)

| Method | Path | Result |
| --- | --- | --- |
| GET | /api/device/tracks | `{ tracks: [{ id, name, definition, version, isDefault }] }` — the app caches these for live timing |
| POST | /api/device/tracks | `{ name, definition }` → `{ id, version }` (app-created tracks) |
| PUT | /api/device/tracks/:id | `{ definition, baseVersion }` → 409 with the server copy if `baseVersion` is stale |
| GET | /api/device/tracks/:id/line | The recording screen's track line (below); 404 `{ error: "not found" }` for an unknown track |
| GET | /api/device/sessions | (exists) adds `track_id`, `best_lap_s`, `laps_done` |
| DELETE | /api/device/sessions/:id | Deletes the session (laps, jobs, files) and its folder: the app's "Delete from server too". `{ ok }`, 404 if unknown |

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

## Analysis changes

- Worker claim for `analyze` and `render` includes `track: { name, definition } | null`
  (the session's track; for a new upload, the track whose name matches TrackAddict's, or the
  app's `trackId`).
- `storeAnalysis` keeps a session's existing `track_id` instead of re-deriving it from the name.
- Proximity match: a session with no track whose driven line passes within 150 m of a defined
  track's finish point is assigned that track and re-analysed once with its definition.
