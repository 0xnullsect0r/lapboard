"""Edge cases: the upload policy, retention keeping what isn't uploaded, the queue across a restart
(atomic manifests), resuming an interrupted upload, malformed datagrams from the AC app, and the
version-mismatch warning over the real UDP path."""
import json
import os
import socket
import time

import pytest

from lapboard_sim import config
from lapboard_sim.adapters.ac import ACAdapter
from lapboard_sim.api import Client, Offline
from lapboard_sim.fakeserver import TOKEN, FakeLapboard
from lapboard_sim.policy import choose_laps
from lapboard_sim.uploadq import UploadQueue

DEAD = "http://127.0.0.1:9"


def L(num, t, valid=True, starred=False):
    return {"num": num, "timeS": t, "valid": valid, "starred": starred}


# ---------------------------------------------------------------- upload policy

def test_policy_best_valid_lap_ignores_faster_invalid():
    laps = [L(1, 92), L(2, 85, valid=False), L(3, 90), L(4, 91)]
    assert choose_laps(laps, "best") == [3]


def test_policy_pb_beats_only_valid_laps():
    laps = [L(1, 89.5), L(2, 88, valid=False), L(3, 89.0), L(4, 90.5), L(5, 89.9)]
    # PB 90: laps 1, 3, 5 beat it (lap 2 is faster but invalid); lap 4 doesn't
    assert choose_laps(laps, "best", pb=90.0) == [1, 3, 5]
    assert choose_laps(laps, "best", pb=None) == [3]


def test_policy_starred_kept_even_when_invalid_and_slow():
    laps = [L(1, 90), L(2, 99, valid=False, starred=True), L(3, 95, starred=True)]
    assert choose_laps(laps, "best") == [1, 2, 3]


def test_policy_all_and_telemetry_only():
    laps = [L(1, 90), L(2, 91, valid=False), L(3, 92)]
    assert choose_laps(laps, "all") == [1, 2, 3]
    assert choose_laps(laps, "none") == []    # "telemetry only"
    assert choose_laps([], "best") == [] and choose_laps([], "all") == []


def test_policy_max_clips_keeps_starred_then_valid_then_fastest():
    laps = [L(1, 88, valid=False), L(2, 90), L(3, 89), L(4, 99, starred=True), L(5, 91), L(6, 92)]
    assert choose_laps(laps, "all", max_clips=3) == [2, 3, 4]
    assert choose_laps(laps, "all", max_clips=1) == [4]
    assert choose_laps(laps, "best", pb=95, max_clips=2) == [3, 4]
    assert choose_laps(laps, "all", max_clips=0) == [4]   # never less than one clip


# ---------------------------------------------------------------- companion: which mode wins

class _Adapter:
    app_version = None
    last_seen = 0.0

    def __init__(self, sink, status):
        pass

    def start(self):
        pass

    def stop(self):
        pass


def _companion(tmp_path, monkeypatch, server=DEAD, adapter_factory=_Adapter, **settings):
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "data"))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "cfg"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "data"))
    monkeypatch.setattr(config, "get_token", lambda server: TOKEN)
    from lapboard_sim import service

    logs = []
    c = service.Companion(config.Settings(server=server, **settings), log=logs.append, adapter_factory=adapter_factory)
    c.test_logs = logs
    return c


@pytest.mark.parametrize("setting,site,records", [
    ("auto", "none", False),    # the website says telemetry only
    ("auto", "best", True),
    ("auto", None, True),       # site didn't say: best
    ("none", "all", False),     # the PC's own choice wins over the site's
    ("all", "none", True),
])
def test_upload_mode_decides_whether_video_is_recorded(tmp_path, monkeypatch, setting, site, records):
    from lapboard_sim import service

    started = []

    class Cap:
        name, label, recording = "fake", "fake", True

        def start(self, path):
            started.append(path)

    made = []
    monkeypatch.setattr(service, "make_capture", lambda cs, log: (made.append(cs), Cap())[1])
    c = _companion(tmp_path, monkeypatch, upload=setting)
    try:
        c.sim_info = {"maxHeight": 720, "maxFps": 30, **({"upload": site} if site else {})}
        c.recorder.feed({"m": "hello", "sid": "s", "sim": "ac", "track": "t", "car": "c", "rt": 1.0})
        c.recorder.feed({"m": "f", "sid": "s", "lap": 0, "rt": 1.1})
        assert bool(started) is records
        if records:
            assert made[0].resolution == 720 and made[0].fps == 30   # the site's limits
    finally:
        c.queue.stop()


def test_sync_stars_off_when_telemetry_only(tmp_path, monkeypatch):
    with FakeLapboard() as srv:
        c = _companion(tmp_path, monkeypatch, server=srv.url, upload="none")
        try:
            srv.stars = {"Sim-A": [1]}
            assert c.sync_stars() == {} and srv.star_requests == []
        finally:
            c.queue.stop()


# ---------------------------------------------------------------- retention

