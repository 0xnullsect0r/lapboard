"""Trail (4x4) summary: attitude from the accelerometer, climb and descent from altitude
(docs/spec/modes.md, "Trail").

    analyze_trail(t, accel, fix_t, fix_speed_mps, fix_alt_m)
      -> {maxPitchDeg, minPitchDeg, maxRollDeg, minRollDeg, climbM, descentM}

`accel` is the CSV's Accel X/Y/Z in g, phone frame (the reading is +1 g on the axis pointing
up at rest). Signs: pitch > 0 is nose up, roll > 0 is the right side down. Pitch and roll are
absent when the log has no usable accelerometer data.

Mount frame: the gravity reading averaged over the first 2 s at near-zero speed (else the
whole-session median) is "level". Forward is found in the levelled horizontal plane by
regressing the reading against the GPS longitudinal acceleration; when the drive has too little
acceleration to tell, it is the phone's rear-camera axis (-Z, a windscreen mount) or, for a
phone lying flat, its top edge (+Y).
"""
import math

import numpy as np

TAU = 0.5            # s, gravity low-pass
LEVEL_WINDOW = 2.0   # s
NEAR_ZERO = 0.5      # m/s
ALT_HYSTERESIS = 1.0  # m: altitude changes smaller than this are GPS noise


def _lowpass(t, x, tau=TAU):
    y = np.empty_like(x)
    y[0] = x[0]
    for i in range(1, len(x)):
        dt = max(0.0, t[i] - t[i - 1])
        a = 1.0 - math.exp(-dt / tau)
        y[i] = y[i - 1] + a * (x[i] - y[i - 1])
    return y


def _rotation_to_z(g):
    """Rotation matrix taking unit vector g onto +Z (Rodrigues)."""
    z = np.array([0.0, 0.0, 1.0])
    v = np.cross(g, z)
    s = np.linalg.norm(v)
    c = float(np.dot(g, z))
    if s < 1e-9:
        return np.eye(3) if c > 0 else np.diag([1.0, -1.0, -1.0])
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx * ((1 - c) / s ** 2)


def _level_window(fix_t, fix_v):
    """First stretch of at least LEVEL_WINDOW seconds below NEAR_ZERO: (start, start + 2 s)."""
    start = None
    for t, v in zip(fix_t, fix_v):
        if v < NEAR_ZERO:
            if start is None:
                start = t
            if t - start >= LEVEL_WINDOW:
                return start, start + LEVEL_WINDOW
        else:
            start = None
    return None


def _climb(alt):
    """Total climb and descent with a dead band, so GPS altitude jitter doesn't add up."""
    climb = descent = 0.0
    if len(alt) == 0:
        return climb, descent
    ref = alt[0]
    for a in alt[1:]:
        if a - ref >= ALT_HYSTERESIS:
            climb += a - ref
            ref = a
        elif ref - a >= ALT_HYSTERESIS:
            descent += ref - a
            ref = a
    return climb, descent


def attitude(t, accel, fix_t, fix_v):
    """Pitch and roll series (degrees) in the mount frame, or None without accelerometer data."""
    t = np.asarray(t, float)
    acc = np.asarray(accel, float)
    if acc.ndim != 2 or acc.shape[1] != 3 or len(acc) < 3:
        return None
    norm = np.linalg.norm(acc, axis=1)
    ok = np.isfinite(norm) & (norm > 0.3) & (norm < 3.0)
    if ok.sum() < 3:
        return None
    t, acc = t[ok], acc[ok]
    g = np.column_stack([_lowpass(t, acc[:, k]) for k in range(3)])

    win = _level_window(fix_t, fix_v)
    sel = (t >= win[0]) & (t <= win[1]) if win else np.zeros(len(t), bool)
    g0 = acc[sel].mean(axis=0) if sel.sum() >= 2 else np.median(acc, axis=0)
    g0 = g0 / np.linalg.norm(g0)
    R = _rotation_to_z(g0)
    lv = g @ R.T  # levelled: level reads (0, 0, 1)

    # Forward: regress the horizontal reading on GPS longitudinal acceleration (in g).
    fwd = None
    fix_t = np.asarray(fix_t, float)
    fix_v = np.asarray(fix_v, float)
    if len(fix_t) >= 5:
        along = np.interp(t, fix_t[1:], np.diff(fix_v) / np.maximum(np.diff(fix_t), 1e-3) / 9.81)
        along = _lowpass(t, along)
        if np.std(along) > 0.02:
            h = lv[:, :2] - lv[:, :2].mean(axis=0)
            a = along - along.mean()
            c = h.T @ a / max(float(a @ a), 1e-9)
            if np.linalg.norm(c) > 1e-6:
                proj = h @ (c / np.linalg.norm(c))
                r = np.corrcoef(proj, a)[0, 1]
                if np.isfinite(r) and r > 0.3:
                    fwd = np.array([c[0], c[1], 0.0]) / np.linalg.norm(c)
    if fwd is None:
        for axis in (np.array([0.0, 0.0, -1.0]), np.array([0.0, 1.0, 0.0])):
            p = R @ axis
            p[2] = 0.0
            if np.linalg.norm(p) > 0.5:
                fwd = p / np.linalg.norm(p)
                break
        else:
            fwd = np.array([1.0, 0.0, 0.0])
    up = np.array([0.0, 0.0, 1.0])
    left = np.cross(up, fwd)
    a_f = lv @ fwd
    a_l = lv @ left
    a_z = lv[:, 2]
    pitch = np.degrees(np.arctan2(a_f, np.hypot(a_l, a_z)))
    roll = np.degrees(np.arctan2(a_l, a_z))
    return t, pitch, roll


def analyze_trail(t, accel, fix_t, fix_speed_mps, fix_alt_m):
    out = {}
    att = attitude(t, accel, fix_t, fix_speed_mps)
    if att is not None:
        _, pitch, roll = att
        out.update(
            maxPitchDeg=round(float(np.max(pitch)), 1),
            minPitchDeg=round(float(np.min(pitch)), 1),
            maxRollDeg=round(float(np.max(roll)), 1),
            minRollDeg=round(float(np.min(roll)), 1),
        )
    alt = np.asarray(fix_alt_m, float)
    alt = alt[np.isfinite(alt)]
    climb, descent = _climb(alt)
    out.update(climbM=round(float(climb), 1), descentM=round(float(descent), 1))
    return out
