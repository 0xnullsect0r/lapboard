"""Turns the adapter's messages into sessions (docs/spec/sim.md, "Companion").

Every message carries `rt`, the companion's monotonic receipt time. Telemetry and video share that
clock: a sample's time is its receipt time, and a lap's start/end are dated on it from the sim's own
"time since the line" counter (crossing = receipt - lt), so lap boundaries are exact to the
millisecond while lap *times* are the sim's own numbers, unchanged.
"""
import bisect
import gzip
import json
import os
import threading
import time
import uuid
from dataclasses import dataclass, field

from . import VERSION

IDLE_END_S = 20.0       # no message at all for this long: the game is gone, close the session
MIN_SAMPLES = 40        # shorter than ~2 s of driving: not worth a session
FIRST_LAP_MIN = 0.95     # a session's first lap counts only if this much of the track was driven
FIRST_LAP_STILL_S = 5.0  # ... and the car didn't sit on the grid longer than this with the lap clock running
STAR_WINDOW_S = 15.0    # "keep this lap" within this long after a crossing keeps the lap just finished


@dataclass
class Lap:
    num: int
    startT: float
    endT: float
    timeS: float
    valid: bool
    sectors: list
    starred: bool = False


@dataclass
class Session:
    sid: str
    uuid: str
    hello: dict
    t0: float                       # monotonic time of the first sample
    started_at: float               # unix time of the first sample
    t: list = field(default_factory=list)
    x: list = field(default_factory=list)
    y: list = field(default_factory=list)
    z: list = field(default_factory=list)
    spd: list = field(default_factory=list)
    ch: dict = field(default_factory=dict)
    laps: list = field(default_factory=list)
    last_crossing: float | None = None   # session seconds
    last_crossing_rt: float = 0.0
    clock_start: float | None = None     # session seconds when the sim's lap clock last started
    last_lt: int | None = None
    lap_count: int | None = None
    star_next: bool = False
    last_rt: float = 0.0
    lap_inv_frames: int = 0             # frames of the lap in progress the sim flagged invalid

    def to_lbsim(self, clips=None, video=None, centerline=None) -> dict:
        h = self.hello
        doc = {
            "v": 1, "sim": h.get("sim", "ac"), "simVersion": h.get("simVersion", ""), "appVersion": h.get("app", ""),
            "companionVersion": VERSION, "id": self.uuid,
            "track": {"key": h.get("track", "unknown"), "layout": h.get("layout", ""), "name": h.get("trackName") or h.get("track", ""),
                      "lengthM": h.get("lengthM") or None, "sectorCount": h.get("sectors")},
            "car": {"key": h.get("car", "unknown"), "name": h.get("carName") or h.get("car", "")},
            "startedAt": round(self.started_at, 3), "hz": 20,
            "t": self.t, "x": self.x, "y": self.y, "z": self.z, "spd": self.spd, "ch": self.ch,
            "laps": [{"num": l.num, "startT": round(l.startT, 4), "endT": round(l.endT, 4), "timeS": l.timeS, "valid": l.valid,
                      "starred": l.starred, "sectors": l.sectors} for l in self.laps],
            "clips": clips or [], "video": video or {},
        }
        if centerline:
            doc["centerline"] = centerline  # the sim's own track line (lapboard_sim/ailine.py)
        return doc


