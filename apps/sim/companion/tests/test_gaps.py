"""Version checks, update offers, pause, the star hotkey, yaw rate, the pairing smoke test, and the
upload queue's per-item locking (pushes never touch an item that is uploading)."""
import gzip
import json
import os
import sys
import threading
import time

import pytest

from lapboard_sim import config
from lapboard_sim.api import ApiError, Client
from lapboard_sim.fakeserver import PAIR_CODE, FakeLapboard
from lapboard_sim.recorder import Recorder
from lapboard_sim.updater import release_version, version_mismatch
from lapboard_sim.uploadq import UploadQueue

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.abspath(os.path.join(HERE, "..", "..", "ac-app", "lapboard")))
import lapboard_core as core  # noqa: E402


# ---------------------------------------------------------------- versions

def test_release_version_and_mismatch():
    assert release_version("0.19.3") == (0, 19, 3)
    assert release_version("v0.20.0-rc.1") == (0, 20, 0)
    for dev in ("0.0.0-dev", "0.1.0", "", None, "replay", "dev"):
        assert release_version(dev) is None
    assert version_mismatch("0.19.3", "0.19.3") is None
    assert version_mismatch("0.19.3", "0.19.3-rc.1") is None   # same major.minor.patch
    assert version_mismatch("0.19.2", "0.19.3") == "app"
    assert version_mismatch("0.20.0", "0.19.3") == "companion"
    assert version_mismatch("0.1.0", "0.19.3") is None        # unstamped app from source
    assert version_mismatch("0.19.2", "0.0.0-dev") is None    # companion from source


class _Adapter:
    app_version = None
    last_seen = 0.0

    def __init__(self, sink, status):
        self.status = status

    def start(self):
        pass

    def stop(self):
        pass


@pytest.fixture
def comp(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "data"))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "cfg"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "data"))
    monkeypatch.setattr(config, "get_token", lambda server: "tok")
    from lapboard_sim import service

    logs = []
    c = service.Companion(config.Settings(), log=logs.append, adapter_factory=_Adapter)
    c.test_logs = logs
    yield c
    c.queue.stop()


def test_ack_reports_version_mismatch_once(comp, monkeypatch):
    from lapboard_sim import service

    monkeypatch.setattr(service, "VERSION", "0.19.3")
    comp.adapter.app_version = "0.19.1"
    a = comp.ack()
    assert a["update"] == "app" and a["cv"] == "0.19.3"
    assert "v0.19.1" in comp.version_warning
    comp.ack()
    assert sum("version mismatch" in line for line in comp.test_logs) == 1
    comp.adapter.app_version = "0.19.3"
    assert "update" not in comp.ack() and comp.version_warning == ""
    comp.adapter.app_version = "0.0.0-dev"
    assert "update" not in comp.ack()


def test_check_update_logs_and_keeps_offer(comp, monkeypatch):
    from lapboard_sim import updater

    monkeypatch.setattr(updater, "latest", lambda: {"version": "v9.0.0", "url": "https://example/releases/v9.0.0", "newer": True})
    assert comp.check_update()["version"] == "v9.0.0"
    assert any("v9.0.0 is out: https://example/releases/v9.0.0" in line for line in comp.test_logs)
    monkeypatch.setattr(updater, "latest", lambda: {"version": "v0.0.1", "url": "u", "newer": False})
    comp.update_info = None
    assert comp.check_update() is None


# ---------------------------------------------------------------- pause

def test_recorder_pause_events_and_ack(comp):
    r = comp.recorder
    r.feed({"m": "hello", "sid": "s", "sim": "ac", "track": "t", "car": "c", "rt": 1.0})
    r.feed({"m": "pause", "sid": "other", "paused": True, "rt": 1.1})
    assert not r.paused
    r.feed({"m": "pause", "sid": "s", "paused": True, "rt": 1.2})
    assert r.paused and comp.ack()["paused"] is True
    r.feed({"m": "pause", "sid": "s", "paused": False, "rt": 2.0})
    assert not r.paused
    r.feed({"m": "pause", "sid": "s", "paused": True, "rt": 3.0})
    r.feed({"m": "end", "sid": "s", "rt": 4.0})
    assert not r.paused
    assert [line.split(" ", 1)[1] for line in comp.test_logs if "game" in line] == ["game paused", "game resumed", "game paused"]


def test_pause_tracker():
    p = core.PauseTracker()
    assert p.update(core.STATUS_LIVE) is None
    assert p.update(core.STATUS_PAUSE) == {"m": "pause", "paused": True}
    assert p.update(core.STATUS_PAUSE) is None
    assert p.update(core.STATUS_OFF) is None  # leaving to the menu isn't a resume
    assert p.update(core.STATUS_LIVE) == {"m": "pause", "paused": False}


