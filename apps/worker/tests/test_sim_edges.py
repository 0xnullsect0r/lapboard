"""Sim analysis edge cases: malformed and hostile .lbsim files, odd lap tables, georef, video offset.

The contract: a bad file is refused with SimError (a clean job error), and anything accepted produces an
analysis that is strict JSON (the worker POSTs it with json.dumps; NaN/Infinity are not JSON)."""
import gzip
import json
import math

import numpy as np
import pytest

from lapboard_worker import sim
from lapboard_worker.overlay import Telemetry


def base(n=200, hz=20, track="test_oval"):
    """A straight-line drive along +x at 20 m/s: n samples, no laps."""
    t = (np.arange(n) / hz).tolist()
    return {
        "v": 1, "sim": "ac", "track": {"key": track, "layout": "", "name": "T"}, "car": {"key": "c", "name": "Car"},
        "t": t, "x": [20.0 * x for x in t], "y": [0.0] * n, "z": [0.0] * n, "spd": [20.0] * n,
        "ch": {"thr": [1.0] * n, "brk": [0.0] * n}, "laps": [], "clips": [],
    }


def write(p, doc, raw=False):
    data = doc if raw else json.dumps(doc)  # json.dumps writes NaN/Infinity, which json.loads reads back
    with gzip.open(p, "wt") as f:
        f.write(data)
    return str(p)


def strict_json(a):
    json.dumps(a, allow_nan=False)  # raises ValueError on NaN/inf anywhere
    return a


@pytest.fixture
def lb(tmp_path):
    return lambda doc, raw=False: write(tmp_path / "s.lbsim", doc, raw)


# ---------------------------------------------------------------- malformed / hostile top level

@pytest.mark.parametrize("key", ["t", "x", "y", "z", "spd"])
def test_missing_array_is_refused(lb, key):
    d = base()
    del d[key]
    with pytest.raises(sim.SimError, match=f"{key} missing"):
        sim.load(lb(d))


@pytest.mark.parametrize("mut", [
    lambda d: d.pop("v"), lambda d: d.update(v=2), lambda d: d.pop("sim"), lambda d: d.update(sim=None),
    lambda d: d.pop("track"), lambda d: d.update(track={"key": ""}), lambda d: d.update(track=["k"]),
    lambda d: d.update(track="willamina_loop"),
])
def test_missing_header_keys_are_refused(lb, mut):
    d = base()
    mut(d)
    with pytest.raises(sim.SimError):
        sim.load(lb(d))


@pytest.mark.parametrize("raw", ["[]", "null", "42", '"lbsim"', "{", "\xff\xfe"])
def test_non_object_or_garbage_json_is_refused(lb, raw):
    with pytest.raises(sim.SimError):
        sim.load(lb(raw, raw=True))


@pytest.mark.parametrize("key", ["x", "y", "z", "spd"])
def test_mismatched_array_lengths_are_refused(lb, key):
    d = base()
    d[key] = d[key][:-1]
    with pytest.raises(sim.SimError, match="wrong length"):
        sim.load(lb(d))


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf")])
@pytest.mark.parametrize("key", ["t", "x", "y", "z", "spd"])
def test_non_finite_samples_are_refused(lb, key, bad):
    d = base()
    d[key][7] = bad
    with pytest.raises(sim.SimError):
        sim.load(lb(d))


@pytest.mark.parametrize("bad", [["a", "b"], [[1.0, 2.0], [3.0]], [None, {}], [[1.0], [2.0]]])
def test_non_numeric_or_nested_samples_are_refused(lb, bad):
    d = base(n=2)
    d["x"] = bad
    with pytest.raises(sim.SimError):
        sim.load(lb(d))


def test_non_object_car_is_refused_cleanly(lb):
    for car in (["c"], "car", 5):
        d = base()
        d["car"] = car
        with pytest.raises(sim.SimError):
            sim.load(lb(d))


def test_bad_channels_are_dropped_not_fatal(lb):
    d = base()
    n = len(d["t"])
    d["ch"] = {"thr": [float("nan")] + [0.5] * (n - 1), "brk": [0.0] * (n - 1), "rpm": ["x"] * n, "gear": [[1]] * n,
               "nope": [1.0] * n, "steer": "abc"}
    s = sim.load(lb(d))
    assert s["ch"]["thr"][0] == 0.0  # non-finite channel values become 0
    assert set(s["ch"]) == {"thr"}   # short, non-numeric, nested, unknown and non-list channels are dropped
    strict_json(sim.analyze_sim(lb(d)))


def test_ch_not_an_object_is_refused(lb):
    d = base()
    d["ch"] = [1, 2]
    with pytest.raises(sim.SimError, match="ch must be an object"):
        sim.load(lb(d))


