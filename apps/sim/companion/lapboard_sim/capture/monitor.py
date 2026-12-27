"""Which monitor the sim is on, so `capture_target = auto` never records a different screen
(docs/spec/sim.md, "Which monitor").

Linux: Assetto Corsa under Proton is an X11 window (also on Wayland, through XWayland, whose monitor
names are the compositor's connector names). `xwininfo` finds it, `xrandr` lists the monitors.
Windows: the window of acs.exe, its monitor's device name, and that monitor's place among the first
graphics adapter's DXGI outputs, which is the number ffmpeg's ddagrab takes."""
import re
import subprocess
import sys
from dataclasses import dataclass

GAME_TITLE = "Assetto Corsa"
GAME_CLASSES = ("acs.exe", "steam_app_244210")


@dataclass(frozen=True)
class Monitor:
    name: str
    x: int
    y: int
    w: int
    h: int
    primary: bool = False


# ---------------------------------------------------------------- X11

_MON = re.compile(r"^\s*\d+:\s+\+?(\*?)(\S+)\s+(\d+)/\d+x(\d+)/\d+\+(-?\d+)\+(-?\d+)")
_WIN = re.compile(r'^\s*0x[0-9a-f]+ (?:"(.*)"|\(has no name\)): \((.*?)\)\s+(\d+)x(\d+)\+-?\d+\+-?\d+\s+\+(-?\d+)\+(-?\d+)\s*$')


def parse_monitors(text: str) -> list[Monitor]:
    """`xrandr --listmonitors`."""
    return [Monitor(m[2], int(m[5]), int(m[6]), int(m[3]), int(m[4]), bool(m[1]))
            for m in map(_MON.match, text.splitlines()) if m]


def parse_game_window(text: str) -> tuple[int, int, int, int] | None:
    """The game's window (x, y, w, h) in `xwininfo -root -tree`. The launcher shares the game's Steam
    window class, so a window with the game's own title or program name wins, then the largest."""
    best = None
    for m in map(_WIN.match, text.splitlines()):
        if not m:
            continue
        title, classes = m[1] or "", re.findall(r'"([^"]*)"', m[2])
        w, h = int(m[3]), int(m[4])
        exact = title == GAME_TITLE or "acs.exe" in classes
        if w < 320 or h < 200 or not (exact or any(c in GAME_CLASSES for c in classes)):
            continue
        key = (exact, w * h)
        if best is None or key > best[0]:
            best = (key, (int(m[5]), int(m[6]), w, h))
    return best[1] if best else None


def monitor_of(win: tuple[int, int, int, int], monitors: list[Monitor]) -> Monitor | None:
    """The monitor showing most of the window."""
    x, y, w, h = win

    def overlap(m: Monitor) -> int:
        return max(0, min(x + w, m.x + m.w) - max(x, m.x)) * max(0, min(y + h, m.y + m.h) - max(y, m.y))

    best = max(monitors, key=overlap, default=None)
    return best if best and overlap(best) > 0 else None


def _out(cmd: list[str]) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def x11_monitors() -> list[Monitor]:
    return parse_monitors(_out(["xrandr", "--listmonitors"]))


def pick_x11(monitors: list[Monitor], log=print) -> Monitor | None:
    """The game's monitor, else the primary one (None when X11 doesn't say)."""
    win = parse_game_window(_out(["xwininfo", "-root", "-tree"])) if monitors else None
    m = monitor_of(win, monitors) if win else None
    if m:
        log(f"capture: the game is on monitor {m.name}")
        return m
    m = next((m for m in monitors if m.primary), None)
    if len(monitors) > 1:
        log(f"capture: couldn't tell which monitor the game is on; using {m.name if m else 'the first one'} (Settings → Monitor picks one)")
    return m


# ------------------------------------------------------------ Windows