# ---------------------------------------------------------------- AC app: hotkey, yaw, widget text

def test_parse_hotkey_and_edge():
    assert core.parse_hotkey("ctrl+shift+s") == [0x11, 0x10, 0x53]
    assert core.parse_hotkey("Alt + F5") == [0x12, 0x74]
    assert core.parse_hotkey("none") is None and core.parse_hotkey("") is None and core.parse_hotkey("ctrl+wat") is None
    e = core.KeyEdge()
    assert [e.update(h) for h in (False, True, True, False, True)] == [False, True, False, False, True]


def test_yaw_rate_from_shared_memory():
    import struct

    buf = bytearray(core.PHYS_SIZE)
    struct.pack_into("<3f", buf, 296, 0.1, 0.5, -0.2)  # localAngularVel
    phys = core.unpack(bytes(buf), core.PHYS)
    assert phys["angVel"][1] == 0.5
    st = {"pos": (0, 0, 0)}
    f = core.build_frame("s", 1, st, phys)
    assert f["ch"]["yaw"] == pytest.approx(28.65, abs=0.01)  # 0.5 rad/s in deg/s


def test_widget_texts():
    assert core.status_text(None, 0) == "Companion not running"
    assert core.status_text({"rec": True}, 1) == "● Recording"
    assert core.status_text({"rec": True, "paused": True}, 1) == "Paused"
    assert core.status_text({"rec": False, "paired": False}, 1) == "Companion connected · not paired"
    assert core.status_text({"rec": True}, 6) == "Companion not running"
    assert core.update_text({"update": "app", "cv": "0.19.4"}) == "Update app: companion is v0.19.4"
    assert core.update_text({"update": "companion"}) == "Update the Lapboard companion"
    assert core.update_text({"rec": True}) == ""


def test_channel_registries_have_yaw():
    root = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".."))
    ts = open(os.path.join(root, "apps", "web", "lib", "sim-channels.ts"), encoding="utf-8").read()
    py = open(os.path.join(root, "apps", "worker", "lapboard_worker", "sim.py"), encoding="utf-8").read()
    assert 'yaw: { label: "Yaw rate", unit: "deg/s", col: "Yaw Rate (deg/s)"' in ts
    assert '"yaw": ("Yaw Rate (deg/s)", 1)' in py


# ---------------------------------------------------------------- smoke: pair + upload against the fake server

def test_fake_server_pairing():
    with FakeLapboard() as srv:
        with pytest.raises(ApiError) as e:
            Client(srv.url).pair("WRONG000")
        assert e.value.status == 400
        assert Client(srv.url).pair(PAIR_CODE.lower())["device"] == "Smoke PC"


def test_smoke_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path))
    from lapboard_sim.cli import smoke

    with pytest.raises(SystemExit) as e:
        smoke(config.Settings())
    out = capsys.readouterr().out
    assert e.value.code == 0, out
    assert "ok   pair" in out and "ok   upload" in out and "smoke ok" in out


# ---------------------------------------------------------------- upload queue: locks, deferred pushes, retention

class _BlockingClient:
    token = "tok"

    def __init__(self, started, release, sent):
        self.started, self.release, self.sent = started, release, sent

    def upload(self, name, files, progress=None, replace=False, started=None):
        before = {f: open(f, "rb").read() for f in files}
        self.started.set()
        assert self.release.wait(5)
        # the files must not have changed while "uploading"
        for f in files:
            assert open(f, "rb").read() == before[f], f"{f} changed during the upload"
        self.sent.append((name, replace))
        return {"ok": True, "url": f"/sessions/{name}"}


def test_push_while_uploading_is_deferred(tmp_path):
    started, release, sent = threading.Event(), threading.Event(), []
    idle = []
    f = tmp_path / "a.lbsim"
    f.write_bytes(b"x" * 10)
    q = UploadQueue(str(tmp_path / "q"), lambda: _BlockingClient(started, release, sent), log=lambda *_: None,
                    on_idle=lambda n: idle.append((n, q.take_pending_push(n))))
    q.add("S1", [str(f)], {"clips": [1]})
    q.start()
    try:
        assert started.wait(5)
        assert q.uploading == "S1"
        lk = q.lock("S1")
        assert not lk.acquire(blocking=False)  # held by the upload thread
        q.defer_push("S1", [3])
        q.defer_push("S1", [2, 3])
        q.retry("S1")  # a no-op while busy, and it must not block
        release.set()
        for _ in range(100):
            if idle:
                break
            time.sleep(0.05)
        assert idle == [("S1", [2, 3])]
        m = q.items()[0]
        assert m["status"] == "done" and m["url"] == "/sessions/S1"
    finally:
        q.stop()