def test_one_sample_is_refused(lb):
    with pytest.raises(sim.SimError, match="not enough samples"):
        sim.load(lb(base(n=1)))


def test_two_samples_at_the_same_instant_analyse(lb):
    d = base(n=2)
    d["t"] = [5.0, 5.0]
    a = strict_json(sim.analyze_sim(lb(d)))
    assert a["duration_s"] == 0 and len(a["trace"]["t"]) == 2


# ---------------------------------------------------------------- times

def test_negative_times_are_rebased(lb):
    d = base()
    d["t"] = [x - 100.0 for x in d["t"]]
    d["laps"] = [{"startT": -99.0, "endT": -95.0, "timeS": 4.0}]
    d["clips"] = [{"lap": 1, "videoStart": 0, "startT": -99.5, "dur": 5}]
    s = sim.load(lb(d))
    assert s["t"][0] == 0 and s["t0"] == -100.0
    assert s["laps"][0]["startT"] == pytest.approx(1.0) and s["clips"][0]["startT"] == pytest.approx(0.5)
    a = strict_json(sim.analyze_sim(lb(d)))
    assert [l["time_s"] for l in a["laps"] if l["time_s"]] == [4.0]


def test_backwards_time_is_refused(lb):
    d = base()
    d["t"][50] = d["t"][49] - 0.01
    with pytest.raises(sim.SimError, match="backwards"):
        sim.load(lb(d))


def test_session_over_six_hours_is_refused(lb):
    d = base(n=3)
    d["t"] = [0.0, 1.0, sim.MAX_DURATION + 1.0]
    with pytest.raises(sim.SimError, match="6 hours"):
        sim.load(lb(d))


def test_huge_time_span_overflowing_to_inf_is_refused(lb):
    d = base(n=2)
    d["t"] = [-1.7e308, 1.7e308]
    with pytest.raises(sim.SimError):
        sim.load(lb(d))


# ---------------------------------------------------------------- laps

def test_zero_laps(lb):
    a = strict_json(sim.analyze_sim(lb(base())))
    assert len(a["laps"]) == 1 and a["laps"][0]["num"] == 0 and a["laps"][0]["end_t"] is None
    assert a["sectors"] == [] and a["sim"]["bestLap"] is None and a["sim"]["track"]["sectorCount"] is None


def test_zero_duration_lap(lb):
    d = base()
    d["laps"] = [{"startT": 2.0, "endT": 2.0, "timeS": 1.0}]
    a = strict_json(sim.analyze_sim(lb(d)))
    lap = next(l for l in a["laps"] if l["num"] == 1)
    assert lap["start_t"] == lap["end_t"] == 2.0 and lap["time_s"] == 1.0


@pytest.mark.parametrize("lap", [
    {"startT": 3.0, "endT": 2.0, "timeS": 1.0},                    # ends before it starts
    {"startT": 1.0, "endT": 2.0, "timeS": 0},                      # zero lap time
    {"startT": 1.0, "endT": 2.0, "timeS": -5},                     # negative lap time
    {"startT": 1.0, "endT": 2.0, "timeS": sim.MAX_DURATION + 1},   # absurd lap time
    {"startT": float("nan"), "endT": 2.0, "timeS": 1.0},
    {"startT": 1.0, "endT": float("inf"), "timeS": 1.0},
    {"startT": 1.0, "endT": 2.0, "timeS": float("nan")},
])
def test_bad_lap_times_are_refused(lb, lap):
    d = base()
    d["laps"] = [lap]
    with pytest.raises(sim.SimError, match="bad lap times"):
        sim.load(lb(d))


@pytest.mark.parametrize("lap", [{"startT": 1.0, "endT": 2.0}, {"startT": "a", "endT": 2.0, "timeS": 1.0}, 5, "lap", [1, 2, 3], None])
def test_lap_without_times_is_refused(lb, lap):
    d = base()
    d["laps"] = [lap]
    with pytest.raises(sim.SimError, match="lap without"):
        sim.load(lb(d))


@pytest.mark.parametrize("extra", [{"num": "first"}, {"num": float("inf")}, {"num": float("nan")}, {"num": [1]},
                                   {"sectors": 5}, {"sectors": True}])
def test_hostile_lap_extras_do_not_crash(lb, extra):
    d = base()
    d["laps"] = [{"startT": 1.0, "endT": 3.0, "timeS": 2.0, **extra}]
    try:
        a = sim.analyze_sim(lb(d))
    except sim.SimError:
        return  # refused cleanly is fine too
    strict_json(a)


def test_laps_not_a_list_is_refused(lb):
    d = base()
    d["laps"] = {"startT": 1.0}
    with pytest.raises(sim.SimError):
        sim.load(lb(d))


