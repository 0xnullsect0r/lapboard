"""Turn a TrackAddict CSV into the analysis Lapboard stores: laps, sectors,
timing layout, a downsampled trace for maps and charts, and any extra data
channels (OBD-II etc.). Lap and sector timing is overlay.Telemetry's, so the
website and the overlay video always agree."""
import json
import math
import os
import re
import sys

import numpy as np

from .drag import analyze_drag
from .overlay import Telemetry, title_from
from .trail import analyze_trail

TRACE_HZ = 4      # default: twice a phone's 1 Hz GPS
TRACE_HZ_FAST = 10  # for GPS faster than 2.5 Hz (external receivers), so corners keep their detail
MODES = ("circuit", "segment", "drag", "trail", "raw")
TIMED_MODES = ("circuit", "segment")


def _meta(path):
    meta = {}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line.startswith("#"):
                break
            m = re.match(r"#\s*RaceRender Data:\s*(.*)", line)
            if m:
                meta["source"] = m.group(1).strip()
            m = re.match(r"#\s*GPS:\s*(.*)", line)
            if m:
                meta["gps"] = m.group(1).strip()
            m = re.match(r"#\s*Lapboard Mode:\s*(\w+)", line)
            if m and m.group(1).strip().lower() in MODES:
                meta["mode"] = m.group(1).strip().lower()
            if re.match(r"#\s*(End|Start|Split) Point", line):
                meta["points"] = True
    return meta


def session_mode(header, definition=None, override=None):
    """The recording mode (docs/spec/modes.md): the upload's mode, else the CSV's
    `# Lapboard Mode:` line, else timed (the track definition's mode, or circuit when
    the header has TrackAddict timing points), else raw."""
    if override in MODES:
        return override
    if header.get("mode"):
        return header["mode"]
    if definition and definition.get("finish"):
        return "segment" if definition.get("mode") == "segment" else "circuit"
    return "circuit" if header.get("points") else "raw"


def fixes(tel):
    """The GPS fixes (time, speed m/s, altitude m), as Telemetry selects them."""
    t = tel.t
    g = tel.columns["GPS_Update"] == 1 if "GPS_Update" in tel.columns else np.ones(len(t), bool)
    g = g.copy()
    g[0] = True
    tg = t[g]
    keep = np.concatenate([[True], np.diff(tg) > 1e-6])
    speed = tel.columns.get("Speed (MPH)")
    to_ms = 0.44704
    if speed is None:
        speed, to_ms = tel.columns["Speed (KPH)"], 0.27778
    alt = tel.columns.get("Altitude (m)")
    if alt is None and "Altitude (ft)" in tel.columns:
        alt = tel.columns["Altitude (ft)"] * 0.3048
    if alt is None:
        alt = np.full(len(t), np.nan)
    return tg[keep], np.maximum(speed[g][keep], 0) * to_ms, alt[g][keep]


def trace_hz(tel):
    """Trace rate: 4 Hz for a phone's ~1 Hz GPS (PCHIP already oversamples it), 10 Hz
    when the fixes come faster than 2.5 Hz, so the corner view keeps their detail."""
    tg, _, _ = fixes(tel)
    if len(tg) < 3:
        return TRACE_HZ
    rate = 1.0 / float(np.median(np.diff(tg)))
    return TRACE_HZ_FAST if rate > 2.5 else TRACE_HZ


