"""gpu-screen-recorder (https://git.dec05eba.com/gpu-screen-recorder): NVENC/VAAPI capture on Linux,
Wayland or X11. Records one monitor; stopped with SIGINT so the file is finalised."""
import os
import shutil
import signal
import subprocess
import sys
import time

from . import monitor
from .base import Capture, CaptureError

# Without -write-first-frame-ts (gpu-screen-recorder < 5.x): spawn to first frame, roughly. With it
# (every current version) the .ts file next to the video gives the first frame's CLOCK_MONOTONIC time,
# the same clock as Python's time.monotonic(): exact.
SPAWN_LATENCY_S = 0.35


class GSR(Capture):
    name = "gsr"
    label = "gpu-screen-recorder"
    t0_uncertainty = 0.25
    # KMS capture reads the composited scanout buffer: measured 58 ms behind the game's own HUD timer
    # (laptop, Hyprland, AC under Proton). x11grab reading the X server directly: 6 ms.
    display_latency = 0.05

    def __init__(self, settings, log=print):
        super().__init__(settings, log)
        self.proc: subprocess.Popen | None = None
        self.stderr = None

    def available(self):
        if sys.platform.startswith("win"):
            return False, "Linux only"
        if not shutil.which("gpu-screen-recorder"):
            return False, "gpu-screen-recorder isn't installed"
        return True, ""

    def monitors(self) -> list[str]:
        try:
            r = subprocess.run(["gpu-screen-recorder", "--list-capture-options"], capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            return []
        out = []
        for line in r.stdout.splitlines():
            name = line.split("|")[0].strip()
            if name and name not in ("window", "focused", "portal", "region") and not name.startswith("/dev/"):
                out.append(name)
        return out

    def target(self) -> str:
        t = self.s.capture_target
        if t and t != "auto":
            return t
        mons = self.monitors()
        if len(mons) > 1:
            m = monitor.pick_x11(monitor.x11_monitors(), self.log)
            if m and m.name in mons:
                return m.name
        return mons[0] if mons else "screen"

    def start(self, path):
        base, _ = os.path.splitext(path)
        self.path = base + ".mkv"
        fps = int(self.s.fps or 60)
        cmd = ["gpu-screen-recorder", "-w", self.target(), "-f", str(fps), "-c", "mkv", "-k", "h264", "-bm", "cbr",
               "-q", str(int(self.s.bitrate_mbps * 1000)), "-keyint", "1", "-cursor", "no", "-write-first-frame-ts", "yes", "-o", self.path]
        h = int(self.s.resolution or 1080)
        if h in (720, 1080):
            cmd[3:3] = ["-s", f"{h * 16 // 9}x{h}"]
        if self.s.audio:
            cmd[3:3] = ["-a", "default_output", "-ac", "aac"]
        self.log("capture: " + " ".join(cmd))
        spawn = self.now()
        self.stderr = open(self.path + ".log", "w")
        try:
            self.proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=self.stderr)
        except OSError as e:
            raise CaptureError(f"gpu-screen-recorder didn't start: {e}") from None
        self.t0 = spawn + SPAWN_LATENCY_S
        time.sleep(0.5)
        if self.proc.poll() is not None:
            self.stderr.close()
            msg = open(self.path + ".log").read().strip().splitlines()[-1:] or ["exited"]
            self.proc = None
            self.t0 = None
            raise CaptureError(f"gpu-screen-recorder: {msg[0]}")
        # the first frame's monotonic time, written once it is captured
        for _ in range(40):
            t = self._first_frame_ts()
            if t is not None:
                self.t0 = t
                self.t0_uncertainty = 0.002
                break
            time.sleep(0.1)

    def _first_frame_ts(self):
        for p in (self.path + ".ts", os.path.splitext(self.path)[0] + ".ts"):
            try:
                with open(p) as f:
                    for line in f:
                        parts = line.split()
                        if len(parts) >= 2 and parts[0].isdigit():
                            return int(parts[0]) / 1e6
            except OSError:
                continue
        return None

    def stop(self):
        p, self.proc = self.proc, None
        if p is None:
            return None
        p.send_signal(signal.SIGINT)
        try:
            p.wait(20)
        except subprocess.TimeoutExpired:
            p.kill()
        if self.stderr:
            self.stderr.close()
        path = self.path
        return path if path and os.path.exists(path) and os.path.getsize(path) > 0 else None
