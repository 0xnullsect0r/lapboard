"""Recording modes (docs/spec/modes.md): drag runs, trail attitude, the CSV mode line. Synthetic data only."""
import math

import numpy as np
import pytest

from lapboard_worker.analyze import analyze, session_mode
from lapboard_worker.drag import analyze_drag
from lapboard_worker.trail import analyze_trail

HEAD = ('"Time","UTC Time","Lap","Sector","Predicted Lap Time","Predicted vs Best Lap","GPS_Update","GPS_Delay",'
        '"Latitude","Longitude","Altitude (m)","Altitude (ft)","Speed (MPH)","Heading","Accuracy (m)","Accel X",'
        '"Accel Y","Accel Z","Brake (calculated)","Barometric Pressure (PSI)","Pressure Altitude (ft)"')
LAT0, LON0 = 45.0, -123.0
M = 1 / 111320.0  # degrees of latitude per metre


def write_csv(path, rows, mode=None, points=False, extra=None):
    """rows: (t, gps, north_m, speed_mps, alt_m, (ax, ay, az)).
    extra: {column name: f(t)} appended after the 21 TrackAddict columns, one decimal (as the app writes them)."""
    extra = extra or {}
    lines = ["# RaceRender Data: Lapboard test"]
    if mode:
        lines.append(f"# Lapboard Mode: {mode}")
    if points:
        lines.append("# End Point: 45.000000, -123.000000  @ -1.00 deg")
    lines += ["# GPS: Android; Mode: Android", HEAD + "".join(f',"{k}"' for k in extra)]
    for t, gps, north, v, alt, (ax, ay, az) in rows:
        lines.append(
            f"{t:.3f},{1.8e9 + t:.3f},0,0,0,0,{gps},0.000,{LAT0 + north * M:.7f},{LON0:.7f},{alt:.1f},{alt * 3.28084:.0f},"
            f"{v / 0.44704:.1f},0.0,3.0,{ax:.3f},{ay:.3f},{az:.3f},0,14.700,0"
            + "".join(f",{f(t):.1f}" for f in extra.values())
        )
    lines.append("# Session End")
    path.write_text("\n".join(lines) + "\n")
    return str(path)


# ---------------------------------------------------------------- drag

A = 4.0          # m/s², constant launch acceleration
T_LAUNCH = 5.03  # s, between two fixes


def launch(t, a=A, tl=T_LAUNCH, stop_at=None, decel=8.0):
    """Speed and distance of a constant-acceleration launch from rest at tl, braking at stop_at."""
    if t <= tl:
        return 0.0, 0.0
    if stop_at is None or t <= stop_at:
        dt = t - tl
        return a * dt, a * dt * dt / 2
    v1, d1 = a * (stop_at - tl), a * (stop_at - tl) ** 2 / 2
    dt = min(t - stop_at, v1 / decel)
    return v1 - decel * dt, d1 + v1 * dt - decel * dt * dt / 2


def exact(d, a=A):
    return math.sqrt(2 * d / a)


QUARTER_T = exact(402.336)


def test_constant_acceleration_launch_matches_analytic_times():
    ts = np.round(np.arange(0, 30, 0.1), 3)
    runs = analyze_drag([(t, launch(t, stop_at=T_LAUNCH + QUARTER_T + 1)[0]) for t in ts])
    assert len(runs) == 1
    r = runs[0]
    assert r["run"] == 1 and abs(r["t0S"] - T_LAUNCH) < 0.005
    for key, d in [("60ft", 18.288), ("330ft", 100.584), ("eighth", 201.168), ("1000ft", 304.8), ("quarter", 402.336)]:
        assert abs(r["splits"][key]["timeS"] - exact(d)) < 0.005, key
        assert abs(r["splits"][key]["speedMps"] - A * exact(d)) < 0.05, key
    assert abs(r["speedSplits"]["0-60mph"] - 26.8224 / A) < 0.005
    assert abs(r["speedSplits"]["0-100kmh"] - 27.7778 / A) < 0.005
    assert abs(r["speedSplits"]["60-130mph"] - (58.1152 - 26.8224) / A) < 0.005
    assert abs(r["vmaxMps"] - A * (QUARTER_T + 1)) < 0.4  # the peak falls between fixes