def win_game_device() -> tuple[str | None, bool]:
    """(device name like `\\\\.\\DISPLAY2`, whether the game's window was found): the game's monitor,
    else the primary one."""
    import ctypes
    from ctypes import wintypes as wt

    user32, kernel32 = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")

    class MONITORINFOEXW(ctypes.Structure):
        _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD),
                    ("szDevice", wt.WCHAR * 32)]

    enum_proc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    user32.EnumWindows.argtypes = [enum_proc, wt.LPARAM]
    user32.IsWindowVisible.argtypes = [wt.HWND]
    user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
    user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
    user32.MonitorFromWindow.argtypes = [wt.HWND, wt.DWORD]
    user32.MonitorFromWindow.restype = wt.HMONITOR
    user32.GetMonitorInfoW.argtypes = [wt.HMONITOR, ctypes.POINTER(MONITORINFOEXW)]
    kernel32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    kernel32.OpenProcess.restype = wt.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
    kernel32.CloseHandle.argtypes = [wt.HANDLE]

    def exe(hwnd) -> str:
        pid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        h = kernel32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return ""
        try:
            buf, n = ctypes.create_unicode_buffer(1024), wt.DWORD(1024)
            return buf.value.rsplit("\\", 1)[-1].lower() if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) else ""
        finally:
            kernel32.CloseHandle(h)

    found: list[tuple[int, int]] = []

    def visit(hwnd, _):
        if user32.IsWindowVisible(hwnd) and exe(hwnd) == "acs.exe":
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            found.append(((r.right - r.left) * (r.bottom - r.top), hwnd))
        return True

    user32.EnumWindows(enum_proc(visit), 0)
    hwnd = max(found)[1] if found else None
    mon = user32.MonitorFromWindow(hwnd, 2 if hwnd else 1)  # nearest to the window, or the primary
    info = MONITORINFOEXW(cbSize=ctypes.sizeof(MONITORINFOEXW))
    ok = mon and user32.GetMonitorInfoW(mon, ctypes.byref(info))
    return (info.szDevice if ok else None), bool(hwnd)


def dxgi_outputs() -> list[str]:
    """Device names of the first adapter's outputs, in DXGI order (= ddagrab's output_idx)."""
    import ctypes
    from ctypes import wintypes as wt

    class GUID(ctypes.Structure):
        _fields_ = [("a", wt.DWORD), ("b", wt.WORD), ("c", wt.WORD), ("d", ctypes.c_ubyte * 8)]

    class OutputDesc(ctypes.Structure):
        _fields_ = [("DeviceName", wt.WCHAR * 32), ("DesktopCoordinates", wt.RECT), ("AttachedToDesktop", wt.BOOL),
                    ("Rotation", ctypes.c_int), ("Monitor", wt.HMONITOR)]

    def method(obj, slot, *argtypes):
        """A COM method by its place in the object's vtable."""
        vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        fn = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtbl[slot])
        return lambda *args: fn(obj, *args)

    release = 2
    enum = 7  # IDXGIFactory::EnumAdapters and IDXGIAdapter::EnumOutputs
    get_desc = 7  # IDXGIOutput::GetDesc
    out_ptr = ctypes.POINTER(ctypes.c_void_p)
    # IID_IDXGIFactory1 {770aae78-f26f-4dba-a829-253c83d1b387}
    iid = GUID(0x770AAE78, 0xF26F, 0x4DBA, (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87))
    create = ctypes.WinDLL("dxgi").CreateDXGIFactory1
    create.argtypes, create.restype = [ctypes.POINTER(GUID), out_ptr], ctypes.c_long
    factory, adapter, names = ctypes.c_void_p(), ctypes.c_void_p(), []
    if create(ctypes.byref(iid), ctypes.byref(factory)) != 0:
        return names
    try:
        if method(factory, enum, wt.UINT, out_ptr)(0, ctypes.byref(adapter)) != 0:
            return names
        try:
            while True:
                output = ctypes.c_void_p()
                if method(adapter, enum, wt.UINT, out_ptr)(len(names), ctypes.byref(output)) != 0:
                    return names
                desc = OutputDesc()
                method(output, get_desc, ctypes.POINTER(OutputDesc))(ctypes.byref(desc))
                method(output, release)()
                names.append(desc.DeviceName)
        finally:
            method(adapter, release)()
    finally:
        method(factory, release)()


def output_index(target: str, log=print) -> int:
    """ddagrab's output number for the Monitor setting: a number, a name (`DISPLAY2`), or auto."""
    if target.isdigit():
        return int(target)
    try:
        outputs = [o.upper() for o in dxgi_outputs()]
        if target and target != "auto":
            device, found = "\\\\.\\" + target.upper().removeprefix("\\\\.\\"), True
        else:
            device, found = win_game_device()
    except (OSError, AttributeError) as e:
        log(f"capture: couldn't look up the monitors ({e}); using the first one")
        return 0
    if device and device.upper() in outputs:
        if found or len(outputs) > 1:
            log(f"capture: {'recording' if found else 'game window not found; using the primary monitor,'} {device}")
        return outputs.index(device.upper())
    log(f"capture: monitor {device or target} isn't on the first graphics adapter ({', '.join(outputs) or 'no monitors'}); using its first monitor")
    return 0


def describe_monitors() -> str:
    """One line for `status` and the smoke test. Raises when the lookup itself is broken."""
    if sys.platform == "win32":
        device, found = win_game_device()
        return f"{', '.join(dxgi_outputs()) or 'none'}; {'game' if found else 'primary'} on {device}"
    return ", ".join(m.name + ("*" if m.primary else "") for m in x11_monitors()) or "unknown (no xrandr or X display)"
