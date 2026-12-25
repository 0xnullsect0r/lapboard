"""Lapboard worker loop.

Asks the web app for jobs (POST /api/worker/claim), runs them, reports back.

    LAPBOARD_URL=http://web:3000 WORKER_TOKEN=... python -m lapboard_worker.worker

Inside the compose stack it shares the data volume with the web app
(LAPBOARD_DATA=/data) and reads/writes files in place. Anywhere else (the
laptop, with NVENC) it downloads the inputs and uploads the render over HTTP.
"""
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.request

URL = os.environ.get("LAPBOARD_URL", "http://web:3000").rstrip("/")
TOKEN = os.environ.get("WORKER_TOKEN", "")
DATA = os.environ.get("LAPBOARD_DATA", "")
NAME = os.environ.get("WORKER_NAME", socket.gethostname())
KINDS = [k.strip() for k in os.environ.get("WORKER_KINDS", "analyze,render").split(",") if k.strip()]
POLL = float(os.environ.get("WORKER_POLL", "5"))
JOBS = int(os.environ.get("RENDER_JOBS", "0")) or None
ENCODER = os.environ.get("RENDER_ENCODER", "auto")
SCRATCH = os.environ.get("WORKER_SCRATCH", tempfile.gettempdir())
CHUNK = 32 * 1024 * 1024


class Gone(Exception):
    """The server says the job is no longer ours (cancelled, reassigned, deleted)."""


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


def api(method, path, body=None, data=None, headers=None, timeout=120):
    h = {"authorization": f"Bearer {TOKEN}", "accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode()
        h["content-type"] = "application/json"
    h.update(headers or {})
    req = urllib.request.Request(URL + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        if e.code == 410:
            raise Gone(path)
        detail = e.read().decode(errors="replace")[:500]
        raise RuntimeError(f"{method} {path}: HTTP {e.code} {detail}") from None


def local_path(rel):
    """The file in the shared volume, when this worker shares it."""
    if not DATA:
        return None
    p = os.path.join(DATA, rel)
    return p if os.path.exists(p) else None


def fetch(f, dest_dir):
    """A raw input: in place on the shared volume, or downloaded."""
    p = local_path(f["local"])
    if p and os.path.getsize(p) == f["size"]:
        return p
    out = os.path.join(dest_dir, os.path.basename(f["local"]))
    req = urllib.request.Request(URL + f["url"], headers={"authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=600) as r, open(out, "wb") as w:
        shutil.copyfileobj(r, w, CHUNK)
    return out


class Heartbeat(threading.Thread):
    """Reports progress every few seconds so the server knows the job is alive."""

    def __init__(self, job_id):
        super().__init__(daemon=True)
        self.job_id = job_id
        self.progress = 0.0
        self.stop = threading.Event()
        self.gone = False

    def run(self):
        while not self.stop.wait(5):
            try:
                api("POST", f"/api/worker/jobs/{self.job_id}", {"progress": round(self.progress, 4)}, timeout=30)
            except Gone:
                self.gone = True
                return
            except Exception as e:  # network blips: keep rendering, try again
                log("heartbeat failed:", e)


def do_analyze(c, tmp):
    from .analyze import analyze

    simf = next((f for f in c["files"] if f["kind"] == "sim"), None)
    if simf:
        # A Lapboard Sim session (docs/spec/sim.md): the sim's own laps and sectors, georef applied.
        from .sim import analyze_sim
        result = analyze_sim(fetch(simf, tmp))
        r = api("POST", f"/api/worker/jobs/{c['job']['id']}/analysis", result, timeout=300)
        log(f"analysed sim {c['session']['id']}: {len([l for l in result['laps'] if l['time_s']])} timed laps, render {r.get('render')}")
        return

    csv = next(f for f in c["files"] if f["kind"] == "csv")
    path = fetch(csv, tmp)
    t = c.get("track") or {}
    # The phone app's declared mode (sent with the upload) wins over the CSV header.
    s = c.get("session") or {}
    mode = s.get("mode") if s.get("mode_set") else None
    result = analyze(path, csv["name"], definition=t.get("definition"), track=t.get("name"), mode=mode)
    r = api("POST", f"/api/worker/jobs/{c['job']['id']}/analysis", result, timeout=300)
    what = f"{len(result['drag']['runs'])} drag runs" if "drag" in result else f"{len([l for l in result['laps'] if l['time_s']])} timed laps"
    log(f"analysed {c['session']['id']} ({result['mode']}): {what}, render {r.get('render')}")


def do_render_sim(c, tmp, hb, simf, video):
    """Sim session (docs/spec/sim.md): the uploaded video is lap clips joined; each clip gets its own
    telemetry CSV (Time 0 = its first frame, the session's video offset applied) and is rendered on
    its own, then the rendered clips are joined again."""
    import subprocess

    from . import overlay, sim

    rc = c["render"]
    s = sim.load(fetch(simf, tmp))
    vpath = fetch(video, tmp)
    clips = sorted(s["clips"], key=lambda x: x["videoStart"])
    if not clips:
        raise RuntimeError("this sim session has no clip table")
    offset = float((rc.get("sim") or {}).get("offset") or 0.0)
    channels_path = os.path.join(tmp, "channels.json")
    with open(channels_path, "w") as f:
        json.dump({"channels": rc.get("channels", {})}, f)
    os.environ["RACERENDER_CHANNELS"] = channels_path
    os.environ.pop("RACERENDER_TRACKDEF", None)
    overlay.SECTOR_MARGIN = float(rc.get("sectorMargin", 0.03))
    title = rc.get("track") or s["track"]["name"]
    encoder = ENCODER
    if encoder == "auto":
        encoder = "h264_nvenc" if overlay.has_nvenc() else "libx264"
    outs = []
    total = sum(cl["dur"] for cl in clips) or 1
    done = 0.0
    for i, cl in enumerate(clips):
        part = os.path.join(tmp, f"clip{i:02d}.mp4")
        r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{cl['videoStart'] + 0.02:.4f}", "-i", vpath,
                            "-t", f"{cl['dur']:.4f}", "-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero", part])
        if r.returncode:
            raise RuntimeError(f"couldn't cut clip {i}")
        csvp = os.path.join(tmp, f"clip{i:02d}.csv")
        sim.clip_csv(s, cl, csvp, offset=offset)
        tel = overlay.Telemetry(csvp)
        hist_path = os.path.join(tmp, f"history{i}.json")
        with open(hist_path, "w") as f:
            json.dump({f"{title}|{tel.layout_key}": {"track": title, "sectors": {k: [{"t": x} for x in v] for k, v in rc.get("history", {}).items()}}}, f)
        os.environ["RACERENDER_HISTORY"] = hist_path
        out = os.path.join(tmp, f"render{i:02d}.mp4")

        def progress(p, base=done, dur=cl["dur"]):
            hb.progress = 0.95 * (base + p * dur) / total
            if hb.gone:
                raise Gone("render cancelled")

        log(f"rendering {c['session']['id']} lap {cl['lap']} with {encoder}")
        overlay.render(part, csvp, out, title=f"{title} · lap {cl['lap']}", jobs=JOBS, encoder=encoder, quality=rc["quality"], progress=progress,
                       max_fps=rc.get("maxFps"), max_height=rc.get("maxHeight"))
        outs.append(out)
        done += cl["dur"]
    final = os.path.join(tmp, "overlay.mp4")
    if len(outs) == 1:
        os.replace(outs[0], final)
    else:
        lst = os.path.join(tmp, "renders.txt")
        with open(lst, "w") as f:
            for o in outs:
                f.write("file '" + o.replace("'", "'\\''") + "'\n")
        r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy",
                            "-movflags", "+faststart", final])
        if r.returncode:
            raise RuntimeError("joining rendered clips failed")
    _deliver(c, rc, final, hb)


