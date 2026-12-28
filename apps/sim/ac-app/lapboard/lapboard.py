# Lapboard Sim for Assetto Corsa (docs/spec/sim.md). Sends telemetry to the Lapboard Sim companion
# over UDP on 127.0.0.1 (AC's Python has no SSL, so it never talks to the internet itself).
# Python 3.3; works with and without Custom Shaders Patch.
import os
import sys
import json
import time
import traceback

APP_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, APP_DIR)
sys.path.insert(0, os.path.join(APP_DIR, "stdlib64"))

import ac  # noqa: E402
import acsys  # noqa: E402

import lapboard_core as core  # noqa: E402

# AC's Python has encodings/idna.py but not the unicodedata module it needs, and socket encodes
# every host name with "idna" (even "127.0.0.1"). Our hosts are plain ASCII: alias idna to ascii.
import codecs  # noqa: E402

try:
    "127.0.0.1".encode("idna")
except Exception:
    _ascii = codecs.lookup("ascii")
    codecs.register(lambda name: codecs.CodecInfo(_ascii.encode, _ascii.decode, name="idna") if name == "idna" else None)

try:
    import socket
except Exception:  # no _socket: the app shows why and does nothing else
    socket = None

try:
    import mmap
except Exception:
    mmap = None

try:  # the star hotkey (Windows / Wine): user32.GetAsyncKeyState; without it only the button stars
    import ctypes
    _user32 = ctypes.windll.user32
except Exception:
    _user32 = None

APP = None
state = {"sock": None, "sid": None, "seq": 0, "last_hello": 0.0, "ack": None, "ack_at": 0.0, "laps": core.LapTracker(),
         "sampler": core.Sampler(), "pause": core.PauseTracker(), "star_keys": None, "star_edge": core.KeyEdge(), "phys": None, "graph": None, "static_shm": None, "static": {}, "hello": None, "last_lap": None, "err": None}
ui = {}


def log(msg):
    try:
        ac.log("Lapboard: " + str(msg))
    except Exception:
        pass


def open_shm(name, size):
    if mmap is None:
        return None
    try:
        return mmap.mmap(0, size, "Local\\" + name)
    except Exception as e:
        log("shared memory %s: %s" % (name, e))
        return None


def read_shm(m, size):
    if m is None:
        return b""
    try:
        m.seek(0)
        return m.read(size)
    except Exception:
        return b""


def ui_json(path):
    for enc in ("utf-8-sig", "latin-1"):
        try:
            with open(path, encoding=enc) as f:
                return json.loads(f.read(), strict=False)
        except Exception:
            continue
    return {}


def session_info():
    car = ac.getCarName(0)
    track = ac.getTrackName(0)
    layout = ac.getTrackConfiguration(0) or ""
    base = os.path.join(os.getcwd(), "content")
    cj = ui_json(os.path.join(base, "cars", car, "ui", "ui_car.json"))
    tj = ui_json(os.path.join(base, "tracks", track, "ui", layout, "ui_track.json")) if layout else ui_json(os.path.join(base, "tracks", track, "ui", "ui_track.json"))
    st = state["static"]
    sectors = st.get("sectorCount") or 0
    return {
        "m": "hello", "v": core.PROTOCOL, "app": core.APP_VERSION, "sim": "ac", "sid": state["sid"],
        "simVersion": (st.get("acVersion") or "") + (" CSP" if os.path.isdir(os.path.join(os.getcwd(), "extension")) else ""),
        "track": track, "layout": layout, "trackDir": os.path.join(base, "tracks", track), "trackName": tj.get("name") or track, "lengthM": round(float(ac.getTrackLength(0) or 0), 1),
        "car": car, "carName": cj.get("name") or car, "sectors": sectors if 0 < sectors <= 64 else None,
    }


def send(msg):
    s = state["sock"]
    if s is None:
        return
    try:
        s.sendto(core.encode(msg), ("127.0.0.1", core.PORT))
    except Exception:
        pass


def poll_ack():
    s = state["sock"]
    if s is None:
        return
    for _ in range(8):
        try:
            data, _addr = s.recvfrom(4096)
        except Exception:
            return
        try:
            m = json.loads(data.decode("utf-8"))
        except Exception:
            continue
        if m.get("m") == "ack":
            state["ack"] = m
            state["ack_at"] = time.time()


def read_ini():
    """lapboard.ini next to the app (optional): [lapboard] star_key = ctrl+shift+s | none."""
    try:
        import configparser
        cp = configparser.ConfigParser()
        cp.read(os.path.join(APP_DIR, "lapboard.ini"))
        return dict(cp.items("lapboard")) if cp.has_section("lapboard") else {}
    except Exception:
        return {}


def ac_is_foreground():
    try:
        pid = ctypes.c_ulong(0)
        _user32.GetWindowThreadProcessId(_user32.GetForegroundWindow(), ctypes.byref(pid))
        return pid.value == os.getpid()
    except Exception:
        return True


def poll_star_key():
    keys = state["star_keys"]
    if not keys or _user32 is None:
        return
    try:
        held = all(_user32.GetAsyncKeyState(k) & 0x8000 for k in keys) and ac_is_foreground()
    except Exception:
        state["star_keys"] = None  # no working GetAsyncKeyState here: button only
        return
    if state["star_edge"].update(held):
        on_star()


