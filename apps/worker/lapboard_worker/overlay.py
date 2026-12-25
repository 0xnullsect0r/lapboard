#!/usr/bin/env python3
"""Render a telemetry overlay onto a TrackAddict session video.

    overlay.py SESSION.mp4 [SESSION.csv] [-o OUT.mp4] [--start S --end E] [--preview T]

The CSV defaults to the .csv next to the video with the same base name (TrackAddict
writes them in pairs, time 0 = first video frame). Draws with pycairo, pipes BGRA
frames into ffmpeg, which composites them over the source video.
"""
import argparse
import csv
import json
import math
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from multiprocessing import Pool

import cairo
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

FONT = "Fira Sans Condensed"

# palette
WHITE = (1, 1, 1)
DIM = (0.62, 0.66, 0.72)
FAINT = (0.36, 0.40, 0.46)
ACCENT = (0.13, 0.83, 0.93)      # cyan
AMBER = (0.98, 0.75, 0.14)
RED = (0.97, 0.26, 0.30)
GREEN = (0.20, 0.88, 0.48)
PURPLE = (0.72, 0.42, 1.00)
YELLOW = (1.00, 0.86, 0.22)
PANEL = (0.04, 0.05, 0.07, 0.62)


# ---------------------------------------------------------------- extra channels
# Columns every TrackAddict phone-only log has. Anything else (OBD-II, external GPS,
# CAN, sensors) is an "extra channel": it is drawn only if channels.json says how.
KNOWN_COLUMNS = {
    "Time", "UTC Time", "Lap", "Sector", "Predicted Lap Time", "Predicted vs Best Lap",
    "GPS_Update", "GPS_Delay", "Latitude", "Longitude", "Altitude (m)", "Altitude (ft)",
    "Speed (MPH)", "Speed (KPH)", "Heading", "Accuracy (m)", "Accel X", "Accel Y", "Accel Z",
    "Brake (calculated)", "Barometric Pressure (PSI)", "Pressure Altitude (ft)",
}
CHANNELS_FILE = os.environ.get("RACERENDER_CHANNELS", os.path.expanduser("~/.claude/skills/racerender/channels.json"))

# widget -> tile height (1080p units). Options per widget (all optional):
#   label, unit, decimals, min, max, warn (value at/above which it turns red),
#   low_warn (at/below), redline (rpm), window (graph seconds)
WIDGETS = {
    "number": 74,   # big numeric readout, e.g. coolant temp, boost, oil pressure, AFR
    "bar": 74,      # horizontal fill bar min..max, e.g. throttle %, brake pressure
    "rpm": 92,      # segmented tach bar with shift lights at redline + numeric rpm
    "gear": 92,     # large gear digit
    "graph": 96,    # sparkline of the last `window` seconds with current value
    "hide": 0,
}


# ---------------------------------------------------------------- sector history
# Personal-best tracking across sessions. Sectors are only comparable when the timing
# lines are the same, so history is keyed by track + start/finish + split points.
HISTORY_FILE = os.environ.get("RACERENDER_HISTORY", os.path.expanduser("~/TrackAddict/.sector-history.json"))
SECTOR_MARGIN = float(os.environ.get("RACERENDER_SECTOR_MARGIN", "0.03"))  # green = within this of the usual (median) time


def load_history(path=None):
    path = path or os.environ.get("RACERENDER_HISTORY", HISTORY_FILE)
    try:
        return json.load(open(path))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def sector_times(tel):
    """Complete sectors as (lap, sector, seconds, end_time). A sector whose next split
    was missed (e.g. a detour) is skipped: its time would cover two sectors."""
    n_sec = len(tel.splits) + 1
    out = []
    for (ta, la, sa), (tb, lb, sb) in zip(tel.sector_marks, tel.sector_marks[1:]):
        if la < 1:
            continue
        ok = (lb == la and sb == sa + 1) or (lb == la + 1 and sb == 1 and sa == n_sec)
        if ok:
            out.append((int(la), int(sa), float(tb - ta), float(tb)))
    return out


def load_channels(path=None):
    path = path or os.environ.get("RACERENDER_CHANNELS", CHANNELS_FILE)
    try:
        return json.load(open(path)).get("channels", {})
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def guess_widget(name):
    """Suggested default for an unconfigured column (the skill asks the user)."""
    n = name.lower()
    if "rpm" in n or "engine speed" in n:
        return {"widget": "rpm", "label": "RPM", "max": 8000, "redline": 6500}
    if "gear" in n:
        return {"widget": "gear", "label": "GEAR"}
    if "throttle" in n or "pedal" in n or "accelerator" in n:
        return {"widget": "bar", "label": "THROTTLE", "unit": "%", "min": 0, "max": 100}
    if "brake" in n and ("pressure" in n or "%" in n):
        return {"widget": "bar", "label": "BRAKE", "min": 0, "max": 100}
    if "coolant" in n or "oil temp" in n or "intake" in n or "temp" in n:
        return {"widget": "number", "label": name.split("(")[0].strip().upper(), "decimals": 0}
    if "boost" in n or "manifold" in n or "map" in n:
        return {"widget": "graph", "label": "BOOST", "decimals": 1, "window": 20}
    if "afr" in n or "lambda" in n or "air/fuel" in n:
        return {"widget": "number", "label": "AFR", "decimals": 1}
    if "satellite" in n or "hdop" in n or "fix" in n:
        return {"widget": "hide"}
    return {"widget": "number", "label": name.split("(")[0].strip().upper()[:14], "decimals": 1}


def unit_of(name):
    m = re.search(r"\(([^)]*)\)", name)
    return m.group(1) if m else ""


# ---------------------------------------------------------------- data

