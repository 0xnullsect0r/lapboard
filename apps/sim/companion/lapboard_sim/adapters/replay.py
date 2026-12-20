"""Plays a .lbsim file back as if the sim were sending it (tests, demos and the CI smoke test)."""
import gzip
import json
import time

from .base import Adapter


def messages(doc: dict, sid: str = "replay"):
    """The adapter messages a .lbsim's session would have produced, with session-relative times `t`."""
    hello = {"m": "hello", "sid": sid, "sim": doc.get("sim", "ac"), "app": doc.get("appVersion", "replay"), "simVersion": doc.get("simVersion", ""),
             "track": doc["track"]["key"], "layout": doc["track"].get("layout", ""), "trackName": doc["track"].get("name"),
             "lengthM": doc["track"].get("lengthM"), "sectors": doc["track"].get("sectorCount"), "car": doc["car"]["key"], "carName": doc["car"].get("name")}
    out = [(0.0, hello)]
    laps = sorted(doc.get("laps") or [], key=lambda l: l["startT"])
    crossings = []
    if laps:
        crossings.append((laps[0]["startT"], None))
        for l in laps:
            crossings.append((l["endT"], l))
    ci = 0
    lapcount = 0
    ch = doc.get("ch") or {}
    for i, t in enumerate(doc["t"]):
        while ci < len(crossings) and crossings[ci][0] <= t:
            ct, l = crossings[ci]
            lt = int(round((t - ct) * 1000))
            if l is not None:
                lapcount += 1
            out.append((t, {"m": "lap", "sid": sid, "num": lapcount, "timeS": l["timeS"] if l else 0, "sectors": l["sectors"] if l else [],
                            "valid": l["valid"] if l else True, "lt": lt}))
            if l is None:
                out[-1] = (t, {**out[-1][1], "first": True})
            ci += 1
        out.append((t, {"m": "f", "sid": sid, "q": i, "lap": lapcount, "lt": 0, "x": doc["x"][i], "y": doc["y"][i], "z": doc["z"][i],
                        "spd": doc["spd"][i], "ch": {k: v[i] for k, v in ch.items()}}))
    out.append((doc["t"][-1] + 0.05, {"m": "end", "sid": sid}))
    return out


class ReplayAdapter(Adapter):
    name = "replay"

    def __init__(self, sink, path: str, speed: float = 1.0, status=None):
        super().__init__(sink, status)
        self.path = path
        self.speed = speed

    def run(self):
        with gzip.open(self.path, "rt") as f:
            doc = json.load(f)
        t0 = time.monotonic()
        for t, m in messages(doc):
            if self.stop_ev.is_set():
                return
            due = t0 + t / self.speed if self.speed > 0 else time.monotonic()
            while self.speed > 0 and time.monotonic() < due and not self.stop_ev.is_set():
                time.sleep(min(0.01, due - time.monotonic()))
            m = dict(m)
            # with speed 0 (as fast as possible) the clock is synthetic: session time itself
            m["rt"] = (t0 + t) if self.speed == 0 else time.monotonic()
            self.sink(m)
