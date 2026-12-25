"""AC's AI line (fast_lane.ai) -> the .lbsim centerline (lapboard_sim/ailine.py)."""
import math
import os
import struct

import pytest

from lapboard_sim import ailine
from lapboard_sim.recorder import Session

AC_TRACKS = os.path.expanduser("~/.local/share/Steam/steamapps/common/assettocorsa/content/tracks")
WILLAMINA = os.path.expanduser("~/Projects/willamina-loop/dist/willamina_loop")


def write_ai(path, pts, version=7, extra=b"\x00" * 64):
    """A fast_lane.ai with the real layout: header, 20-byte points, then trailing per-point data."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(struct.pack("<4i", version, len(pts), 0, 0))
        d = 0.0
        for i, (x, y, z) in enumerate(pts):
            if i:
                d += math.dist(pts[i - 1], (x, y, z))
            f.write(struct.pack("<4fi", x, y, z, d, i))
        f.write(extra)


def circle(n=2000, r=500.0):
    return [(r * math.cos(2 * math.pi * i / n), 1.5, r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def test_parse_synthetic(tmp_path):
    p = str(tmp_path / "ai" / "fast_lane.ai")
    pts = circle()
    write_ai(p, pts)
    xs, ys, zs = ailine.parse_fast_lane(p)
    assert len(xs) == 2000
    assert xs[0] == pytest.approx(500.0) and zs[500] == pytest.approx(500.0, abs=1e-3) and ys[7] == pytest.approx(1.5)


def test_parse_rejects_bad_files(tmp_path):
    p = str(tmp_path / "fast_lane.ai")
    write_ai(p, circle(100), version=5)
    with pytest.raises(ailine.AILineError, match="version"):
        ailine.parse_fast_lane(p)
    with open(p, "wb") as f:
        f.write(struct.pack("<4i", 7, 100, 0, 0) + b"\x00" * 200)  # says 100 points, has 10
    with pytest.raises(ailine.AILineError, match="truncated"):
        ailine.parse_fast_lane(p)
    with open(p, "wb") as f:
        f.write(struct.pack("<4i", 7, 10_000_000, 0, 0))
    with pytest.raises(ailine.AILineError, match="count"):
        ailine.parse_fast_lane(p)
    write_ai(p, [(0.0, 0.0, 0.0), (float("nan"), 0.0, 0.0), (1.0, 0.0, 1.0)])
    with pytest.raises(ailine.AILineError, match="non-finite"):
        ailine.parse_fast_lane(p)
    with pytest.raises(ailine.AILineError):
        ailine.parse_fast_lane(str(tmp_path / "missing.ai"))


def test_downsample_spacing_and_cap():
    pts = circle(20000, 500.0)  # 3.14 km at ~0.16 m
    xs, zs = ailine.downsample([p[0] for p in pts], [p[2] for p in pts])
    gaps = [math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]) for i in range(1, len(xs))]
    assert 600 < len(xs) < 640 and min(gaps) >= 4.9 and max(gaps) < 5.3
    big = circle(40000, 5000.0)  # 31 km: the cap wins, spacing grows
    xs, zs = ailine.downsample([p[0] for p in big], [p[2] for p in big])
    assert len(xs) <= ailine.MAX_OUT


def test_find_from_app_dir_and_layout(tmp_path):
    root = tmp_path / "assettocorsa"
    write_ai(str(root / "content/tracks/my_track/ai/fast_lane.ai"), circle(500))
    write_ai(str(root / "content/tracks/my_track/gp/ai/fast_lane.ai"), circle(500, 300.0))
    td = str(root / "content/tracks/my_track")
    assert ailine.find_fast_lane({"track": "my_track", "layout": "", "trackDir": td}).endswith("my_track/ai/fast_lane.ai")
    assert ailine.find_fast_lane({"track": "my_track", "layout": "gp", "trackDir": td}).endswith("gp/ai/fast_lane.ai")
    # no trackDir: an explicit AC root
    assert ailine.find_fast_lane({"track": "my_track", "layout": "gp"}, [str(root)]).endswith("gp/ai/fast_lane.ai")
    # a layout without its own AI line doesn't borrow another layout's
    assert ailine.find_fast_lane({"track": "my_track", "layout": "club", "trackDir": td}) is None
    # path tricks from the network never escape the tracks folder
    assert ailine.find_fast_lane({"track": "../my_track", "layout": "", "trackDir": td}) is None
    assert ailine.find_fast_lane({"track": "my_track", "layout": "..", "trackDir": td}) is None
    c = ailine.centerline_for({"sim": "ac", "track": "my_track", "layout": "gp", "trackDir": td})
    assert c and len(c["x"]) == len(c["z"]) and 200 < len(c["x"]) < 400  # 1.9 km, 500 points


def test_proton_paths():
    if os.name == "nt":
        pytest.skip("posix only")
    assert ailine._native("Z:\\home\\me\\assettocorsa\\content\\tracks\\monza") == "/home/me/assettocorsa/content/tracks/monza"
    assert ailine._native("C:\\Program Files\\x") is None


def test_lbsim_carries_centerline():
    s = Session(sid="a", uuid="u", hello={"track": "t"}, t0=0.0, started_at=1.8e9)
    assert "centerline" not in s.to_lbsim()
    assert s.to_lbsim(centerline={"x": [1.0], "z": [2.0]})["centerline"] == {"x": [1.0], "z": [2.0]}


@pytest.mark.parametrize("path,length", [
    (os.path.join(AC_TRACKS, "monza", "ai", "fast_lane.ai"), 5793),
    (os.path.join(WILLAMINA, "ai", "fast_lane.ai"), None),
])
def test_real_fast_lane(path, length):
    if not os.path.isfile(path):
        pytest.skip("track not installed")
    xs, ys, zs = ailine.parse_fast_lane(path)
    with open(path, "rb") as f:
        _v, count, _lt, _sc = struct.unpack("<4i", f.read(16))
    assert len(xs) == count > 1000
    # consecutive points are close together (a misread layout would scatter them)
    steps = [math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]) for i in range(1, len(xs))]
    assert max(steps) < 20
    total = sum(steps)
    if length:
        assert abs(total - length) / length < 0.03  # the AI line is about the track's length
    # the line is closed: the last point is near the first
    assert math.hypot(xs[-1] - xs[0], zs[-1] - zs[0]) < 20
    ox, oz = ailine.downsample(xs, zs)
    assert 10 < len(ox) <= ailine.MAX_OUT


def test_real_track_via_steam():
    if not os.path.isfile(os.path.join(AC_TRACKS, "monza", "ai", "fast_lane.ai")):
        pytest.skip("AC not installed")
    c = ailine.centerline_for({"sim": "ac", "track": "monza", "layout": ""})
    assert c and 800 < len(c["x"]) <= 2000  # ~5.8 km at 5-6 m
