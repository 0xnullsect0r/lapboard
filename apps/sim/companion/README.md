# Lapboard Sim companion

The desktop half of the Lapboard Sim kit (docs/spec/sim.md). It listens for the Assetto Corsa app on
UDP 127.0.0.1:9777, records each session's telemetry, records the screen while you drive, cuts the
laps worth keeping (best, new PBs, starred), and uploads a `.lbsim` session plus the lap video to
Lapboard over HTTPS, queueing while offline.

```sh
python -m lapboard_sim                      # the window (Tk) with a tray icon
python -m lapboard_sim --headless           # no window
python -m lapboard_sim pair https://lapboard.example ABCD-2345
python -m lapboard_sim status               # pairing, capture backends available here
python -m lapboard_sim capture-test         # record 5 s with the chosen backend
python -m lapboard_sim replay file.lbsim --speed 0   # push a recorded session through the pipeline
pytest                                      # tests
```

Video capture backends: `gsr` (gpu-screen-recorder, Linux), `obs` (OBS websocket, any OS),
`ddagrab` (ffmpeg desktop duplication, Windows), `x11grab` (X11). `auto` picks the first that works.
Data lives in `~/.local/share/lapboard-sim` (Windows: `%LOCALAPPDATA%\LapboardSim`), settings in
`~/.config/lapboard-sim`. The device token goes to the OS keyring when `keyring` is installed,
else to a 0600 file.

Builds: `packaging/` (PyInstaller .exe for Windows, AppImage for Linux), made by the release workflow.
