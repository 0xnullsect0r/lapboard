"""Clip cutting and joining on a generated test video (keyframe every second, like the captures)."""
import shutil
import subprocess

import pytest

from lapboard_sim import video

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")


@pytest.fixture
def rec(tmp_path):
    p = tmp_path / "rec.mkv"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-t", "30",
                    "-c:v", "libx264", "-g", "30", "-keyint_min", "30", "-sc_threshold", "0", "-pix_fmt", "yuv420p", str(p)], check=True)
    return str(p)


def test_keyframes_every_second(rec):
    k = video.keyframes(rec)
    assert len(k) >= 29 and abs(k[1] - k[0] - 1.0) < 0.05


def test_lap_clips_and_concat(rec, tmp_path):
    # video starts at session time 100.0; laps 104.5-112.2 and 115.0-121.3
    laps = [{"num": 1, "startT": 104.5, "endT": 112.2}, {"num": 2, "startT": 115.0, "endT": 121.3}, {"num": 3, "startT": 200, "endT": 210}]
    clips, paths = video.lap_clips(rec, 100.0, laps, str(tmp_path / "clips"))
    assert [c["lap"] for c in clips] == [1, 2]  # lap 3 isn't on video
    c1 = clips[0]
    # starts on a keyframe at or before lap start - 1 s (ffmpeg may pick 103 or 102: the reported
    # start must be the real one, so start + duration lands on the requested end, lap end + 1 s)
    assert c1["startT"] in (pytest.approx(103.0, abs=0.05), pytest.approx(102.0, abs=0.05))
    assert c1["startT"] + c1["dur"] == pytest.approx(113.2, abs=0.15)
    out = str(tmp_path / "joined.mp4")
    starts = video.concat(paths, out)
    assert starts[0] == 0 and starts[1] == pytest.approx(c1["dur"], abs=0.05)
    assert video.probe(out)["duration"] == pytest.approx(sum(c["dur"] for c in clips), abs=0.1)
