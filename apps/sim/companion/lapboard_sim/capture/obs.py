"""OBS Studio through obs-websocket v5 (built into OBS 28+): start/stop OBS's own recording.
For people who already stream or record with OBS. A minimal RFC 6455 client, standard library only.

t0: right after StartRecord, GetRecordStatus says how long OBS has been recording (outputDuration):
t0 = time of that answer - outputDuration."""
import base64
import hashlib
import json
import os
import socket
import struct
import time
import uuid
from urllib.parse import urlparse

from .base import Capture, CaptureError


class WS:
    def __init__(self, url: str, timeout=5.0):
        u = urlparse(url)
        self.sock = socket.create_connection((u.hostname or "127.0.0.1", u.port or 4455), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET {u.path or '/'} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
               f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: obswebsocket.json\r\n\r\n")
        self.sock.sendall(req.encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise CaptureError("OBS closed the connection")
            head += chunk
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise CaptureError("OBS websocket handshake failed")
        self.buf = head.split(b"\r\n\r\n", 1)[1]

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise CaptureError("OBS closed the connection")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, obj):
        data = json.dumps(obj).encode()
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr += struct.pack(">H", n)
        else:
            hdr.append(0x80 | 127)
            hdr += struct.pack(">Q", n)
        mask = os.urandom(4)
        hdr += mask
        self.sock.sendall(bytes(hdr) + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv(self):
        while True:
            b1, b2 = self._read(2)
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            payload = self._read(n)
            op = b1 & 0x0F
            if op == 1:
                return json.loads(payload)
            if op == 8:
                raise CaptureError("OBS closed the websocket")

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


class OBSClient:
    def __init__(self, url, password=""):
        self.ws = WS(url)
        hello = self.ws.recv()
        ident = {"rpcVersion": 1, "eventSubscriptions": 0}
        auth = (hello.get("d") or {}).get("authentication")
        if auth:
            if not password:
                raise CaptureError("OBS asks for a websocket password: enter it in the companion's settings")
            secret = base64.b64encode(hashlib.sha256((password + auth["salt"]).encode()).digest()).decode()
            ident["authentication"] = base64.b64encode(hashlib.sha256((secret + auth["challenge"]).encode()).digest()).decode()
        self.ws.send({"op": 1, "d": ident})
        r = self.ws.recv()
        if r.get("op") != 2:
            raise CaptureError("OBS refused the websocket login (wrong password?)")

    def call(self, req, data=None):
        rid = str(uuid.uuid4())
        self.ws.send({"op": 6, "d": {"requestType": req, "requestId": rid, "requestData": data or {}}})
        while True:
            m = self.ws.recv()
            if m.get("op") == 7 and m["d"].get("requestId") == rid:
                st = m["d"].get("requestStatus", {})
                if not st.get("result"):
                    raise CaptureError(f"OBS {req}: {st.get('comment') or st.get('code')}")
                return m["d"].get("responseData") or {}

    def close(self):
        self.ws.close()


class OBS(Capture):
    name = "obs"
    label = "OBS Studio (websocket)"
    t0_uncertainty = 0.1
    display_latency = 0.05  # like gsr: a composited screen capture

    def __init__(self, settings, log=print):
        super().__init__(settings, log)
        self.client: OBSClient | None = None

    def available(self):
        try:
            c = OBSClient(self.s.obs_url, self.s.obs_password)
            c.call("GetVersion")
            c.close()
            return True, ""
        except (OSError, CaptureError) as e:
            return False, f"OBS not reachable at {self.s.obs_url} ({e})"

    def start(self, path):
        try:
            self.client = OBSClient(self.s.obs_url, self.s.obs_password)
            st = self.client.call("GetRecordStatus")
            if st.get("outputActive"):
                raise CaptureError("OBS is already recording")
            self.client.call("StartRecord")
            for _ in range(50):
                st = self.client.call("GetRecordStatus")
                if st.get("outputActive") and st.get("outputDuration", 0) > 0:
                    self.t0 = self.now() - st["outputDuration"] / 1000.0
                    break
                time.sleep(0.05)
            if self.t0 is None:
                raise CaptureError("OBS didn't start recording")
            self.path = "obs"  # known when it stops
        except (OSError, CaptureError) as e:
            if self.client:
                self.client.close()
            self.client = None
            raise CaptureError(str(e)) from None

    def stop(self):
        c, self.client = self.client, None
        if c is None:
            return None
        try:
            r = c.call("StopRecord")
        except CaptureError:
            r = {}
        c.close()
        p = r.get("outputPath")
        # OBS keeps its own file; the companion only reads it.
        self.path = p
        for _ in range(40):
            if p and os.path.exists(p):
                return p
            time.sleep(0.25)
        return None
