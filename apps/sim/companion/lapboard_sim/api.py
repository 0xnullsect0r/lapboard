"""Lapboard's device API (docs/upload-protocol.md): pairing and resumable chunked uploads. Standard
library only (urllib), so the frozen .exe has nothing extra to bundle."""
import json
import os
import ssl
import urllib.error
import urllib.request

from . import USER_AGENT


class ApiError(Exception):
    def __init__(self, status: int, message: str, body: dict | None = None):
        super().__init__(message)
        self.status = status
        self.body = body or {}


class Offline(Exception):
    """The server couldn't be reached (no network, DNS, timeout): keep the upload queued."""


def _ctx():
    try:
        import certifi  # bundled in the frozen builds

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


class Client:
    def __init__(self, server: str, token: str | None = None, timeout: float = 60):
        self.server = server.rstrip("/")
        self.token = token
        self.timeout = timeout
        self.ctx = _ctx()

    def _req(self, method: str, path: str, body=None, data: bytes | None = None, headers=None, timeout=None):
        h = {"accept": "application/json", "user-agent": USER_AGENT}
        if self.token:
            h["authorization"] = f"Bearer {self.token}"
        if body is not None:
            data = json.dumps(body).encode()
            h["content-type"] = "application/json"
        h.update(headers or {})
        req = urllib.request.Request(self.server + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout, context=self.ctx if self.server.startswith("https") else None) as r:
                raw = r.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                b = json.loads(raw)
            except ValueError:
                b = {"error": raw.decode(errors="replace")[:300]}
            raise ApiError(e.code, str(b.get("error") or f"HTTP {e.code}"), b) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            raise Offline(str(e)) from None

    # -------------------------------------------------------------- pairing
    def pair(self, code: str) -> dict:
        """Trades a pairing code from Settings → Devices → Pair a sim PC for a device token."""
        r = self._req("POST", "/api/device/pair", {"code": code.strip()})
        self.token = r["token"]
        return r

    def me(self) -> dict:
        return self._req("GET", "/api/device/me")

    def sim_info(self, sim: str, track: str, layout: str, car: str) -> dict:
        """Personal best (valid laps) on this sim track and car, and the server's clip limits."""
        from urllib.parse import urlencode

        return self._req("GET", "/api/device/sim?" + urlencode({"sim": sim, "track": track, "layout": layout, "car": car}))

    def sim_stars(self, names: list[str]) -> dict[str, list[int]]:
        """Laps starred on the website, per session name (the upload name), for the device's user's
        sim sessions among `names` (at most 50 per call). Sessions the server doesn't have are left out.
        Older servers answer 404 (ApiError)."""
        from urllib.parse import urlencode

        r = self._req("GET", "/api/device/sim/stars?" + urlencode({"sessions": ",".join(names[:50])}))
        return {str(k): [int(x) for x in v] for k, v in r.items() if isinstance(v, list)}

    # -------------------------------------------------------------- uploads
    def upload(self, name: str, files: list[str], progress=None, replace: bool = False, started=None) -> dict:
        """Uploads `files` (paths) as one session called `name`; resumes whatever the server already
        has. progress(sent_bytes, total_bytes) after every chunk; started() once the server has accepted the
        start (so a replace has happened). Returns the complete response."""
        meta = [{"name": os.path.basename(p), "size": os.path.getsize(p)} for p in files]
        body = {"name": name, "files": meta}
        if replace:
            body["replace"] = True  # a changed session: send everything again
        start = self._req("POST", "/api/device/uploads", body)
        sid = start["session"]
        if started:
            started()
        chunk = int(start.get("chunkSize") or 8 * 1024 * 1024)
        by_name = {os.path.basename(p): p for p in files}
        total = sum(m["size"] for m in meta)
        sent = sum(f["received"] for f in start["files"])
        if progress:
            progress(sent, total)
        from urllib.parse import quote

        for f in start["files"]:
            path = by_name[f["name"]]
            off = int(f["received"])
            size = int(f["size"])
            with open(path, "rb") as fh:
                while off < size:
                    fh.seek(off)
                    buf = fh.read(chunk)
                    try:
                        r = self._req("PUT", f"/api/device/uploads/{quote(sid)}/{f['kind']}?offset={off}", data=buf,
                                      headers={"content-type": "application/octet-stream"}, timeout=300)
                        new = int(r["received"])
                    except ApiError as e:
                        if e.status == 409 and "received" in e.body:
                            new = int(e.body["received"])
                        else:
                            raise
                    sent += new - off
                    off = new
                    if progress:
                        progress(sent, total)
        return self._req("POST", f"/api/device/uploads/{quote(sid)}/complete", {})
