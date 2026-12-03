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
| GET | /api/device/sessions | (exists) adds `track_id`, `best_lap_s`, `laps_done` |
| DELETE | /api/device/sessions/:id | Deletes the session (laps, jobs, files) and its folder: the app's "Delete from server too". `{ ok }`, 404 if unknown |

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