def test_overlapping_and_unsorted_laps_are_sorted_and_analysed(lb):
    d = base()
    d["laps"] = [{"num": 2, "startT": 4.0, "endT": 8.0, "timeS": 4.0}, {"num": 1, "startT": 1.0, "endT": 5.0, "timeS": 4.0, "valid": False}]
    s = sim.load(lb(d))
    assert [l["startT"] for l in s["laps"]] == [1.0, 4.0]
    a = strict_json(sim.analyze_sim(lb(d)))
    timed = [l for l in a["laps"] if l["time_s"]]
    assert [(l["start_t"], l["end_t"]) for l in timed] == [(1.0, 5.0), (4.0, 8.0)]
    assert a["sim"]["bestLap"] == 2  # renumbered in time order; the first is invalid


def test_laps_beyond_the_session_do_not_crash(lb):
    d = base()  # 10 s of samples
    d["laps"] = [{"startT": 50.0, "endT": 60.0, "timeS": 10.0}]
    a = strict_json(sim.analyze_sim(lb(d)))
    lap = next(l for l in a["laps"] if l["num"] == 1)
    assert lap["vmax"] == 0.0  # no samples inside


def test_bad_sectors_are_filtered(lb):
    d = base()
    d["laps"] = [{"startT": 1.0, "endT": 4.0, "timeS": 3.0, "sectors": [1.0, -1, 0, float("nan"), "2", None, 1.0] + [0.01] * 100}]
    s = sim.load(lb(d))
    assert s["laps"][0]["sectors"][:2] == [1.0, 1.0] and len(s["laps"][0]["sectors"]) == 64


# ---------------------------------------------------------------- oversize declared counts

def test_too_many_samples_refused_before_parsing_arrays(lb, monkeypatch):
    monkeypatch.setattr(sim, "MAX_SAMPLES", 100)
    with pytest.raises(sim.SimError, match="too many samples"):
        sim.load(lb(base(n=101)))


def test_too_many_laps_is_refused(lb):
    d = base()
    d["laps"] = [{"startT": 1.0, "endT": 2.0, "timeS": 1.0}] * (sim.MAX_LAPS + 1)
    with pytest.raises(sim.SimError, match="too many laps"):
        sim.load(lb(d))


def test_too_many_clips_is_refused(lb):
    d = base()
    d["clips"] = [{"lap": 1, "videoStart": 0, "startT": 0, "dur": 1}] * (sim.MAX_CLIPS + 1)
    with pytest.raises(sim.SimError, match="too many clips"):
        sim.load(lb(d))


@pytest.mark.parametrize("sc", [0, -3, 65, 10 ** 12, 3.5, "3", True])
def test_out_of_range_sector_count_is_ignored(lb, sc):
    d = base()
    d["track"]["sectorCount"] = sc
    d["track"]["lengthM"] = float("inf")
    s = sim.load(lb(d))
    assert s["track"]["lengthM"] is None
    assert s["track"]["sectorCount"] in (None, 1)  # True is an int in Python; 1 sector is harmless


def test_long_strings_are_truncated(lb):
    d = base()
    d["track"]["name"] = "x" * 10_000
    d["car"]["name"] = "y" * 10_000
    d["id"] = "z" * 10_000
    a = sim.analyze_sim(lb(d))
    assert len(a["track"]) == 120 and len(a["sim"]["car"]["name"]) == 120 and len(a["sim"]["uuid"]) == 80


@pytest.mark.parametrize("started", [0, 1e20, float("nan"), "2026-01-01", -1])
def test_implausible_started_at_is_dropped(lb, started):
    d = base()
    d["startedAt"] = started
    assert strict_json(sim.analyze_sim(lb(d)))["started_at"] is None


# ---------------------------------------------------------------- clips and video block

@pytest.mark.parametrize("clip", [{"lap": 1}, {"lap": "a", "videoStart": 0, "startT": 0, "dur": 1}, 5, None])
def test_bad_clip_entry_is_refused(lb, clip):
    d = base()
    d["clips"] = [clip]
    with pytest.raises(sim.SimError, match="bad clip"):
        sim.load(lb(d))


@pytest.mark.parametrize("clip", [
    {"lap": float("inf"), "videoStart": 0, "startT": 0, "dur": 1},
    {"lap": 1, "videoStart": float("nan"), "startT": 0, "dur": 1},
    {"lap": 1, "videoStart": 0, "startT": float("inf"), "dur": 1},
    {"lap": 1, "videoStart": 0, "startT": 0, "dur": float("nan")},
    {"lap": 1, "videoStart": 0, "startT": 0, "dur": -1},
])
def test_non_finite_or_negative_clip_values_are_refused(lb, clip):
    d = base()
    d["clips"] = [clip]
    with pytest.raises(sim.SimError, match="bad clip"):
        sim.load(lb(d))


