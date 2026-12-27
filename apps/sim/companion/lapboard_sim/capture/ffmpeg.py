"""ffmpeg capture: DXGI desktop duplication on Windows (ddagrab), x11grab on X11 Linux.

Frames are stamped with the wall clock as they are captured (`-use_wallclock_as_timestamps 1`; ddagrab
is a filter, not an input, so there `WALLCLOCK` does it) and the stamps kept (`-copyts`), so after recording the file's start time is the first frame's wall-clock
time; with the companion's wall-to-monotonic offset that dates it on the telemetry clock to a few ms.
While recording, ffmpeg's progress reports give a rougher t0 (they lag by the encoder's delay)."""
import os
import subprocess
import sys
import threading
import time

from ..video import NOWIN, add_audio, ffmpeg_bin, run
from . import monitor
from .base import Capture, CaptureError
from .winaudio import AudioRecorder


# Moves a filter source's timestamps to the wall clock time at which its first frame came through.
WALLCLOCK = "settb=AVTB,setpts='if(eq(N,0),st(0,RTCTIME))*0+PTS-STARTPTS+ld(0)'"


def encoders() -> set[str]:
    r = run([ffmpeg_bin(), "-hide_banner", "-encoders"])
    return {line.split()[1] for line in r.stdout.splitlines() if line.startswith(" V")}


def _error(args: list[str]) -> str:
    """Why ffmpeg can't run these inputs/filters ('' = it can)."""
    r = run([ffmpeg_bin(), "-hide_banner", "-loglevel", "error", *args, "-t", "0.2", "-f", "null", "-"], timeout=20)
    lines = r.stderr.strip().splitlines()
    return "" if r.returncode == 0 else (lines[0] if lines else f"ffmpeg exit code {r.returncode}")


class _FFmpegCapture(Capture):
    def __init__(self, settings, log=print):
        super().__init__(settings, log)
        self.proc: subprocess.Popen | None = None
        self.reader: threading.Thread | None = None

    def input_args(self) -> list[str]:
        raise NotImplementedError

    def encode_args(self) -> list[str]:
        fps = int(self.s.fps or 60)
        br = f"{self.s.bitrate_mbps}M"
        enc = getattr(self, "_enc", None) or self.pick_encoder()
        self._enc = enc
        # no B-frames: their reordering delay would shift the picture against the sound when a lap is cut
        common = ["-bf", "0", "-g", str(fps), "-keyint_min", str(fps), "-b:v", br, "-maxrate", br, "-bufsize", f"{self.s.bitrate_mbps * 2}M"]
        if enc == "h264_nvenc":
            return ["-c:v", enc, "-preset", "p4", "-rc", "cbr", *common]
        if enc in ("h264_amf", "h264_qsv"):
            return ["-c:v", enc, *common]
        return ["-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p", *common]

    def pick_encoder(self) -> str:
        have = encoders()
        for e in ("h264_nvenc", "h264_amf", "h264_qsv"):
            if e in have and not _error(["-f", "lavfi", "-i", "color=s=640x360", "-c:v", e]):
                return e
        return "libx264"

    def start(self, path):
        base, _ = os.path.splitext(path)
        self.path = base + ".mkv"
        self.wall_minus_mono = time.time() - time.monotonic()
        cmd = [ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", *self.input_args(),
               *self.encode_args(), "-an", "-copyts", "-progress", "pipe:1", "-stats_period", "0.1", self.path]
        self.log("capture: " + " ".join(cmd))
        try:
            self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **NOWIN)
        except OSError as e:
            raise CaptureError(f"ffmpeg didn't start: {e}") from None
        got = threading.Event()

        def read():
            for line in self.proc.stdout:
                if line.startswith("out_time_us=") and self.t0 is None:
                    try:
                        us = int(line.split("=", 1)[1])
                    except ValueError:
                        continue
                    if us > 0:
                        self.t0 = self.now() - us / 1e6
                        got.set()
            got.set()  # ffmpeg ended: don't wait out the timeout

        self.reader = threading.Thread(target=read, daemon=True)
        self.reader.start()
        got.wait(8)
        if self.t0 is None:
            try:
                self.proc.wait(1)  # its output just closed: let it exit, to read why
            except subprocess.TimeoutExpired:
                pass
            err = ""
            if self.proc.poll() is not None:
                err = (self.proc.stderr.read() or "").strip().splitlines()[-1:] or [""]
                err = err[0]
            self.stop()
            raise CaptureError(f"ffmpeg capture didn't start{': ' + err if err else ''}")

    def stop(self):
        p, self.proc = self.proc, None
        if p is None:
            return None
        try:
            p.stdin.write("q")
            p.stdin.flush()
            p.stdin.close()
        except OSError:
            pass
        try:
            p.wait(20)
        except subprocess.TimeoutExpired:
            p.kill()
        path = self.path
        if not (path and os.path.exists(path) and os.path.getsize(path) > 0):
            return None
        try:
            from ..video import probe

            st = probe(path)["start"]
            if st > 1e9:  # a wall-clock stamp: exact
                self.t0 = st - self.wall_minus_mono
                self.t0_uncertainty = 0.01
        except Exception as e:
            self.log(f"capture: couldn't read the first frame's time ({e}); using the progress estimate")
        return path