def test_drag_csv_end_to_end(tmp_path):
    """Through the CSV (speeds rounded to 0.1 mph) and analyze(): times within 0.02 s."""
    rows = []
    for t in np.round(np.arange(0, 32, 0.1), 3):
        v, d = launch(t, stop_at=T_LAUNCH + QUARTER_T + 0.5)
        rows.append((t, 1, d, v, 50.0, (0, 0, 1)))
    a = analyze(write_csv(tmp_path / "drag.csv", rows, mode="drag"), "Log-20261203-120000 Drag strip")
    assert a["mode"] == "drag" and a["laps"] == [] and a["sectors"] == []
    (r,) = a["drag"]["runs"]
    assert abs(r["splits"]["60ft"]["timeS"] - exact(18.288)) < 0.02
    assert abs(r["splits"]["eighth"]["timeS"] - exact(201.168)) < 0.02
    assert abs(r["splits"]["quarter"]["timeS"] - QUARTER_T) < 0.02
    assert abs(r["speedSplits"]["0-60mph"] - 26.8224 / A) < 0.02
    assert set(r) == {"run", "t0S", "splits", "speedSplits", "vmaxMps", "distanceM"}


def test_launch_needs_a_second_staged():
    # Stopped only 0.6 s before moving off: not staged, no run.
    ts = np.round(np.arange(0, 20, 0.1), 3)

    def v(t):
        if t < 2:
            return 10.0  # rolling in
        if t < 2.6:
            return 0.0
        return A * (t - 2.6)

    assert analyze_drag([(t, v(t)) for t in ts]) == []
    # The same launch after 1.2 s stopped is a run.
    runs = analyze_drag([(t, 0.0 if t < 3.2 else A * (t - 3.2)) for t in ts if t >= 2.0])
    assert len(runs) == 1 and abs(runs[0]["t0S"] - 3.2) < 0.005


def test_run_short_of_60ft_is_discarded_and_numbering_skips_it():
    ts = np.round(np.arange(0, 40, 0.1), 3)

    def v(t):
        if 2.0 < t <= 3.5:  # a 4.5 m creep forward, then stop
            return 4.0 * (t - 2.0) if t < 2.75 else max(0.0, 3.0 - 4.0 * (t - 2.75))
        if t > 10.0:
            return launch(t, tl=10.0)[0]
        return 0.0

    runs = analyze_drag([(t, v(t)) for t in ts])
    assert len(runs) == 1
    assert runs[0]["run"] == 1 and abs(runs[0]["t0S"] - 10.0) < 0.01


def test_run_ends_on_stop_and_a_second_run_follows():
    ts = np.round(np.arange(0, 60, 0.1), 3)

    def v(t):
        if t < 20:
            return launch(t, tl=2.0, stop_at=9.5)[0]  # past 330 ft, short of 1/8, then a stop
        return launch(t, tl=25.0, stop_at=40.0)[0]

    runs = analyze_drag([(t, v(t)) for t in ts])
    assert [r["run"] for r in runs] == [1, 2]
    assert "330ft" in runs[0]["splits"] and "eighth" not in runs[0]["splits"]
    assert abs(runs[0]["distanceM"] - (112.5 + 56.25)) < 0.5  # 112.5 m accelerating + 56.25 m braking
    assert "quarter" in runs[1]["splits"]
    # missing splits are absent, never null
    assert all(v is not None for v in runs[0]["splits"].values())


def test_run_is_capped_quarter_plus_five_seconds():
    ts = np.round(np.arange(0, 40, 0.1), 3)
    runs = analyze_drag([(t, launch(t, a=2.0, tl=1.0)[0]) for t in ts])  # never stops within the log
    (r,) = runs
    q = r["splits"]["quarter"]["timeS"]
    assert abs(q - math.sqrt(2 * 402.336 / 2.0)) < 0.005
    assert abs(r["vmaxMps"] - 2.0 * (q + 5)) < 0.25


# ---------------------------------------------------------------- trail

def body_reading(pitch_deg=0.0, roll_deg=0.0, a_fwd_g=0.0):
    """Accelerometer reading in the vehicle frame (x forward, y left, z up), in g."""
    p, r = math.radians(pitch_deg), math.radians(roll_deg)
    # up expressed in the vehicle frame after pitching the nose up by p, then rolling right side down by r
    up = np.array([math.sin(p), math.cos(p) * math.sin(r), math.cos(p) * math.cos(r)])
    return up + np.array([a_fwd_g, 0.0, 0.0])


