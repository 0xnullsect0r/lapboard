"""Offline upload queue (docs/spec/sim.md, "Upload"). Each finished session is a folder under
<app dir>/queue with a manifest; a worker thread uploads them oldest first, resuming partial
uploads, and waits (backing off up to 5 minutes) while the server can't be reached.

Each item has a lock (`lock(name)`). The upload thread holds it for the whole upload, so nothing
rewrites an item's files or manifest while they are being sent: `Companion.push_laps` takes it
without waiting and, when the item is busy, leaves a `pending_push.json` next to the manifest; the
queue calls `on_idle(name)` once the upload is over so the push runs then."""
import json
import os
import shutil
import threading
import time

from .api import ApiError, Client, Offline


class UploadQueue:
    def __init__(self, root: str, client_factory, log=print, on_change=None, keep_days=7, on_idle=None):
        self.root = root
        os.makedirs(root, exist_ok=True)
        self.client_factory = client_factory
        self.log = log
        self.on_change = on_change or (lambda: None)
        self.keep_days = keep_days
        self.wake = threading.Event()
        self.stop_ev = threading.Event()
        self.progress: dict[str, tuple[int, int]] = {}
        self.on_idle = on_idle or (lambda name: None)
        self._locks: dict[str, threading.RLock] = {}
        self._locks_guard = threading.Lock()
        self.uploading: str | None = None
        self.thread = threading.Thread(target=self.run, name="upload-queue", daemon=True)

    def start(self):
        self.thread.start()

    def stop(self):
        self.stop_ev.set()
        self.wake.set()

    # -------------------------------------------------------------- items
    def lock(self, name: str) -> threading.RLock:
        with self._locks_guard:
            return self._locks.setdefault(name, threading.RLock())

    def add(self, name: str, files: list[str], meta: dict | None = None, replace: bool = False) -> str:
        d = os.path.join(self.root, name)
        with self.lock(name):
            os.makedirs(d, exist_ok=True)
            old = self._read(d) or {}
            man = {"name": name, "files": [os.path.abspath(f) for f in files], "created": old.get("created") or time.time(), "status": "queued",
                   "attempts": 0, "error": "", "meta": meta or {}, "replace": replace, "rev": int(old.get("rev", 0)) + 1}
            self._write(d, man)
        self.wake.set()
        self.on_change()
        return d

    # ---------------------------------------------------------- pushes waiting for an upload to end
    def _pending_path(self, name):
        return os.path.join(self.root, name, "pending_push.json")

    def defer_push(self, name: str, laps: list[int]):
        """Remembers laps to push into `name` once its upload is over (survives a restart)."""
        with self._locks_guard:
            want = sorted(set(self.pending_push(name)) | set(int(x) for x in laps))
            tmp = self._pending_path(name) + ".tmp"
            with open(tmp, "w") as f:
                json.dump(want, f)
            os.replace(tmp, self._pending_path(name))

    def pending_push(self, name: str) -> list[int]:
        try:
            with open(self._pending_path(name)) as f:
                return [int(x) for x in json.load(f)]
        except (OSError, ValueError, TypeError):
            return []

    def take_pending_push(self, name: str) -> list[int]:
        with self._locks_guard:
            laps = self.pending_push(name)
            try:
                os.remove(self._pending_path(name))
            except OSError:
                pass
            return laps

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
        lk = self.lock(name)
        if not lk.acquire(blocking=False):
            return  # uploading right now
        try:
            d = os.path.join(self.root, name)
            m = self._read(d)
            if m:
                m["status"] = "queued"
                m["error"] = ""
                self._write(d, m)
                self.wake.set()
        finally:
            lk.release()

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
            name = pending[0]["name"]
            with self.lock(name):
                wait = self._upload_one(name)
            if self.pending_push(name):
                try:
                    self.on_idle(name)
                except Exception as e:
                    self.log(f"push into {name} failed: {e}")
            if wait == "ok":
                backoff = 5.0
            elif wait in ("backoff", "unpaired"):
                self.wake.wait(backoff if wait == "backoff" else 10.0)
                self.wake.clear()
                if wait == "backoff":
                    backoff = min(300.0, backoff * 2)

    def _upload_one(self, name: str):
        """One attempt at `name`, under its lock: "ok", "backoff" (try again later), "unpaired", or None."""
        d = os.path.join(self.root, name)
        m = self._read(d)  # fresh: a push may have rewritten it while we waited for the lock
        if not m or m.get("status") not in ("queued", "uploading", "offline"):
            return None
        client: Client | None = self.client_factory()
        if client is None or not client.token:
            m["status"], m["error"] = "offline", "Not paired yet: pair this PC in the companion."
            self._write(d, m)
            self.on_change()
            return "unpaired"
        m["status"] = "uploading"
        m["attempts"] = m.get("attempts", 0) + 1
        m["last_attempt"] = time.time()
        self._write(d, m)
        self.on_change()
        self.uploading = name
        result = None
        try:
            files = [f for f in m["files"] if os.path.exists(f)]

            def prog(sent, total, n=name):
                self.progress[n] = (sent, total)
                self.on_change()

            def started(m=m, d=d):
                # the server has replaced its copy: later attempts resume this one instead of starting over
                if m.get("replace"):
                    m["replace"] = False
                    self._write(d, m)

            # a re-upload (more laps pushed) replaces what the server has until the server has seen
            # the replace (an attempt that never reached it, offline, doesn't count); a resume continues it
            r = client.upload(name, files, prog, replace=bool(m.get("replace")), started=started)
            m["status"], m["error"], m["done_at"], m["url"] = "done", "", time.time(), r.get("url", "")
            self.log(f"uploaded {name}")
            result = "ok"
        except Offline as e:
            m["status"], m["error"] = "offline", f"Waiting for the network ({e})"
            result = "backoff"
        except ApiError as e:
            # 5xx and 429: try again later; 4xx: the server refused it, show why.
            if e.status >= 500 or e.status == 429:
                m["status"], m["error"] = "offline", f"Server busy ({e.status}): retrying"
                result = "backoff"
            else:
                m["status"], m["error"] = "failed", str(e)
                self.log(f"upload of {name} refused: {e}")
        except Exception as e:  # disk errors and the like
            m["status"], m["error"] = "failed", f"{type(e).__name__}: {e}"
        finally:
            self.uploading = None
        self.progress.pop(name, None)
        self._write(d, m)
        self.on_change()
        return result

    def cleanup(self, now: float | None = None):
        """Uploaded sessions' folders go after the retention period (local clips and the recording
        included); so do failed ones, counted from their last attempt (they can be retried until then)."""
        cut = (now or time.time()) - self.keep_days * 86400
        for m in self.items():
            if m["status"] == "done":
                when = m.get("done_at", 0)
            elif m["status"] == "failed":
                when = m.get("last_attempt") or m.get("created", 0)
            else:
                continue
            if when >= cut or self.pending_push(m["name"]):
                continue
            lk = self.lock(m["name"])
            if not lk.acquire(blocking=False):
                continue
            try:
                shutil.rmtree(os.path.join(self.root, m["name"]), ignore_errors=True)
                sess = m.get("meta", {}).get("session_dir")
                if sess:
                    shutil.rmtree(sess, ignore_errors=True)
            finally:
                lk.release()
