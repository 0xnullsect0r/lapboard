"""Command line: `python -m lapboard_sim` opens the window; `--headless` runs without one.

    lapboard-sim pair https://lapboard.example ABCD-2345
    lapboard-sim --headless                    # record and upload, log to the terminal
    lapboard-sim upload session.lbsim [clip.mp4]
    lapboard-sim replay session.lbsim [--speed 0]   # feed a recorded session through the pipeline
    lapboard-sim capture-test [--seconds 5]    # record a few seconds with the chosen backend
"""
import argparse
import os
import signal
import sys
import time

from . import VERSION, config


def main(argv=None):
    ap = argparse.ArgumentParser(prog="lapboard-sim", description="Lapboard Sim companion")
    ap.add_argument("--version", action="version", version=VERSION)
    ap.add_argument("--headless", action="store_true", help="no window")
    ap.add_argument("--server", help="override the server")
    ap.add_argument("--capture", help="capture backend: auto, gsr, obs, ddagrab, x11grab, none")
    sub = ap.add_subparsers(dest="cmd")
    p = sub.add_parser("pair")
    p.add_argument("server")
    p.add_argument("code")
    u = sub.add_parser("upload")
    u.add_argument("files", nargs="+")
    u.add_argument("--name")
    r = sub.add_parser("replay")
    r.add_argument("file")
    r.add_argument("--speed", type=float, default=1.0)
    c = sub.add_parser("capture-test")
    c.add_argument("--seconds", type=float, default=5)
    sub.add_parser("status")
    sub.add_parser("smoke", help="start, check the pipeline with a fake adapter, exit (CI)")
    a = ap.parse_args(argv)

    s = config.load()
    if a.server:
        s.server = a.server.rstrip("/")
    if a.capture:
        s.capture = a.capture

    if a.cmd == "pair":
        from .service import Companion

        name = Companion(s, log=print).pair(a.server, a.code)
        print(f"paired as {name}")
        return
    if a.cmd == "upload":
        from .api import Client

        tok = config.get_token(s.server)
        if not tok:
            sys.exit("not paired: run `lapboard-sim pair <server> <code>` first")
        name = a.name or os.path.splitext(os.path.basename(a.files[0]))[0]
        res = Client(s.server, tok).upload(name, a.files, lambda x, t: print(f"\r{x / max(t, 1) * 100:5.1f}%", end="", flush=True))
        print(f"\n{s.server}{res.get('url', '')}")
        return
    if a.cmd == "status":
        from .capture import describe
        from .capture.monitor import describe_monitors

        print(f"server {s.server} · paired {bool(config.get_token(s.server))} · data {config.app_dir()}")
        for name, ok, why in describe(s):
            print(f"  capture {name:8} {'ok' if ok else 'no: ' + why}")
        print(f"  monitors: {describe_monitors()}")
        return
    if a.cmd == "capture-test":
        from .capture import make
        from .video import probe

        cap = make(s, print)
        print(f"backend: {cap.label}")
        out = os.path.join(config.app_dir(), "capture-test.mkv")
        os.makedirs(config.app_dir(), exist_ok=True)
        cap.start(out)
        time.sleep(a.seconds)
        path = cap.stop()
        if not path:
            sys.exit("nothing recorded")
        # `clock`: how exactly the first frame is dated (s); 0.01 or less = by the capture itself
        print(path, probe(path), f"clock ±{cap.t0_uncertainty}")
        if cap.t0_uncertainty > 0.01 and cap.name in ("ddagrab", "x11grab"):
            sys.exit("the recording has no wall-clock stamps: lap video would be out of sync")
        return
    if a.cmd == "smoke":
        return smoke(s)
    if a.cmd == "replay":
        from .adapters.replay import ReplayAdapter
        from .service import Companion

        comp = Companion(s, log=print, adapter_factory=lambda sink, status: ReplayAdapter(sink, a.file, speed=a.speed, status=status))
        comp.start()
        comp.adapter.thread.join()
        comp.recorder.close()
        while comp.processing:
            time.sleep(0.2)
        # wait for the upload to finish (or fail)
        for _ in range(3600):
            items = [m for m in comp.queue.items() if m["status"] in ("queued", "uploading")]
            if not items:
                break
            time.sleep(1)
        for m in comp.queue.items()[-1:]:
            print(m["name"], m["status"], m.get("error", ""), m.get("url", ""))
        comp.queue.stop()
        return
    if a.headless:
        from .service import Companion

        # flush every line: the frozen build ignores PYTHONUNBUFFERED, so under systemd the journal stayed empty
        comp = Companion(s, log=lambda line: print(line, flush=True))
        comp.start()
        if s.check_updates:
            import threading

            threading.Thread(target=comp.check_update, daemon=True).start()  # logs "Lapboard Sim X is out: <url>"
        stop = {"v": False}
        signal.signal(signal.SIGINT, lambda *_: stop.update(v=True))
        signal.signal(signal.SIGTERM, lambda *_: stop.update(v=True))
        while not stop["v"]:
            time.sleep(0.5)
        comp.stop()
        return
    from .app import run_app

    run_app(s)


