"""The sim's own centerline: Assetto Corsa's AI line (`ai/fast_lane.ai`), downsampled into the
.lbsim's optional `centerline` (docs/spec/sim.md, "Centerline"). The website prefers it over the
best lap's line when fit-linking a sim track to a real road.

fast_lane.ai (little-endian), as written by AC 1.x (version 7):
    int32 version, int32 count, int32 lapTime, int32 sampleCount
    count x { float32 x, y, z, float32 length (m from the start, cumulative), int32 id }
followed by per-point extra data (speeds, gas/brake, side distances...) this module ignores, so it
only ever reads the first 16 + 20 * count bytes.
"""
import math
import os
import re
import struct
import sys

HEADER = struct.Struct("<4i")
POINT = struct.Struct("<4fi")
VERSIONS = (7,)          # every Kunos track and the SDK's AI recorder write 7
MAX_POINTS = 200_000     # a 25 km Nordschleife lap at ~1 m is ~25k; anything wildly bigger isn't an AI line
MAX_COORD = 1e6          # metres; AC worlds are a few km across
STEP_M = 5.0             # target spacing of the downsampled line
MAX_OUT = 2000           # never more than this many points in the .lbsim


class AILineError(ValueError):
    pass


def parse_fast_lane(path: str) -> tuple[list[float], list[float], list[float]]:
    """(x, y, z) world metres of every AI line point, in driving order. Raises AILineError."""
    try:
        with open(path, "rb") as f:
            head = f.read(HEADER.size)
            if len(head) < HEADER.size:
                raise AILineError("file too short")
            version, count, _lap_time, _samples = HEADER.unpack(head)
            if version not in VERSIONS:
                raise AILineError(f"unsupported fast_lane.ai version {version}")
            if not 2 <= count <= MAX_POINTS:
                raise AILineError(f"implausible point count {count}")
            body = f.read(POINT.size * count)
    except OSError as e:
        raise AILineError(str(e)) from None
    if len(body) < POINT.size * count:
        raise AILineError("file truncated")
    xs, ys, zs = [], [], []
    for x, y, z, _length, _id in POINT.iter_unpack(body):
        if not all(math.isfinite(v) and abs(v) < MAX_COORD for v in (x, y, z)):
            raise AILineError("non-finite or out-of-range coordinate")
        xs.append(x)
        ys.append(y)
        zs.append(z)
    return xs, ys, zs


def downsample(xs: list[float], zs: list[float], step_m: float = STEP_M, max_points: int = MAX_OUT) -> tuple[list[float], list[float]]:
    """Points every ~step_m metres along the (x, z) line, never more than max_points; the first point
    is kept, and the spacing grows when the line is too long for max_points at step_m."""
    if len(xs) < 2:
        return list(xs), list(zs)
    total = sum(math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]) for i in range(1, len(xs)))
    step = max(step_m, total / max(1, max_points - 1))
    ox, oz = [xs[0]], [zs[0]]
    acc = 0.0
    for i in range(1, len(xs)):
        acc += math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1])
        if acc >= step and len(ox) < max_points:
            ox.append(xs[i])
            oz.append(zs[i])
            acc = 0.0
    return ox, oz


# ---------------------------------------------------------------- finding the file

_SAFE = re.compile(r"^[^/\\]{1,120}$")


def _native(p: str) -> str | None:
    """The app reports AC's path as AC sees it; under Proton that's a Windows path. Z: is the Linux root."""
    if not p:
        return None
    if sys.platform != "win32" and re.match(r"^[A-Za-z]:[\\/]", p):
        if p[0].upper() != "Z":
            return None
        p = p[2:].replace("\\", "/")
    return p


def steam_libraries() -> list[str]:
    """Steam library folders on this machine (the default install plus libraryfolders.vdf entries)."""
    if sys.platform == "win32":
        roots = [os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "Steam")]
    else:
        home = os.path.expanduser("~")
        roots = [os.path.join(home, ".local/share/Steam"), os.path.join(home, ".steam/steam"),
                 os.path.join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam")]
    libs: list[str] = []
    for r in roots:
        if not os.path.isdir(r):
            continue
        libs.append(r)
        try:
            with open(os.path.join(r, "steamapps", "libraryfolders.vdf"), encoding="utf-8", errors="replace") as f:
                libs += [m.replace("\\\\", "\\") for m in re.findall(r'"path"\s+"([^"]+)"', f.read())]
        except OSError:
            pass
    seen, out = set(), []
    for lib in libs:
        k = os.path.realpath(lib)
        if k not in seen:
            seen.add(k)
            out.append(lib)
    return out


def find_fast_lane(hello: dict, ac_roots: list[str] | None = None) -> str | None:
    """Path of the session's track/layout fast_lane.ai. Tries the folder the in-game app reported
    (`trackDir`), then `ac_roots`, then AC in every Steam library."""
    track = str(hello.get("track") or "")
    layout = str(hello.get("layout") or "")
    if not _SAFE.match(track) or track in (".", "..") or (layout and (not _SAFE.match(layout) or layout in (".", ".."))):
        return None
    rel = [layout, "ai", "fast_lane.ai"] if layout else ["ai", "fast_lane.ai"]
    dirs = []
    td = _native(str(hello.get("trackDir") or ""))
    if td and os.path.basename(os.path.normpath(td)) == track:
        dirs.append(td)
    for root in list(ac_roots or []) + [os.path.join(lib, "steamapps", "common", "assettocorsa") for lib in steam_libraries()]:
        dirs.append(os.path.join(root, "content", "tracks", track))
    for d in dirs:
        p = os.path.join(d, *rel)
        if os.path.isfile(p):
            return p
    return None


def centerline_for(hello: dict, ac_roots: list[str] | None = None, log=None) -> dict | None:
    """The .lbsim `centerline` block ({"x": [...], "z": [...]}, metres, 0.01 m) or None. Never raises."""
    if hello.get("sim", "ac") != "ac":
        return None
    try:
        p = find_fast_lane(hello, ac_roots)
        if not p:
            return None
        xs, _ys, zs = parse_fast_lane(p)
        ox, oz = downsample(xs, zs)
        if len(ox) < 10:
            return None
        return {"x": [round(v, 2) for v in ox], "z": [round(v, 2) for v in oz]}
    except Exception as e:  # a broken track mod must never cost the session
        if log:
            log(f"couldn't read the track's AI line: {e}")
        return None
