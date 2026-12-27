"""Windows game audio (winaudio.py): the timeline, the join, and the sync that survives cutting a lap."""
import array
import math
import shutil
import struct
import subprocess
import time

import pytest

from lapboard_sim import video
from lapboard_sim.capture.winaudio import AudioRecorder, Timeline, parse_format

needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
RATE = 48000


def test_timeline_fills_silence_and_trims_a_fast_clock():
    t = Timeline(1000, 2)
    assert b"".join(t.place(0.0, b"ab" * 100)) == b"ab" * 100
    assert b"".join(t.place(0.11, b"cd" * 100)) == b"cd" * 100  # 10 ms of jitter: left alone
    out = b"".join(t.place(2.7, b"ef" * 10))
    assert out == bytes(2 * 2500) + b"ef" * 10 and t.frames == 2710
    assert b"".join(t.place(2.66, b"gh" * 100)) == b"gh" * 50  # 50 ms already written
    assert b"".join(t.place(1.0, b"ij" * 10)) == b""


def test_parse_format():
    assert parse_format(struct.pack("<HHIIHHH", 1, 2, 44100, 176400, 4, 16, 0)) == ("s16le", 2, 44100, 4)
    with pytest.raises(OSError):
        parse_format(struct.pack("<HHIIHHH", 7, 2, 44100, 88200, 2, 8, 0))


def tone_starts(path):
    """Seconds, on the video's own clock, at which each beep in `path` begins."""
    pcm = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", path, "-map", "0:a", "-af", "aresample=async=1:first_pts=0", "-ac", "1",
                          "-ar", str(RATE), "-f", "s16le", "-"], capture_output=True, check=True).stdout
    a, out, quiet = array.array("h", pcm), [], RATE
    for i, v in enumerate(a):
        if abs(v) > 3000:
            if quiet > RATE // 5:
                out.append(i / RATE)
            quiet = 0
        else:
            quiet += 1
    return [t - video.probe(path)["start"] for t in out]


def beeps(path, times, dur):
    pcm = array.array("h", bytes(2 * int(dur * RATE)))
    for t in times:
        for i in range(RATE // 10):
            pcm[int(t * RATE) + i] = int(20000 * math.sin(i * 0.4))
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0", "-c:a", "aac", str(path)],
                   input=pcm.tobytes(), check=True)


@needs_ffmpeg
@pytest.mark.parametrize("offset", [0.0, 0.4])
def test_sound_stays_in_sync_through_join_and_cut(tmp_path, offset):
    # the video keeps wall-clock stamps, like ddagrab's; beeps at 1, 5 and 8 s of the video
    rec, snd = tmp_path / "recording.mkv", tmp_path / "s.mka"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30", "-t", "12", "-c:v", "libx264", "-g", "30",
                    "-keyint_min", "30", "-sc_threshold", "0", "-output_ts_offset", "1800000000", str(rec)], check=True)
    assert video.probe(str(rec))["start"] > 1e9
    beeps(snd, [t - offset for t in (1, 5, 8)], 14)
    video.add_audio(str(rec), str(snd), offset)
    p = video.probe(str(rec))
    assert p["start"] < 0.05 and p["duration"] == pytest.approx(12, abs=0.1)
    assert tone_starts(str(rec)) == pytest.approx([1, 5, 8], abs=0.03)
    clips, paths = video.lap_clips(str(rec), 100.0, [{"num": 1, "startT": 104.5, "endT": 109}], str(tmp_path / "clips"))
    # a cut copies whole AAC packets, padding included: the sound leads by up to 0.05 s (measured, ffmpeg 8 master)
    assert tone_starts(paths[0]) == pytest.approx([105 - clips[0]["startT"], 108 - clips[0]["startT"]], abs=0.06)


class FakeLoopback:
    format, channels, rate, align = "s16le", 1, RATE, 2

    def __init__(self):
        self.sent = False

    def read(self):
        if not self.sent:
            self.sent = True
            yield time.perf_counter() + 0.5, struct.pack("<h", 9000) * (RATE // 10)

    def close(self):
        pass


@needs_ffmpeg
def test_recorder_writes_a_padded_file(tmp_path):
    r = AudioRecorder(str(tmp_path / "s.mka"), source=FakeLoopback)
    time.sleep(0.3)
    p = r.stop()
    d = float(video.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).stdout)
    assert 0.6 <= d < 0.8  # half a second of silence, then the tenth of sound


def test_no_audio_device_records_without_sound(tmp_path):
    def none():
        raise OSError("finding an output device failed (0x80070490)")

    log = []
    r = AudioRecorder(str(tmp_path / "s.mka"), log.append, none)
    assert r.stop() is None and "recording without sound" in log[0]
