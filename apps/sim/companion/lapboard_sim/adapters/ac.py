"""Assetto Corsa: JSON datagrams from the Lapboard in-game app on 127.0.0.1 (lapboard_core.py)."""
import json
import socket
import time

from .base import Adapter

MAX_DATAGRAM = 65507


class ACAdapter(Adapter):
    name = "ac"

    def __init__(self, sink, status=None, port=9777, host="127.0.0.1"):
        super().__init__(sink, status)
        self.port = port
        self.host = host
        self.sock = None
        self.app_version = None

    def bind(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind((self.host, self.port))
        s.settimeout(0.5)
        self.sock = s
        return s

    def run(self):
        if self.sock is None:
            self.bind()
        while not self.stop_ev.is_set():
            try:
                data, addr = self.sock.recvfrom(MAX_DATAGRAM)
            except socket.timeout:
                continue
            except OSError:
                if self.stop_ev.is_set():
                    break
                time.sleep(0.2)
                continue
            rt = time.monotonic()
            try:
                m = json.loads(data.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                continue
            if not isinstance(m, dict):
                continue
            m["rt"] = rt
            self.last_seen = rt
            if m.get("m") == "hello":
                self.app_version = m.get("app")
                try:
                    st = self.status() or {}
                    self.sock.sendto(json.dumps({"m": "ack", **st}).encode(), addr)
                except OSError:
                    pass
            try:
                self.sink(m)
            except Exception as e:  # one malformed frame (a string lap, a list for ch) must not end the listener
                if not getattr(self, "_bad_logged", False):
                    self._bad_logged = True
                    print(f"lapboard-sim: dropped a malformed datagram ({type(e).__name__}: {e})", flush=True)
        try:
            self.sock.close()
        except OSError:
            pass
