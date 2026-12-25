# Upload protocol

Used by the Android app, the browser uploader (`/upload`) and `racerender.py push`.
All requests carry `Authorization: Bearer <device token>` (the browser uses its session cookie instead).

## Pairing

1. Settings → Devices → **Pair a phone** shows an 8-character code (10 minutes, single use) and a
   `lapboard://pair?server=<origin>&code=<code>` link.
2. `POST /api/device/pair {"code": "ABCD2345"}` → `{"token": "lbd_…", "device": "Pixel"}`.
   The token is stored hashed on the server; revoke it in Settings → Devices.

## Uploading a recording

A recording is TrackAddict's base name (`Log-YYYYMMDD-HHMMSS <Track> - <lap>`) plus its files.
The `.csv` is required; the `.mp4` gives the overlay video; `.tad`/`.txt` are kept for reference.

1. `POST /api/device/uploads`

   ```json
   {"name": "Log-20261202-191636 Willamina Loop - 13.28.937",
    "files": [{"name": "….csv", "size": 4387756}, {"name": "….mp4", "size": 3600000000}]}
   ```

   → `{"session": "Log-20261202-191636", "chunkSize": 8388608, "files": [{"kind": "csv", "name": …, "size": …, "received": 0}, …]}`

   Starting again with the same sizes keeps what was already received, so an interrupted upload resumes.

2. For each file, from its `received` offset:
   `PUT /api/device/uploads/<session>/<kind>?offset=<N>` with up to `chunkSize` raw bytes
   (`Content-Type: application/octet-stream`) → `{"received": N2}`.
   A wrong offset gets `409 {"received": <server's offset>}`: continue from there.
   `GET` on the same URL reports `{"size", "received"}`.

3. `POST /api/device/uploads/<session>/complete` → `{"ok": true, "url": "/sessions/<session>"}`.
   The server then queues analysis (laps, sectors, map) and, if there's a video and auto-render is on,
   the overlay render. `GET /api/device/sessions` lists what the server has and each render's state.

## Lapboard Sim

The sim companion (`apps/sim/companion`, docs/spec/sim.md) uses the same pairing and upload, with a
`<name>.lbsim` (and optionally `<name>.mp4`) under names like `Sim-YYYYMMDD-HHMMSS-<id8>`, plus:

* `GET /api/device/sim?sim=ac&track=<key>&layout=<layout>&car=<key>` → `{pb, simTrackId, maxClips,
  video, upload, maxHeight, maxFps}`: what it needs to choose which laps' video to upload.
* `GET /api/device/sim/stars?sessions=<name>,<name>` (at most 50; the rest are ignored) →
  `{"<name>": [1, 3], "<name2>": []}`: the laps starred on the website, for the device's user's sim
  sessions among the names (others are left out). The companion pushes the video of a starred lap it
  still has locally. Servers without it answer 404.

## Workers

Render workers use `WORKER_TOKEN` against `/api/worker/*`: `claim` → (`files` download) →
heartbeats with progress → `analysis` or `upload` + `done`. A worker on the same host shares the
`/data` volume and skips the downloads; one elsewhere (a laptop with NVENC) uses HTTP:

```sh
LAPBOARD_URL=https://lapboard.example WORKER_TOKEN=… WORKER_KINDS=render \
  python3 -m lapboard_worker.worker
```