def rot_z(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


# Windscreen landscape mount: phone x = up, y = left, z = backwards (rear camera faces forward).
WINDSCREEN = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], float)


def ramp(t, t0, t1, t2, t3, peak):
    if t < t0 or t > t3:
        return 0.0
    if t < t1:
        return peak * (t - t0) / (t1 - t0)
    if t <= t2:
        return peak
    return peak * (t3 - t) / (t3 - t2)


def trail_rows(mount, with_pitch=True):
    rows, v, north = [], 0.0, 0.0
    dt = 0.05
    for i in range(int(44 / dt)):
        t = round(i * dt, 3)
        acc = 1.0 if 3 <= t < 8 else -1.0 if 36 <= t < 40 else 0.0  # m/s²
        v = max(0.0, v + acc * dt)
        north += v * dt
        pitch = ramp(t, 10, 12, 16, 18, 20.0) if with_pitch else 0.0
        roll = ramp(t, 21, 23, 26, 27, -15.0) + ramp(t, 28, 29, 32, 33, 10.0)
        alt = 100 + 30 * min(1, max(0, (t - 10) / 8)) - 12 * min(1, max(0, (t - 28) / 5))
        reading = mount @ body_reading(pitch, roll, acc / 9.81)
        rows.append((t, 1 if i % 2 == 0 else 0, north, v, alt, tuple(reading)))
    return rows


def test_trail_level_and_tilt_windscreen_mount(tmp_path):
    # mount tilted 7° off true (camera angle), captured as level in the first 2 s
    mount = WINDSCREEN @ np.array([[1, 0, 0], [0, math.cos(0.12), -math.sin(0.12)], [0, math.sin(0.12), math.cos(0.12)]])
    a = analyze(write_csv(tmp_path / "trail.csv", trail_rows(mount), mode="trail"), "Log-20261203-130000 Trail")
    tr = a["trail"]
    assert a["mode"] == "trail" and a["laps"] == []
    assert abs(tr["maxPitchDeg"] - 20) < 1.5
    assert abs(tr["minPitchDeg"] - math.degrees(math.atan(-1 / 9.81))) < 1.5  # braking reads nose down
    assert abs(tr["minRollDeg"] - (-15)) < 1.5
    assert abs(tr["maxRollDeg"] - 10) < 1.5
    assert abs(tr["climbM"] - 30) < 2 and abs(tr["descentM"] - 12) < 2


def test_trail_forward_found_from_acceleration_when_phone_is_sideways():
    # Phone turned 90° on its mount: its -Z faces the left door, so forward must come from the data.
    mount = WINDSCREEN @ rot_z(90).T
    rows = trail_rows(mount, with_pitch=False)
    t = [r[0] for r in rows]
    acc = [r[5] for r in rows]
    fx = [(r[0], r[3], r[4]) for r in rows if r[1]]
    tr = analyze_trail(t, acc, [x[0] for x in fx], [x[1] for x in fx], [x[2] for x in fx])
    assert abs(tr["minRollDeg"] - (-15)) < 1.5 and abs(tr["maxRollDeg"] - 10) < 1.5
    assert abs(tr["maxPitchDeg"] - math.degrees(math.atan(1 / 9.81))) < 1.0


def test_trail_without_accelerometer_has_no_attitude():
    tr = analyze_trail([0, 1, 2], [(0, 0, 0)] * 3, [0, 1, 2], [0, 1, 1], [10, 12, 14])
    assert "maxPitchDeg" not in tr and tr["climbM"] == 4.0


# ---------------------------------------------------------------- mode line

@pytest.mark.parametrize(
    "header,definition,override,want",
    [
        ({"mode": "drag"}, None, None, "drag"),
        ({"mode": "drag"}, None, "trail", "trail"),
        ({"points": True}, None, None, "circuit"),
        ({}, None, None, "raw"),
        ({}, {"mode": "segment", "finish": {"lat": 1, "lon": 2}}, None, "segment"),
        ({"mode": "raw"}, {"mode": "circuit", "finish": {"lat": 1, "lon": 2}}, None, "raw"),
    ],
)
def test_session_mode(header, definition, override, want):
    assert session_mode(header, definition, override) == want


