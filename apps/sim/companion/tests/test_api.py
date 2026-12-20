"""The upload client against a fake server that speaks the upload protocol, including a 409 resume."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from lapboard_sim.api import Client

STATE = {"files": {}, "complete": False, "bump": True}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if self.path == "/api/device/uploads":
            files = []
            for f in body["files"]:
                kind = "sim" if f["name"].endswith(".lbsim") else "video"
                STATE["files"].setdefault(kind, {"size": f["size"], "data": b""})
                files.append({"kind": kind, "name": f["name"], "size": f["size"], "received": len(STATE["files"][kind]["data"])})
            return self._json(200, {"session": "S1", "chunkSize": 4, "files": files})
        if self.path.endswith("/complete"):
            STATE["complete"] = True
            return self._json(200, {"ok": True, "url": "/sessions/S1"})

    def do_PUT(self):
        kind = self.path.split("/")[5].split("?")[0]
        off = int(self.path.split("offset=")[1])
        data = self.rfile.read(int(self.headers["content-length"]))
        f = STATE["files"][kind]
        if STATE["bump"] and off == 4:
            STATE["bump"] = False
            return self._json(409, {"received": len(f["data"])})
        if off != len(f["data"]):
            return self._json(409, {"received": len(f["data"])})
        f["data"] += data
        return self._json(200, {"received": len(f["data"])})


def test_upload_resumes(tmp_path):
    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    a = tmp_path / "x.lbsim"
    a.write_bytes(b"0123456789")
    b = tmp_path / "x.mp4"
    b.write_bytes(b"abcdefg")
    c = Client(f"http://127.0.0.1:{srv.server_port}", "tok")
    seen = []
    r = c.upload("x", [str(a), str(b)], lambda s, t: seen.append((s, t)))
    srv.shutdown()
    assert r["url"] == "/sessions/S1" and STATE["complete"]
    assert STATE["files"]["sim"]["data"] == b"0123456789" and STATE["files"]["video"]["data"] == b"abcdefg"
    assert seen[-1] == (17, 17)