def analyze(csv_path, name=None, definition=None, track=None, mode=None):
    """definition: a Lapboard track definition; when given, laps and sectors are timed
    from its points instead of TrackAddict's columns. track: the track name to report.
    mode: the recording mode the upload declared (wins over the CSV header)."""
    if definition and definition.get("finish"):
        os.environ["RACERENDER_TRACKDEF"] = json.dumps(definition)
    else:
        os.environ.pop("RACERENDER_TRACKDEF", None)
    tel = Telemetry(csv_path)
    dur = float(tel.t[-1])
    speed_ms = 0.44704 if tel.unit == "MPH" else 0.27778

    # Trace at trace_hz(); distance integrates the smoothed speed.
    hz = trace_hz(tel)
    tt = np.arange(0.0, dur, 1.0 / hz)
    if len(tt) < 2:
        tt = np.array([0.0, dur])
    spd = np.maximum(tel.spd_f(tt), 0)
    dist = np.concatenate([[0.0], np.cumsum((spd[1:] + spd[:-1]) / 2 * np.diff(tt) * speed_ms)])
    gi = np.clip((tt / 0.05).astype(int), 0, len(tel.gt) - 1)
    trace = {
        "hz": hz,
        "t": [round(float(x), 2) for x in tt],
        "lat": [round(float(x), 6) for x in tel.lat_f(tt)],
        "lon": [round(float(x), 6) for x in tel.lon_f(tt)],
        "spd": [round(float(x), 1) for x in spd],
        "alt": [round(float(x), 1) for x in tel.alt_f(tt)],
        "glat": [round(float(x), 3) for x in tel.g_lat[gi]],
        "glong": [round(float(x), 3) for x in tel.g_long[gi]],
        "dist": [round(float(x), 1) for x in dist],
    }
    # Lean (the Lapboard app's fused attitude; written as 0.0 when unknown): for the
    # session page's lean colouring. Absent from TrackAddict's own logs.
    roll = tel.columns.get("Roll (deg)")
    if roll is not None and np.ptp(roll) > 0:
        trace["roll"] = [round(float(x), 1) for x in np.interp(tt, tel.t, roll)]

    header = _meta(csv_path)
    mode = session_mode(header, definition, mode)
    timed = mode in TIMED_MODES

    nums = sorted(tel.lap_starts) if timed else []
    laps = []
    for i, n in enumerate(nums):
        start = float(tel.lap_starts[n])
        end = float(tel.lap_starts[nums[i + 1]]) if i + 1 < len(nums) else None
        seg = tel.spd_f(np.linspace(start, end if end is not None else dur, 200))
        laps.append({
            "num": int(n),
            "start_t": round(start, 3),
            "end_t": round(end, 3) if end is not None else None,
            "time_s": round(float(tel.lap_times[n]), 3) if n in tel.lap_times else None,
            "vmax": round(float(np.max(seg)), 1) if len(seg) else None,
        })

    n_sec = len(tel.splits) + 1
    sectors = []
    marks = tel.sector_marks if timed else []
    for (ta, la, sa), (tb, lb, sb) in zip(marks, marks[1:]):
        if la < 1 or sa < 1 or sa > n_sec:
            continue  # out lap, or the idle stretch after a segment finish
        ok = (lb == la and sb == sa + 1) or (lb == la + 1 and sb == 1 and sa == n_sec)
        sectors.append({
            "lap": int(la), "sector": int(sa), "start_t": round(float(ta), 3), "end_t": round(float(tb), 3),
            "time_s": round(float(tb - ta), 3), "complete": bool(ok),
        })

    extra = []
    for col in tel.extra:
        v = tel.columns[col]
        v = v[np.isfinite(v)]
        if len(v):
            extra.append({"col": col, "min": float(np.min(v)), "max": float(np.max(v))})

    started = float(tel.utc[0]) if tel.utc is not None and math.isfinite(float(tel.utc[0])) and tel.utc[0] > 1e9 else None
    meta = {k: v for k, v in header.items() if k not in ("mode", "points")}
    meta["g_source"] = tel.g_source
    meta["timing"] = tel.timing_source
    result = {
        "track": track or title_from(name or csv_path),
        "started_at": int(started) if started else None,
        "duration_s": round(dur, 3),
        "distance_m": round(float(dist[-1]), 1),
        "vmax": round(float(tel.vmax), 1),
        "unit": "MPH" if tel.unit == "MPH" else "KM/H",
        "layout": {
            "key": tel.layout_key,
            "finish": list(tel.finish) if tel.finish else None,
            "splits": [list(tel.splits[k]) for k in sorted(tel.splits)],
        },
        "laps": laps,
        "sectors": sectors,
        "extra": extra,
        "trace": trace,
        "meta": meta,
        "mode": mode,
    }
    if mode == "drag":
        ft, fv, _ = fixes(tel)
        result["drag"] = {"runs": analyze_drag(list(zip(ft.tolist(), fv.tolist())))}
    elif mode == "trail":
        ft, fv, fa = fixes(tel)
        acc = [tel.columns.get(k) for k in ("Accel X", "Accel Y", "Accel Z")]
        accel = np.column_stack(acc) if all(a is not None for a in acc) else np.zeros((0, 3))
        result["trail"] = analyze_trail(tel.t, accel, ft, fv, fa)
    return result


if __name__ == "__main__":
    a = analyze(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
    a["trace"] = {k: (v[:5] if isinstance(v, list) else v) for k, v in a["trace"].items()}
    json.dump(a, sys.stdout, indent=1)