def smoke(s):
    """CI: the (frozen) app starts, its adapter binds, a synthetic session goes through the recorder,
    and it pairs with and uploads that session to a local fake Lapboard (fakeserver.py) through the
    real API client. Exits 1 on any failure."""
    import gzip
    import json
    import tempfile

    from .adapters.ac import ACAdapter
    from .api import Client
    from .capture.monitor import describe_monitors
    from .fakeserver import PAIR_CODE, FakeLapboard
    from .recorder import Recorder, write_lbsim

    tmp = tempfile.mkdtemp(prefix="lapboard-smoke-")
    os.environ.setdefault("XDG_DATA_HOME", tmp)
    checks = []

    def check(name, ok, detail=""):
        checks.append(ok)
        print(f"  {'ok  ' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)

    got = []
    r = Recorder(on_end=got.append)
    t = 100.0
    r.feed({"m": "hello", "sid": "smoke", "sim": "ac", "app": VERSION, "track": "t", "car": "c", "rt": t})
    for i in range(200):
        r.feed({"m": "f", "sid": "smoke", "lap": 0, "x": i, "y": 0, "z": 0, "spd": 20, "ch": {"thr": 1}, "rt": t + i * 0.05})
    r.feed({"m": "end", "sid": "smoke", "rt": t + 10})
    check("recorder", len(got) == 1 and len(got[0].t) == 200, f"{len(got[0].t) if got else 0} samples")

    ad = ACAdapter(lambda m: None, port=0)
    ad.bind()
    check("adapter", True, f"UDP bound on port {ad.sock.getsockname()[1]}")
    ad.sock.close()

    try:
        check("monitors", True, describe_monitors())
    except Exception as e:
        check("monitors", False, f"{type(e).__name__}: {e}")

    if sys.platform == "win32":
        from .capture.winaudio import Loopback

        try:
            lb = Loopback()
            time.sleep(0.3)
            n = sum(len(d) for _at, d in lb.read())
            check("game audio", True, f"{lb.format} {lb.rate} Hz x{lb.channels}, {n} bytes")
            lb.close()
        except OSError as e:  # a machine without a sound device (CI) is fine, a broken call isn't
            check("game audio", "0x80070490" in str(e), str(e))

    if got:
        path = os.path.join(tmp, "Sim-smoke.lbsim")
        write_lbsim(path, got[0].to_lbsim())
        try:
            with FakeLapboard(chunk_size=256) as srv:
                c = Client(srv.url)
                pr = c.pair(PAIR_CODE)
                check("pair", bool(pr.get("token")) and c.token == pr["token"], f"{srv.url} as {pr.get('device')}")
                res = Client(srv.url, c.token).upload("Sim-smoke", [path])
                sess = srv.sessions.get("Sim-smoke") or {}
                sent = (sess.get("files") or {}).get("sim", {}).get("data", b"")
                with open(path, "rb") as f:
                    same = sent == f.read()
                doc = json.loads(gzip.decompress(sent)) if same else {}
                check("upload", bool(res.get("ok")) and sess.get("complete") and same and len(doc.get("t", [])) == 200,
                      f"{len(sent)} bytes, {res.get('url')}")
                srv.stars = {"Sim-smoke": [1]}
                st = Client(srv.url, c.token).sim_stars(["Sim-smoke", "Sim-other"])
                check("stars", st == {"Sim-smoke": [1]}, f"{st}")
        except Exception as e:
            check("pair + upload", False, f"{type(e).__name__}: {e}")

    ok = bool(checks) and all(checks)
    print(f"smoke {'ok' if ok else 'FAILED'}: version {VERSION}", flush=True)
    sys.exit(0 if ok else 1)
