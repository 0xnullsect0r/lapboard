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


@pytest.mark.skipif(not DEC2, reason="Dec 2 log not available")
def test_lapboard_timing_points_match_trackaddict():
    """Timing from our own points (TrackAddict's coordinates, 20 m radius) reproduces its laps."""
    import re
    hdr = open(DEC2[0]).read(2000)
    fin = [float(x) for x in re.search(r"End Point: ([-\d.]+), ([-\d.]+)", hdr).groups()]
    splits = [(float(a), float(b)) for a, b in re.findall(r"Split Point \d+: ([-\d.]+), ([-\d.]+)", hdr)]
    d = {"mode": "circuit", "finish": {"lat": fin[0], "lon": fin[1], "radius": 20},
         "splits": [{"lat": a, "lon": b, "radius": 20} for a, b in splits]}
    a = analyze(DEC2[0], definition=d, track="Willamina Loop")
    timed = {l["num"]: l["time_s"] for l in a["laps"] if l["time_s"]}
    assert abs(timed[1] - 919.315) < 0.02 and abs(timed[2] - 808.937) < 0.02
    assert a["layout"]["key"].startswith("def:") and a["meta"]["timing"] == "lapboard"
    lap1 = {s["sector"]: s["complete"] for s in a["sectors"] if s["lap"] == 1}
    assert lap1[4] is False
    # a heading pointing the wrong way rejects every start/finish pass
    d["finish"]["heading"] = 0.0 if a["trace"]["spd"] else 0.0
    rev = analyze(DEC2[0], definition={**d, "finish": {**d["finish"], "heading": 180.0}})
    fwd = analyze(DEC2[0], definition={**d, "finish": {**d["finish"], "heading": 0.0}})
    assert sum(1 for l in rev["laps"] if l["time_s"]) + sum(1 for l in fwd["laps"] if l["time_s"]) == 2


@pytest.mark.skipif(not DEC2, reason="Dec 2 log not available")
def test_segment_mode():
    import re
    hdr = open(DEC2[0]).read(2000)
    sp = [(float(a), float(b)) for a, b in re.findall(r"Split Point \d+: ([-\d.]+), ([-\d.]+)", hdr)]
    d = {"mode": "segment", "start": {"lat": sp[0][0], "lon": sp[0][1], "radius": 20},
         "finish": {"lat": sp[2][0], "lon": sp[2][1], "radius": 20},
         "splits": [{"lat": sp[1][0], "lon": sp[1][1], "radius": 20}]}
    a = analyze(DEC2[0], definition=d)
    runs = [l for l in a["laps"] if l["time_s"]]
    assert len(runs) == 2          # S1 -> S3 once per lap
    for r in runs:                  # sectors of a run add up to the run time
        secs = [s for s in a["sectors"] if s["lap"] == r["num"]]
        assert len(secs) == 2 and abs(sum(s["time_s"] for s in secs) - r["time_s"]) < 0.01