def on_star(*args):
    lap = state["laps"].lap_count
    send({"m": "star", "sid": state["sid"], "lap": lap})
    if "star" in ui:
        ac.setText(ui["star"], "Kept: lap %s" % lap if lap is not None else "Kept")


def acMain(ac_version):
    global APP
    APP = ac.newApp("Lapboard")
    ac.setSize(APP, 230, 136)
    ac.setTitle(APP, "Lapboard")
    ui["status"] = ac.addLabel(APP, "Starting…")
    ac.setPosition(ui["status"], 10, 30)
    ui["lap"] = ac.addLabel(APP, "")
    ac.setPosition(ui["lap"], 10, 52)
    ui["star"] = ac.addButton(APP, "Keep this lap")
    ac.setPosition(ui["star"], 10, 80)
    ac.setSize(ui["star"], 210, 26)
    ac.addOnClickedListener(ui["star"], on_star)
    ui["upd"] = ac.addLabel(APP, "")
    ac.setPosition(ui["upd"], 10, 110)
    state["star_keys"] = core.parse_hotkey(read_ini().get("star_key", core.DEFAULT_STAR_KEY))
    state["sid"] = "%x%04x" % (int(time.time()), os.getpid() & 0xFFFF)
    if socket is None:
        state["err"] = "Missing stdlib64/_socket.pyd: reinstall the app."
        return "Lapboard"
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setblocking(False)
        s.bind(("127.0.0.1", 0))
        state["sock"] = s
    except Exception as e:
        state["err"] = "UDP: %s" % e
    state["phys"] = open_shm("acpmf_physics", core.PHYS_SIZE)
    state["graph"] = open_shm("acpmf_graphics", core.GRAPH_SIZE)
    state["static_shm"] = open_shm("acpmf_static", core.STATIC_SIZE)
    return "Lapboard"


def car_state():
    g = ac.getCarState
    st = {
        "pos": g(0, acsys.CS.WorldPosition), "speed": g(0, acsys.CS.SpeedMS), "gas": g(0, acsys.CS.Gas), "brake": g(0, acsys.CS.Brake),
        "clutch": g(0, acsys.CS.Clutch), "steer": g(0, acsys.CS.Steer), "gear": g(0, acsys.CS.Gear), "rpm": g(0, acsys.CS.RPM),
        "accG": g(0, acsys.CS.AccG), "lapCount": g(0, acsys.CS.LapCount), "lapTime": g(0, acsys.CS.LapTime),
        "spline": g(0, acsys.CS.NormalizedSplinePosition), "invalid": g(0, acsys.CS.LapInvalidated), "boost": g(0, acsys.CS.TurboBoost),
    }
    try:
        st["pit"] = bool(ac.isCarInPitline(0))
    except Exception:
        pass
    return st


def acUpdate(delta_t):
    if state["err"]:
        ac.setText(ui["status"], state["err"])
        return
    try:
        now = time.time()
        poll_ack()
        if now - state["last_hello"] > 2.0:
            state["last_hello"] = now
            if state["hello"] is None or not state["static"].get("acVersion"):
                # AC fills the static block only after acMain, so read it until it's there
                state["static"] = core.static_info(read_shm(state["static_shm"], core.STATIC_SIZE))
                state["hello"] = session_info()
            send(state["hello"])
        gr = core.unpack(read_shm(state["graph"], core.GRAPH_SIZE), core.GRAPH)
        live = gr.get("status", core.STATUS_LIVE) == core.STATUS_LIVE
        pev = state["pause"].update(gr.get("status", core.STATUS_LIVE))
        if pev:
            pev["sid"] = state["sid"]
            send(pev)
        poll_star_key()
        cs = car_state()
        ev = state["laps"].update(int(cs["lapCount"]), bool(cs["invalid"]), int(ac.getCarState(0, acsys.CS.LastLap)), list(ac.getLastSplits(0) or []))
        if ev:
            ev["sid"] = state["sid"]
            # ms since the line was crossed: the companion dates the crossing on its own clock with it
            ev["lt"] = int(cs["lapTime"])
            send(ev)
            state["last_lap"] = ev
        if live and state["sampler"].tick(delta_t):
            phys = core.unpack(read_shm(state["phys"], core.PHYS_SIZE), core.PHYS)
            state["seq"] += 1
            send(core.build_frame(state["sid"], state["seq"], cs, phys, state["static"].get("ers", False)))
        ack = state["ack"]
        ac.setText(ui["status"], core.status_text(ack, now - state["ack_at"]))
        ac.setText(ui["upd"], core.update_text(ack))
        ll = state["last_lap"]
        if ll:
            t = ll["timeS"]
            ac.setText(ui["lap"], "Last lap %d:%06.3f%s" % (int(t // 60), t % 60, "" if ll["valid"] else " (invalid)"))
    except Exception:
        state["err"] = "Error: see AC log"
        log(traceback.format_exc())


def acShutdown():
    send({"m": "end", "sid": state["sid"]})
