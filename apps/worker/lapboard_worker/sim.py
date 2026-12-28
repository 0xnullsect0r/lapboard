"""Sim racing sessions (docs/spec/sim.md).

A sim session arrives as a `.lbsim` file (gzip JSON, schema v1) from the Lapboard Sim companion.
This module validates it, applies the curated georef (a registered track's world x/y/z become real
latitude/longitude/altitude), and turns it into the same analysis the web app stores for a
TrackAddict CSV, plus a `sim` block. It also writes the per-clip telemetry CSV the overlay renderer
reads, so sim clips get the same overlay as real drives.

Pure Python + numpy; the UTM maths matches apps/web/lib/utm.ts.
"""
import gzip
import io
import json
import math

import numpy as np

# ---------------------------------------------------------------- UTM (WGS84, Krüger series)
_A = 6378137.0
_F = 1 / 298.257223563
_K0 = 0.9996
_N = _F / (2 - _F)
_AA = _A / (1 + _N) * (1 + _N ** 2 / 4 + _N ** 4 / 64)
_ALPHA = (_N / 2 - 2 / 3 * _N ** 2 + 5 / 16 * _N ** 3, 13 / 48 * _N ** 2 - 3 / 5 * _N ** 3, 61 / 240 * _N ** 3)
_BETA = (_N / 2 - 2 / 3 * _N ** 2 + 37 / 96 * _N ** 3, 1 / 48 * _N ** 2 + 1 / 15 * _N ** 3, 17 / 480 * _N ** 3)
_DELTA = (2 * _N - 2 / 3 * _N ** 2 - 2 * _N ** 3, 7 / 3 * _N ** 2 - 8 / 5 * _N ** 3, 56 / 15 * _N ** 3)


def utm_to_latlon(zone, east, north, south=False):
    """Arrays (or scalars) of UTM easting/northing -> (lat, lon) degrees."""
    east = np.asarray(east, float)
    north = np.asarray(north, float)
    xi = (north - (1e7 if south else 0)) / (_K0 * _AA)
    eta = (east - 500000.0) / (_K0 * _AA)
    xi1, eta1 = xi.copy(), eta.copy()
    for j in range(1, 4):
        xi1 = xi1 - _BETA[j - 1] * np.sin(2 * j * xi) * np.cosh(2 * j * eta)
        eta1 = eta1 - _BETA[j - 1] * np.cos(2 * j * xi) * np.sinh(2 * j * eta)
    chi = np.arcsin(np.sin(xi1) / np.cosh(eta1))
    phi = chi.copy()
    for j in range(1, 4):
        phi = phi + _DELTA[j - 1] * np.sin(2 * j * chi)
    lon = math.radians(zone * 6 - 183) + np.arctan(np.sinh(eta1) / np.cos(xi1))
    return np.degrees(phi), np.degrees(lon)


def latlon_to_utm(zone, lat, lon):
    phi = np.radians(np.asarray(lat, float))
    lam = np.radians(np.asarray(lon, float)) - math.radians(zone * 6 - 183)
    e = math.sqrt(_F * (2 - _F))
    t = np.sinh(np.arctanh(np.sin(phi)) - e * np.arctanh(e * np.sin(phi)))
    xi1 = np.arctan(t / np.cos(lam))
    eta1 = np.arctanh(np.sin(lam) / np.sqrt(1 + t * t))
    xi, eta = xi1.copy(), eta1.copy()
    for j in range(1, 4):
        xi = xi + _ALPHA[j - 1] * np.sin(2 * j * xi1) * np.cosh(2 * j * eta1)
        eta = eta + _ALPHA[j - 1] * np.cos(2 * j * xi1) * np.sinh(2 * j * eta1)
    return 500000.0 + _K0 * _AA * eta, _K0 * _AA * xi


