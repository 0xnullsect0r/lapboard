"""Drag runs from a GPS fix stream (docs/spec/modes.md, "Drag").

Pure function of the fixes, identical in rules to :core's Core.analyzeDrag
(GPS rule only: the accelerometer launch refinement is live-only).

    analyze_drag([(t_s, speed_mps), ...]) -> [ {run, t0S, splits, speedSplits, vmaxMps, distanceM}, ... ]
"""
import math

STAGE_SPEED = 0.5      # m/s: below this the car is stopped
STAGE_TIME = 1.0       # s stopped before a launch counts
MIN_ACCEL = 0.5        # m/s², floor for the launch extrapolation
MAX_RUN = 60.0         # s after t0
AFTER_QUARTER = 5.0    # s after the quarter mile

SPLITS = [
    ("60ft", 18.288),
    ("330ft", 100.584),
    ("eighth", 201.168),
    ("1000ft", 304.8),
    ("quarter", 402.336),
]
SPEED_SPLITS = [
    ("0-30mph", 13.4112),
    ("0-60mph", 26.8224),
    ("0-100kmh", 27.7778),
    ("0-100mph", 44.704),
]
V60, V130 = 26.8224, 58.1152


def _fixes(rows):
    """(t, v) pairs, sorted, repeated timestamps dropped, negative speeds clamped."""
    out = []
    for r in rows:
        if isinstance(r, dict):
            t, v = float(r["t"]), float(r.get("speed", r.get("v", 0.0)))
        else:
            t, v = float(r[0]), float(r[1])
        if not (math.isfinite(t) and math.isfinite(v)):
            continue
        if out and t <= out[-1][0] + 1e-6:
            continue
        out.append((t, max(0.0, v)))
    return out


def _cross_time(ta, va, tb, vb, target):
    """Time in [ta, tb] at which a linearly changing speed reaches target."""
    if vb == va:
        return ta
    return ta + (target - va) / (vb - va) * (tb - ta)


def _distance_cross(ta, va, tb, vb, da, target):
    """Time and speed at which distance reaches target inside [ta, tb], speed linear across it."""
    dt = tb - ta
    k = (vb - va) / dt if dt > 0 else 0.0
    need = target - da
    if abs(k) < 1e-9:
        tau = need / va if va > 0 else 0.0
    else:
        disc = va * va + 2 * k * need
        tau = (-va + math.sqrt(max(0.0, disc))) / k
    tau = min(max(tau, 0.0), dt)
    return ta + tau, va + k * tau


def _run(f, i, t0):
    """One run from launch t0 (between fixes i-1 and i). Returns (result or None, index to resume at)."""
    # knots: zero speed at t0, then every fix after it
    knots = [(t0, 0.0)]
    j = i - 1 if f[i - 1][0] > t0 else i
    end_t = t0 + MAX_RUN
    dist = 0.0
    vmax = 0.0
    splits, speed_splits = {}, {}
    at60 = None
    moving = False
    stopped = False
    while j < len(f):
        tb, vb = f[j]
        ta, va = knots[-1]
        if tb > end_t:  # cut the interval at the end time
            vb = va + (vb - va) * (end_t - ta) / (tb - ta)
            tb = end_t
        seg = (va + vb) / 2 * (tb - ta)
        for key, d in SPLITS:
            if key not in splits and dist + seg >= d:
                tc, vc = _distance_cross(ta, va, tb, vb, dist, d)
                splits[key] = {"timeS": round(tc - t0, 3), "speedMps": round(vc, 2)}
                if key == "quarter":
                    end_t = min(end_t, tc + AFTER_QUARTER)
        for key, v in SPEED_SPLITS:
            if key not in speed_splits and vb >= v > va - 1e-12 and vb > va:
                speed_splits[key] = round(_cross_time(ta, va, tb, vb, v) - t0, 3)
        if at60 is None and vb >= V60 and vb > va:
            at60 = _cross_time(ta, va, tb, vb, V60)
        if at60 is not None and "60-130mph" not in speed_splits and vb >= V130 and vb > va:
            speed_splits["60-130mph"] = round(_cross_time(ta, va, tb, vb, V130) - at60, 3)
        dist += seg
        vmax = max(vmax, vb)
        knots.append((tb, vb))
        j += 1
        if tb >= end_t:
            break
        if vb >= STAGE_SPEED:
            moving = True
        elif moving:
            stopped = True
            break
    if "60ft" not in splits:
        return None, j
    return {
        "t0S": round(t0, 3),
        "splits": splits,
        "speedSplits": speed_splits,
        "vmaxMps": round(vmax, 2),
        "distanceM": round(dist, 1),
    }, (j - 1 if stopped else j)


def analyze_drag(rows):
    f = _fixes(rows)
    runs = []
    still_since = None
    i = 0
    while i < len(f):
        t, v = f[i]
        if v < STAGE_SPEED:
            if still_since is None:
                still_since = t
            i += 1
            continue
        staged = still_since is not None and i > 0 and f[i - 1][0] - still_since >= STAGE_TIME
        still_since = None
        if not staged:
            i += 1
            continue
        ta, va = f[i - 1]
        tc = _cross_time(ta, va, t, v, STAGE_SPEED)
        a = max(MIN_ACCEL, (v - va) / (t - ta))
        t0 = tc - STAGE_SPEED / a
        res, nxt = _run(f, i, t0)
        if res:
            res = {"run": len(runs) + 1, **res}
            runs.append(res)
        # a run that ended on a stop leaves that fix as the start of the next stationary stretch
        i = max(nxt, i + 1)
    return runs