class Telemetry:
    def __init__(self, path):
        raw = open(path, encoding="utf-8", errors="replace").read().splitlines()
        lines = [l for l in raw if not l.startswith("#")]
        self.finish = None
        self.splits = {}
        for l in raw:
            m = re.match(r"#\s*Split Point (\d+):\s*([-\d.]+),\s*([-\d.]+)", l)
            if m:
                self.splits[int(m.group(1))] = (float(m.group(2)), float(m.group(3)))
            m = re.match(r"#\s*End Point:\s*([-\d.]+),\s*([-\d.]+)", l)
            if m:
                self.finish = (float(m.group(1)), float(m.group(2)))
        rows = list(csv.reader(lines))
        head = rows[0]
        idx = {k: i for i, k in enumerate(head)}
        data = np.array([[float(x) for x in r] for r in rows[1:] if len(r) == len(head)])
        col = lambda name: data[:, idx[name]] if name in idx else None

        self.t = col("Time")
        self.utc = col("UTC Time")
        self.lap = col("Lap").astype(int)
        self.sector = col("Sector").astype(int)
        self.brake = col("Brake (calculated)")
        self.columns = {k: data[:, i] for k, i in idx.items()}
        self.extra = [k for k in head if k not in KNOWN_COLUMNS and np.ptp(data[:, idx[k]]) > 0]
        speed_name = "Speed (MPH)" if "Speed (MPH)" in idx else "Speed (KPH)"
        self.unit = "MPH" if "MPH" in speed_name else "KM/H"

        # GPS fixes only (the rows in between repeat the last fix)
        g = col("GPS_Update") == 1
        g[0] = True
        tg = self.t[g]
        keep = np.concatenate([[True], np.diff(tg) > 1e-6])
        tg = tg[keep]
        sel = lambda c: c[g][keep]
        # Pchip extrapolates (wildly) outside the fixes; timing only looks inside them.
        self.gps_span = (float(tg[0]), float(tg[-1]))
        self.lat_f = PchipInterpolator(tg, sel(col("Latitude")))
        self.lon_f = PchipInterpolator(tg, sel(col("Longitude")))
        self.spd_f = PchipInterpolator(tg, np.maximum(sel(col(speed_name)), 0))
        alt = col("Altitude (ft)")
        self.alt_f = PchipInterpolator(tg, gaussian_filter1d(sel(alt), 2))
        self.alt_unit = "FT"
        hd = np.unwrap(np.radians(sel(col("Heading"))))
        self.hd_f = PchipInterpolator(tg, hd)

        # G forces: derive from GPS (orientation-proof), then use the phone's
        # accelerometer for detail when it agrees with GPS.
        tt = np.arange(0, self.t[-1], 0.05)
        v = self.spd_f(tt) * (0.44704 if self.unit == "MPH" else 0.27778)   # m/s
        long_gps = gaussian_filter1d(np.gradient(v, tt), 8) / 9.81
        yaw = gaussian_filter1d(np.gradient(self.hd_f(tt), tt), 8)
        lat_gps = v * yaw / 9.81
        self.gt = tt
        self.g_long, self.g_lat = long_gps, lat_gps
        acc = {k: col(k) for k in ("Accel X", "Accel Y", "Accel Z")}
        if all(a is not None for a in acc.values()):
            best = {}
            for k, a in acc.items():
                ai = np.interp(tt, self.t, a - np.median(a))
                ai = gaussian_filter1d(ai, 3)
                for target, ref in (("long", long_gps), ("lat", lat_gps)):
                    c = np.corrcoef(ai, ref)[0, 1]
                    if not np.isnan(c) and abs(c) > best.get(target, (0, None, 0))[0]:
                        best[target] = (abs(c), ai * np.sign(c), k)
            if best.get("long", (0,))[0] > 0.5 and best.get("lat", (0,))[0] > 0.5 \
                    and best["long"][2] != best["lat"][2]:
                self.g_long, self.g_lat = best["long"][1], best["lat"][1]
                self.g_source = f"accel {best['long'][2]}/{best['lat'][2]}"
            else:
                self.g_source = "gps"
        else:
            self.g_source = "gps"

        # laps: TrackAddict counts 0 = out lap, 1.. = timed laps
        self.lap_starts = {}
        for i in range(len(self.t)):
            self.lap_starts.setdefault(self.lap[i], self.t[i])
        nums = sorted(self.lap_starts)

        def refine(tb, point):
            # the Lap/Sector columns only change on a 1 Hz GPS fix; find the moment of
            # closest approach to the timing line's point around that change
            plat, plon = point
            kx = math.cos(math.radians(plat))
            ts = np.arange(max(0, tb - 2.0), min(self.t[-1], tb + 1.0), 0.002)
            dist = np.hypot((self.lon_f(ts) - plon) * kx, self.lat_f(ts) - plat)
            return float(ts[int(np.argmin(dist))])

        if self.finish:
            for n in nums[1:]:
                self.lap_starts[n] = refine(self.lap_starts[n], self.finish)
        self.lap_times = {}
        for a, b in zip(nums, nums[1:]):
            if a >= 1:
                self.lap_times[a] = self.lap_starts[b] - self.lap_starts[a]
        self.sector_marks = []          # (time, lap, sector)
        prev = None
        for i in range(len(self.t)):
            key = (self.lap[i], self.sector[i])
            if key != prev:
                tm = self.t[i]
                if prev is not None and key[0] != prev[0] and key[0] in self.lap_starts:
                    tm = self.lap_starts[key[0]]
                elif prev is not None and key[1] - 1 in self.splits:
                    tm = refine(tm, self.splits[key[1] - 1])
                self.sector_marks.append((tm, *key))
                prev = key

        r5 = lambda p: f"{p[0]:.5f},{p[1]:.5f}"
        self.layout_key = "|".join([r5(self.finish) if self.finish else "-"] +
                                   [r5(self.splits[k]) for k in sorted(self.splits)])

        # track shape for the map: the timed lap if there is one, else everything
        if 1 in self.lap_times:
            t0, t1 = self.lap_starts[1], self.lap_starts[1] + self.lap_times[1]
        else:
            t0, t1 = 0, self.t[-1]
        self.map_t0, self.map_t1 = t0, t1
        self.vmax = float(np.max(self.spd_f(tt)))
        self.timing_source = "trackaddict"

        # Lapboard track definition: time laps from its own points instead of
        # TrackAddict's Lap/Sector columns.
        defn = os.environ.get("RACERENDER_TRACKDEF")
        if defn:
            try:
                d = json.load(open(defn)) if os.path.exists(defn) else json.loads(defn)
            except (OSError, json.JSONDecodeError):
                d = None
            if d and d.get("finish"):
                apply_definition(self, d)

    def value(self, name, t):
        return float(np.interp(t, self.t, self.columns[name]))

    def series(self, name, t0, t1, n=120):
        ts = np.linspace(t0, t1, n)
        return np.interp(ts, self.t, self.columns[name])

    def at(self, t):
        i = max(0, min(len(self.t) - 1, np.searchsorted(self.t, t) - 1))
        gi = max(0, min(len(self.gt) - 1, int(t / 0.05)))
        return dict(
            speed=float(self.spd_f(t)), lat=float(self.lat_f(t)), lon=float(self.lon_f(t)),
            alt=float(self.alt_f(t)), heading=math.degrees(float(self.hd_f(t))) % 360,
            glong=float(self.g_long[gi]), glat=float(self.g_lat[gi]), gi=gi,
            brake=bool(self.brake[i] > 0.5), lap=int(self.lap[i]), sector=int(self.sector[i]),
            utc=float(self.utc[i]) + (t - float(self.t[i])),
        )


# ---------------------------------------------------------------- Lapboard timing points

HEADING_TOLERANCE = 45.0   # degrees either side of a point's heading
MIN_GAP = 8.0              # seconds: one pass of a point can't trigger twice


def point_passes(tel, p, step=0.05):
    """Times the car passes timing point p ({lat, lon, radius, heading?}): the moment
    of closest approach during each visit inside its radius, refined to 2 ms."""
    lo, hi = getattr(tel, "gps_span", (0.0, float(tel.t[-1])))
    tt = np.arange(lo, hi, step)
    if len(tt) < 3:
        return []
    lat0 = math.radians(p["lat"])
    kx = math.cos(lat0)
    dist = np.hypot((tel.lon_f(tt) - p["lon"]) * kx, tel.lat_f(tt) - p["lat"]) * 111320.0
    inside = dist <= float(p.get("radius") or 20)
    out = []
    i = 0
    n = len(tt)
    while i < n:
        if not inside[i]:
            i += 1
            continue
        j = i
        while j < n and inside[j]:
            j += 1
        k = i + int(np.argmin(dist[i:j]))
        # refine around the coarse minimum
        fine = np.arange(max(lo, tt[k] - step), min(hi, tt[k] + step), 0.002)
        fd = np.hypot((tel.lon_f(fine) - p["lon"]) * kx, tel.lat_f(fine) - p["lat"])
        tc = float(fine[int(np.argmin(fd))]) if len(fine) else float(tt[k])
        ok = True
        h = p.get("heading")
        if h is not None and h != "":
            hd = math.degrees(float(tel.hd_f(tc))) % 360
            diff = abs((hd - float(h) + 180) % 360 - 180)
            ok = diff <= HEADING_TOLERANCE
        # ignore crawling through a point at a standstill (pit, parking)
        to_ms = 0.44704 if tel.unit == "MPH" else 0.27778
        if ok and float(tel.spd_f(tc)) * to_ms < 3:   # 3 m/s, same rule as the app's :core
            ok = False
        if ok and (not out or tc - out[-1] >= MIN_GAP):
            out.append(tc)
        i = j
    return out


