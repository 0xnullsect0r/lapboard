"""Lap clips from the session recording (docs/spec/sim.md, "Clips"): cut on keyframes with
`ffmpeg -c copy` (no re-encode), padded a second each side, then joined into the one video the
server renders. The clip table says where each lap sits in it and in telemetry time."""
import json
import os
import shutil
import subprocess
import sys

PAD_S = 1.0


def ffmpeg_bin() -> str:
    """The bundled ffmpeg in a frozen build, else the one on PATH."""
    if getattr(sys, "frozen", False):
        here = os.path.dirname(sys.executable)
        for n in ("ffmpeg.exe", "ffmpeg"):
            p = os.path.join(getattr(sys, "_MEIPASS", here), n)
            if os.path.exists(p):
                return p
    return shutil.which("ffmpeg") or "ffmpeg"


def ffprobe_bin() -> str:
    f = ffmpeg_bin()
    d, n = os.path.split(f)
    p = os.path.join(d, n.replace("ffmpeg", "ffprobe"))
    return p if os.path.exists(p) else (shutil.which("ffprobe") or "ffprobe")


NOWIN = {"creationflags": 0x08000000} if sys.platform == "win32" else {}


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **NOWIN, **kw)


def probe(path: str) -> dict:
    """Video size, frame rate, duration and start time. Recordings keep wall-clock stamps (-copyts),
    so some containers report the end stamp as the duration: that is corrected here."""
    r = run([ffprobe_bin(), "-v", "error", "-select_streams", "v:0", "-show_entries",
             "stream=width,height,avg_frame_rate,start_time:format=duration,start_time", "-of", "json", path])
    if r.returncode:
        raise RuntimeError(f"ffprobe failed: {r.stderr.strip()[:300]}")
    d = json.loads(r.stdout)
    st = (d.get("streams") or [{}])[0]
    num, den = (st.get("avg_frame_rate") or "0/1").split("/")
    start = float(st.get("start_time") or d.get("format", {}).get("start_time") or 0)
    dur = float(d.get("format", {}).get("duration") or 0)
    if start > 1e9 and dur > 1e9:
        dur -= start
    return {"w": int(st.get("width") or 0), "h": int(st.get("height") or 0), "fps": float(num) / float(den or 1), "duration": dur, "start": start}


def keyframes(path: str) -> list[float]:
    """Keyframe times (seconds from the file's start)."""
    r = run([ffprobe_bin(), "-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time",
             "-of", "csv=p=0", path])
    start = probe(path)["start"]
    out = []
    for line in r.stdout.split():
        try:
            out.append(float(line.strip().strip(",")) - start)
        except ValueError:
            pass
    return sorted(out)


def add_audio(video: str, audio: str, offset: float) -> None:
    """Joins `audio`, which starts `offset` s after the video's first frame, into `video` in
    place, without re-encoding. The file then starts at 0 instead of a wall-clock stamp."""
    out = os.path.splitext(video)[0] + ".audio.mkv"
    r = run([ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-i", video, "-itsoffset", f"{offset:.4f}", "-i", audio,
             "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-t", f"{probe(video)['duration']:.4f}", out])
    if r.returncode:
        if os.path.exists(out):
            os.remove(out)
        raise RuntimeError(f"adding the sound failed: {r.stderr.strip()[:300]}")
    os.replace(out, video)


def cut(src: str, dst: str, start: float, dur: float, kfs: list[float] | None = None) -> tuple[float, float]:
    """Copies [start, start+dur] of `src` (file seconds) into `dst`, starting on the keyframe at or
    before `start`. Returns (actual start in file seconds, duration)."""
    kfs = kfs if kfs is not None else keyframes(src)
    k = max([x for x in kfs if x <= start + 1e-3] or [0.0])
    end = start + dur
    # Seek a hair past the keyframe: asking for exactly its time can land on the one before it
    # (container timestamps are rounded), which would put the whole clip a second off.
    r = run([ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{k + 0.02:.4f}", "-i", src, "-t", f"{end - k:.4f}",
             "-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", dst])
    if r.returncode:
        raise RuntimeError(f"cutting {os.path.basename(dst)} failed: {r.stderr.strip()[:300]}")
    d = probe(dst)["duration"]
    # The copy starts on a keyframe; its length tells which one (it ends where asked).
    real = end - d
    if abs(real - k) > 0.25:
        near = min(kfs, key=lambda x: abs(x - real)) if kfs else real
        k = near if abs(near - real) < 0.25 else real
    return k, d


def concat(parts: list[str], dst: str) -> list[float]:
    """Joins clips (same codec, from one recording) without re-encoding. Returns each part's start in `dst`."""
    starts, t = [], 0.0
    for p in parts:
        starts.append(round(t, 4))
        t += probe(p)["duration"]
    if len(parts) == 1:
        shutil.copyfile(parts[0], dst)
        return starts
    lst = dst + ".txt"
    with open(lst, "w") as f:
        for p in parts:
            f.write("file '" + os.path.abspath(p).replace("'", "'\\''") + "'\n")
    r = run([ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy",
             "-movflags", "+faststart", dst])
    os.remove(lst)
    if r.returncode:
        raise RuntimeError(f"joining clips failed: {r.stderr.strip()[:300]}")
    return starts


def lap_clips(recording: str, video_t0: float, laps: list, out_dir: str) -> tuple[list[dict], list[str]]:
    """Cuts one clip per lap. `video_t0`: the recording's first frame in session seconds (telemetry
    clock). Each lap is {num, startT, endT}. Returns (clip entries for the .lbsim without
    videoStart yet, clip paths)."""
    os.makedirs(out_dir, exist_ok=True)
    kfs = keyframes(recording)
    dur = probe(recording)["duration"]
    clips, paths = [], []
    for l in laps:
        a = l["startT"] - PAD_S - video_t0
        b = l["endT"] + PAD_S - video_t0
        if b <= 0 or a >= dur:
            continue  # not on video (capture started late or stopped early)
        a = max(0.0, a)
        b = min(dur, b)
        p = os.path.join(out_dir, f"lap{l['num']:03d}.mp4")
        k, d = cut(recording, p, a, b - a, kfs)
        clips.append({"lap": l["num"], "startT": round(k + video_t0, 4), "dur": round(d, 4)})
        paths.append(p)
    return clips, paths