def test_retention_never_deletes_unuploaded_items(tmp_path):
    q = UploadQueue(str(tmp_path / "q"), lambda: None, log=lambda *_: None, keep_days=7)
    now = time.time()
    ancient = now - 365 * 86400
    names = {"queued": {}, "uploading": {}, "offline": {}, "done-pending-push": {"done_at": ancient}, "done-busy": {"done_at": ancient}}
    for name, extra in names.items():
        sess = tmp_path / ("s-" + name)
        sess.mkdir()
        (sess / "recording.mkv").write_bytes(b"v")
        q.add(name, [], {"session_dir": str(sess)})
        d = os.path.join(q.root, name)
        m = q._read(d)
        m.update(status=name.split("-")[0], created=ancient, last_attempt=ancient, **extra)
        q._write(d, m)
    q.defer_push("done-pending-push", [4])
    busy = q.lock("done-busy")
    import threading

    held, release = threading.Event(), threading.Event()

    def hold():
        with busy:
            held.set()
            release.wait(5)

    threading.Thread(target=hold, daemon=True).start()
    assert held.wait(5)
    try:
        q.cleanup(now)
    finally:
        release.set()
    assert sorted(m["name"] for m in q.items()) == sorted(names)
    for name in names:
        assert (tmp_path / ("s-" + name) / "recording.mkv").exists(), name


# ---------------------------------------------------------------- restart and atomic writes

def test_queue_survives_restart_and_crash_mid_upload(tmp_path):
    f = tmp_path / "S1.lbsim"
    f.write_bytes(b"telemetry" * 100)
    root = str(tmp_path / "q")
    q = UploadQueue(root, lambda: None, log=lambda *_: None)
    q.add("S2", [str(f)], {"n": 2})
    time.sleep(0.01)
    q.add("S1", [str(f)], {"n": 1})
    q.defer_push("S2", [3])
    # crash while uploading S2: the manifest says "uploading" and a half-written temp file is left
    d = os.path.join(root, "S2")
    m = q._read(d)
    m["status"], m["attempts"] = "uploading", 1
    q._write(d, m)
    with open(os.path.join(d, "manifest.json.tmp"), "w") as fh:
        fh.write('{"name": "S2", "sta')

    with FakeLapboard(chunk_size=128) as srv:
        q2 = UploadQueue(root, lambda: Client(srv.url, TOKEN), log=lambda *_: None)
        items = q2.items()
        assert [i["name"] for i in items] == ["S2", "S1"]   # oldest first, as before
        assert items[0]["status"] == "uploading" and items[0]["meta"] == {"n": 2}
        assert q2.pending_push("S2") == [3]
        assert q2._upload_one("S2") == "ok"   # an interrupted upload is picked up again
        assert srv.sessions["S2"]["complete"] and srv.sessions["S2"]["files"]["sim"]["data"] == f.read_bytes()
        assert q2._read(d)["status"] == "done"


def test_manifest_write_is_atomic(tmp_path, monkeypatch):
    q = UploadQueue(str(tmp_path / "q"), lambda: None, log=lambda *_: None)
    d = q.add("S1", [], {"keep": True})
    before = open(os.path.join(d, "manifest.json")).read()
    import lapboard_sim.uploadq as uq

    real_dump = json.dump

    def dying_dump(obj, fh, **kw):
        fh.write('{"name": "S1", "trunc')
        raise OSError("disk full")

    monkeypatch.setattr(uq.json, "dump", dying_dump)
    with pytest.raises(OSError):
        q.add("S1", [], {"keep": False})
    with pytest.raises(OSError):
        q.defer_push("S1", [2])
    monkeypatch.setattr(uq.json, "dump", real_dump)
    assert open(os.path.join(d, "manifest.json")).read() == before
    assert q.items()[0]["meta"] == {"keep": True}
    assert q.pending_push("S1") == []


# ---------------------------------------------------------------- resuming an interrupted upload

class _FlakyClient(Client):
    """Drops the connection after `fail_after` chunk PUTs; records each PUT's offset."""

    def __init__(self, server, token, puts, fail_after=None):
        super().__init__(server, token)
        self.puts, self.fail_after = puts, fail_after

    def _req(self, method, path, body=None, data=None, headers=None, timeout=None):
        if method == "PUT":
            if self.fail_after is not None and len(self.puts) >= self.fail_after:
                raise Offline("connection reset")
            self.puts.append(int(path.split("offset=")[1]))
        return super()._req(method, path, body, data, headers, timeout)


def test_interrupted_upload_resumes_at_the_server_offset(tmp_path):
    data = bytes(range(256)) * 4   # 1024 bytes, 8 chunks of 128
    f = tmp_path / "S1.lbsim"
    f.write_bytes(data)
    with FakeLapboard(chunk_size=128) as srv:
        puts, clients = [], []

        def factory():
            clients.append(_FlakyClient(srv.url, TOKEN, puts, fail_after=3 if not clients else None))
            return clients[-1]

        q = UploadQueue(str(tmp_path / "q"), factory, log=lambda *_: None)
        q.add("S1", [str(f)])
        assert q._upload_one("S1") == "backoff"
        m = q.items()[0]
        assert m["status"] == "offline" and "network" in m["error"]
        assert len(srv.sessions["S1"]["files"]["sim"]["data"]) == 384
        assert q._upload_one("S1") == "ok"
        assert puts == [0, 128, 256, 384, 512, 640, 768, 896]   # nothing sent twice
        assert srv.sessions["S1"]["files"]["sim"]["data"] == data and srv.sessions["S1"]["complete"]