def apply_definition(tel, d):
    """Re-time a Telemetry from a Lapboard track definition:
    {mode: circuit|segment, finish: {lat, lon, radius, heading}, start: {...} (segment),
     splits: [{lat, lon, radius, heading}, ...]}"""
    mode = d.get("mode", "circuit")
    splits = d.get("splits") or []
    fin = d["finish"]
    events = [(t, "F", 0) for t in point_passes(tel, fin)]
    if mode == "segment" and d.get("start"):
        events += [(t, "S", 0) for t in point_passes(tel, d["start"])]
    for i, sp in enumerate(splits):
        events += [(t, "X", i + 1) for t in point_passes(tel, sp)]
    events.sort()

    marks = [(0.0, 0, 0)]
    lap_starts = {0: 0.0}
    lap_times = {}
    lap, sector, running = 0, 0, False
    for t, kind, i in events:
        if mode == "segment":
            if kind == "S" and not running:
                lap += 1
                sector, running = 1, True
                lap_starts[lap] = t
                marks.append((t, lap, 1))
            elif kind == "X" and running and i + 1 > sector:
                sector = i + 1
                marks.append((t, lap, sector))
            elif kind == "F" and running:
                lap_times[lap] = t - lap_starts[lap]
                running = False
                # closes the run's last sector; the idle stretch after it isn't a lap
                marks.append((t, lap, len(splits) + 2))
        else:
            if kind == "F":
                if lap >= 1:
                    lap_times[lap] = t - lap_starts[lap]
                lap += 1
                sector = 1
                lap_starts[lap] = t
                marks.append((t, lap, 1))
            elif kind == "X" and lap >= 1 and i + 1 > sector:
                sector = i + 1
                marks.append((t, lap, sector))

    tel.sector_marks = marks
    tel.lap_starts = lap_starts
    tel.lap_times = lap_times
    tel.finish = (fin["lat"], fin["lon"])
    tel.splits = {i + 1: (sp["lat"], sp["lon"]) for i, sp in enumerate(splits)}
    # per-row lap/sector for the overlay's live panel
    mt = np.array([m[0] for m in marks])
    idx = np.clip(np.searchsorted(mt, tel.t, side="right") - 1, 0, len(marks) - 1)
    tel.lap = np.array([marks[k][1] for k in idx], dtype=int)
    tel.sector = np.array([marks[k][2] for k in idx], dtype=int)
    tel.layout_key = "def:" + definition_key(d)
    tel.timing_source = "lapboard"
    first = min(lap_times) if lap_times else None
    if first is not None:
        tel.map_t0, tel.map_t1 = lap_starts[first], lap_starts[first] + lap_times[first]
    else:
        tel.map_t0, tel.map_t1 = 0, float(tel.t[-1])


def definition_key(d):
    """Stable id for a set of timing points (sector times are only comparable within one)."""
    r5 = lambda p: f"{p['lat']:.5f},{p['lon']:.5f}" if p else "-"
    parts = [d.get("mode", "circuit"), r5(d.get("start")) if d.get("mode") == "segment" else "", r5(d["finish"])]
    parts += [r5(sp) for sp in d.get("splits") or []]
    return "|".join(parts)


# ---------------------------------------------------------------- drawing helpers

def rrect(cr, x, y, w, h, r):
    cr.new_sub_path()
    cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cr.close_path()


def panel(cr, x, y, w, h, r=18):
    rrect(cr, x, y, w, h, r)
    g = cairo.LinearGradient(0, y, 0, y + h)
    g.add_color_stop_rgba(0, 0.07, 0.08, 0.11, 0.70)
    g.add_color_stop_rgba(1, 0.02, 0.03, 0.04, 0.70)
    cr.set_source(g)
    cr.fill_preserve()
    cr.set_source_rgba(1, 1, 1, 0.10)
    cr.set_line_width(1.2)
    cr.stroke()


WEIGHTS = {"light": " Light", "regular": "", "semibold": " SemiBold", "bold": " Bold", "heavy": " ExtraBold"}


def set_font(cr, weight, family=FONT):
    cr.select_font_face(family + WEIGHTS[weight], cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)


def text(cr, s, x, y, size, color=WHITE, weight="regular", align="left", alpha=1.0,
         spacing=0.0, family=FONT):
    set_font(cr, weight, family)
    cr.set_font_size(size)
    if spacing:
        widths = [cr.text_extents(c).x_advance + spacing for c in s]
        total = sum(widths) - spacing
    else:
        total = cr.text_extents(s).x_advance
    if align == "center":
        x -= total / 2
    elif align == "right":
        x -= total
    cr.set_source_rgba(*color, alpha)
    if spacing:
        for c, wd in zip(s, widths):
            cr.move_to(x, y)
            cr.show_text(c)
            x += wd
    else:
        cr.move_to(x, y)
        cr.show_text(s)
    return total


def mono_digits(cr, s, x, y, size, color=WHITE, weight="heavy", align="left", alpha=1.0):
    """Draw numbers with fixed-width digit cells so they don't jitter."""
    set_font(cr, weight)
    cr.set_font_size(size)
    dw = max(cr.text_extents(d).x_advance for d in "0123456789")
    cells = [(c, dw if c.isdigit() else cr.text_extents(c).x_advance) for c in s]
    total = sum(w for _, w in cells)
    if align == "center":
        x -= total / 2
    elif align == "right":
        x -= total
    cr.set_source_rgba(*color, alpha)
    for c, w in cells:
        ext = cr.text_extents(c)
        cr.move_to(x + (w - ext.x_advance) / 2, y)
        cr.show_text(c)
        x += w
    return total


def lerp_color(stops, f):
    f = max(0.0, min(1.0, f))
    for (a, ca), (b, cb) in zip(stops, stops[1:]):
        if f <= b:
            k = (f - a) / (b - a) if b > a else 0
            return tuple(ca[i] + (cb[i] - ca[i]) * k for i in range(3))
    return stops[-1][1]


SPEED_STOPS = [(0.0, ACCENT), (0.6, ACCENT), (0.8, AMBER), (1.0, RED)]


def fmt_lap(sec, places=3):
    if sec is None:
        return "--:--.---"
    m, s = divmod(max(sec, 0), 60)
    return f"{int(m):02d}:{s:0{3 + places}.{places}f}"


# ---------------------------------------------------------------- overlay