# ---------------------------------------------------------------- georef registry (mirror of lib/sim-georef.ts)
GEOREF = {
    "ac:willamina_loop:": {"type": "utm", "zone": 10, "e0": 463230.0, "n0": 4995500.0, "h0": 63.0},
}


def georef_for(sim, key, layout=""):
    return GEOREF.get(f"{sim}:{key}:{layout or ''}")


def world_to_geo(g, x, y, z):
    """AC world axes (x east, y up, z south) -> (lat, lon, alt m)."""
    lat, lon = utm_to_latlon(g["zone"], np.asarray(x) + g["e0"], g["n0"] - np.asarray(z), g.get("south", False))
    return lat, lon, np.asarray(y) + g["h0"]


# Unreferenced tracks: a flat stand-in at 0,0 so the SVG maps (which only need a local plane) work.
# Marked trace.geo = False; the website never puts these on a real map or compares them to real laps
# until the user links the track (then the link's transform gives real coordinates).
M_PER_DEG = 111320.0


def world_to_plane(x, z):
    return -np.asarray(z) / M_PER_DEG, np.asarray(x) / M_PER_DEG


# ---------------------------------------------------------------- channels (mirror of lib/sim-channels.ts)
WHEELS = ("FL", "FR", "RL", "RR")
CHANNELS = {
    "thr": ("Throttle (%)", 100), "brk": ("Brake (%)", 100), "clu": ("Clutch (%)", 100),
    "steer": ("Steering (deg)", 1), "gear": ("Gear", 1), "rpm": ("RPM", 1), "boost": ("Boost (bar)", 1),
    "fuel": ("Fuel (L)", 1), "glat": ("G Lat", 1), "glong": ("G Long", 1), "gvert": ("G Vert", 1),
    "heading": ("Heading (rad)", 1), "yaw": ("Yaw Rate (deg/s)", 1), "abs": ("ABS Active", 1), "tc": ("TC Active", 1), "drs": ("DRS", 1),
    "ers": ("ERS (%)", 100), "spline": ("Spline", 1), "pit": ("In Pit", 1), "offtrack": ("Tyres Out", 1),
    "damage": ("Damage", 1),
}
for _w in WHEELS:
    CHANNELS[f"tyreTemp{_w}"] = (f"Tyre Temp {_w} (C)", 1)
    CHANNELS[f"tyrePress{_w}"] = (f"Tyre Press {_w} (psi)", 1)
    CHANNELS[f"tyreWear{_w}"] = (f"Tyre Wear {_w} (%)", 1)
    CHANNELS[f"slip{_w}"] = (f"Slip {_w}", 1)
    CHANNELS[f"load{_w}"] = (f"Load {_w} (N)", 1)
    CHANNELS[f"brakeTemp{_w}"] = (f"Brake Temp {_w} (C)", 1)
    CHANNELS[f"susp{_w}"] = (f"Susp {_w} (mm)", 1000)

# Channels the website keeps in the stored trace (10 Hz) for the sim tabs.
TRACE_CHANNELS = ("thr", "brk", "clu", "steer", "gear", "rpm", "fuel", "abs", "tc", "boost", "ers") + tuple(
    f"{k}{w}" for k in ("tyreTemp", "tyrePress", "tyreWear", "brakeTemp") for w in WHEELS)

# ---------------------------------------------------------------- limits (docs/spec/sim.md, "Validation")
MAX_GZ = 256 * 1024 * 1024
MAX_DURATION = 6 * 3600
# Unpacked JSON cap. 6 h at 20 Hz with ~60 channels is ~26M numbers (~260 MB of JSON). Parsed, each
# number costs ~32 B, so these caps keep one hostile file from running the worker out of memory.
MAX_JSON = 384 * 1024 * 1024
MAX_SAMPLES = MAX_DURATION * 60  # 6 h at up to 60 Hz
# Numbers in one file (counted as separators before parsing, ~32 B each once parsed). A real 6 h session at
# 20 Hz with every AC channel is ~30M.
MAX_VALUES = 40_000_000
MAX_LAPS = 2000
MAX_CLIPS = 50
CENTERLINE_MIN = 10       # points; the companion sends <= 2000 (every ~5 m)
CENTERLINE_MAX = 2500
CENTERLINE_COORD = 1e6    # metres
SIMS = ("ac", "beamng")
TRACE_HZ = 10