def _deliver(c, rc, out, hb):
    shared = bool(DATA) and os.path.isdir(os.path.join(DATA, "sessions"))
    if shared:
        dest = os.path.join(DATA, rc["output"]["local"])
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copyfile(out, dest + ".part")
        os.replace(dest + ".part", dest)
    else:
        size = os.path.getsize(out)
        with open(out, "rb") as f:
            off = 0
            while off < size:
                buf = f.read(CHUNK)
                final = off + len(buf) >= size
                api("PUT", f"{rc['output']['upload']}?offset={off}{'&final=1' if final else ''}", data=buf,
                    headers={"content-type": "application/octet-stream"}, timeout=600)
                off += len(buf)
                hb.progress = 0.97 + 0.03 * off / size
    api("POST", f"/api/worker/jobs/{c['job']['id']}/done", {})
    log(f"rendered {c['session']['id']}")


def do_render(c, tmp, hb):
    rc = c["render"]
    video = next((f for f in c["files"] if f["kind"] == "video"), None)
    simf = next((f for f in c["files"] if f["kind"] == "sim"), None)
    if simf and video:
        return do_render_sim(c, tmp, hb, simf, video)
    csv = next(f for f in c["files"] if f["kind"] == "csv")
    if not video:
        raise RuntimeError("no video in this session")
    vpath = fetch(video, tmp)
    cpath = fetch(csv, tmp)

    # Lapboard < 0.11 tagged its landscape videos as portrait; clear that before rendering (in place,
    # so downloads and the app's player get the fixed file too). See mp4fix.py.
    from .mp4fix import clear_rotation, is_lapboard_csv
    if is_lapboard_csv(cpath):
        try:
            if clear_rotation(vpath):
                log(f"cleared a wrong portrait rotation tag on {os.path.basename(vpath)}")
        except OSError as e:
            log(f"couldn't clear the rotation tag: {e}")

    # Personal-best history and extra-channel choices, in the files overlay.py reads.
    from . import overlay

    title = rc.get("track") or overlay.title_from(csv["name"])
    hist_path = os.path.join(tmp, "history.json")
    channels_path = os.path.join(tmp, "channels.json")
    # The track's own timing points (if defined) must be in place before any
    # Telemetry is built: they decide laps, sectors and the layout key.
    trk = c.get("track") or {}
    if trk.get("definition"):
        os.environ["RACERENDER_TRACKDEF"] = json.dumps(trk["definition"])
    else:
        os.environ.pop("RACERENDER_TRACKDEF", None)
    tel = overlay.Telemetry(cpath)
    with open(hist_path, "w") as f:
        json.dump({f"{title}|{tel.layout_key}": {"track": title, "sectors": {k: [{"t": x} for x in v] for k, v in rc["history"].items()}}}, f)
    with open(channels_path, "w") as f:
        json.dump({"channels": rc.get("channels", {})}, f)
    os.environ["RACERENDER_HISTORY"] = hist_path
    os.environ["RACERENDER_CHANNELS"] = channels_path
    os.environ["RACERENDER_SECTOR_MARGIN"] = str(rc.get("sectorMargin", 0.03))
    overlay.SECTOR_MARGIN = float(rc.get("sectorMargin", 0.03))

    shared = bool(DATA) and os.path.isdir(os.path.join(DATA, "sessions"))
    shared_out = os.path.join(DATA, rc["output"]["local"]) if shared else None
    out = (shared_out + ".part") if shared_out else os.path.join(tmp, "overlay.mp4")
    os.makedirs(os.path.dirname(out), exist_ok=True)

    encoder = ENCODER
    if encoder == "auto":
        encoder = "h264_nvenc" if overlay.has_nvenc() else "libx264"
    log(f"rendering {c['session']['id']} with {encoder} ({rc['quality']})")

    def progress(p):
        hb.progress = p * (0.97 if not shared_out else 1.0)
        if hb.gone:
            raise Gone("render cancelled")

    overlay.render(vpath, cpath, out, title=title, jobs=JOBS, encoder=encoder, quality=rc["quality"], progress=progress)

    if shared_out:
        os.replace(out, shared_out)
    else:
        size = os.path.getsize(out)
        with open(out, "rb") as f:
            off = 0
            while off < size:
                buf = f.read(CHUNK)
                final = off + len(buf) >= size
                api("PUT", f"{rc['output']['upload']}?offset={off}{'&final=1' if final else ''}", data=buf,
                    headers={"content-type": "application/octet-stream"}, timeout=600)
                off += len(buf)
                hb.progress = 0.97 + 0.03 * off / size
    api("POST", f"/api/worker/jobs/{c['job']['id']}/done", {})
    log(f"rendered {c['session']['id']}")


