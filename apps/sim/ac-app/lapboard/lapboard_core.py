# Lapboard Sim: the Assetto Corsa app's logic, kept free of the `ac` module so it can be tested
# outside the game. Python 3.3 compatible (AC's embedded Python): no f-strings, no type hints.
#
# Protocol (docs/spec/sim.md, "UDP protocol"): JSON datagrams to 127.0.0.1:9777.
#   {"m":"hello", ...session info...}         every 2 s (also the heartbeat)
#   {"m":"f", "sid", "q", ...one sample...}    20 Hz while the car is on track and not paused
#   {"m":"lap", "sid", "num", "timeS", "sectors", "valid"}   when a lap completes
#   {"m":"star", "sid", "lap"}                 the driver's "keep this lap" button or hotkey
#   {"m":"pause", "sid", "paused": bool}       the game was paused / resumed (graphics status)
#   {"m":"end", "sid"}                         the app shuts down (session over)
# The companion answers each hello with {"m":"ack", "rec": bool, "paused": bool, "paired": bool,
# "msg": str, "cv": companion version, "update": "app"|"companion" when the two releases differ}.
import json
import math
import struct

PROTOCOL = 1
APP_VERSION = "0.0.0-dev"  # stamped by release.yml / packaging/build_ac_zip.sh
PORT = 9777
HZ = 20.0

WHEELS = ("FL", "FR", "RL", "RR")

# ---------------------------------------------------------------- shared memory (acpmf_*)
# Offsets into SPageFilePhysics (all 4-byte fields), per AC's shared memory docs (v1.7).
PHYS = {
    "packet": (0, "i", 1), "gas": (4, "f", 1), "brake": (8, "f", 1), "fuel": (12, "f", 1), "gear": (16, "i", 1),
    "rpm": (20, "i", 1), "steer": (24, "f", 1), "speedKmh": (28, "f", 1), "accG": (44, "f", 3),
    "wheelSlip": (56, "f", 4), "wheelLoad": (72, "f", 4), "pressure": (88, "f", 4), "tyreWear": (120, "f", 4),
    "coreTemp": (152, "f", 4), "susp": (184, "f", 4), "drs": (200, "f", 1), "tc": (204, "f", 1),
    "heading": (208, "f", 1), "damage": (224, "f", 5), "tyresOut": (244, "i", 1), "abs": (252, "f", 1),
    "boost": (276, "f", 1), "kers": (256, "f", 1), "angVel": (296, "f", 3), "brakeTemp": (348, "f", 4), "clutch": (364, "f", 1),
}
PHYS_SIZE = 368
# SPageFileGraphic
GRAPH = {"packet": (0, "i", 1), "status": (4, "i", 1), "session": (8, "i", 1), "completedLaps": (132, "i", 1),
         "iCurrentTime": (140, "i", 1), "iLastTime": (144, "i", 1), "isInPit": (160, "i", 1),
         "sectorIndex": (164, "i", 1), "lastSectorTime": (168, "i", 1), "isInPitLane": (276, "i", 1)}
GRAPH_SIZE = 280
STATUS_OFF = 0
STATUS_REPLAY = 1
STATUS_LIVE = 2
STATUS_PAUSE = 3
# SPageFileStatic
STATIC_SIZE = 508


def unpack(buf, table):
    out = {}
    for k, (off, fmt, n) in table.items():
        if off + 4 * n > len(buf):
            continue
        v = struct.unpack_from("<" + fmt * n, buf, off)
        out[k] = v[0] if n == 1 else list(v)
    return out


def wstr(buf, off, chars):
    raw = buf[off:off + 2 * chars]
    try:
        s = raw.decode("utf-16-le")
    except UnicodeDecodeError:
        return ""
    return s.split("\x00", 1)[0]


def static_info(buf):
    if len(buf) < STATIC_SIZE:
        return {}
    has_ers, has_kers = struct.unpack_from("<ii", buf, 500)
    return {"acVersion": wstr(buf, 30, 15), "sectorCount": struct.unpack_from("<i", buf, 400)[0], "ers": bool(has_ers or has_kers)}


# ---------------------------------------------------------------- frames

def r(v, places):
    try:
        return round(float(v), places)
    except (TypeError, ValueError):
        return 0.0


