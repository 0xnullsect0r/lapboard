# Lapboard Sim: Assetto Corsa app

The in-game half of the Lapboard Sim kit (docs/spec/sim.md). It reads the car's telemetry through
AC's Python API and shared memory, 20 times a second, and sends it as UDP JSON to the Lapboard Sim
companion on `127.0.0.1:9777`. The companion records video, builds the session and uploads it.

Install: drag `lapboard-sim-ac-app.zip` into Content Manager, or copy `lapboard/` to
`assettocorsa/apps/python/lapboard/`, then enable **Lapboard** in the in-game app bar (or in
Content Manager → Settings → Python apps). No Custom Shaders Patch needed; works with it.

`stdlib64/` holds CPython 3.3's `_socket.pyd`, which AC's embedded Python lacks (see its README).
`lapboard_core.py` is the testable part: `apps/sim/companion/tests/test_ac_app.py` runs it.
