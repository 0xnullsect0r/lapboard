"""Sim render caps (docs/spec/sim.md, "Video storage and cost"): admin max height/fps and the auto-throttle."""
import shutil
import subprocess

import pytest

from lapboard_worker import overlay, sim
from test_sim import synthetic


def test_output_geometry_caps():
    assert overlay.output_geometry(1920, 1080, 60.0) == (1920, 1080, 60.0, "[0:v]null[b];")
    W, H, fps, base = overlay.output_geometry(1920, 1080, 59.94, max_fps=30, max_height=720)
    assert (W, H, fps) == (1280, 720, 30.0) and "fps=30" in base and "scale=1280:720" in base
    # never upscales or raises the rate
    assert overlay.output_geometry(1280, 720, 30.0, max_fps=60, max_height=1080)[:3] == (1280, 720, 30.0)
    # odd sizes stay even for yuv420p
    assert overlay.output_geometry(2560, 1081, 60.0, max_height=720)[0] % 2 == 0


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="no ffmpeg")
def test_render_honours_caps(tmp_path):
    p = tmp_path / "s.lbsim"
    synthetic(p, r=60.0)
    s = sim.load(str(p))
    cl = dict(s["clips"][0], dur=3.0)
    csvp, src, out = tmp_path / "c.csv", tmp_path / "src.mp4", tmp_path / "out.mp4"
    sim.clip_csv(s, cl, str(csvp))
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=60:d=3",
                    "-c:v", "libx264", "-preset", "ultrafast", str(src)], check=True)
    overlay.render(str(src), str(csvp), str(out), title="t", jobs=1, max_fps=30, max_height=360)
    W, H, fps, dur = overlay.probe(str(out))
    assert (W, H) == (640, 360) and abs(fps - 30) < 0.5 and abs(dur - 3.0) < 0.2