class SimError(ValueError):
    pass


def _str(v, n=120):
    return str(v)[:n] if v is not None else ""


def _num(v, default=0.0):
    """A finite float from a hostile value, else `default` (strings, lists, NaN, inf all become default)."""
    if isinstance(v, (int, float)) and math.isfinite(v):
        return float(v)
    return default


def load(path):
    """Read and validate a .lbsim file. Returns the dict with numpy arrays for t/x/y/z/spd/ch."""
    with open(path, "rb") as f:
        raw = f.read(MAX_GZ + 1)
    if len(raw) > MAX_GZ:
        raise SimError("session file too large")
    if raw[:2] == b"\x1f\x8b":
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as g:
            raw = g.read(MAX_JSON + 1)  # bounded read: a gzip bomb stops at the cap
        if len(raw) > MAX_JSON:
            raise SimError("session file too large when unpacked")
    if raw.count(b",") > MAX_VALUES:
        raise SimError("session file has too many values")
    try:
        d = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as e:
        raise SimError(f"not a Lapboard sim file: {e}") from None
    return validate(d)


def _arr(d, k, n=None):
    v = d.get(k)
    if not isinstance(v, list):
        raise SimError(f"{k} missing")
    try:
        a = np.asarray(v, dtype=float)
    except (ValueError, TypeError):  # strings, ragged nested lists, objects: refuse cleanly, not a raw crash
        raise SimError(f"{k}: not numbers") from None
    if a.ndim != 1 or (n is not None and len(a) != n):
        raise SimError(f"{k}: wrong length")
    if not np.all(np.isfinite(a)):
        raise SimError(f"{k}: non-finite values")
    return a


def centerline(v):
    """The optional `centerline` (the sim's own track line, e.g. AC's ai/fast_lane.ai): {"x": [...], "z": [...]}
    world metres. Shared game content, so it is checked hard; anything off is dropped (None), never fatal."""
    if not isinstance(v, dict):
        return None
    xs, zs = v.get("x"), v.get("z")
    if not isinstance(xs, list) or not isinstance(zs, list) or len(xs) != len(zs) or not CENTERLINE_MIN <= len(xs) <= CENTERLINE_MAX:
        return None
    if not all(type(a) in (int, float) for a in xs + zs):  # no bools, strings, nested lists
        return None
    x = np.asarray(xs, dtype=float)
    z = np.asarray(zs, dtype=float)
    if not (np.all(np.isfinite(x)) and np.all(np.isfinite(z))) or np.max(np.abs(x)) > CENTERLINE_COORD or np.max(np.abs(z)) > CENTERLINE_COORD:
        return None
    if np.ptp(x) < 1 and np.ptp(z) < 1:
        return None  # a point, not a line
    return {"x": [round(float(a), 2) for a in x], "z": [round(float(a), 2) for a in z]}