class DDAGrab(_FFmpegCapture):
    """Windows 8+: Desktop Duplication through ffmpeg's ddagrab (frames stay on the GPU with NVENC)."""

    name = "ddagrab"
    label = "Windows desktop duplication (ffmpeg)"
    t0_uncertainty = 0.08

    #: frames stay on the GPU from capture to NVENC; dropped for the session when a PC can't do it
    gpu = True

    def start(self, path):
        try:
            super().start(path)
        except CaptureError as e:
            if self._enc != "h264_nvenc":
                raise
            self.log(f"{e}; trying again without the GPU path")
            self.gpu = False
            super().start(path)
        self.audio = AudioRecorder(os.path.splitext(path)[0] + ".sound.mka", self.log) if self.s.audio else None

    def stop(self):
        path = super().stop()
        audio, self.audio = getattr(self, "audio", None), None
        sound = audio.stop() if audio else None
        if path and sound:
            try:
                add_audio(path, sound, max(0.0, audio.t0 - self.t0))
            except (OSError, RuntimeError) as e:
                self.log(f"game audio: {e}; the video has no sound")
        if sound:
            os.remove(sound)
        return path

    def available(self):
        if sys.platform != "win32":
            return False, "Windows only"
        try:
            err = _error(["-f", "lavfi", "-i", "ddagrab=0:framerate=5,hwdownload,format=bgra"])
        except (OSError, subprocess.TimeoutExpired):
            return False, "ffmpeg missing"
        return (False, f"ddagrab not available ({err})") if err else (True, "")

    def input_args(self):
        fps = int(self.s.fps or 60)
        idx = monitor.output_index(self.s.capture_target or "auto", self.log)
        h = int(self.s.resolution or 1080)
        enc = self.pick_encoder()
        self._enc = enc
        if enc == "h264_nvenc" and self.gpu:
            return ["-init_hw_device", "d3d11va", "-filter_complex", f"ddagrab={idx}:framerate={fps},{WALLCLOCK},scale_d3d11=-2:{h}"]
        return ["-filter_complex", f"ddagrab={idx}:framerate={fps},{WALLCLOCK},hwdownload,format=bgra,scale=-2:{h}"]


class X11Grab(_FFmpegCapture):
    name = "x11grab"
    label = "X11 screen (ffmpeg)"
    t0_uncertainty = 0.08

    def available(self):
        if sys.platform.startswith("win") or sys.platform == "darwin":
            return False, "X11 only"
        if os.environ.get("XDG_SESSION_TYPE") == "wayland" or os.environ.get("WAYLAND_DISPLAY"):
            return False, "Wayland session: use gpu-screen-recorder or OBS"
        if not os.environ.get("DISPLAY"):
            return False, "no X display"
        return True, ""

    def input_args(self):
        fps = int(self.s.fps or 60)
        h = int(self.s.resolution or 1080)
        size, src = [], os.environ.get("DISPLAY", ":0")
        mons = monitor.x11_monitors()
        t = self.s.capture_target or "auto"
        m = next((m for m in mons if m.name == t), None) or monitor.pick_x11(mons, self.log)
        if m:
            size, src = ["-video_size", f"{m.w}x{m.h}"], f"{src}+{m.x},{m.y}"
        return ["-use_wallclock_as_timestamps", "1", "-f", "x11grab", "-framerate", str(fps), *size, "-i", src, "-vf", f"scale=-2:{h}"]


def _sleep(s):
    time.sleep(s)
