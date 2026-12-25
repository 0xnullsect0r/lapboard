"""A tiny in-process Lapboard that speaks the device API (docs/upload-protocol.md): pairing and the
resumable chunked upload, and `/api/device/sim/stars` (`srv.stars`). Used by `lapboard-sim smoke` (CI, including the frozen Windows .exe) so the
smoke test proves the companion starts, pairs and uploads, without the internet. Standard library only."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PAIR_CODE = "SMOKE234"
TOKEN = "lbd_smoke"


class FakeLapboard:
    """`with FakeLapboard() as srv:` → `srv.url`; `srv.sessions[name]` holds what was uploaded."""

    def __init__(self, chunk_size=64 * 1024):
        self.chunk_size = chunk_size
        self.sessions: dict = {}     # session -> {"name", "files": {kind: {"name", "size", "data"}}, "complete"}
        self.paired = []
        self.stars: dict[str, list[int]] = {}   # session name -> laps starred "on the website"
        self.stars_supported = True              # False: answer 404, like a server from before /sim/stars
        self.star_requests: list[list[str]] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _json(self, code, obj):
                b = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def _body(self):
                n = int(self.headers.get("content-length") or 0)
                return self.rfile.read(n) if n else b""

            def _authed(self):
                if self.headers.get("authorization") != f"Bearer {TOKEN}":
                    self._json(401, {"error": "unauthorized"})
                    return False
                return True

            def do_POST(self):
                path = urlparse(self.path).path
                raw = self._body()
                try:
                    body = json.loads(raw or b"{}")
                except ValueError:
                    return self._json(400, {"error": "bad json"})
                if path == "/api/device/pair":
                    if str(body.get("code", "")).replace("-", "").upper() != PAIR_CODE:
                        return self._json(400, {"error": "invalid or expired code"})
                    fake.paired.append(self.headers.get("user-agent", ""))
                    return self._json(200, {"token": TOKEN, "device": "Smoke PC"})
                if not self._authed():
                    return
                if path == "/api/device/uploads":
                    sid = str(body.get("name", "session"))[:40]
                    sess = fake.sessions.setdefault(sid, {"name": body.get("name"), "files": {}, "complete": False})
                    out = []
                    for f in body.get("files") or []:
                        kind = "sim" if f["name"].endswith(".lbsim") else "video" if f["name"].endswith(".mp4") else f["name"].rsplit(".", 1)[-1]
                        cur = sess["files"].get(kind)
                        if body.get("replace") or not cur or cur["size"] != f["size"]:
                            cur = sess["files"][kind] = {"name": f["name"], "size": int(f["size"]), "data": b""}
                        out.append({"kind": kind, "name": f["name"], "size": cur["size"], "received": len(cur["data"])})
                    return self._json(200, {"session": sid, "chunkSize": fake.chunk_size, "files": out})
                parts = path.split("/")
                if len(parts) == 6 and parts[5] == "complete" and parts[4] in fake.sessions:
                    sess = fake.sessions[parts[4]]
                    if any(len(f["data"]) != f["size"] for f in sess["files"].values()):
                        return self._json(409, {"error": "incomplete"})
                    sess["complete"] = True
                    return self._json(200, {"ok": True, "url": f"/sessions/{parts[4]}"})
                return self._json(404, {"error": "not found"})

            def do_GET(self):
                u = urlparse(self.path)
                if not self._authed():
                    return
                if u.path == "/api/device/sim/stars" and fake.stars_supported:
                    names = [n for n in ((parse_qs(u.query).get("sessions") or [""])[0]).split(",") if n][:50]
                    fake.star_requests.append(names)
                    return self._json(200, {n: sorted(fake.stars[n]) for n in names if n in fake.stars})
                return self._json(404, {"error": "not found"})

            def do_PUT(self):
                u = urlparse(self.path)
                parts = u.path.split("/")
                data = self._body()
                if not self._authed():
                    return
                if len(parts) != 6 or parts[4] not in fake.sessions or parts[5] not in fake.sessions[parts[4]]["files"]:
                    return self._json(404, {"error": "not found"})
                f = fake.sessions[parts[4]]["files"][parts[5]]
                off = int((parse_qs(u.query).get("offset") or ["0"])[0])
                if off != len(f["data"]) or len(data) > fake.chunk_size or off + len(data) > f["size"]:
                    return self._json(409, {"received": len(f["data"])})
                f["data"] += data
                return self._json(200, {"received": len(f["data"])})

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, name="fake-lapboard", daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.httpd.shutdown()
        self.httpd.server_close()
