"""Golden checks against real TrackAddict logs (skipped when the files aren't present)."""
import glob
import os

import pytest

from lapboard_worker.analyze import analyze

FIXTURES = os.environ.get("TRACKADDICT_DIR", os.path.expanduser("~/TrackAddict"))
DEC2 = glob.glob(os.path.join(FIXTURES, "Log-20261202-191636*", "*.csv"))
DEC1 = glob.glob(os.path.join(FIXTURES, "Log-20261201-195733*", "*.csv"))


@pytest.mark.skipif(not DEC2, reason="Dec 2 log not available")
def test_two_lap_session_matches_trackaddict():
    a = analyze(DEC2[0])
    timed = {l["num"]: l["time_s"] for l in a["laps"] if l["time_s"]}
    # TrackAddict's own times: 15:19.315 and 13:28.937
    assert abs(timed[1] - 919.315) < 0.02
    assert abs(timed[2] - 808.937) < 0.02
    assert a["track"] == "Willamina Loop"
    assert len(a["layout"]["splits"]) == 5
    # Lap 1 missed split 4 (detour): that sector is incomplete, lap 2's are all complete.
    lap1 = {s["sector"]: s["complete"] for s in a["sectors"] if s["lap"] == 1}
    assert lap1[4] is False and 5 not in lap1
    assert all(s["complete"] for s in a["sectors"] if s["lap"] == 2)
    # complete sectors of lap 2 add up to the lap time
    assert abs(sum(s["time_s"] for s in a["sectors"] if s["lap"] == 2) - timed[2]) < 0.01
    assert a["extra"] == []
    t = a["trace"]
    assert len(t["t"]) == len(t["lat"]) == len(t["dist"]) and t["dist"][-1] > 40000


@pytest.mark.skipif(not DEC1, reason="Dec 1 log not available")
def test_single_lap_session():
    a = analyze(DEC1[0])
    timed = [l for l in a["laps"] if l["time_s"]]
    assert len(timed) == 1 and abs(timed[0]["time_s"] - 847.287) < 0.02