class Overlay:
    def __init__(self, tel, W, H, title, fps):
        self.tel, self.W, self.H, self.fps = tel, W, H, fps
        self.s = H / 1080.0
        self.title = title
        top = max(20, int(math.ceil(tel.vmax / 20.0)) * 20)
        self.gauge_max = top
        gmax = max(abs(tel.g_lat).max(), abs(tel.g_long).max())
        self.g_ring = 1.0 if gmax <= 1.0 else 1.5
        hist = load_history().get(f"{title}|{tel.layout_key}", {}).get("sectors", {})
        self.sector_hist = {int(k): [e["t"] for e in v] for k, v in hist.items()}
        self.own_sectors = sector_times(tel)
        self.valid_sector = {(la, sa) for la, sa, _, _ in self.own_sectors}
        self.tiles = []
        cfg = load_channels()
        y = 160
        # Sim sessions (docs/spec/sim.md): an inputs panel and a 4-corner tyre panel of their own.
        cols = tel.columns
        self.sim_inputs = "Throttle (%)" in cols and "Brake (%)" in cols
        self.sim_tyres = all(f"Tyre Temp {w} (C)" in cols for w in ("FL", "FR", "RL", "RR"))
        tile_limit = 470 if self.sim_tyres else 672
        for name in tel.extra:
            c = cfg.get(name)
            if not c or c.get("widget", "hide") == "hide":
                continue
            h = WIDGETS.get(c["widget"], 0)
            if y + h > tile_limit:
                print(f"no room for channel {name!r}; skipped", file=sys.stderr)
                continue
            vals = tel.columns[name]
            c = dict(c)
            c.setdefault("label", name.split("(")[0].strip().upper()[:14])
            c.setdefault("unit", unit_of(name))
            c.setdefault("decimals", 0)
            c.setdefault("min", float(np.min(vals)))
            c.setdefault("max", float(np.max(vals)))
            self.tiles.append((name, c, (40, y, 300, h - 10)))
            y += h
        self._build_static()

    # layout (in 1080p units)
    SPEEDO = (40, 690, 360, 360)        # x, y, w, h
    LAPBOX = (610, 905, 700, 145)
    GBOX = (1520, 690, 360, 360)
    MAP = (1520, 30, 360, 330)
    ELEV = (1520, 372, 360, 104)
    HEAD = (40, 30, 520, 110)
    INPUTS = (1520, 488, 360, 190)
    TYRES = (40, 482, 300, 196)

    def _ctx(self, surf):
        cr = cairo.Context(surf)
        cr.scale(self.s, self.s)
        fo = cairo.FontOptions()
        fo.set_antialias(cairo.ANTIALIAS_GRAY)
        fo.set_hint_style(cairo.HINT_STYLE_NONE)
        cr.set_font_options(fo)
        return cr

    def _build_static(self):
        tel = self.tel
        self.static = cairo.ImageSurface(cairo.FORMAT_ARGB32, self.W, self.H)
        cr = self._ctx(self.static)

        if self.sim_inputs:
            x, y, w, h = self.INPUTS
            panel(cr, x, y, w, h, 16)
            text(cr, "INPUTS", x + 18, y + 26, 13, DIM, "semibold", spacing=2.5)
        if self.sim_tyres:
            x, y, w, h = self.TYRES
            panel(cr, x, y, w, h, 16)
            text(cr, "TYRES", x + 18, y + 26, 13, DIM, "semibold", spacing=2.5)
        for name, c, (tx, ty, tw, th) in self.tiles:
            panel(cr, tx, ty, tw, th, 16)
            text(cr, c["label"], tx + 18, ty + 26, 13, DIM, "semibold", spacing=2.5)

        # header
        x, y, w, h = self.HEAD
        panel(cr, x, y, w, h)
        cr.set_source_rgba(*ACCENT, 1)
        rrect(cr, x + 18, y + 22, 5, h - 44, 2.5)
        cr.fill()
        text(cr, self.title.upper(), x + 38, y + 56, 38, WHITE, "heavy", spacing=1.5)

        # speedometer dial
        x, y, w, h = self.SPEEDO
        panel(cr, x, y, w, h, 26)
        cx, cy, r = x + w / 2, y + h / 2 + 8, 140
        a0, a1 = math.radians(135), math.radians(405)
        cr.set_line_width(16)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.set_source_rgba(1, 1, 1, 0.08)
        cr.new_path()
        cr.arc(cx, cy, r, a0, a1)
        cr.stroke()
        top = self.gauge_max
        step = 10 if top <= 160 else 20
        for v in range(0, top + 1, step):
            a = a0 + (a1 - a0) * v / top
            major = v % (step * 2) == 0
            r1, r2 = r - 22, r - (36 if major else 29)
            cr.set_line_width(3 if major else 1.6)
            cr.set_line_cap(cairo.LINE_CAP_ROUND)
            col = lerp_color(SPEED_STOPS, v / top)
            cr.set_source_rgba(*col, 0.9 if major else 0.45)
            cr.move_to(cx + r1 * math.cos(a), cy + r1 * math.sin(a))
            cr.line_to(cx + r2 * math.cos(a), cy + r2 * math.sin(a))
            cr.stroke()
            if major:
                rl = r - 54
                text(cr, str(v), cx + rl * math.cos(a), cy + rl * math.sin(a) + 6, 17, DIM,
                     "semibold", "center")
        text(cr, tel.unit, cx, cy + 58, 20, DIM, "semibold", "center", spacing=3)

        # G meter rings
        x, y, w, h = self.GBOX
        panel(cr, x, y, w, h, 26)
        cx, cy, R = x + w / 2, y + h / 2 - 6, 128
        self.g_center = (cx, cy, R)
        cr.set_line_width(1.4)
        for k in (0.25, 0.5, 0.75, 1.0):
            cr.set_source_rgba(1, 1, 1, 0.16 if k in (0.5, 1.0) else 0.07)
            cr.arc(cx, cy, R * k, 0, 2 * math.pi)
            cr.stroke()
        cr.set_source_rgba(1, 1, 1, 0.10)
        cr.move_to(cx - R, cy); cr.line_to(cx + R, cy)
        cr.move_to(cx, cy - R); cr.line_to(cx, cy + R)
        cr.stroke()
        for k in (0.5, 1.0):
            text(cr, f"{self.g_ring * k:.1f}", cx + 5, cy - R * k + 15, 13, FAINT, "semibold")
        text(cr, "BRAKE", cx, cy - R - 10, 12, FAINT, "semibold", "center", spacing=2)
        text(cr, "ACCEL", cx, cy + R + 20, 12, FAINT, "semibold", "center", spacing=2)

        # lap box
        x, y, w, h = self.LAPBOX
        panel(cr, x, y, w, h, 22)

        # map
        x, y, w, h = self.MAP
        panel(cr, x, y, w, h, 22)
        text(cr, "TRACK", x + 22, y + 34, 15, DIM, "semibold", spacing=3)
        tt = np.linspace(tel.map_t0, tel.map_t1, 1500)
        lat, lon = tel.lat_f(tt), tel.lon_f(tt)
        k = math.cos(math.radians(float(np.mean(lat))))
        px, py = lon * k, -lat
        pad, top_pad = 26, 50
        bw, bh = w - 2 * pad, h - pad - top_pad
        sc = min(bw / np.ptp(px), bh / np.ptp(py))
        ox = x + pad + (bw - np.ptp(px) * sc) / 2 - px.min() * sc
        oy = y + top_pad + (bh - np.ptp(py) * sc) / 2 - py.min() * sc
        self.map_tf = (k, sc, ox, oy)
        self.map_pts = np.column_stack([px * sc + ox, py * sc + oy])
        self.map_tt = tt
        cr.set_line_join(cairo.LINE_JOIN_ROUND)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        for lw, a in ((9, 0.10), (4, 0.35)):
            cr.set_line_width(lw)
            cr.set_source_rgba(1, 1, 1, a)
            cr.move_to(*self.map_pts[0])
            for p in self.map_pts[1:]:
                cr.line_to(*p)
            cr.stroke()
        # start/finish flag
        sx, sy = self.map_pts[0]
        d = self.map_pts[min(8, len(self.map_pts) - 1)] - self.map_pts[0]
        n = np.array([-d[1], d[0]]) / (np.hypot(*d) + 1e-9)
        for i in range(-3, 3):
            for j in range(2):
                c = (i + j) % 2
                cx0 = sx + n[0] * (i * 3.5) + (d[0] / (np.hypot(*d) + 1e-9)) * (j * 3.5)
                cy0 = sy + n[1] * (i * 3.5) + (d[1] / (np.hypot(*d) + 1e-9)) * (j * 3.5)
                cr.set_source_rgba(*(WHITE if c else (0, 0, 0)), 0.95)
                cr.rectangle(cx0 - 1.75, cy0 - 1.75, 3.5, 3.5)
                cr.fill()

        # elevation profile
        x, y, w, h = self.ELEV
        panel(cr, x, y, w, h, 18)
        tt = np.linspace(0, tel.t[-1], 600)
        alt = tel.alt_f(tt)
        self.elev_rng = (float(alt.min()), float(alt.max()))
        lo, hi = self.elev_rng
        gx, gy, gw, gh = x + 18, y + 40, w - 36, h - 52
        self.elev_box = (gx, gy, gw, gh)
        pts = [(gx + gw * i / (len(tt) - 1), gy + gh - gh * (a - lo) / max(hi - lo, 1)) for i, a in enumerate(alt)]
        cr.move_to(gx, gy + gh)
        for p in pts:
            cr.line_to(*p)
        cr.line_to(gx + gw, gy + gh)
        cr.close_path()
        grad = cairo.LinearGradient(0, gy, 0, gy + gh)
        grad.add_color_stop_rgba(0, *ACCENT, 0.30)
        grad.add_color_stop_rgba(1, *ACCENT, 0.02)
        cr.set_source(grad)
        cr.fill()
        cr.set_line_width(1.6)
        cr.set_source_rgba(*ACCENT, 0.55)
        cr.move_to(*pts[0])
        for p in pts[1:]:
            cr.line_to(*p)
        cr.stroke()
        text(cr, "ELEVATION", x + 18, y + 28, 13, DIM, "semibold", spacing=3)

    # ---------------------------------------------------------------- per frame

    def frame(self, t):
        tel = self.tel
        d = tel.at(t)
        self._t = t
        surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, self.W, self.H)
        cr = self._ctx(surf)
        cr.save()
        cr.identity_matrix()
        cr.set_source_surface(self.static, 0, 0)
        cr.paint()
        cr.restore()

        cr.new_path()
        self._header(cr, d)
        cr.new_path()
        self._speedo(cr, d)
        cr.new_path()
        self._gmeter(cr, d, t)
        cr.new_path()
        self._lap(cr, d, t)
        cr.new_path()
        self._map(cr, t)
        cr.new_path()
        self._elev(cr, d, t)
        for tile in self.tiles:
            cr.new_path()
            self._tile(cr, t, *tile)
        if self.sim_inputs:
            cr.new_path()
            self._inputs(cr, t)
        if self.sim_tyres:
            cr.new_path()
            self._tyres(cr, t)
        surf.flush()
        return bytes(surf.get_data())

    def _tile(self, cr, t, name, c, box):
        tx, ty, tw, th = box
        v = self.tel.value(name, t)
        lo, hi = c["min"], c["max"]
        hot = ("warn" in c and v >= c["warn"]) or ("low_warn" in c and v <= c["low_warn"])
        col = RED if hot else WHITE
        w = c["widget"]
        fmt = f"{{:.{int(c['decimals'])}f}}"
        if w == "number":
            mono_digits(cr, fmt.format(v), tx + tw - 18 - (8 + len(c["unit"]) * 9 if c["unit"] else 0),
                        ty + th - 14, 38, col, "heavy", "right")
            if c["unit"]:
                text(cr, c["unit"], tx + tw - 18, ty + th - 16, 15, DIM, "semibold", "right")
        elif w == "bar":
            f = max(0.0, min(1.0, (v - lo) / ((hi - lo) or 1)))
            bx, by, bw = tx + 18, ty + th - 22, tw - 36
            cr.set_source_rgba(1, 1, 1, 0.08)
            rrect(cr, bx, by, bw, 10, 5)
            cr.fill()
            if f > 0.005:
                g = cairo.LinearGradient(bx, 0, bx + bw, 0)
                g.add_color_stop_rgba(0, *ACCENT, 0.9)
                g.add_color_stop_rgba(1, *(RED if hot else GREEN), 1)
                cr.set_source(g)
                rrect(cr, bx, by, max(10, bw * f), 10, 5)
                cr.fill()
            mono_digits(cr, fmt.format(v) + (c["unit"] if c["unit"] == "%" else ""), tx + tw - 18,
                        ty + 28, 20, col, "semibold", "right")
        elif w == "rpm":
            red = c.get("redline", hi * 0.85)
            n = 24
            bx, by, bw = tx + 18, ty + th - 26, tw - 36
            seg = bw / n
            for i in range(n):
                sv = hi * (i + 1) / n
                on = v >= sv - hi / n / 2
                base = lerp_color([(0, GREEN), (0.7, AMBER), (1, RED)], sv / hi)
                if v >= red and int(t * 8) % 2 == 0:
                    base = (0.35, 0.55, 1.0)    # shift flash
                cr.set_source_rgba(*base, 0.95 if on else 0.10)
                rrect(cr, bx + i * seg + 1, by, seg - 3, 14, 2)
                cr.fill()
            mono_digits(cr, f"{v:,.0f}", tx + tw - 18, ty + 30, 24, RED if v >= red else WHITE,
                        "heavy", "right")
        elif w == "gear":
            g = int(round(v))
            mono_digits(cr, "N" if g == 0 else ("R" if g < 0 else str(g)), tx + tw / 2,
                        ty + th - 12, 62, AMBER, "heavy", "center")
        elif w == "graph":
            win = float(c.get("window", 20))
            ser = self.tel.series(name, max(0, t - win), t)
            gx, gy, gw, gh = tx + 18, ty + 36, tw - 36, th - 46
            pts = [(gx + gw * i / (len(ser) - 1), gy + gh - gh * (sv - lo) / ((hi - lo) or 1))
                   for i, sv in enumerate(ser)]
            cr.set_line_width(2)
            cr.set_line_join(cairo.LINE_JOIN_ROUND)
            cr.set_source_rgba(*(RED if hot else ACCENT), 0.95)
            cr.move_to(*pts[0])
            for p in pts[1:]:
                cr.line_to(*p)
            cr.stroke()
            mono_digits(cr, fmt.format(v) + (" " + c["unit"] if c["unit"] else ""), tx + tw - 18,
                        ty + 26, 18, col, "semibold", "right")

    def _col(self, name, t, default=0.0):
        return self.tel.value(name, t) if name in self.tel.columns else default

    def _inputs(self, cr, t):
        """Throttle, brake and clutch bars, the steering angle as a wheel, ABS/TC lights (sim only)."""
        x, y, w, h = self.INPUTS
        bars = [("THR", self._col("Throttle (%)", t), GREEN), ("BRK", self._col("Brake (%)", t), RED)]
        if "Clutch (%)" in self.tel.columns and np.ptp(self.tel.columns["Clutch (%)"]) > 0:
            bars.append(("CLU", self._col("Clutch (%)", t), ACCENT))
        bx, by, bh, bw = x + 24, y + 44, h - 78, 26
        for i, (lab, v, col) in enumerate(bars):
            cx = bx + i * 44
            cr.set_source_rgba(1, 1, 1, 0.08)
            rrect(cr, cx, by, bw, bh, 6)
            cr.fill()
            f = max(0.0, min(1.0, v / 100.0))
            if f > 0.01:
                cr.set_source_rgba(*col, 0.95)
                rrect(cr, cx, by + bh * (1 - f), bw, bh * f, 6)
                cr.fill()
            text(cr, lab, cx + bw / 2, y + h - 14, 12, DIM, "semibold", "center", spacing=1)
        # steering wheel
        st = self._col("Steering (deg)", t)
        cx, cy, r = x + w - 96, y + 98, 56
        cr.set_line_width(9)
        cr.set_source_rgba(1, 1, 1, 0.85)
        cr.arc(cx, cy, r, 0, 2 * math.pi)
        cr.stroke()
        a = math.radians(st)
        cr.set_line_width(6)
        for ang in (a - math.pi / 2, a + math.pi / 2, a + math.pi):  # clockwise from straight up
            cr.move_to(cx, cy)
            cr.line_to(cx + r * 0.92 * math.sin(ang), cy - r * 0.92 * math.cos(ang))
        cr.stroke()
        cr.set_source_rgba(*AMBER, 1)
        cr.arc(cx + r * math.sin(a), cy - r * math.cos(a), 7, 0, 2 * math.pi)
        cr.fill()
        mono_digits(cr, f"{st:+.0f}°", cx, y + h - 12, 18, WHITE, "semibold", "center")
        # aids
        for i, (lab, col) in enumerate((("ABS", "ABS Active"), ("TC", "TC Active"))):
            on = self._col(col, t) > 0.01
            lx = x + 162
            ly = y + 52 + i * 34
            cr.set_source_rgba(*(AMBER if on else (1, 1, 1)), 0.95 if on else 0.10)
            rrect(cr, lx, ly, 46, 24, 5)
            cr.fill()
            text(cr, lab, lx + 23, ly + 17, 13, (0, 0, 0) if on else DIM, "heavy", "center")

    def _tyres(self, cr, t):
        """Four corners: core temperature (colour, number) and pressure (sim only)."""
        x, y, w, h = self.TYRES
        for i, wh in enumerate(("FL", "FR", "RL", "RR")):
            tmp = self._col(f"Tyre Temp {wh} (C)", t)
            pr = self._col(f"Tyre Press {wh} (psi)", t, None) if f"Tyre Press {wh} (psi)" in self.tel.columns else None
            col = lerp_color([(0, (0.30, 0.55, 1.0)), (0.45, GREEN), (0.75, AMBER), (1, RED)], max(0.0, min(1.0, (tmp - 40) / 80)))
            cx = x + 22 + (i % 2) * 140
            cy = y + 40 + (i // 2) * 76
            cr.set_source_rgba(*col, 0.9)
            rrect(cr, cx, cy, 30, 62, 8)
            cr.fill()
            mono_digits(cr, f"{tmp:.0f}°", cx + 42, cy + 28, 24, WHITE, "heavy")
            if pr is not None:
                text(cr, f"{pr:.1f} psi", cx + 42, cy + 52, 14, DIM, "semibold")

    def _header(self, cr, d):
        x, y, w, h = self.HEAD
        lt = datetime.fromtimestamp(d["utc"])
        sub = lt.strftime("%a %b %-d, %Y").upper()
        text(cr, sub, x + 38, y + 88, 17, DIM, "semibold", spacing=1.5)
        mono_digits(cr, lt.strftime("%-I:%M:%S %p"), x + w - 22, y + 56, 30, WHITE, "semibold", "right")
        hd = d["heading"]
        dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        text(cr, f"{dirs[int((hd + 22.5) // 45) % 8]} {hd:03.0f}°", x + w - 22, y + 88, 17, DIM,
             "semibold", "right", spacing=1)

    def _speedo(self, cr, d):
        x, y, w, h = self.SPEEDO
        cx, cy, r = x + w / 2, y + h / 2 + 8, 140
        a0, a1 = math.radians(135), math.radians(405)
        f = min(d["speed"] / self.gauge_max, 1.0)
        if f > 0.002:
            # segmented gradient arc
            n = max(2, int(80 * f))
            cr.set_line_width(16)
            cr.set_line_cap(cairo.LINE_CAP_BUTT)
            for i in range(n):
                fa, fb = f * i / n, f * (i + 1) / n
                cr.set_source_rgba(*lerp_color(SPEED_STOPS, fb), 1)
                cr.new_path()
                cr.arc(cx, cy, r, a0 + (a1 - a0) * fa, a0 + (a1 - a0) * fb + 0.004)
                cr.stroke()
            # glowing tip
            a = a0 + (a1 - a0) * f
            col = lerp_color(SPEED_STOPS, f)
            tx, ty = cx + r * math.cos(a), cy + r * math.sin(a)
            g = cairo.RadialGradient(tx, ty, 0, tx, ty, 26)
            g.add_color_stop_rgba(0, *col, 0.65)
            g.add_color_stop_rgba(1, *col, 0)
            cr.set_source(g)
            cr.arc(tx, ty, 26, 0, 2 * math.pi)
            cr.fill()
            cr.set_source_rgba(1, 1, 1, 1)
            cr.arc(tx, ty, 5.5, 0, 2 * math.pi)
            cr.fill()
        mono_digits(cr, f"{d['speed']:.0f}", cx, cy + 30, 96, WHITE, "heavy", "center")
        # peak so far
        peak = float(np.max(self.tel.spd_f(np.linspace(0, max(self._t, 0.01), 200))))
        text(cr, "PEAK", cx - 4, cy + 112, 13, FAINT, "semibold", "right", spacing=2)
        mono_digits(cr, f"{peak:.0f}", cx + 4, cy + 113, 17, DIM, "semibold", "left")

    def _gmeter(self, cr, d, t):
        tel = self.tel
        cx, cy, R = self.g_center
        scale = R / self.g_ring
        gi = d["gi"]
        # trail: last 2.5 s
        n = int(2.5 / 0.05)
        i0 = max(0, gi - n)
        lat = tel.g_lat[i0:gi + 1]
        lon = tel.g_long[i0:gi + 1]
        clamp = lambda v: max(-self.g_ring * 1.05, min(self.g_ring * 1.05, v))
        pts = [(cx + clamp(a) * scale, cy - clamp(b) * scale * -1) for a, b in zip(lat, lon)]
        # screen y: braking (negative long G) goes up
        pts = [(cx + clamp(a) * scale, cy + clamp(b) * scale) for a, b in zip(lat, lon)]
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        for i in range(1, len(pts)):
            al = i / len(pts)
            cr.set_line_width(1 + 4 * al)
            cr.set_source_rgba(*ACCENT, 0.55 * al)
            cr.move_to(*pts[i - 1])
            cr.line_to(*pts[i])
            cr.stroke()
        gx, gy = pts[-1]
        braking = d["glong"] < -0.08
        col = RED if braking else (GREEN if d["glong"] > 0.08 else ACCENT)
        g = cairo.RadialGradient(gx, gy, 0, gx, gy, 30)
        g.add_color_stop_rgba(0, *col, 0.7)
        g.add_color_stop_rgba(1, *col, 0)
        cr.set_source(g)
        cr.arc(gx, gy, 30, 0, 2 * math.pi)
        cr.fill()
        cr.set_source_rgba(1, 1, 1, 1)
        cr.arc(gx, gy, 7, 0, 2 * math.pi)
        cr.fill()
        cr.set_source_rgba(*col, 1)
        cr.arc(gx, gy, 4.5, 0, 2 * math.pi)
        cr.fill()
        # readouts
        x, y, w, h = self.GBOX
        total = math.hypot(d["glat"], d["glong"])
        mono_digits(cr, f"{total:.2f}", x + 22, y + 44, 30, WHITE, "heavy")
        text(cr, "G", x + 22 + 62, y + 44, 18, DIM, "semibold")
        text(cr, "LAT", x + w - 22, y + 30, 11, FAINT, "semibold", "right", spacing=2)
        mono_digits(cr, f"{abs(d['glat']):.2f}", x + w - 22, y + 50, 19, DIM, "semibold", "right")

    def _lap(self, cr, d, t):
        tel = self.tel
        x, y, w, h = self.LAPBOX
        lap = d["lap"]
        timed = sorted(tel.lap_times)
        last_timed = timed[-1] if timed else None
        cx = x + w / 2
        if lap == 0:
            label, val, col = "OUT LAP", t - tel.lap_starts[0], DIM
        elif lap in tel.lap_times or (lap >= 1 and lap not in tel.lap_times and lap - 1 not in tel.lap_times):
            label, val, col = f"LAP {lap}", t - tel.lap_starts[lap], WHITE
        else:   # in-lap after the last timed lap: freeze the final time
            label, val, col = "FINAL", tel.lap_times[lap - 1], AMBER
        # lap label + timer
        text(cr, label, x + 30, y + 46, 22, ACCENT if lap >= 1 else DIM, "heavy", spacing=2.5)
        mono_digits(cr, fmt_lap(val), x + 30, y + 118, 72, col, "heavy")
        # right column: sectors / lap stats
        rx = x + w - 30
        final = label == "FINAL"
        show_lap = lap - 1 if final else lap
        rows = []                       # (label, value, color)
        if show_lap >= 1:
            seq = [m for m in tel.sector_marks if m[1] == show_lap]
            nxt = [m for m in tel.sector_marks if m[1] == show_lap + 1][:1]
            seq = [m for m in seq + nxt if m[0] <= t]
            for (ta, la, sa), (tb, _, _) in zip(seq, seq[1:]):
                dur = tb - ta
                rows.append((f"S{sa}", fmt_lap(dur), self._sector_color(int(la), int(sa), dur, ta)))
        completed = {k: v for k, v in tel.lap_times.items() if tel.lap_starts[k] + v <= t}
        best = min(completed.values()) if completed else None
        keep = 2
        if not final and lap >= 2 and (lap - 1) in completed:
            keep = 1
            last = completed[lap - 1]
            rows = rows[-keep:] + [("LAST", fmt_lap(last), GREEN if last <= best else DIM)]
        else:
            rows = rows[-keep:]
        rows.append(("BEST", fmt_lap(best), WHITE))
        for i, (k, v, colr) in enumerate(rows):
            yy = y + 42 + i * 34
            text(cr, k, rx - 150, yy, 15, FAINT, "semibold", spacing=2)
            mono_digits(cr, v, rx, yy, 24, colr, "semibold", "right")
        # long-G bar along the bottom edge: brake left (red), accel right (green)
        bx, by, bw = x + 30, y + h - 14, w - 60
        cr.set_source_rgba(1, 1, 1, 0.08)
        rrect(cr, bx, by, bw, 5, 2.5)
        cr.fill()
        gl = max(-1, min(1, d["glong"] / (self.g_ring * 0.8)))
        mid = bx + bw / 2
        cr.set_source_rgba(*(RED if gl < 0 else GREEN), 0.95)
        if abs(gl) > 0.01:
            x0, x1 = sorted((mid, mid + gl * bw / 2))
            rrect(cr, x0, by, x1 - x0, 5, 2.5)
            cr.fill()
        if d["speed"] > 3 and (d["brake"] or d["glong"] < -0.25):
            # brake pill
            px, py = x + w / 2 + 20, y + 22
            rrect(cr, px, py, 92, 30, 15)
            cr.set_source_rgba(*RED, 0.92)
            cr.fill()
            text(cr, "BRAKE", px + 46, py + 21, 16, WHITE, "heavy", "center", spacing=2)
        # lap complete banner
        for k, lt in tel.lap_times.items():
            tend = tel.lap_starts[k] + lt
            if 0 <= t - tend < 6:
                fade = min(1, (t - tend) * 3, (6 - (t - tend)) * 2)
                bw2, bh2 = 520, 92
                bx2, by2 = self.W / self.s / 2 - bw2 / 2, 160
                rrect(cr, bx2, by2, bw2, bh2, 20)
                cr.set_source_rgba(0.04, 0.05, 0.07, 0.78 * fade)
                cr.fill_preserve()
                cr.set_source_rgba(*AMBER, 0.9 * fade)
                cr.set_line_width(2)
                cr.stroke()
                text(cr, f"LAP {k} COMPLETE", self.W / self.s / 2, by2 + 32, 17, AMBER, "heavy",
                     "center", alpha=fade, spacing=3)
                mono_digits(cr, fmt_lap(lt), self.W / self.s / 2, by2 + 78, 44, WHITE, "heavy",
                            "center", alpha=fade)

    def _sector_color(self, lap, sec, dur, t_start):
        """purple = personal best, green = within SECTOR_MARGIN of usual, yellow = slower."""
        if (lap, sec) not in self.valid_sector:
            return DIM                  # covered a missed split; not comparable
        refs = list(self.sector_hist.get(sec, []))
        refs += [d for la, sa, d, te in self.own_sectors if sa == sec and te <= t_start]
        if not refs:
            return DIM                  # first time on this layout
        if dur < min(refs):
            return PURPLE
        return GREEN if dur <= float(np.median(refs)) * (1 + SECTOR_MARGIN) else YELLOW

    def _map(self, cr, t):
        tel = self.tel
        tt = self.map_tt
        pts = self.map_pts
        k, sc, ox, oy = self.map_tf
        # highlight the path driven so far in the lap that is in progress
        cur = None
        for n, ts in sorted(tel.lap_starts.items()):
            if n >= 1 and ts <= t and (n in tel.lap_times or n - 1 not in tel.lap_times):
                if n in tel.lap_times and t > ts + tel.lap_times[n]:
                    continue
                cur = (ts, tel.lap_times.get(n))
        if cur and t - cur[0] > 0.5:
            ts_ = np.arange(cur[0], t, 0.5)
            xs = tel.lon_f(ts_) * k * sc + ox
            ys = -tel.lat_f(ts_) * sc + oy
            cr.set_line_join(cairo.LINE_JOIN_ROUND)
            cr.set_line_cap(cairo.LINE_CAP_ROUND)
            cr.set_line_width(4)
            cr.set_source_rgba(*ACCENT, 0.95)
            cr.move_to(xs[0], ys[0])
            for a, b in zip(xs[1:], ys[1:]):
                cr.line_to(a, b)
            cr.stroke()
        px = float(tel.lon_f(t)) * k * sc + ox
        py = -float(tel.lat_f(t)) * sc + oy
        x, y, w, h = self.MAP
        px = min(max(px, x + 8), x + w - 8)
        py = min(max(py, y + 8), y + h - 8)
        g = cairo.RadialGradient(px, py, 0, px, py, 22)
        g.add_color_stop_rgba(0, *AMBER, 0.75)
        g.add_color_stop_rgba(1, *AMBER, 0)
        cr.set_source(g)
        cr.arc(px, py, 22, 0, 2 * math.pi)
        cr.fill()
        cr.set_source_rgba(1, 1, 1, 1)
        cr.arc(px, py, 6.5, 0, 2 * math.pi)
        cr.fill()
        cr.set_source_rgba(*AMBER, 1)
        cr.arc(px, py, 4, 0, 2 * math.pi)
        cr.fill()
        # progress %
        if cur:
            ref = cur[1] or (tel.map_t1 - tel.map_t0)
            pct = min(100, 100 * (t - cur[0]) / ref)
            mono_digits(cr, f"{pct:.0f}%", x + w - 22, y + 34, 17, DIM, "semibold", "right")

    def _elev(self, cr, d, t):
        x, y, w, h = self.ELEV
        gx, gy, gw, gh = self.elev_box
        lo, hi = self.elev_rng
        fx = gx + gw * t / self.tel.t[-1]
        fy = gy + gh - gh * (d["alt"] - lo) / max(hi - lo, 1)
        cr.set_source_rgba(1, 1, 1, 0.25)
        cr.set_line_width(1)
        cr.move_to(fx, gy - 4)
        cr.line_to(fx, gy + gh)
        cr.stroke()
        cr.set_source_rgba(1, 1, 1, 1)
        cr.arc(fx, fy, 4.5, 0, 2 * math.pi)
        cr.fill()
        mono_digits(cr, f"{d['alt']:.0f}", x + w - 46, y + 28, 19, WHITE, "semibold", "right")
        text(cr, "FT", x + w - 20, y + 28, 13, DIM, "semibold", "right", spacing=1)


# ---------------------------------------------------------------- driver

_ov = None
_counter = None
FILTER_THREADS = max(2, (os.cpu_count() or 4) // 3)

# libx264 settings per quality (CPU servers); NVENC is used when asked for and present.
X264 = {
    "fast": ["-preset", "veryfast", "-crf", "23"],
    "balanced": ["-preset", "faster", "-crf", "21"],
    "high": ["-preset", "medium", "-crf", "19"],
}


def _init(video_w, video_h, csv_path, title, fps, counter=None):
    global _ov, _counter
    try:
        os.nice(5)
    except OSError:
        pass
    _counter = counter
    _ov = Overlay(Telemetry(csv_path), video_w, video_h, title, fps)


def _render(t):
    _ov._t = t
    return _ov.frame(t)


def _encoder_args(encoder, quality):
    if encoder == "h264_nvenc":
        cq = {"fast": "23", "balanced": "21", "high": "19"}.get(quality, "19")
        return ["-c:v", "h264_nvenc", "-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", cq, "-b:v", "0"]
    return ["-c:v", "libx264", *X264.get(quality, X264["balanced"]), "-pix_fmt", "yuv420p"]


def _segment(args):
    t_a, t_b, path, video, csv_path, title, W, H, fps, encoder, quality, base = args
    _init(W, H, csv_path, title, fps, _shared_counter)
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
           "-ss", f"{t_a:.4f}", "-t", f"{t_b - t_a:.4f}", "-i", video,
           "-f", "rawvideo", "-pix_fmt", "bgra", "-s", f"{W}x{H}", "-r", f"{fps:.6f}", "-i", "-",
           "-filter_complex_threads", "2",
           "-filter_complex", f"{base}[1:v]format=yuva420p[o];[b][o]overlay=0:0:alpha=premultiplied:format=yuv420:eof_action=repeat[v]",
           "-map", "[v]", "-an", "-fps_mode", "passthrough", *_encoder_args(encoder, quality), path]
    ff = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    n = 0
    try:
        for t in np.arange(t_a, t_b + 1.0 / fps, 1.0 / fps):
            ff.stdin.write(_render(float(t)))
            n += 1
            if _counter is not None and n % 30 == 0:
                with _counter.get_lock():
                    _counter.value += 30
        ff.stdin.close()
    except BrokenPipeError:
        pass
    if ff.wait():
        raise RuntimeError(f"ffmpeg failed on segment {t_a:.1f}-{t_b:.1f}")
    return path


_shared_counter = None


def _pool_init(counter):
    global _shared_counter
    _shared_counter = counter


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height,avg_frame_rate:format=duration", "-of", "default=nw=1",
                          path], capture_output=True, text=True, check=True).stdout
    info = dict(l.split("=", 1) for l in out.strip().splitlines())
    num, den = info["avg_frame_rate"].split("/")
    return int(info["width"]), int(info["height"]), float(num) / float(den), float(info["duration"])


