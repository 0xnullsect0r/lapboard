"""Checks and refines where the video sits on the telemetry clock (docs/spec/sim.md, "Clock").

Backends date the first frame (gpu-screen-recorder exactly, ffmpeg and OBS to a few tens of ms).
This compares how the picture swings sideways with how the car yaws: the horizontal shift between
frames (phase correlation on a small grey copy of the video) against the yaw rate from the driven
path. The lag with the best correlation corrects the start time when the match is clear. Needs numpy
(bundled in the builds); without it the backend's own time is used.
"""
import subprocess

from .video import NOWIN, ffmpeg_bin, probe

W, H = 192, 108
MAX_LAG_S = 1.5
WINDOW_S = 60.0


def _frames(path, start, dur, fps):
    import numpy as np

    cmd = [ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", path, "-t", f"{dur:.3f}",
           "-vf", f"fps={fps},scale={W}:{H},format=gray", "-f", "rawvideo", "-"]
    r = subprocess.run(cmd, capture_output=True, **NOWIN)
    buf = np.frombuffer(r.stdout, dtype=np.uint8)
    n = len(buf) // (W * H)
    return buf[: n * W * H].reshape(n, H, W).astype(np.float32)


def _shifts(frames):
    """Horizontal shift (px) between consecutive frames, from the band around the horizon."""
    import numpy as np

    band = frames[:, int(H * 0.25): int(H * 0.6), :]
    win = np.hanning(W)[None, :]
    out = [0.0]
    prev = None
    for f in band:
        g = (f - f.mean()) * win
        F = np.fft.fft2(g)
        if prev is not None:
            R = F * np.conj(prev)
            R /= np.abs(R) + 1e-6
            c = np.fft.ifft2(R).real.sum(axis=0)
            k = int(np.argmax(c))
            # parabolic sub-pixel peak
            l, m, rr = c[(k - 1) % W], c[k], c[(k + 1) % W]
            d = 0.5 * (l - rr) / (l - 2 * m + rr) if (l - 2 * m + rr) != 0 else 0.0
            s = k + d
            if s > W / 2:
                s -= W
            out.append(float(s))
        prev = F
    return np.array(out)


def refine_offset(recording, v_t0, session, log=print, uncertainty=1.0):
    """Returns a corrected v_t0 (session seconds of the video's first frame), or None to keep it.
    Only corrects a clock the backend is unsure of (`uncertainty` > 0.05 s) on a clear match."""
    try:
        import numpy as np
    except ImportError:
        return None
    t = np.asarray(session.t, float)
    x = np.asarray(session.x, float)
    z = np.asarray(session.z, float)
    if len(t) < 200:
        return None
    info = probe(recording)
    vdur = info["duration"]
    fps = 30.0
    # yaw rate from the driven path (rad/s), on a uniform grid
    tg = np.arange(t[0], t[-1], 1 / fps)
    xg, zg = np.interp(tg, t, x), np.interp(tg, t, z)
    hd = np.unwrap(np.arctan2(np.gradient(xg), -np.gradient(zg)))
    k = np.ones(5) / 5
    yaw = np.convolve(np.gradient(hd) * fps, k, mode="same")
    spd = np.convolve(np.hypot(np.gradient(xg), np.gradient(zg)) * fps, k, mode="same")
    yaw[spd < 5] = 0.0
    # the busiest minute of the recording (most yaw variation) that is on video
    lo, hi = max(t[0], v_t0) + MAX_LAG_S, min(t[-1], v_t0 + vdur) - WINDOW_S - MAX_LAG_S
    if hi <= lo:
        WIN = max(10.0, min(t[-1], v_t0 + vdur) - max(t[0], v_t0) - 2 * MAX_LAG_S)
        hi = lo
    else:
        WIN = WINDOW_S
    best_a, best_v = lo, -1.0
    for a in np.arange(lo, hi + 1e-6, 5.0):
        m = (tg >= a) & (tg < a + WIN)
        v = float(np.std(yaw[m])) if m.any() else 0
        if v > best_v:
            best_a, best_v = a, v
    if best_v < 0.05:
        log("video sync: not enough turning to check the video clock")
        return None
    a = best_a
    fr = _frames(recording, a - v_t0 - MAX_LAG_S, WIN + 2 * MAX_LAG_S, fps)
    if len(fr) < fps * 10:
        return None
    sh = _shifts(fr)
    vt = a - MAX_LAG_S + np.arange(len(sh)) / fps  # session time of each frame, if v_t0 is right
    m = (tg >= a) & (tg < a + WIN)
    ref = yaw[m]
    ref = (ref - ref.mean()) / (ref.std() + 1e-9)
    best = (0.0, 0.0)
    for lag in np.arange(-MAX_LAG_S, MAX_LAG_S + 1e-9, 1 / 240):
        # the picture at session time T was filmed at video time T - v_t0; a lag shifts that
        s = np.interp(tg[m] + lag, vt, sh)
        s = (s - s.mean()) / (s.std() + 1e-9)
        c = float(np.mean(s * ref))
        if abs(c) > abs(best[1]):
            best = (lag, c)
    lag, c = best
    if uncertainty <= 0.05:
        log(f"video sync: capture clock exact; motion check says {lag * 1000:+.0f} ms (r={abs(c):.2f}), not applied")
        return None
    if abs(c) < 0.8:
        log(f"video sync: no clear match (r={c:.2f}); keeping the capture clock")
        return None
    log(f"video sync: picture matches telemetry {lag * 1000:+.0f} ms from the capture clock (r={abs(c):.2f})")
    # the frame showing session time T sits at video time (T + lag) - v_t0: shift v_t0 by -lag
    return v_t0 - lag