class Recorder:
    """Feed it adapter messages with `feed(msg)`; it calls `on_start(session)` when driving begins and
    `on_end(session)` when a session is over (game closed, new session, idle). Thread-safe."""

    def __init__(self, on_start=None, on_end=None, on_lap=None, clock=time.monotonic, on_pause=None):
        self.on_start = on_start
        self.on_end = on_end
        self.on_lap = on_lap
        self.on_pause = on_pause
        self.paused = False   # the game is paused (the in-game app's "pause" message); frames stop meanwhile
        self.clock = clock
        self.cur: Session | None = None
        self.hello: dict | None = None
        self.lock = threading.RLock()
        self.last_msg = 0.0

    # -------------------------------------------------------------- input
    def feed(self, m: dict):
        with self.lock:
            rt = m.get("rt", self.clock())
            self.last_msg = rt
            kind = m.get("m")
            if kind == "hello":
                if self.hello and m.get("sid") != self.hello.get("sid"):
                    self.paused = False
                if self.cur and m.get("sid") != self.cur.sid:
                    self._end()
                if self.hello and self.cur and self._context(self.hello) != self._context(m):
                    self._end()  # same AC process, different car/track
                self.hello = m
                if self.cur:
                    self.cur.hello = dict(m)  # the app may learn details (AC version, sectors) after the first one
            elif kind == "f":
                self._frame(m, rt)
            elif kind == "lap":
                self._lap(m, rt)
            elif kind == "star":
                self._star(rt)
            elif kind == "pause":
                if self.hello and m.get("sid") == self.hello.get("sid") and bool(m.get("paused")) != self.paused:
                    self.paused = bool(m.get("paused"))
                    if self.on_pause:
                        self.on_pause(self.cur, self.paused)
            elif kind == "end":
                if self.hello and m.get("sid") == self.hello.get("sid"):
                    self.paused = False
                if self.cur and m.get("sid") == self.cur.sid:
                    self._end()

    def tick(self):
        """Call about once a second: closes a session whose game went quiet."""
        with self.lock:
            if self.cur and self.clock() - self.cur.last_rt > IDLE_END_S and self.clock() - self.last_msg > IDLE_END_S:
                self._end()

    def close(self):
        with self.lock:
            self._end()

    # -------------------------------------------------------------- internals
    @staticmethod
    def _context(h):
        return (h.get("sid"), h.get("track"), h.get("layout"), h.get("car"))

    def _frame(self, m, rt):
        if self.hello is None or m.get("sid") != self.hello.get("sid"):
            return  # wait for the hello that says what's being driven
        s = self.cur
        if s is None:
            s = self.cur = Session(sid=m["sid"], uuid=str(uuid.uuid4()), hello=dict(self.hello), t0=rt, started_at=time.time())
            if self.on_start:
                self.on_start(s)
        t = round(rt - s.t0, 4)
        if s.t and t <= s.t[-1]:
            return
        lap = int(m.get("lap", 0))
        if s.lap_count is not None and lap < s.lap_count:
            s.last_crossing = None  # restarted: the next crossing starts a fresh lap
        s.lap_count = lap
        lt = int(m.get("lt", 0))
        if s.last_lt is None or lt < s.last_lt or lt == 0:
            s.clock_start = round(t - lt / 1000.0, 4)
            if s.last_crossing is None:
                s.lap_inv_frames = 0
        s.last_lt = lt
        if m.get("inv"):
            s.lap_inv_frames += 1
        n = len(s.t)
        s.t.append(t)
        s.x.append(m.get("x", 0.0))
        s.y.append(m.get("y", 0.0))
        s.z.append(m.get("z", 0.0))
        s.spd.append(m.get("spd", 0.0))
        for k, v in (m.get("ch") or {}).items():
            arr = s.ch.get(k)
            if arr is None:
                arr = s.ch[k] = [v] * n  # a channel that appears late: back-fill with its first value
            arr.append(v)
        for k, arr in s.ch.items():
            if len(arr) < n + 1:
                arr.append(arr[-1] if arr else 0)
        s.last_rt = rt

    def _lap(self, m, rt):
        s = self.cur
        if s is None or m.get("sid") != s.sid:
            return
        crossing = round(rt - s.t0 - float(m.get("lt", 0)) / 1000.0, 4)
        start = s.last_crossing if s.last_crossing is not None else self._first_lap_start(s, crossing, m)
        if start is not None and crossing > start:
            # invalid if the app says so, or if any sample of the lap carried the sim's invalid flag
            lap = Lap(num=len(s.laps) + 1, startT=start, endT=crossing, timeS=float(m["timeS"]),
                      valid=bool(m.get("valid", True)) and s.lap_inv_frames == 0,
                      sectors=[float(x) for x in m.get("sectors") or []], starred=s.star_next)
            s.star_next = False
            s.laps.append(lap)
            if self.on_lap:
                self.on_lap(s, lap)
        s.last_crossing = crossing
        s.last_crossing_rt = rt
        s.lap_inv_frames = 0

    @staticmethod
    def _first_lap_start(s, crossing, m):
        """Start of a lap with no crossing before it (a race start), from the sim's lap clock.
        None unless it was a whole lap: not joined midway, not out of the pits, and not a practice
        start, where AC's clock runs while the car waits on the grid (a 96 s lap timed as 211 s)."""
        start, time_s = s.clock_start, float(m.get("timeS") or 0)
        # The clock stops while the game is paused, so the lap can span more than its time, never less.
        if start is None or start < 0 or time_s <= 0 or crossing - start < time_s - 0.5:
            return None
        i = bisect.bisect_left(s.t, start)
        if any(s.ch.get("pit", [])[i:]):
            return None
        moving = next((t for t, v in zip(s.t[i:], s.spd[i:]) if v > 1), None)
        if moving is None or moving - start > FIRST_LAP_STILL_S:
            return None
        driven = sum(v * min(b - a, 1.0) for v, a, b in zip(s.spd[i:], s.t[i:], s.t[i + 1:]))
        if driven < FIRST_LAP_MIN * float(s.hello.get("lengthM") or 0):
            return None
        return start

    def _star(self, rt):
        s = self.cur
        if s is None:
            return
        if s.laps and rt - s.last_crossing_rt < STAR_WINDOW_S:
            s.laps[-1].starred = True
        else:
            s.star_next = True

    def _end(self):
        s, self.cur = self.cur, None
        if s is None:
            return
        if len(s.t) >= MIN_SAMPLES and self.on_end:
            self.on_end(s)


def write_lbsim(path: str, data: dict):
    tmp = path + ".part"
    with gzip.open(tmp, "wt", compresslevel=6) as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, path)
