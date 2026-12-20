import gzip
import json
import math

import pytest

from lapboard_sim.adapters.replay import messages
from lapboard_sim.policy import choose_laps
from lapboard_sim.recorder import Recorder


def hello(sid="a", **kw):
    return {"m": "hello", "sid": sid, "sim": "ac", "track": "magione", "layout": "", "car": "bmw", "trackName": "Magione", "carName": "BMW", **kw}


def drive(r, sid="a", t0=100.0, secs=60, lap_every=20.0, hz=20, lap_t=19.987):
    r.feed({**hello(sid), "rt": t0})
    lapc, nxt = 0, 5.0
    for i in range(int(secs * hz)):
        t = i / hz
        rt = t0 + t
        if t >= nxt:
            lt_ms = int(round((t - nxt) * 1000))
            lapc += 1
            r.feed({"m": "lap", "sid": sid, "num": lapc, "timeS": lap_t, "sectors": [10.0, lap_t - 10.0], "valid": True, "lt": lt_ms, "rt": rt})
            nxt += lap_every
        r.feed({"m": "f", "sid": sid, "lap": lapc, "lt": 0, "x": math.cos(t), "y": 0, "z": math.sin(t), "spd": 30, "ch": {"thr": 1.0}, "rt": rt})


def test_laps_dated_from_crossings():
    ended = []
    r = Recorder(on_end=ended.append, clock=lambda: 0)
    drive(r)
    r.feed({"m": "end", "sid": "a", "rt": 200})
    assert len(ended) == 1
    s = ended[0]
    # crossings at 5, 25, 45: two complete laps, dated exactly despite 20 Hz sampling
    assert [round(l.startT, 3) for l in s.laps] == [5.0, 25.0]
    assert [round(l.endT, 3) for l in s.laps] == [25.0, 45.0]
    assert [l.timeS for l in s.laps] == [19.987, 19.987]
    doc = s.to_lbsim()
    assert doc["track"]["key"] == "magione" and len(doc["t"]) == len(doc["ch"]["thr"]) == 1200


def test_new_session_on_new_sid_and_idle():
    ended = []
    now = {"t": 0.0}
    r = Recorder(on_end=ended.append, clock=lambda: now["t"])
    drive(r, sid="a", secs=10)
    drive(r, sid="b", t0=200, secs=10)
    assert len(ended) == 1 and ended[0].sid == "a"
    now["t"] = 1000
    r.tick()
    assert len(ended) == 2 and ended[1].sid == "b"


def test_invalid_frames_mark_the_lap():
    ended = []
    r = Recorder(on_end=ended.append, clock=lambda: 0)
    r.feed({**hello(), "rt": 0})
    r.feed({"m": "f", "sid": "a", "lap": 0, "x": 0, "y": 0, "z": 0, "spd": 1, "rt": 0.5})
    r.feed({"m": "lap", "sid": "a", "num": 1, "timeS": 0, "lt": 0, "rt": 1})
    for i in range(100):
        r.feed({"m": "f", "sid": "a", "lap": 1, "inv": 1 if i == 50 else 0, "x": i, "y": 0, "z": 0, "spd": 1, "rt": 1 + i * 0.05})
    r.feed({"m": "lap", "sid": "a", "num": 2, "timeS": 5.0, "valid": True, "lt": 0, "rt": 6})
    r.close()
    assert ended[0].laps[0].valid is False


def test_star_keeps_lap_just_finished():
    ended = []
    r = Recorder(on_end=ended.append, clock=lambda: 0)
    drive(r, secs=30)
    r.feed({"m": "star", "sid": "a", "rt": 100 + 27})
    r.close()
    assert ended[0].laps[-1].starred


def test_replay_roundtrip(tmp_path):
    doc = {"v": 1, "sim": "ac", "track": {"key": "k", "name": "K"}, "car": {"key": "c"}, "t": [i * 0.05 for i in range(400)],
           "x": [0.0] * 400, "y": [0.0] * 400, "z": [0.0] * 400, "spd": [1.0] * 400, "ch": {"thr": [0.5] * 400},
           "laps": [{"num": 1, "startT": 2.0, "endT": 12.0, "timeS": 10.0, "valid": True, "sectors": [5.0, 5.0]}]}
    ended = []
    r = Recorder(on_end=ended.append, clock=lambda: 0)
    for t, m in messages(doc):
        r.feed({**m, "rt": 50 + t})
    assert len(ended) == 1
    l = ended[0].laps[0]
    assert l.startT == pytest.approx(2.0, abs=1e-3) and l.endT == pytest.approx(12.0, abs=1e-3) and l.timeS == 10.0


def test_policy():
    laps = [{"num": 1, "timeS": 91, "valid": True}, {"num": 2, "timeS": 89, "valid": False}, {"num": 3, "timeS": 90, "valid": True},
            {"num": 4, "timeS": 95, "valid": True, "starred": True}]
    assert choose_laps(laps, "best") == [3, 4]
    assert choose_laps(laps, "best", pb=90.5) == [3, 4]
    assert choose_laps(laps, "best", pb=92) == [1, 3, 4]
    assert choose_laps(laps, "none") == []
    assert choose_laps(laps, "all", max_clips=2) == [3, 4]
    assert choose_laps([{"num": 1, "timeS": 80, "valid": False}], "best") == [1]
