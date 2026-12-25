"""Sim sessions (docs/spec/sim.md): .lbsim validation, georef, analysis, the overlay CSV."""
import gzip
import json
import math
import os
import struct

import numpy as np
import pytest

from lapboard_worker import sim
from lapboard_worker.overlay import Telemetry

WILLAMINA = os.path.expanduser("~/Projects/willamina-loop")


def synthetic(path, laps=3, hz=20, r=300.0, v=30.0, track="test_oval", sectors=3):
    """A car going round a circle of radius r at v m/s, starting 1/4 lap before the line."""
    lap_t = 2 * math.pi * r / v
    total = lap_t * (laps + 0.5)
    t = np.arange(0, total, 1 / hz)
    ang = (t - lap_t / 4) / lap_t * 2 * math.pi
    x, z = r * np.sin(ang), -r * np.cos(ang)
    doc = {
        "v": 1, "sim": "ac", "simVersion": "1.16", "appVersion": "t", "companionVersion": "t", "id": "u",
        "track": {"key": track, "layout": "", "name": "Test Oval", "lengthM": 2 * math.pi * r, "sectorCount": sectors},
        "car": {"key": "c", "name": "Car"}, "startedAt": 1797780000.0, "hz": hz,
        "t": t.tolist(), "x": x.tolist(), "y": [0.0] * len(t), "z": z.tolist(), "spd": [v] * len(t),
        "ch": {"thr": [0.8] * len(t), "brk": [0.0] * len(t), "gear": [3] * len(t), "rpm": [5000] * len(t),
               "glat": (np.full(len(t), v * v / r / 9.81)).tolist(), "tyreTempFL": [80.0] * len(t)},
        "laps": [{"num": i + 1, "startT": lap_t / 4 + i * lap_t, "endT": lap_t / 4 + (i + 1) * lap_t, "timeS": round(lap_t, 3),
                  "valid": i != 1, "starred": False, "sectors": [round(lap_t / sectors, 3)] * sectors} for i in range(laps)],
        "clips": [{"lap": 1, "videoStart": 0.0, "startT": lap_t / 4 - 1, "dur": lap_t + 2}], "video": {"fps": 60, "w": 1920, "h": 1080},
    }
    with gzip.open(path, "wt") as f:
        json.dump(doc, f)
    return doc, lap_t


def test_utm_matches_gps_avg_rows():
    # rows of willamina-loop/build/gps_avg.csv: UTM E/N and lat/lon
    for e, n, lat, lon in ((466008.034, 4995186.862, 45.1093332, -123.4321090), (466007.692, 4995188.825, 45.1093509, -123.4321135)):
        a, b = sim.utm_to_latlon(10, e, n)
        assert abs(a - lat) < 2e-7 and abs(b - lon) < 2e-7
        e2, n2 = sim.latlon_to_utm(10, lat, lon)
        assert abs(e2 - e) < 0.03 and abs(n2 - n) < 0.03


def test_analyze_synthetic(tmp_path):
    p = tmp_path / "s.lbsim"
    doc, lap_t = synthetic(p)
    a = sim.analyze_sim(str(p))
    assert a["sim"]["track"]["key"] == "test_oval"
    assert a["sim"]["geo"] is False
    timed = [l for l in a["laps"] if l["time_s"]]
    assert [l["time_s"] for l in timed] == [round(lap_t, 3)] * 3
    assert [l["valid"] for l in timed] == [True, False, True]
    assert a["laps"][0]["num"] == 0 and a["laps"][-1]["end_t"] is None
    assert len(a["sectors"]) == 9
    assert abs(a["distance_m"] - 30 * doc["t"][-1]) < 50
    # lateral g is positive turning right; this car turns right (clockwise seen from above)
    assert np.median(a["trace"]["glat"]) > 0.2
    assert a["trace"]["ch"]["thr"][5] == 0.8


def test_validation_rejects_bad_files(tmp_path):
    p = tmp_path / "bad.lbsim"
    doc, _ = synthetic(p)
    doc["t"][5] = doc["t"][4] - 1
    with gzip.open(p, "wt") as f:
        json.dump(doc, f)
    with pytest.raises(sim.SimError):
        sim.load(str(p))
    doc, _ = synthetic(p)
    doc["x"][3] = float("nan")
    with open(p, "w") as f:
        f.write(json.dumps(doc).replace("NaN", "NaN"))
    with pytest.raises(sim.SimError):
        sim.load(str(p))
    doc, _ = synthetic(p)
    doc["sim"] = "iracing"
    with gzip.open(p, "wt") as f:
        json.dump(doc, f)
    with pytest.raises(sim.SimError):
        sim.load(str(p))


