"""Screen capture backends (docs/spec/sim.md, "Video capture"). Each records the sim's monitor to one
file per session and reports `t0`: the monotonic time of the recording's first frame, the same
clock the telemetry is stamped with. The estimate is refined afterwards by sync.py.

    gsr       gpu-screen-recorder (Linux: Wayland/X11/KMS, NVENC/VAAPI)
    obs       OBS Studio through obs-websocket v5 (any OS; uses OBS's own recording settings)
    ddagrab   ffmpeg DXGI desktop duplication (Windows; NVENC/AMF/QSV, x264 fallback)
    x11grab   ffmpeg on an X11 desktop (Linux without Wayland)
    none      telemetry only
"""
import shutil
import sys

from .base import Capture, CaptureError, NoCapture  # noqa: F401


def backends():
    from .ffmpeg import DDAGrab, X11Grab
    from .gsr import GSR
    from .obs import OBS

    return {"gsr": GSR, "obs": OBS, "ddagrab": DDAGrab, "x11grab": X11Grab, "none": NoCapture}


def make(settings, log=print) -> Capture:
    """The configured backend, or for 'auto' the first that is available on this machine."""
    b = backends()
    if settings.capture in b and settings.capture != "auto":
        return b[settings.capture](settings, log)
    order = ["ddagrab", "obs"] if sys.platform == "win32" else ["gsr", "obs", "x11grab"]
    for name in order:
        c = b[name](settings, log)
        ok, _why = c.available()
        if ok:
            return c
    return NoCapture(settings, log)


def describe(settings) -> list[tuple[str, bool, str]]:
    """Every backend with whether it can run here and why not (for the settings screen)."""
    out = []
    for name, cls in backends().items():
        ok, why = cls(settings, print).available()
        out.append((name, ok, why))
    return out


def have(binary: str) -> bool:
    return shutil.which(binary) is not None