def test_upload_does_not_clobber_a_requeued_manifest(tmp_path):
    """add(replace=True) waits for the item lock, so the upload's "done" can't land on the new manifest."""
    started, release, sent = threading.Event(), threading.Event(), []
    f = tmp_path / "a.lbsim"
    f.write_bytes(b"x" * 10)
    q = UploadQueue(str(tmp_path / "q"), lambda: _BlockingClient(started, release, sent), log=lambda *_: None)
    q.add("S1", [str(f)], {"clips": [1]})
    q.start()
    try:
        assert started.wait(5)
        done = threading.Event()
        threading.Thread(target=lambda: (q.add("S1", [str(f)], {"clips": [1, 2]}, replace=True), done.set()), daemon=True).start()
        time.sleep(0.2)
        assert not done.is_set()  # waits for the upload
        started.clear()
        release.set()
        assert done.wait(5)
        for _ in range(100):
            if len(sent) == 2:
                break
            time.sleep(0.05)
        assert sent == [("S1", False), ("S1", True)]
        m = q.items()[0]
        assert m["meta"]["clips"] == [1, 2] and m["status"] == "done" and m["rev"] == 2
    finally:
        q.stop()


def test_companion_push_defers_when_busy(comp):
    called = []
    comp._push_laps_locked = lambda n, laps: called.append((n, laps))
    lk = comp.queue.lock("S9")
    os.makedirs(os.path.join(comp.queue.root, "S9"), exist_ok=True)
    acquired = threading.Event()
    hold = threading.Event()

    def holder():
        with lk:
            acquired.set()
            hold.wait(5)

    threading.Thread(target=holder, daemon=True).start()
    assert acquired.wait(5)
    assert comp.push_laps("S9", [4]) == "deferred"
    assert called == [] and comp.queue.pending_push("S9") == [4]
    hold.set()
    time.sleep(0.1)
    assert comp.push_laps("S9", [5]) == "queued" and called == [("S9", [5])]


def test_push_laps_without_video_sync_or_clips(comp, tmp_path, monkeypatch):
    d = tmp_path / "sess"
    d.mkdir()
    rec = d / "recording.mkv"
    rec.write_bytes(b"\0")
    sim = d / "S1.lbsim"
    with gzip.open(sim, "wt") as fh:
        json.dump({"laps": [{"num": 1, "startT": 0, "endT": 60}, {"num": 2, "startT": 60, "endT": 120}]}, fh)
    meta = {"session_dir": str(d), "recording": str(rec), "video_t0": None, "laps": [], "clips": []}
    comp.queue.add("S1", [str(sim)], meta)
    with pytest.raises(ValueError, match="never lined up"):
        comp.push_laps("S1", [2])
    meta["video_t0"] = 5.0
    comp.queue.add("S1", [str(sim)], meta)
    from lapboard_sim import video

    monkeypatch.setattr(video, "lap_clips", lambda *a, **k: ([], []))
    with pytest.raises(ValueError, match="isn't in the recording"):
        comp.push_laps("S1", [2])
    with pytest.raises(ValueError, match="no lap 7"):
        comp.push_laps("S1", [7])
    assert open(sim, "rb").read()  # untouched
    assert not os.path.exists(d / "S1.mp4")


def test_cleanup_applies_retention_to_failed_items(tmp_path):
    q = UploadQueue(str(tmp_path / "q"), lambda: None, log=lambda *_: None, keep_days=7)
    now = time.time()
    for name, status, extra in (("old-done", "done", {"done_at": now - 8 * 86400}), ("new-done", "done", {"done_at": now - 86400}),
                                ("old-failed", "failed", {"last_attempt": now - 8 * 86400}),
                                ("new-failed", "failed", {"last_attempt": now - 86400}), ("queued", "queued", {})):
        sess = tmp_path / ("s-" + name)
        sess.mkdir()
        (sess / "recording.mkv").write_bytes(b"v")
        q.add(name, [], {"session_dir": str(sess)})
        d = os.path.join(q.root, name)
        m = q._read(d)
        m.update(status=status, created=now - 9 * 86400, **extra)
        q._write(d, m)
    q.cleanup(now)
    left = sorted(m["name"] for m in q.items())
    assert left == ["new-done", "new-failed", "queued"]
    assert not (tmp_path / "s-old-failed").exists() and (tmp_path / "s-new-failed" / "recording.mkv").exists()


# ---------------------------------------------------------------- laps starred on the website get their video pushed