def test_header_mode_line_and_fallbacks(tmp_path):
    rows = [(round(i * 0.1, 3), 1, i * 2.0, 20.0, 50.0, (0, 0, 1)) for i in range(100)]
    assert analyze(write_csv(tmp_path / "a.csv", rows, mode="raw"))["mode"] == "raw"
    assert analyze(write_csv(tmp_path / "b.csv", rows, points=True))["mode"] == "circuit"
    raw = analyze(write_csv(tmp_path / "c.csv", rows))
    assert raw["mode"] == "raw" and raw["laps"] == []
    assert "mode" not in raw["meta"] and "drag" not in raw
    assert analyze(write_csv(tmp_path / "d.csv", rows, mode="drag"), mode="segment")["mode"] == "segment"


# ---------------------------------------------------------------- the app's angle columns

def roll_of(t):
    return 0.0 if t < 2 else ramp(t, 21, 23, 26, 27, -15.0) + ramp(t, 28, 29, 32, 33, 10.0)


def pitch_of(t):
    return 0.0 if t < 2 else ramp(t, 10, 12, 16, 18, 20.0) - 2.5


ANGLES = {"Roll (deg)": roll_of, "Pitch (deg)": pitch_of}


@pytest.mark.parametrize("mode", ["circuit", "trail", "raw"])
def test_app_angle_columns_come_through_as_extra_channels(tmp_path, mode):
    """The app appends "Roll (deg)" and "Pitch (deg)" (0.0 until the level is captured) to every CSV."""
    rows = trail_rows(WINDSCREEN)
    plain = analyze(write_csv(tmp_path / "plain.csv", rows, mode=mode, points=mode == "circuit"))
    a = analyze(write_csv(tmp_path / "angles.csv", rows, mode=mode, points=mode == "circuit", extra=ANGLES))
    assert a["mode"] == mode
    got = {e["col"]: e for e in a["extra"]}
    assert list(got) == ["Roll (deg)", "Pitch (deg)"]
    assert got["Roll (deg)"]["min"] == pytest.approx(-15.0) and got["Roll (deg)"]["max"] == pytest.approx(10.0)
    assert got["Pitch (deg)"]["min"] == pytest.approx(-2.5) and got["Pitch (deg)"]["max"] == pytest.approx(17.5)
    assert plain["extra"] == []
    # The trace gains a roll channel (the session page's lean colouring); nothing else moves:
    # timing, the rest of the trace, trail attitude (worked out from the accelerometer, not these columns).
    roll = a["trace"].pop("roll")
    assert len(roll) == len(a["trace"]["t"]) and min(roll) == pytest.approx(-15.0, abs=0.2) and max(roll) == pytest.approx(10.0, abs=0.2)
    assert "roll" not in plain["trace"]
    for k in ("laps", "sectors", "trace", "duration_s", "distance_m", "vmax", "layout", "meta"):
        assert a[k] == plain[k], k
    assert a.get("trail") == plain.get("trail")
    if mode == "trail":
        assert abs(a["trail"]["maxPitchDeg"] - 20) < 1.5


def test_angle_columns_all_zero_are_not_channels(tmp_path):
    """Level never captured: 0.0 throughout is no channel at all."""
    zero = {"Roll (deg)": lambda t: 0.0, "Pitch (deg)": lambda t: 0.0}
    a = analyze(write_csv(tmp_path / "z.csv", trail_rows(WINDSCREEN), mode="raw", extra=zero))
    assert a["extra"] == []
    assert "roll" not in a["trace"]


def gps_rows(hz, seconds=30.0, v=20.0):
    """A straight drive north at v m/s, 20 Hz rows, a GPS fix at `hz`."""
    rows, every = [], round(20 / hz)
    for i in range(int(seconds * 20)):
        t = i / 20
        rows.append((t, 1 if i % every == 0 else 0, v * t, v, 50.0, (0.0, 0.0, 1.0)))
    return rows


@pytest.mark.parametrize("hz,want", [(1, 4), (2, 4), (5, 10), (10, 10)])
def test_trace_rate_follows_the_gps(tmp_path, hz, want):
    """Phone GPS (1 Hz) keeps the 4 Hz trace; faster receivers get 10 Hz so corners keep their detail."""
    a = analyze(write_csv(tmp_path / f"g{hz}.csv", gps_rows(hz), mode="raw"))
    tr = a["trace"]
    assert tr["hz"] == want
    assert tr["t"][1] - tr["t"][0] == pytest.approx(1 / want, abs=0.01)
    assert tr["dist"][-1] == pytest.approx(20.0 * tr["t"][-1], rel=0.02)