@pytest.mark.parametrize("video", [{"fps": "sixty"}, {"fps": float("nan")}, {"w": float("inf")}, {"h": "big"}, {"fps": [60]}])
def test_hostile_video_block_does_not_crash(lb, video):
    d = base()
    d["video"] = video
    a = strict_json(sim.analyze_sim(lb(d)))
    assert all(math.isfinite(v) for k, v in a["sim"]["video"].items() if k != "backend")


# ---------------------------------------------------------------- georef

def test_unknown_track_gets_flat_plane_not_geo(lb):
    d = base(track="some_mod_track")
    a = sim.analyze_sim(lb(d))
    assert a["sim"]["geo"] is False and a["trace"]["geo"] is False
    assert abs(a["trace"]["lat"][0]) < 1e-6 and abs(a["trace"]["lon"][0]) < 1e-6  # stand-in at 0,0
    # x east -> lon grows along the drive, by metres / M_PER_DEG
    assert a["trace"]["lon"][-1] == pytest.approx(a["trace"]["x"][-1] / sim.M_PER_DEG, abs=1e-6)


def test_willamina_track_is_georeferenced(lb):
    d = base(track="willamina_loop")
    a = sim.analyze_sim(lb(d))
    assert a["sim"]["geo"] is True and a["trace"]["geo"] is True
    assert 45.0 < a["trace"]["lat"][0] < 45.2 and -123.6 < a["trace"]["lon"][0] < -123.3  # Willamina, Oregon
    assert a["trace"]["alt"][0] == pytest.approx(63.0 * 3.28084, abs=0.1)  # h0, in feet


def test_georef_needs_the_right_sim_and_layout(lb):
    assert sim.georef_for("ac", "willamina_loop") is not None
    assert sim.georef_for("ac", "willamina_loop", None) is not None
    assert sim.georef_for("beamng", "willamina_loop") is None
    assert sim.georef_for("ac", "willamina_loop", "reverse") is None
    assert sim.georef_for("ac", "WILLAMINA_LOOP") is None
    d = base(track="willamina_loop")
    d["sim"] = "beamng"
    assert sim.analyze_sim(lb(d))["sim"]["geo"] is False


# ---------------------------------------------------------------- video_offset_s (clip_csv offset)

def _lap_session(lb):
    d = base(n=400)  # 20 s
    d["laps"] = [{"num": 1, "startT": 5.0, "endT": 15.0, "timeS": 10.0}]
    d["clips"] = [{"lap": 1, "videoStart": 0.0, "startT": 4.0, "dur": 12.0}]
    return sim.load(lb(d))


@pytest.mark.parametrize("off,want", [(0.0, 1.0), (0.5, 1.5), (-0.5, 0.5), (2.0, 3.0)])
def test_offset_shifts_the_lap_start_in_the_clip(lb, tmp_path, off, want):
    s = _lap_session(lb)
    out = sim.clip_csv(s, s["clips"][0], str(tmp_path / "c.csv"), offset=off)
    assert Telemetry(out).lap_starts[1] == pytest.approx(want, abs=1e-3)


def test_offset_larger_than_the_lead_in_still_writes_a_csv(lb, tmp_path):
    """-1.5 s pulls telemetry earlier than the clip's 1 s lead-in: the CSV starts mid-lap, before t=0 of the
    lap; it must still write, with Time starting at 0 and finite values."""
    s = _lap_session(lb)
    out = sim.clip_csv(s, s["clips"][0], str(tmp_path / "c.csv"), offset=-1.5)
    rows = [l.split(",") for l in open(out).read().splitlines()[3:]]
    assert float(rows[0][0]) == 0.0 and all(math.isfinite(float(v)) for r in rows for v in r)


def test_offset_past_the_session_end_clamps_samples(lb, tmp_path):
    s = _lap_session(lb)
    out = sim.clip_csv(s, s["clips"][0], str(tmp_path / "c.csv"), offset=-30.0)  # clip window entirely after the data
    rows = [l.split(",") for l in open(out).read().splitlines()[3:]]
    assert rows and all(math.isfinite(float(v)) for r in rows for v in r)


def test_base_puts_time_on_the_joined_video_clock(lb, tmp_path):
    s = _lap_session(lb)
    out = sim.clip_csv(s, s["clips"][0], str(tmp_path / "c.csv"), offset=0.25, base=100.0)
    assert Telemetry(out).lap_starts[1] == pytest.approx(101.25, abs=1e-3)