def validate(d):
    if not isinstance(d, dict) or d.get("v") != 1:
        raise SimError("unsupported sim file version")
    sim = d.get("sim")
    if sim not in SIMS:
        raise SimError(f"unknown sim {sim!r}")
    tr = d.get("track") or {}
    if not isinstance(tr, dict) or not tr.get("key"):
        raise SimError("track.key missing")
    car = d.get("car") or {}
    if not isinstance(car, dict):  # a list/string here used to crash with AttributeError
        raise SimError("car must be an object")
    if isinstance(d.get("t"), list) and len(d["t"]) > MAX_SAMPLES:
        raise SimError("too many samples")
    t = _arr(d, "t")
    n = len(t)
    if n < 2:
        raise SimError("not enough samples")
    if np.any(np.diff(t) < 0):
        raise SimError("time goes backwards")
    if t[-1] - t[0] > MAX_DURATION:
        raise SimError("session longer than 6 hours")
    out = {
        "v": 1, "sim": sim, "simVersion": _str(d.get("simVersion"), 40), "appVersion": _str(d.get("appVersion"), 40),
        "companionVersion": _str(d.get("companionVersion"), 40), "id": _str(d.get("id"), 80),
        "track": {"key": _str(tr.get("key"), 120), "layout": _str(tr.get("layout"), 120), "name": _str(tr.get("name") or tr.get("key"), 120),
                  "lengthM": float(tr["lengthM"]) if isinstance(tr.get("lengthM"), (int, float)) and math.isfinite(tr["lengthM"]) else None,
                  "sectorCount": int(tr["sectorCount"]) if isinstance(tr.get("sectorCount"), int) and 0 < tr["sectorCount"] <= 64 else None},
        "car": {"key": _str(car.get("key") or "unknown", 120), "name": _str(car.get("name") or car.get("key") or "Unknown car", 120)},
        "startedAt": float(d["startedAt"]) if isinstance(d.get("startedAt"), (int, float)) and 1e9 < d["startedAt"] < 1e10 else None,
        "t": t - t[0], "t0": float(t[0]),
        "x": _arr(d, "x", n), "y": _arr(d, "y", n), "z": _arr(d, "z", n), "spd": np.maximum(_arr(d, "spd", n), 0),
        "ch": {},
    }
    ch = d.get("ch") or {}
    if not isinstance(ch, dict):
        raise SimError("ch must be an object")
    for k, v in ch.items():
        if k in CHANNELS and isinstance(v, list) and len(v) == n:
            try:
                a = np.asarray(v, dtype=float)
            except (ValueError, TypeError):  # non-numeric channel: drop it, like other bad channels
                continue
            if a.ndim == 1:
                out["ch"][k] = np.where(np.isfinite(a), a, 0.0)
    laps = d.get("laps") or []
    if not isinstance(laps, list) or len(laps) > MAX_LAPS:
        raise SimError("too many laps")
    t0 = out["t0"]
    clean = []
    for l in laps:
        try:
            st, en, ts = float(l["startT"]) - t0, float(l["endT"]) - t0, float(l["timeS"])
        except (KeyError, TypeError, ValueError):
            raise SimError("lap without startT/endT/timeS") from None
        if not all(math.isfinite(v) for v in (st, en, ts)) or en < st or ts <= 0 or ts > MAX_DURATION:
            raise SimError("bad lap times")
        raw_secs = l.get("sectors")
        # Only a list counts; a number or bool here used to crash ("'int' object is not iterable").
        secs = [float(s) for s in (raw_secs if isinstance(raw_secs, list) else []) if isinstance(s, (int, float)) and math.isfinite(s) and s > 0][:64]
        # num is cosmetic (laps are renumbered in time order); a string/inf/NaN/list used to crash int().
        clean.append({"num": int(_num(l.get("num"), len(clean) + 1)), "startT": st, "endT": en, "timeS": ts,
                      "valid": bool(l.get("valid", True)), "starred": bool(l.get("starred", False)), "sectors": secs})
    clean.sort(key=lambda l: l["startT"])
    out["laps"] = clean
    clips = d.get("clips") or []
    if not isinstance(clips, list) or len(clips) > MAX_CLIPS:
        raise SimError("too many clips")
    out["clips"] = []
    for c in clips:
        try:
            cl = {"lap": int(c["lap"]), "videoStart": float(c["videoStart"]), "startT": float(c["startT"]) - t0, "dur": float(c["dur"])}
        except (KeyError, TypeError, ValueError, OverflowError):  # OverflowError: int(inf)
            raise SimError("bad clip entry") from None
        # NaN/inf here would reach the analysis JSON (json.dumps writes NaN, which is not JSON) and the renderer.
        if not all(math.isfinite(x) for x in cl.values()) or cl["dur"] < 0:
            raise SimError("bad clip entry")
        out["clips"].append(cl)
    v = d.get("video") or {}
    out["centerline"] = centerline(d.get("centerline"))
    # _num: a string/list/NaN/inf here used to crash float()/int() or put NaN in the analysis JSON.
    out["video"] = {"fps": _num(v.get("fps")), "w": int(_num(v.get("w"))), "h": int(_num(v.get("h"))), "backend": _str(v.get("backend"), 40)} if isinstance(v, dict) else {}
    return out