def test_replace_survives_an_attempt_that_never_reached_the_server(tmp_path):
    """A re-upload (more laps pushed) must still replace the server's copy when its first attempt
    was offline; a same-size file would otherwise be 'resumed' and the old bytes kept."""
    f = tmp_path / "S1.lbsim"
    f.write_bytes(b"A" * 300)
    with FakeLapboard(chunk_size=128) as srv:
        up = [Client(DEAD, TOKEN)]
        q = UploadQueue(str(tmp_path / "q"), lambda: up[0], log=lambda *_: None)
        q.add("S1", [str(f)])
        up[0] = Client(srv.url, TOKEN)
        assert q._upload_one("S1") == "ok"
        f.write_bytes(b"B" * 300)
        q.add("S1", [str(f)], replace=True)
        up[0] = Client(DEAD, TOKEN)
        assert q._upload_one("S1") == "backoff"
        up[0] = Client(srv.url, TOKEN)
        assert q._upload_one("S1") == "ok"
        assert srv.sessions["S1"]["files"]["sim"]["data"] == b"B" * 300


def test_replace_interrupted_mid_upload_resumes_instead_of_restarting(tmp_path):
    f = tmp_path / "S1.lbsim"
    f.write_bytes(b"A" * 512)
    with FakeLapboard(chunk_size=128) as srv:
        puts = []
        up = [Client(srv.url, TOKEN)]
        q = UploadQueue(str(tmp_path / "q"), lambda: up[0], log=lambda *_: None)
        q.add("S1", [str(f)])
        assert q._upload_one("S1") == "ok"
        f.write_bytes(b"B" * 512)
        q.add("S1", [str(f)], replace=True)
        up[0] = _FlakyClient(srv.url, TOKEN, puts, fail_after=2)
        assert q._upload_one("S1") == "backoff"
        up[0] = _FlakyClient(srv.url, TOKEN, puts)
        assert q._upload_one("S1") == "ok"
        assert puts == [0, 128, 256, 384]
        assert srv.sessions["S1"]["files"]["sim"]["data"] == b"B" * 512


# ---------------------------------------------------------------- the AC app's datagrams

def _udp_adapter(sink, status):
    a = ACAdapter(sink, status, port=0)
    a.bind()
    a.start()
    return a


def _send_hello(sock, port, sid="s", app="0.19.3"):
    sock.sendto(json.dumps({"m": "hello", "sid": sid, "sim": "ac", "track": "t", "car": "c", "app": app}).encode(), ("127.0.0.1", port))
    return json.loads(sock.recvfrom(65536)[0])


def test_malformed_datagrams_dont_stop_the_adapter(tmp_path, monkeypatch):
    c = _companion(tmp_path, monkeypatch, adapter_factory=_udp_adapter)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(3)
    try:
        port = c.adapter.sock.getsockname()[1]
        assert _send_hello(s, port)["m"] == "ack"
        bad = [b"", b"\xff\xfe\x00garbage", b"not json", b"[1, 2, 3]", b"42", b'"hello"', b"null",
               b'{"m": "f", "sid": "s", "lap": "x"}',              # lap isn't a number
               b'{"m": "f", "sid": "s", "lap": null}',
               b'{"m": "f", "sid": "s", "lap": 0, "ch": [1, 2]}',  # channels aren't an object
               b'{"m": "f", "sid": "s", "lap": 1, "lt": 0}',
               b'{"m": "lap", "sid": "s", "lt": "soon"}',          # no lap time, bad lt
               b'{"m": "lap", "sid": "s", "lt": 0}',
               b'{"m": 7}', b'{"sid": "s"}']
        for b in bad:
            s.sendto(b, ("127.0.0.1", port))
        # still listening: the next hello is answered
        assert _send_hello(s, port)["m"] == "ack"
        assert c.adapter.thread.is_alive()
    finally:
        c.adapter.stop()
        s.close()
        c.queue.stop()


def test_version_mismatch_over_udp(tmp_path, monkeypatch):
    from lapboard_sim import service

    monkeypatch.setattr(service, "VERSION", "0.19.3")
    c = _companion(tmp_path, monkeypatch, adapter_factory=_udp_adapter)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(3)
    try:
        port = c.adapter.sock.getsockname()[1]
        ack = _send_hello(s, port, app="0.20.1")
        assert ack["update"] == "companion" and ack["cv"] == "0.19.3"
        assert "newer than the companion" in c.version_warning and "v0.20.1" in c.version_warning
        ack = _send_hello(s, port, app="0.19.3-rc.2")
        assert "update" not in ack and c.version_warning == ""
        ack = _send_hello(s, port, app="0.18.0")
        assert ack["update"] == "app" and "lapboard-sim-ac-app.zip" in c.version_warning
        assert sum("version mismatch" in line for line in c.test_logs) == 2
    finally:
        c.adapter.stop()
        s.close()
        c.queue.stop()
