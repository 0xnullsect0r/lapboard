#!/usr/bin/env python3
"""Synthetic .lbsim session on a geo-referenced sim track (docs/spec/sim.md, "Fixtures").

Builds an out lap, two timed laps and a short in-progress lap on the line from
willamina-loop/build/gps_avg.csv (UTM 10N), projected into AC world coordinates with the same
georef the registry uses, at a speed profile taken from a real Lapboard lap (a trace JSON, matched
by distance fraction) or, without one, from the line's curvature.

    scripts/sim-fixture.py --line ~/Projects/willamina-loop/build/gps_avg.csv \
        [--real-trace trace.json --lap 830.486 1596.52] -o willamina.lbsim

The real trace JSON is a Lapboard trace (traces.data). Speeds there are in the session's unit
(--real-unit MPH by default).
"""
import argparse
import csv
import gzip
import json
import math
import time
import uuid

import numpy as np

E0, N0, H0 = 463230.0, 4995500.0, 63.0   # lib/sim-georef.ts "ac:willamina_loop:"


def load_line(path):
    e, n, alt = [], [], []
    with open(path) as f:
        for r in csv.DictReader(f):
            e.append(float(r["x"]))
            n.append(float(r["y"]))
            alt.append(float(r.get("alt_gps") or 0))
    e, n, alt = map(np.array, (e, n, alt))
    # AC world: x east, y up, z south
    return e - E0, np.convolve(np.pad(alt, 10, mode="edge"), np.ones(21) / 21, mode="valid") - H0, -(n - N0)


def resample(x, y, z, step=1.0):
    d = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(z)))])
    s = np.arange(0, d[-1], step)
    return np.interp(s, d, x), np.interp(s, d, y), np.interp(s, d, z), s, float(d[-1])


def curvature_speed(x, z, s):
    hd = np.unwrap(np.arctan2(np.gradient(x), -np.gradient(z)))
    k = np.abs(np.convolve(np.gradient(hd) / np.maximum(np.gradient(s), 1e-3), np.ones(15) / 15, mode="same"))
    v = np.minimum(38.0, np.sqrt(7.0 / np.maximum(k, 1e-4)))  # 0.7 g lateral, 137 km/h cap
    for i in range(1, len(v)):          # 0.35 g accelerating
        v[i] = min(v[i], math.sqrt(v[i - 1] ** 2 + 2 * 3.4 * (s[i] - s[i - 1])))
    for i in range(len(v) - 2, -1, -1):  # 0.8 g braking
        v[i] = min(v[i], math.sqrt(v[i + 1] ** 2 + 2 * 7.8 * (s[i + 1] - s[i])))
    return np.maximum(v, 4.0)


def real_speed(trace_path, lap, unit, s, total):
    tr = json.load(open(trace_path))
    t = np.array(tr["t"])
    m = (t >= lap[0]) & (t <= lap[1])
    k = 0.44704 if unit == "MPH" else 1 / 3.6
    v = np.array(tr["spd"])[m] * k
    lat, lon = np.radians(np.array(tr["lat"])[m]), np.radians(np.array(tr["lon"])[m])
    d = np.concatenate([[0], np.cumsum(6371000 * np.hypot(np.diff(lat), np.diff(lon) * np.cos(lat[1:])))])
    return np.maximum(np.interp(s / total, d / d[-1], v), 3.0)