def _geo(s):
    g = georef_for(s["sim"], s["track"]["key"], s["track"]["layout"])
    if g:
        lat, lon, alt = world_to_geo(g, s["x"], s["y"], s["z"])
        return lat, lon, alt, True
    lat, lon = world_to_plane(s["x"], s["z"])
    return lat, lon, s["y"].copy(), False


def _heading(x, z):
    """Compass heading (radians, 0 = north, clockwise) of travel; AC z points south."""
    dx = np.gradient(x)
    dn = -np.gradient(z)
    return np.unwrap(np.arctan2(dx, dn))


def _smooth(a, n):
    if n <= 1 or len(a) < n:
        return a
    k = np.ones(n) / n
    return np.convolve(np.pad(a, (n // 2, n - 1 - n // 2), mode="edge"), k, mode="valid")


def g_forces(s):
    """Lateral (+ = turning right) and longitudinal (+ = accelerating) g. From the sim's own
    accelerometer when it agrees with the driven path (its sign conventions vary by sim), else
    derived from the path."""
    t, v = s["t"], s["spd"]
    if len(t) < 5:
        z = np.zeros(len(t))
        return z, z
    dt = np.maximum(np.gradient(t), 1e-3)
    hd = _heading(_smooth(s["x"], 5), _smooth(s["z"], 5))
    lat_p = _smooth(v * np.gradient(hd) / dt / 9.81, 5)
    long_p = _smooth(np.gradient(v) / dt / 9.81, 5)
    out = []
    for key, ref in (("glat", lat_p), ("glong", long_p)):
        a = s["ch"].get(key)
        if a is not None and np.ptp(a) > 0.05 and np.std(ref) > 1e-3:
            c = np.corrcoef(a, ref)[0, 1]
            if np.isfinite(c) and abs(c) > 0.5:
                out.append(np.clip(a * np.sign(c), -6, 6))
                continue
        out.append(np.clip(ref, -5, 5))
    return out[0], out[1]


def analyze_sim(path):
    """The analysis the web app stores (lib/ingest.ts Analysis + `sim`)."""
    s = load(path)
    t = s["t"]
    dur = float(t[-1])
    lat, lon, alt_m, geo = _geo(s)
    glat, glong = g_forces(s)
    step = np.sqrt(np.diff(s["x"]) ** 2 + np.diff(s["y"]) ** 2 + np.diff(s["z"]) ** 2)
    # Teleports (back to pits, session restart) don't count as distance.
    step[step > np.maximum(np.diff(t), 0.05) * 120] = 0
    dist = np.concatenate([[0.0], np.cumsum(step)])

    tt = np.arange(0.0, dur, 1.0 / TRACE_HZ)
    if len(tt) < 2:
        tt = np.array([0.0, dur])
    ip = lambda a: np.interp(tt, t, a)
    kmh = s["spd"] * 3.6
    trace = {
        "hz": TRACE_HZ,
        "t": [round(float(x), 2) for x in tt],
        "lat": [round(float(x), 7) for x in ip(lat)],
        "lon": [round(float(x), 7) for x in ip(lon)],
        "spd": [round(float(x), 1) for x in ip(kmh)],
        "alt": [round(float(x), 1) for x in ip(alt_m * 3.28084)],
        "glat": [round(float(x), 3) for x in ip(glat)],
        "glong": [round(float(x), 3) for x in ip(glong)],
        "dist": [round(float(x), 1) for x in ip(dist)],
        "x": [round(float(x), 2) for x in ip(s["x"])],
        "y": [round(float(x), 2) for x in ip(s["y"])],
        "z": [round(float(x), 2) for x in ip(s["z"])],
        "geo": geo,
        "ch": {},
    }
    for k in TRACE_CHANNELS:
        a = s["ch"].get(k)
        if a is not None:
            places = 3 if k in ("thr", "brk", "clu") else 1
            vals = np.interp(tt, t, a) if k != "gear" else a[np.clip(np.searchsorted(t, tt), 0, len(t) - 1)]
            trace["ch"][k] = [round(float(x), places) for x in vals]

    laps, sectors = [], []
    sl = s["laps"]
    vmax_of = lambda a, b: round(float(np.max(kmh[(t >= a) & (t <= b)])) if np.any((t >= a) & (t <= b)) else 0.0, 1)
    if sl:
        laps.append({"num": 0, "start_t": 0.0, "end_t": round(sl[0]["startT"], 3), "time_s": None, "vmax": vmax_of(0, sl[0]["startT"]),
                     "valid": False, "starred": False})
    for i, l in enumerate(sl):
        num = i + 1
        laps.append({"num": num, "start_t": round(l["startT"], 3), "end_t": round(l["endT"], 3), "time_s": round(l["timeS"], 3),
                     "vmax": vmax_of(l["startT"], l["endT"]), "valid": l["valid"], "starred": l["starred"]})
        a = l["startT"]
        for j, sec in enumerate(l["sectors"]):
            sectors.append({"lap": num, "sector": j + 1, "start_t": round(a, 3), "end_t": round(a + sec, 3), "time_s": round(sec, 3), "complete": True})
            a += sec
    last_end = sl[-1]["endT"] if sl else 0.0
    if dur - last_end > 1.0:
        laps.append({"num": len(sl) + 1 if sl else 0, "start_t": round(last_end, 3), "end_t": None, "time_s": None,
                     "vmax": vmax_of(last_end, dur), "valid": False, "starred": False})

    valid = [l for l in laps if l["time_s"] is not None and l["valid"]]
    best = min(valid, key=lambda l: l["time_s"]) if valid else None
    tr = s["track"]
    sector_count = tr["sectorCount"] or (max((len(l["sectors"]) for l in sl), default=0) or None)
    return {
        "track": tr["name"] or tr["key"],
        "title": f"{tr['name'] or tr['key']} · {s['car']['name']}",
        "started_at": int(s["startedAt"]) if s["startedAt"] else None,
        "duration_s": round(dur, 3),
        "distance_m": round(float(dist[-1]), 1),
        "vmax": round(float(np.max(kmh)), 1),
        "unit": "KM/H",
        "layout": {"key": "sim", "finish": None, "splits": []},
        "laps": laps,
        "sectors": sectors,
        "extra": [],
        "trace": trace,
        "meta": {"timing": s["sim"], "g_source": "sim"},
        "mode": "circuit",
        "sim": {
            "sim": s["sim"], "simVersion": s["simVersion"], "appVersion": s["appVersion"], "companionVersion": s["companionVersion"],
            "uuid": s["id"],
            "track": {"key": tr["key"], "layout": tr["layout"], "name": tr["name"], "lengthM": tr["lengthM"], "sectorCount": sector_count},
            "car": s["car"], "geo": geo, "bestLap": best["num"] if best else None,
            "clips": s["clips"], "video": s["video"],
            "channels": sorted(s["ch"].keys()),
            **({"centerline": s["centerline"]} if s["centerline"] else {}),
        },
    }


# ---------------------------------------------------------------- overlay CSV for one clip

def clip_csv(s, clip, out_path, offset=0.0, hz=20.0, base=None):
    """Writes a TrackAddict-style CSV covering `clip` (Time 0 = the clip's first video frame), so
    overlay.Telemetry can draw it. `offset` (session.video_offset_s) shifts telemetry against video:
    positive = telemetry later. Lap boundary rows are written at their exact times, so the overlay's
    lap and sector timing matches the sim's. `base`: write Time on the joined video's clock instead
    (Time = base at the clip's first frame), so one CSV per clip renders that span of the video."""
    t = s["t"]
    lat, lon, alt_m, _ = _geo(s)
    hd = np.degrees(_heading(_smooth(s["x"], 5), _smooth(s["z"], 5))) % 360
    # + offset = telemetry later: a telemetry instant te lands at video time (te - startT) + offset.
    a = clip["startT"] - offset
    b = a + clip["dur"]
    grid = list(np.arange(a, b, 1.0 / hz))
    bounds = []
    for l in s["laps"]:
        for tb in (l["startT"], l["endT"]):
            if a < tb < b:
                bounds.append(tb)
        x = l["startT"]
        for sec in l["sectors"][:-1]:
            x += sec
            if a < x < b:
                bounds.append(x)
    ts = np.array(sorted(set([round(v, 4) for v in grid + bounds])))
    ip = lambda arr: np.interp(ts, t, arr)
    # Lap and sector at each row (a row exactly on a boundary already belongs to the new lap/sector).
    lapn = np.zeros(len(ts), int)
    secn = np.ones(len(ts), int)
    eps = 1e-4  # boundary rows are rounded to 0.1 ms
    for i, l in enumerate(s["laps"]):
        inlap = (ts >= l["startT"] - eps) & (ts < l["endT"] - eps)
        lapn[inlap] = i + 1
        x = l["startT"]
        k = 1
        for sec in l["sectors"]:
            secn[(ts >= x - eps) & (ts < x + sec - eps) & inlap] = k
            x += sec
            k += 1
    if s["laps"]:
        after = ts >= s["laps"][-1]["endT"] - eps
        lapn[after] = len(s["laps"]) + 1
    # The tail of the lap before the clip's lap counts as an out lap (0), so the overlay doesn't
    # time a one-second "lap" from the clip's padding.
    lapn[(lapn > 0) & (lapn < int(clip["lap"]))] = 0
    cols = ["Time", "UTC Time", "Lap", "Sector", "GPS_Update", "Latitude", "Longitude", "Altitude (ft)",
            "Speed (KPH)", "Heading", "Brake (calculated)"]
    data = [ts - a + (base or 0.0), (s["startedAt"] or 0) + ts, lapn, secn, np.ones(len(ts)), ip(lat), ip(lon), ip(alt_m) * 3.28084,
            ip(s["spd"]) * 3.6, np.interp(ts, t, np.unwrap(np.radians(hd))) % (2 * math.pi) * 180 / math.pi,
            (ip(s["ch"]["brk"]) > 0.1).astype(float) if "brk" in s["ch"] else np.zeros(len(ts))]
    for k, (col, scale) in CHANNELS.items():
        if k in s["ch"] and k not in ("glat", "glong", "heading"):
            arr = s["ch"][k]
            vals = arr[np.clip(np.searchsorted(t, ts, side="right") - 1, 0, len(t) - 1)] if k == "gear" else np.interp(ts, t, arr)
            cols.append(col)
            data.append(vals * scale)
    with open(out_path, "w") as f:
        f.write("# RaceRender Data: Lapboard Sim\n# Lapboard Mode: circuit\n")
        f.write(",".join(cols) + "\n")
        m = np.column_stack(data)
        for row in m:
            f.write(",".join(f"{v:.7f}" if j in (5, 6) else f"{v:.4f}" for j, v in enumerate(row)) + "\n")
    return out_path