def test_georef_willamina_origin():
    g = sim.georef_for("ac", "willamina_loop")
    lat, lon, alt = sim.world_to_geo(g, 0.0, 0.0, 0.0)
    elat, elon = sim.utm_to_latlon(10, 463230.0, 4995500.0)
    assert abs(float(lat) - float(elat)) < 1e-9 and abs(float(lon) - float(elon)) < 1e-9 and float(alt) == 63.0


@pytest.mark.skipif(not os.path.exists(os.path.join(WILLAMINA, "dist/willamina_loop/ai/fast_lane.ai")), reason="willamina-loop checkout not here")
def test_willamina_ai_line_lands_on_the_real_road():
    """The AC track's own AI line, through the georef, lies on the averaged real GPS line
    (road centre = driven line + 1.6 m, so within a few metres)."""
    raw = open(os.path.join(WILLAMINA, "dist/willamina_loop/ai/fast_lane.ai"), "rb").read()
    _ver, n, _lt, _ = struct.unpack_from("<4i", raw, 0)
    pts = np.array([struct.unpack_from("<3f", raw, 16 + i * 20) for i in range(n)])
    lat, lon, _ = sim.world_to_geo(sim.georef_for("ac", "willamina_loop"), pts[:, 0], pts[:, 1], pts[:, 2])
    import csv

    rows = list(csv.DictReader(open(os.path.join(WILLAMINA, "build/gps_avg.csv"))))
    rl = np.array([[float(r["lat"]), float(r["lon"])] for r in rows])
    k = math.cos(math.radians(45.1))
    d = []
    for a, b in list(zip(lat, lon))[::25]:
        dd = np.hypot((rl[:, 0] - a) * 111320, (rl[:, 1] - b) * 111320 * k)
        d.append(dd.min())
    assert np.median(d) < 3.0, np.median(d)
    assert np.percentile(d, 95) < 6.0


def test_clip_csv_reads_back_with_exact_lap_time(tmp_path):
    p = tmp_path / "s.lbsim"
    _doc, lap_t = synthetic(p)
    s = sim.load(str(p))
    out = tmp_path / "clip.csv"
    sim.clip_csv(s, s["clips"][0], str(out))
    tel = Telemetry(str(out))
    # The clip covers lap 1 plus a second each side; lap 1 starts 1 s into the clip.
    assert abs(tel.lap_starts[1] - 1.0) < 1e-3
    assert abs(tel.lap_times[1] - lap_t) < 2e-3
    assert "Throttle (%)" in tel.columns and tel.columns["Throttle (%)"][10] == pytest.approx(80)


def test_centerline_passes_through_and_is_validated_hard(tmp_path):
    p = tmp_path / "c.lbsim"
    doc, _ = synthetic(p)
    ang = np.linspace(0, 2 * math.pi, 400, endpoint=False)
    good = {"x": (300 * np.sin(ang)).tolist(), "z": (-300 * np.cos(ang)).tolist()}
    a = sim.analyze_sim(str(p))
    assert "centerline" not in a["sim"]  # optional: absent stays absent

    def with_cl(cl):
        doc["centerline"] = cl
        with gzip.open(p, "wt") as f:
            f.write(json.dumps(doc))
        return sim.analyze_sim(str(p))["sim"].get("centerline")

    got = with_cl(good)
    assert len(got["x"]) == 400 and got["x"][100] == round(good["x"][100], 2)
    bad = [
        "nope", {"x": good["x"]}, {"x": good["x"], "z": good["z"][:-1]},          # shape
        {"x": good["x"][:5], "z": good["z"][:5]},                                   # too few
        {"x": [1.0] * 3000, "z": [1.0] * 3000},                                     # too many
        {"x": good["x"][:-1] + [float("nan")], "z": good["z"]},                     # non-finite (NaN in JSON)
        {"x": good["x"][:-1] + [float("inf")], "z": good["z"]},
        {"x": good["x"][:-1] + [5e6], "z": good["z"]},                              # out of range
        {"x": good["x"][:-1] + ["1"], "z": good["z"]},                              # not numbers
        {"x": good["x"][:-1] + [True], "z": good["z"]},
        {"x": [0.0] * 50, "z": [0.0] * 50},                                         # a point
    ]
    for b in bad:
        assert with_cl(b) is None, b