def build_frame(sid, seq, state, phys, ers=False):
    """One telemetry sample. `state` comes from the ac API (always present), `phys` from shared
    memory (may be empty when it can't be opened). Units: m, m/s, 0..1 inputs, degrees steer,
    gear -1 = R, 0 = N, 1.. . `ers`: the car has a hybrid battery, so its charge (0..1) is sent."""
    f = {
        "m": "f", "sid": sid, "q": seq,
        "lap": int(state.get("lapCount", 0)), "lt": int(state.get("lapTime", 0)),
        "pos": r(state.get("spline", 0), 5), "inv": 1 if state.get("invalid") else 0,
        "x": r(state["pos"][0], 3), "y": r(state["pos"][1], 3), "z": r(state["pos"][2], 3),
        "spd": r(state.get("speed", 0), 3),
    }
    ch = {
        "thr": r(state.get("gas", 0), 3), "brk": r(state.get("brake", 0), 3), "clu": r(state.get("clutch", 0), 3),
        "steer": r(state.get("steer", 0), 1), "gear": int(state.get("gear", 1)) - 1, "rpm": int(state.get("rpm", 0)),
        "spline": r(state.get("spline", 0), 5),
    }
    acc = state.get("accG")
    if acc:
        ch["glat"] = r(acc[0], 3)
        ch["gvert"] = r(acc[1], 3)
        ch["glong"] = r(acc[2], 3)
    if "boost" in state:
        ch["boost"] = r(state["boost"], 3)
    if phys:
        ch["fuel"] = r(phys.get("fuel", 0), 2)
        ch["heading"] = r(phys.get("heading", 0), 4)
        ch["abs"] = r(phys.get("abs", 0), 2)
        ch["tc"] = r(phys.get("tc", 0), 2)
        ch["drs"] = r(phys.get("drs", 0), 1)
        if ers:
            ch["ers"] = r(phys.get("kers", 0), 3)
        ch["offtrack"] = int(phys.get("tyresOut", 0))
        av = phys.get("angVel")
        if av and len(av) == 3:
            ch["yaw"] = r(math.degrees(av[1]), 2)  # localAngularVel.y, rad/s -> deg/s (sim-channels.ts)
        dmg = phys.get("damage")
        if dmg:
            ch["damage"] = r(max(dmg), 2)
        for i, w in enumerate(WHEELS):
            for key, src, places, scale in (("tyreTemp", "coreTemp", 1, 1), ("tyrePress", "pressure", 2, 1), ("tyreWear", "tyreWear", 2, 1),
                                            ("slip", "wheelSlip", 3, 1), ("load", "wheelLoad", 0, 1), ("brakeTemp", "brakeTemp", 1, 1),
                                            ("susp", "susp", 4, 1)):
                arr = phys.get(src)
                if arr and len(arr) == 4:
                    ch[key + w] = r(arr[i] * scale, places)
    if "pit" in state:
        ch["pit"] = 1 if state["pit"] else 0
    f["ch"] = ch
    return f


def encode(msg):
    return json.dumps(msg, separators=(",", ":")).encode("utf-8")


class LapTracker(object):
    """Turns per-frame lap counters into lap-completed events with the sim's own lap and sector
    times, and keeps the 'invalid' flag per lap (AC flags a lap once and keeps it)."""

    def __init__(self):
        self.lap_count = None
        self.invalid = False

    def update(self, lap_count, invalid_now, last_lap_ms, splits_ms):
        ev = None
        if self.lap_count is None:
            self.lap_count = lap_count
        if lap_count > self.lap_count:
            ev = {"m": "lap", "num": lap_count, "timeS": round(last_lap_ms / 1000.0, 3),
                  "sectors": [round(s / 1000.0, 3) for s in splits_ms if s > 0], "valid": not self.invalid}
            self.invalid = False
        elif lap_count < self.lap_count:
            self.invalid = False  # session restarted
        self.lap_count = lap_count
        if invalid_now:
            self.invalid = True
        return ev


class Sampler(object):
    """Downsamples AC's per-frame acUpdate calls to HZ."""

    def __init__(self, hz=HZ):
        self.dt = 1.0 / hz
        self.acc = 0.0

    def tick(self, delta):
        self.acc += delta
        if self.acc >= self.dt:
            self.acc -= self.dt
            if self.acc > self.dt:  # a long stall: don't burst
                self.acc = 0.0
            return True
        return False


class PauseTracker(object):
    """Turns AC's graphics status (shared memory) into pause/resume events. Only LIVE <-> PAUSE
    counts: OFF and REPLAY are not a paused session."""

    def __init__(self):
        self.paused = False

    def update(self, status):
        if status == STATUS_PAUSE and not self.paused:
            self.paused = True
            return {"m": "pause", "paused": True}
        if status == STATUS_LIVE and self.paused:
            self.paused = False
            return {"m": "pause", "paused": False}
        return None


# ---------------------------------------------------------------- star hotkey
# AC's Python API has no keyboard hook (ac.addOnClickedListener is for the app's own buttons), so on
# Windows (and Wine/Proton) the app polls user32.GetAsyncKeyState for a key combination, only while
# AC is the foreground window. Configurable in lapboard.ini ([lapboard] star_key = ctrl+shift+s;
# "none" turns it off).
DEFAULT_STAR_KEY = "ctrl+shift+s"
_VK_NAMES = {"ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "space": 0x20, "enter": 0x0D, "tab": 0x09,
             "home": 0x24, "end": 0x23, "insert": 0x2D, "delete": 0x2E, "pageup": 0x21, "pagedown": 0x22}


def parse_hotkey(spec):
    """"ctrl+shift+s" -> [0x11, 0x10, 0x53] (Windows virtual-key codes); None if off or unknown."""
    spec = (spec or "").strip().lower()
    if not spec or spec == "none":
        return None
    out = []
    for part in spec.replace(" ", "").split("+"):
        if part in _VK_NAMES:
            out.append(_VK_NAMES[part])
        elif len(part) == 1 and (part.isalpha() or part.isdigit()):
            out.append(ord(part.upper()))
        elif part[:1] == "f" and part[1:].isdigit() and 1 <= int(part[1:]) <= 24:
            out.append(0x70 + int(part[1:]) - 1)
        else:
            return None
    return out or None


class KeyEdge(object):
    """True once each time a combination goes from not held to held."""

    def __init__(self):
        self.down = False

    def update(self, held):
        fire = bool(held) and not self.down
        self.down = bool(held)
        return fire


def status_text(ack, age_s):
    """The widget's status line from the companion's last ack (None: none yet)."""
    if not ack or age_s >= 5:
        return "Companion not running"
    if ack.get("msg"):
        return ack["msg"][:34]
    txt = ("Paused" if ack.get("paused") else "\u25cf Recording") if ack.get("rec") else "Companion connected"
    return txt + ("" if ack.get("paired", True) else " \u00b7 not paired")


def update_text(ack):
    """The widget's update hint when the app and the companion come from different releases."""
    if not ack or not ack.get("update"):
        return ""
    if ack["update"] == "app":
        return "Update app: companion is v%s" % ack.get("cv", "?")
    return "Update the Lapboard companion"