def run_one():
    c = api("POST", "/api/worker/claim", {"worker": NAME, "kinds": KINDS})
    if not c.get("job"):
        return False
    job = c["job"]
    tmp = tempfile.mkdtemp(prefix=f"lapboard-{job['id']}-", dir=SCRATCH)
    hb = Heartbeat(job["id"])
    hb.start()
    try:
        if job["kind"] == "analyze":
            do_analyze(c, tmp)
        else:
            do_render(c, tmp, hb)
    except Gone:
        log(f"job {job['id']} was cancelled or reassigned")
    except Exception as e:
        log(f"job {job['id']} failed:", e)
        tb = traceback.format_exc()
        try:
            api("POST", f"/api/worker/jobs/{job['id']}", {"failed": f"{e}\n\n{tb[-3000:]}"})
        except Exception as e2:
            log("could not report failure:", e2)
    finally:
        hb.stop.set()
        shutil.rmtree(tmp, ignore_errors=True)
    return True


def main():
    if len(TOKEN) < 32:
        sys.exit("WORKER_TOKEN must be set (at least 32 characters)")
    log(f"lapboard worker {NAME}: {URL}, kinds {KINDS}, shared data {DATA or 'no'}")
    while True:
        try:
            if run_one():
                continue
        except Exception as e:
            log("server unreachable:", e)
        time.sleep(POLL)


if __name__ == "__main__":
    main()
