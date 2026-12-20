"""Offline upload queue (docs/spec/sim.md, "Upload"). Each finished session is a folder under
<app dir>/queue with a manifest; a worker thread uploads them oldest first, resuming partial
uploads, and waits (backing off up to 5 minutes) while the server can't be reached."""
import json
import os
import shutil
import threading
import time

from .api import ApiError, Client, Offline


class UploadQueue:
    def __init__(self, root: str, client_factory, log=print, on_change=None, keep_days=7):
        self.root = root
        os.makedirs(root, exist_ok=True)
        self.client_factory = client_factory
        self.log = log
        self.on_change = on_change or (lambda: None)
        self.keep_days = keep_days
        self.wake = threading.Event()
        self.stop_ev = threading.Event()
        self.progress: dict[str, tuple[int, int]] = {}
        self.thread = threading.Thread(target=self.run, name="upload-queue", daemon=True)

    def start(self):
        self.thread.start()

    def stop(self):
        self.stop_ev.set()
        self.wake.set()

    # -------------------------------------------------------------- items
    def add(self, name: str, files: list[str], meta: dict | None = None, replace: bool = False) -> str:
        d = os.path.join(self.root, name)
        os.makedirs(d, exist_ok=True)
        man = {"name": name, "files": [os.path.abspath(f) for f in files], "created": time.time(), "status": "queued", "attempts": 0,
               "error": "", "meta": meta or {}, "replace": replace}
        self._write(d, man)
        self.wake.set()
        self.on_change()
        return d

    def items(self) -> list[dict]:
        out = []
        for n in sorted(os.listdir(self.root)):
            m = self._read(os.path.join(self.root, n))
            if m:
                m["progress"] = self.progress.get(n)
                out.append(m)
        out.sort(key=lambda m: m.get("created", 0))
        return out

    def retry(self, name: str):
        d = os.path.join(self.root, name)
        m = self._read(d)
        if m:
            m["status"] = "queued"
            m["error"] = ""
            self._write(d, m)
            self.wake.set()

    def _read(self, d):
        try:
            with open(os.path.join(d, "manifest.json")) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def _write(self, d, m):
        tmp = os.path.join(d, "manifest.json.tmp")
        with open(tmp, "w") as f:
            json.dump(m, f, indent=1)
        os.replace(tmp, os.path.join(d, "manifest.json"))

    # -------------------------------------------------------------- worker
    def run(self):
        backoff = 5.0
        while not self.stop_ev.is_set():
            pending = [m for m in self.items() if m["status"] in ("queued", "uploading", "offline")]
            if not pending:
                self.cleanup()
                self.wake.wait(30)
                self.wake.clear()
                continue
            m = pending[0]
            d = os.path.join(self.root, m["name"])
            client: Client | None = self.client_factory()
            if client is None or not client.token:
                m["status"], m["error"] = "offline", "Not paired yet: pair this PC in the companion."
                self._write(d, m)
                self.on_change()
                self.wake.wait(10)
                self.wake.clear()
                continue
            m["status"] = "uploading"
            m["attempts"] = m.get("attempts", 0) + 1
            self._write(d, m)
            self.on_change()
            try:
                files = [f for f in m["files"] if os.path.exists(f)]

                def prog(sent, total, n=m["name"]):
                    self.progress[n] = (sent, total)
                    self.on_change()

                # a re-upload (more laps pushed) replaces what the server has; a resume continues it
                r = client.upload(m["name"], files, prog, replace=bool(m.get("replace")) and m.get("attempts", 1) <= 1)
                m["status"], m["error"], m["done_at"], m["url"] = "done", "", time.time(), r.get("url", "")
                self.log(f"uploaded {m['name']}")
                backoff = 5.0
            except Offline as e:
                m["status"], m["error"] = "offline", f"Waiting for the network ({e})"
                self._write(d, m)
                self.on_change()
                self.wake.wait(backoff)
                self.wake.clear()
                backoff = min(300.0, backoff * 2)
                continue
            except ApiError as e:
                # 5xx and 429: try again later; 4xx: the server refused it, show why.
                if e.status >= 500 or e.status == 429:
                    m["status"], m["error"] = "offline", f"Server busy ({e.status}): retrying"
                    self._write(d, m)
                    self.wake.wait(backoff)
                    self.wake.clear()
                    backoff = min(300.0, backoff * 2)
                    continue
                m["status"], m["error"] = "failed", str(e)
                self.log(f"upload of {m['name']} refused: {e}")
            except Exception as e:  # disk errors and the like
                m["status"], m["error"] = "failed", f"{type(e).__name__}: {e}"
            self.progress.pop(m["name"], None)
            self._write(d, m)
            self.on_change()

    def cleanup(self):
        """Uploaded sessions' folders go after the retention period (local clips included)."""
        cut = time.time() - self.keep_days * 86400
        for m in self.items():
            if m["status"] == "done" and m.get("done_at", 0) < cut:
                shutil.rmtree(os.path.join(self.root, m["name"]), ignore_errors=True)
                sess = m.get("meta", {}).get("session_dir")
                if sess:
                    shutil.rmtree(sess, ignore_errors=True)
