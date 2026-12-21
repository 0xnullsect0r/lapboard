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

        print(f"server {s.server} · paired {bool(config.get_token(s.server))} · data {config.app_dir()}")
        for name, ok, why in describe(s):
            print(f"  capture {name:8} {'ok' if ok else 'no: ' + why}")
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
        print(path, probe(path) if path else "nothing recorded")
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
    """CI: the frozen app starts, its adapter binds, a synthetic session goes through the recorder."""
    import tempfile

    from .recorder import Recorder

    os.environ.setdefault("XDG_DATA_HOME", tempfile.mkdtemp())
    got = []
    r = Recorder(on_end=got.append)
    t = 100.0
    r.feed({"m": "hello", "sid": "smoke", "sim": "ac", "track": "t", "car": "c", "rt": t})
    for i in range(200):
        r.feed({"m": "f", "sid": "smoke", "lap": 0, "x": i, "y": 0, "z": 0, "spd": 20, "ch": {"thr": 1}, "rt": t + i * 0.05})
    r.feed({"m": "end", "sid": "smoke", "rt": t + 10})
    from .adapters.ac import ACAdapter

    ad = ACAdapter(lambda m: None, port=0)
    ad.bind()
    ok = len(got) == 1 and len(got[0].t) == 200
    print(f"smoke {'ok' if ok else 'FAILED'}: version {VERSION}, adapter bound on port {ad.sock.getsockname()[1]}")
    sys.exit(0 if ok else 1)