@pytest.fixture
def star_comp(tmp_path, monkeypatch):
    from lapboard_sim.fakeserver import TOKEN

    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "data"))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "cfg"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "data"))
    monkeypatch.setattr(config, "get_token", lambda server: TOKEN)
    from lapboard_sim import service

    with FakeLapboard() as srv:
        logs = []
        c = service.Companion(config.Settings(server=srv.url), log=logs.append, adapter_factory=_Adapter)
        c.test_logs = logs
        c.pushed = []
        c._push_laps_locked = lambda n, laps: c.pushed.append((n, laps))
        c.srv = srv
        yield c
        c.queue.stop()


def _done_item(comp, tmp_path, name, clips=(1,), recording=True, status="done", video_t0=3.0, laps=(1, 2, 3)):
    d = tmp_path / ("s-" + name)
    d.mkdir()
    rec = d / "recording.mkv"
    if recording:
        rec.write_bytes(b"\0")
    meta = {"session_dir": str(d), "recording": str(rec), "video_t0": video_t0, "laps": [{"num": n} for n in laps], "clips": list(clips)}
    comp.queue.add(name, [], meta)
    qd = os.path.join(comp.queue.root, name)
    m = comp.queue._read(qd)
    m["status"] = status
    comp.queue._write(qd, m)


def test_sync_stars_pushes_website_stars_without_a_clip(star_comp, tmp_path):
    c, srv = star_comp, star_comp.srv
    _done_item(c, tmp_path, "Sim-A", clips=(1,))
    _done_item(c, tmp_path, "Sim-B", clips=(2,))
    _done_item(c, tmp_path, "Sim-gone", recording=False)   # recording past keep_days / deleted
    _done_item(c, tmp_path, "Sim-nosync", video_t0=None)   # never lined up: nothing can be cut
    _done_item(c, tmp_path, "Sim-queued", status="queued")
    srv.stars = {"Sim-A": [1, 3, 9], "Sim-B": [2], "Sim-gone": [3], "Sim-nosync": [3], "Sim-queued": [3]}
    assert c.sync_stars() == {"Sim-A": [3]}  # lap 1 already has its clip, lap 9 isn't in the session
    assert c.pushed == [("Sim-A", [3])]
    assert srv.star_requests == [["Sim-A", "Sim-B"]]
    assert any("lap 3 starred on Lapboard" in l for l in c.test_logs)
    # the same star isn't pushed again (the manifest's clips update only after the re-upload)
    assert c.sync_stars() == {}
    assert c.pushed == [("Sim-A", [3])]


def test_sync_stars_batches_and_skips_while_recording(star_comp, tmp_path):
    c, srv = star_comp, star_comp.srv
    for i in range(53):
        _done_item(c, tmp_path, f"Sim-{i:03d}")
    srv.stars = {"Sim-052": [2]}
    c.recorder.cur = object()  # a session is being recorded: no ffmpeg next to the game
    assert c.sync_stars() == {} and srv.star_requests == []
    c.recorder.cur = None
    assert c.sync_stars() == {"Sim-052": [2]}
    assert [len(r) for r in srv.star_requests] == [50, 3]


def test_sync_stars_tolerates_old_servers_and_offline(star_comp, tmp_path):
    from lapboard_sim import service

    c, srv = star_comp, star_comp.srv
    _done_item(c, tmp_path, "Sim-A")
    srv.stars = {"Sim-A": [3]}
    srv.stars_supported = False
    before = time.monotonic()
    assert c.sync_stars() == {}
    assert c._stars_next >= before + service.STARS_OLD_SERVER - 1
    assert c.sync_stars() == {}
    assert sum("doesn't report website stars" in l for l in c.test_logs) == 1
    assert c.pushed == []
    # unreachable server: nothing happens, no exception
    c.s.server = "http://127.0.0.1:9"
    assert c.sync_stars() == {}
    assert c.pushed == []


def test_sync_stars_defers_when_the_item_is_uploading(star_comp, tmp_path):
    c, srv = star_comp, star_comp.srv
    _done_item(c, tmp_path, "Sim-A")
    srv.stars = {"Sim-A": [2, 3]}
    lk = c.queue.lock("Sim-A")
    acquired, hold = threading.Event(), threading.Event()

    def holder():
        with lk:
            acquired.set()
            hold.wait(5)

    threading.Thread(target=holder, daemon=True).start()
    assert acquired.wait(5)
    try:
        assert c.sync_stars() == {"Sim-A": [2, 3]}
        assert c.pushed == [] and c.queue.pending_push("Sim-A") == [2, 3]
    finally:
        hold.set()