def title_from(path):
    base = os.path.splitext(os.path.basename(path))[0]
    m = re.match(r"Log-\d{8}-\d{6}\s*(.*?)\s*-\s*[\d.]+$", base)
    return (m.group(1) if m and m.group(1) else base) or "Session"


def has_nvenc():
    try:
        r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=s=256x256:d=0.1",
                            "-c:v", "h264_nvenc", "-f", "null", "-"], capture_output=True, timeout=30)
        return r.returncode == 0
    except Exception:
        return False


def output_geometry(W, H, fps, max_fps=None, max_height=None):
    """The render's frame size and rate under the caps (sim renders: admin max height/fps, auto-throttle).
    Returns (W, H, fps, base filter for the source video ending in [b])."""
    chain = []
    if max_fps and fps > max_fps + 0.5:
        fps = float(max_fps)
        chain.append(f"fps={fps:g}")
    if max_height and H > max_height:
        W, H = int(round(W * max_height / H / 2)) * 2, int(max_height)
        chain.append(f"scale={W}:{H}:flags=bicubic")
    base = f"[0:v]{','.join(chain)}[b];" if chain else "[0:v]null[b];"
    return W, H, fps, base


def render(video, csv_path, out, title=None, start=0.0, end=None, jobs=None, encoder="libx264",
           quality="balanced", progress=None, max_fps=None, max_height=None):
    """Render the overlay onto `video`, writing `out`. progress(fraction) is called about once a second.
    max_fps / max_height cap the output (the source is resampled/scaled first, the overlay drawn at that size)."""
    import multiprocessing as mp
    W, H, fps, dur = probe(video)
    W, H, fps, base = output_geometry(W, H, fps, max_fps, max_height)
    title = title or title_from(video)
    end = min(end or dur, dur)
    jobs = jobs or max(1, (os.cpu_count() or 4) // 2)
    # One segment per job. Each job draws its own frames straight into its own
    # ffmpeg (no frame copies between processes); the segments are then joined
    # without re-encoding and the original audio is added back.
    jobs = max(1, min(jobs, int((end - start) // 20) or 1))
    if encoder == "h264_nvenc":
        # GeForce cards open a limited number of NVENC sessions at once (8 on recent ones, fewer
        # on older drivers); one per segment, so cap the segments.
        jobs = min(jobs, int(os.environ.get("NVENC_MAX_SESSIONS", "4")))
    edges = np.linspace(start, end, jobs + 1)
    out = os.path.abspath(out)
    tmpdir = out + ".parts"
    os.makedirs(tmpdir, exist_ok=True)
    segs = [(float(edges[i]), float(edges[i + 1]), os.path.join(tmpdir, f"{i:03d}.mp4"),
             video, csv_path, title, W, H, fps, encoder, quality, base) for i in range(jobs)]
    total = max(1, int((end - start) * fps))
    counter = mp.Value("l", 0)
    t0 = time.time()
    with mp.get_context("fork").Pool(jobs, initializer=_pool_init, initargs=(counter,)) as pool:
        res = pool.map_async(_segment, segs)
        while not res.ready():
            res.wait(1.0)
            if progress:
                progress(min(0.98, counter.value / total))
        res.get()
    lst = os.path.join(tmpdir, "list.txt")
    with open(lst, "w") as f:
        for sg in segs:
            f.write("file '" + sg[2].replace("'", "'\\''") + "'\n")
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                        "-f", "concat", "-safe", "0", "-i", lst,
                        "-ss", str(start), "-t", str(end - start), "-i", video,
                        "-map", "0:v", "-map", "1:a?", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
                        "-movflags", "+faststart", "-f", "mp4", out])
    if r.returncode:
        raise RuntimeError("final mux failed")
    for sg in segs:
        os.remove(sg[2])
    os.remove(lst)
    os.rmdir(tmpdir)
    if progress:
        progress(1.0)
    print(f"rendered in {time.time() - t0:.0f}s", file=sys.stderr)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("csv", nargs="?")
    ap.add_argument("-o", "--out")
    ap.add_argument("--start", type=float, default=0)
    ap.add_argument("--end", type=float)
    ap.add_argument("--preview", type=float, nargs="*", help="write PNG frames at these times and exit")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 4) // 2))
    ap.add_argument("--encoder", default="auto", help="auto, h264_nvenc or libx264")
    ap.add_argument("--quality", default="high", choices=list(X264))
    ap.add_argument("--title")
    a = ap.parse_args()

    csv_path = a.csv or os.path.splitext(a.video)[0] + ".csv"
    title = a.title or title_from(a.video)

    if a.preview is not None:
        W, H, fps, _ = probe(a.video)
        _init(W, H, csv_path, title, fps)
        tel = _ov.tel
        print(f"g source: {tel.g_source}; laps: {tel.lap_times}; vmax {tel.vmax:.1f}")
        for t in a.preview:
            _ov._t = t
            surf = cairo.ImageSurface.create_for_data(bytearray(_ov.frame(t)), cairo.FORMAT_ARGB32, W, H)
            p = f"{os.path.splitext(a.out or a.video)[0]}-preview-{t:.0f}.png"
            surf.write_to_png(p)
            print(p)
        return

    encoder = a.encoder
    if encoder == "auto":
        encoder = "h264_nvenc" if has_nvenc() else "libx264"
    out = a.out or os.path.splitext(a.video)[0] + " - overlay.mp4"
    print(render(a.video, csv_path, out, title, a.start, a.end, a.jobs, encoder, a.quality))


if __name__ == "__main__":
    main()
