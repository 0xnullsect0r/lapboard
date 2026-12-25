"""The companion's engine, shared by the window and headless mode: adapter → recorder → capture →
clips → .lbsim → upload queue (docs/spec/sim.md, "Companion")."""
import os
import shutil
import threading
import time
import traceback
from datetime import datetime

from . import VERSION, ailine, config
from .adapters.ac import ACAdapter
from .api import ApiError, Client, Offline
from .capture import CaptureError, make as make_capture
from .policy import choose_laps
from .recorder import Recorder, Session, write_lbsim
from .uploadq import UploadQueue
from . import video as vid

STARS_EVERY = 600.0            # how often to ask the website which laps were starred there (s)
STARS_FIRST = 30.0             # the first check, this long after start
STARS_OLD_SERVER = 6 * 3600.0  # after a 404: a server from before /api/device/sim/stars
STARS_BATCH = 50               # session names per request (the server's cap)


class Companion:
    def __init__(self, settings: config.Settings | None = None, log=None, adapter_factory=None):
        self.s = settings or config.load()
        self.logs: list[str] = []
        self._log_cb = log
        self.listeners = []
        self.root = config.app_dir()
        os.makedirs(os.path.join(self.root, "sessions"), exist_ok=True)
        self.queue = UploadQueue(os.path.join(self.root, "queue"), self.client, log=self.log, on_change=self.changed, keep_days=self.s.keep_days,
                                 on_idle=self._run_pending_push)
        self.recorder = Recorder(on_start=self._on_start, on_end=self._on_end, on_lap=self._on_lap, on_pause=self._on_pause)
        self.adapter = (adapter_factory or (lambda sink, status: ACAdapter(sink, status, port=self.s.udp_port)))(self.recorder.feed, self.ack)
        self.capture = None
        self.cap_error = ""
        self.sim_info: dict = {}
        self.last_lap = None
        self.processing = 0
        self.stop_ev = threading.Event()
        self.version_warning = ""      # the in-game app and the companion are from different releases
        self._warned_app = None
        self.update_info: dict | None = None   # a newer release (updater.latest()), when there is one
        self._stars_next = time.monotonic() + STARS_FIRST
        self._stars_busy = False
        self._stars_tried: set[tuple[str, int]] = set()   # (session, lap) pushes already attempted for a website star
        self._stars_warned_old = False

    # -------------------------------------------------------------- plumbing
    def log(self, msg):
        line = time.strftime("%H:%M:%S ") + str(msg)
        self.logs.append(line)
        del self.logs[:-500]
        if self._log_cb:
            self._log_cb(line)
        self.changed()

    def changed(self):
        for f in list(self.listeners):
            try:
                f()
            except Exception:
                pass

    def client(self) -> Client | None:
        tok = config.get_token(self.s.server)
        return Client(self.s.server, tok) if tok else None

    @property
    def paired(self) -> bool:
        return bool(config.get_token(self.s.server))

    def pair(self, server: str, code: str) -> str:
        server = server.strip().rstrip("/")
        if not server.startswith("http"):
            server = "https://" + server
        c = Client(server)
        r = c.pair(code)
        self.s.server = server
        self.s.device_name = r.get("device", "")
        config.save(self.s)
        config.set_token(server, r["token"])
        self.queue.wake.set()
        self.log(f"paired with {server} as {self.s.device_name}")
        return self.s.device_name

    def unpair(self):
        config.set_token(self.s.server, None)
        self.log("unpaired")

    def ack(self) -> dict:
        cur = self.recorder.cur
        msg = ""
        if not self.paired:
            msg = "Lapboard: pair the companion"
        elif self.cap_error:
            msg = "Video off: " + self.cap_error[:22]
        out = {"rec": cur is not None, "paused": self.recorder.paused, "paired": self.paired, "video": bool(self.capture and self.capture.recording), "msg": msg, "cv": VERSION}
        upd = self.check_app_version(getattr(self.adapter, "app_version", None))
        if upd:
            out["update"] = upd  # the in-game widget says which side to update
        return out

    def check_app_version(self, app_version) -> str | None:
        """Compares the in-game app's version (from its hello) with ours; warns once per app version."""
        from .updater import version_mismatch

        upd = version_mismatch(app_version, VERSION)
        if app_version != self._warned_app:
            self._warned_app = app_version
            if upd == "app":
                self.version_warning = (f"The Assetto Corsa app is v{app_version}, the companion v{VERSION}: "
                                        "install the matching lapboard-sim-ac-app.zip.")
            elif upd == "companion":
                self.version_warning = f"The Assetto Corsa app is v{app_version}, newer than the companion (v{VERSION}): update the companion."
            else:
                self.version_warning = ""
            if self.version_warning:
                self.log("version mismatch: " + self.version_warning)
        return upd

    def check_update(self) -> dict | None:
        """Looks for a newer release on GitHub; logs it and keeps it in `update_info` for the window."""
        from .updater import latest

        r = latest()
        if r and r.get("newer"):
            self.update_info = r
            self.log(f"Lapboard Sim {r['version']} is out: {r['url']}")
            self.changed()
        return self.update_info

    # -------------------------------------------------------------- lifecycle
    def start(self):
        self.adapter.start()
        self.queue.start()
        # pushes left waiting for an upload when the companion last closed
        for m in self.queue.items():
            if m["status"] not in ("queued", "uploading", "offline") and self.queue.pending_push(m["name"]):
                self._run_pending_push(m["name"])
        threading.Thread(target=self._ticker, daemon=True).start()
        self.log(f"listening for Assetto Corsa on UDP 127.0.0.1:{self.s.udp_port}")

    def stop(self):
        self.stop_ev.set()
        self.recorder.close()
        self.adapter.stop()
        # let a session that just ended finish cutting before the process goes
        for _ in range(600):
            if not self.processing:
                break
            time.sleep(0.1)
        self.queue.stop()

    def _ticker(self):
        while not self.stop_ev.wait(1.0):
            self.recorder.tick()
            if not self._stars_busy and time.monotonic() >= self._stars_next:
                self._stars_next = time.monotonic() + STARS_EVERY
                self._stars_busy = True
                threading.Thread(target=self._sync_stars_bg, name="sync-stars", daemon=True).start()

    def _sync_stars_bg(self):
        try:
            self.sync_stars()
        except Exception as e:
            self.log(f"checking stars on Lapboard failed: {e}")
        finally:
            self._stars_busy = False

    # -------------------------------------------------------------- recorder callbacks
    def _session_dir(self, s: Session) -> str:
        return os.path.join(self.root, "sessions", s.uuid)

    def _on_start(self, s: Session):
        h = s.hello
        self.log(f"session started: {h.get('trackName') or h.get('track')} · {h.get('carName') or h.get('car')}")
        d = self._session_dir(s)
        os.makedirs(d, exist_ok=True)
        self.cap_error = ""
        self.capture = None
        mode = self.s.upload if self.s.upload != "auto" else (self.sim_info.get("upload") or "best")
        if mode != "none" and self.s.capture != "none" and self.sim_info.get("video", True):
            try:
                cs = config.Settings(**{**self.s.__dict__})
                # the site's limits (admin → sim video), as last fetched
                if self.sim_info.get("maxHeight"):
                    cs.resolution = min(cs.resolution, int(self.sim_info["maxHeight"]))
                if self.sim_info.get("maxFps"):
                    cs.fps = min(cs.fps, int(self.sim_info["maxFps"]))
                cap = make_capture(cs, self.log)
                if cap.name != "none":
                    cap.start(os.path.join(d, "recording.mkv"))
                    self.capture = cap
                    self.log(f"recording video with {cap.label}")
            except CaptureError as e:
                self.cap_error = str(e)
                self.log(f"video capture failed: {e}")
        threading.Thread(target=self._fetch_info, args=(h,), daemon=True).start()
        self.changed()

    def _fetch_info(self, h):
        c = self.client()
        if not c:
            return
        try:
            self.sim_info = c.sim_info(h.get("sim", "ac"), h.get("track", ""), h.get("layout", ""), h.get("car", ""))
        except (ApiError, Offline) as e:
            self.log(f"couldn't fetch your PB ({e}): every lap clip is kept locally")

    def _on_lap(self, s: Session, lap):
        self.last_lap = lap
        self.log(f"lap {lap.num}: {lap.timeS:.3f}{'' if lap.valid else ' (invalid)'}{' ★' if lap.starred else ''}")

    def _on_pause(self, s: Session | None, paused: bool):
        self.log("game paused" if paused else "game resumed")
        self.changed()

    def _on_end(self, s: Session):
        cap, self.capture = self.capture, None
        self.processing += 1
        threading.Thread(target=self._finish, args=(s, cap, dict(self.sim_info)), daemon=True).start()

    def _finish(self, s: Session, cap, info: dict):
        try:
            self._finish_inner(s, cap, info)
        except Exception as e:
            self.log(f"session processing failed: {e}")
            self.log(traceback.format_exc())
        finally:
            self.processing -= 1
            self.changed()

    def session_name(self, s: Session) -> str:
        return "Sim-" + datetime.fromtimestamp(s.started_at).strftime("%Y%m%d-%H%M%S") + "-" + s.uuid[:8]

    def _finish_inner(self, s: Session, cap, info: dict):
        d = self._session_dir(s)
        name = self.session_name(s)
        rec = cap.stop() if cap else None
        video_meta, clips, files = {}, [], []
        v_t0 = None
        laps = [{"num": l.num, "startT": l.startT, "endT": l.endT, "timeS": l.timeS, "valid": l.valid, "starred": l.starred} for l in s.laps]
        self.log(f"session over: {len(s.laps)} laps, {s.t[-1]:.0f} s")
        if rec and laps:
            # first video frame in session seconds: the frame shows the game display_latency earlier
            latency = float(self.s.extra.get("latency_ms", cap.display_latency * 1000)) / 1000.0
            v_t0 = cap.t0 - s.t0 - latency
            try:
                from .sync import refine_offset

                r = refine_offset(rec, v_t0, s, log=self.log, uncertainty=cap.t0_uncertainty)
                if r is not None:
                    v_t0 = r
            except Exception as e:
                self.log(f"video sync check skipped: {e}")
            mode = self.s.upload if self.s.upload != "auto" else (info.get("upload") or "best")
            pick = choose_laps(laps, mode, pb=info.get("pb"), max_clips=int(info.get("maxClips") or 5))
            if pick:
                cl, paths = vid.lap_clips(rec, v_t0, [l for l in laps if l["num"] in pick], os.path.join(d, "clips"))
                if paths:
                    out = os.path.join(d, name + ".mp4")
                    starts = vid.concat(paths, out)
                    for c, st in zip(cl, starts):
                        c["videoStart"] = st
                    clips = cl
                    pr = vid.probe(out)
                    video_meta = {"fps": round(pr["fps"], 3), "w": pr["w"], "h": pr["h"], "backend": cap.name, "t0": round(v_t0, 4)}
                    files.append(out)
            self.log(f"lap video: {', '.join('lap %d' % c['lap'] for c in clips) or 'none'}")
        sim_path = os.path.join(d, name + ".lbsim")
        roots = [self.s.extra["ac_root"]] if isinstance(self.s.extra.get("ac_root"), str) else []
        centerline = ailine.centerline_for(s.hello, roots, log=self.log)
        if centerline:
            self.log(f"track AI line: {len(centerline['x'])} points")
        write_lbsim(sim_path, s.to_lbsim(clips, video_meta, centerline))
        files.insert(0, sim_path)
        # the full recording stays for `keep_days` so other laps can be pushed later
        meta = {"session_dir": d, "recording": rec, "video_t0": video_meta.get("t0", round(v_t0, 4) if v_t0 is not None else None), "laps": laps, "track": s.hello.get("trackName"),
                "car": s.hello.get("carName"), "clips": [c["lap"] for c in clips]}
        self.queue.add(name, files, meta)
        self.log(f"queued {name} for upload")

    # -------------------------------------------------------------- later pushes
    def push_laps(self, name: str, lap_nums: list[int]) -> str:
        """Adds laps' video to an already uploaded (or queued) session and uploads it again. While
        that session is uploading its files are left alone: the push waits for the upload to end
        ("deferred"); otherwise the files are rebuilt and re-queued ("queued"). Raises ValueError
        with a message for the user when the laps can't be cut."""
        lk = self.queue.lock(name)
        if not lk.acquire(blocking=False):
            self.queue.defer_push(name, lap_nums)
            self.log(f"{name} is uploading: the extra lap video follows when it's done")
            return "deferred"
        try:
            self._push_laps_locked(name, lap_nums)
        finally:
            lk.release()
        return "queued"

    def sync_stars(self) -> dict[str, list[int]]:
        """Laps starred on the website after the session ended get their video uploaded too
        (docs/spec/sim.md, "What gets uploaded"): asks `/api/device/sim/stars` about the uploaded
        sessions that still have their local recording (kept `keep_days`) and pushes the starred laps
        that have no clip yet. Runs from the ticker every STARS_EVERY s, not while a session is being
        recorded or processed (cutting clips would compete with the game). Offline: tried next time;
        404 (an older server): checked again after STARS_OLD_SERVER. Returns {session: laps pushed}."""
        if self.s.upload == "none" or self.recorder.cur is not None or self.processing:
            return {}
        c = self.client()
        if not c:
            return {}
        cands = {}
        for m in self.queue.items():
            meta = m.get("meta") or {}
            rec = meta.get("recording")
            if m["status"] == "done" and meta.get("video_t0") is not None and rec and os.path.exists(rec):
                cands[m["name"]] = m
        names = list(cands)
        pushed: dict[str, list[int]] = {}
        for i in range(0, len(names), STARS_BATCH):
            try:
                stars = c.sim_stars(names[i:i + STARS_BATCH])
            except Offline:
                return pushed
            except ApiError as e:
                if e.status == 404:
                    self._stars_next = time.monotonic() + STARS_OLD_SERVER
                    if not self._stars_warned_old:
                        self._stars_warned_old = True
                        self.log("this Lapboard server doesn't report website stars yet: star laps in-game to upload their video")
                return pushed
            for name, laps in stars.items():
                m = cands.get(name)
                if not m:
                    continue
                meta = m["meta"]
                have = set(meta.get("clips") or []) | set(self.queue.pending_push(name))
                known = {l.get("num") for l in meta.get("laps") or []}
                new = sorted(n for n in set(laps) if n not in have and (not known or n in known) and (name, n) not in self._stars_tried)
                if not new:
                    continue
                self._stars_tried.update((name, n) for n in new)
                what = ", ".join(f"lap {n}" for n in new)
                self.log(f"{what} starred on Lapboard: uploading the video ({name})")
                try:
                    self.push_laps(name, new)
                    pushed[name] = new
                except Exception as e:  # ValueError says why (lap not on the recording…); ffmpeg errors too
                    self.log(f"couldn't add the video of starred {what} to {name}: {e}")
        return pushed

    def _run_pending_push(self, name: str):
        def go():
            laps = self.queue.take_pending_push(name)
            if not laps:
                return
            try:
                self.push_laps(name, laps)
            except Exception as e:
                self.log(f"couldn't add lap video to {name}: {e}")

        threading.Thread(target=go, name="push-laps", daemon=True).start()

    def _push_laps_locked(self, name: str, lap_nums: list[int]):
        m = next((x for x in self.queue.items() if x["name"] == name), None)
        if not m:
            raise ValueError("no such session")
        meta = m.get("meta") or {}
        rec = meta.get("recording")
        if not rec or not os.path.exists(rec):
            raise ValueError("the local recording is gone")
        if meta.get("video_t0") is None:
            raise ValueError("this session's recording was never lined up with the telemetry (no lap was on video), so no lap can be cut from it")
        import gzip
        import json

        sim_path = next(f for f in m["files"] if f.endswith(".lbsim"))
        with gzip.open(sim_path, "rt") as f:
            doc = json.load(f)
        want = sorted(set(meta.get("clips", [])) | set(lap_nums))
        laps = [l for l in doc["laps"] if l["num"] in want]
        if not laps:
            raise ValueError(f"no lap {', '.join(map(str, lap_nums))} in this session")
        d = meta["session_dir"]
        # cut into a fresh folder and swap in only when everything worked: a failure keeps the old files
        new_dir = os.path.join(d, "clips.new")
        shutil.rmtree(new_dir, ignore_errors=True)
        cl, paths = vid.lap_clips(rec, meta["video_t0"], laps, new_dir)
        if not paths:
            shutil.rmtree(new_dir, ignore_errors=True)
            raise ValueError(f"lap {', '.join(str(l['num']) for l in laps)} isn't in the recording (capture started late or stopped early)")
        out = os.path.join(d, name + ".mp4")
        starts = vid.concat(paths, out + ".part.mp4")
        for c, st in zip(cl, starts):
            c["videoStart"] = st
        doc["clips"] = cl
        os.replace(out + ".part.mp4", out)
        write_lbsim(sim_path, doc)
        shutil.rmtree(os.path.join(d, "clips"), ignore_errors=True)
        os.replace(new_dir, os.path.join(d, "clips"))
        meta["clips"] = [c["lap"] for c in cl]
        self.queue.add(name, [sim_path, out], meta, replace=True)
        self.log(f"lap video {', '.join('lap %d' % c['lap'] for c in cl)} queued for {name}")