def drive(x, y, z, s, v, s_from, s_to, total, hz, t0):
    """Drive along the line from distance s_from to s_to (may wrap), sampling at hz."""
    out_t, out_s = [t0], [s_from]
    cur, t = s_from, t0
    while cur < s_to:
        vv = np.interp(cur % total, s, v)
        cur += vv / hz
        t += 1 / hz
        out_t.append(t)
        out_s.append(min(cur, s_to))
    return np.array(out_t), np.array(out_s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--line", required=True)
    ap.add_argument("--real-trace")
    ap.add_argument("--lap", type=float, nargs=2)
    ap.add_argument("--real-unit", default="MPH")
    ap.add_argument("--hz", type=float, default=20)
    ap.add_argument("--sectors", type=int, default=6)
    ap.add_argument("--car", default="bmw_m3_e30")
    ap.add_argument("-o", "--out", required=True)
    a = ap.parse_args()

    x, y, z, s, total = resample(*load_line(a.line))
    v = real_speed(a.real_trace, a.lap, a.real_unit, s, total) if a.real_trace else curvature_speed(x, z, s)
    hz = a.hz
    # out lap from 400 m before the line, two timed laps (the first 4 % slower), 600 m of a third
    plan = [(total - 400, total, 1.0), (0, total, 1.04), (0, total, 1.0), (0, 600, 1.0)]
    ts, ss = [], []
    t = 0.0
    laps = []
    base = 0.0
    for i, (a_, b_, slow) in enumerate(plan):
        vt = v / slow
        tt, sd = drive(x, y, z, s, vt, a_, b_, total, hz, t)
        if ts:
            tt, sd = tt[1:], sd[1:]
        ts.append(tt)
        ss.append((sd % total) if i else sd % total)
        if 1 <= i <= 2:
            # exact crossing times: integrate dt = ds / v over the lap
            ds = 0.25
            grid = np.arange(0, total, ds)
            lap_t = float(np.sum(ds / np.interp(grid, s, vt)))
            secs, prev = [], 0.0
            for k in range(1, a.sectors + 1):
                g = grid[(grid >= (k - 1) * total / a.sectors) & (grid < k * total / a.sectors)]
                secs.append(round(float(np.sum(ds / np.interp(g, s, vt))), 3))
            secs[-1] = round(lap_t - sum(secs[:-1]), 3)
            laps.append({"num": i, "startT": round(base, 4), "endT": round(base + lap_t, 4), "timeS": round(lap_t, 3),
                         "valid": True, "starred": i == 2, "sectors": secs})
        t = float(tt[-1])
        if i == 0:
            base = t
        elif i <= 2:
            base = laps[-1]["endT"]
    tt = np.concatenate(ts)
    sd = np.concatenate(ss)
    px, py, pz = np.interp(sd, s, x), np.interp(sd, s, y), np.interp(sd, s, z)
    spd = np.concatenate([[0], np.hypot(np.diff(px), np.diff(pz)) * hz])
    spd = np.minimum(spd, 80.0)
    spd = np.convolve(np.pad(spd, 2, mode="edge"), np.ones(5) / 5, mode="valid")
    acc = np.gradient(spd) * hz
    thr = np.clip(acc / 3.0 + 0.25, 0, 1)
    brk = np.clip(-acc / 7.0, 0, 1)
    thr[brk > 0.05] = 0
    gear = np.clip((spd / 9.0).astype(int) + 1, 1, 5)
    rpm = 1000 + spd * 3.6 * 52 / gear
    hd = np.unwrap(np.arctan2(np.gradient(px), -np.gradient(pz)))
    steer = np.clip(np.gradient(hd) * hz / np.maximum(spd, 3) * 2.5 * 180 / math.pi * 15, -400, 400)
    n = len(tt)
    ch = {"thr": thr, "brk": brk, "clu": np.zeros(n), "steer": steer, "gear": gear.astype(float), "rpm": rpm,
          "fuel": 40 - np.cumsum(spd) / hz / 1e4, "spline": (sd % total) / total, "abs": (brk > 0.9).astype(float),
          "tc": np.zeros(n), "glat": spd * np.gradient(hd) * hz / 9.81, "glong": acc / 9.81}
    for w, base_t in (("FL", 78), ("FR", 80), ("RL", 74), ("RR", 76)):
        ch[f"tyreTemp{w}"] = base_t + 10 * np.tanh(np.arange(n) / (hz * 120)) + 4 * np.abs(ch["glat"])
        ch[f"tyrePress{w}"] = 28 + 3 * np.tanh(np.arange(n) / (hz * 180))
        ch[f"tyreWear{w}"] = 100 - np.arange(n) / (hz * 600)
        ch[f"brakeTemp{w}"] = 150 + 300 * brk
    doc = {
        "v": 1, "sim": "ac", "simVersion": "1.16.4 CSP 0.3.1", "appVersion": "fixture", "companionVersion": "fixture",
        "id": str(uuid.uuid4()),
        "track": {"key": "willamina_loop", "layout": "", "name": "Willamina Loop", "lengthM": round(total, 1), "sectorCount": a.sectors},
        "car": {"key": a.car, "name": "BMW M3 E30"},
        "startedAt": round(time.time() - tt[-1], 3), "hz": hz,
        "t": [round(float(q), 4) for q in tt], "x": [round(float(q), 3) for q in px], "y": [round(float(q), 3) for q in py],
        "z": [round(float(q), 3) for q in pz], "spd": [round(float(q), 3) for q in spd],
        "ch": {k: [round(float(q), 4) for q in val] for k, val in ch.items()},
        "laps": laps, "clips": [], "video": {},
    }
    with gzip.open(a.out, "wt") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"{a.out}: {n} samples, {tt[-1]:.0f} s, laps {[l['timeS'] for l in laps]}")


if __name__ == "__main__":
    main()
