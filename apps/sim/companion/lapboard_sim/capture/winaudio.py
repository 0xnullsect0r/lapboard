"""Game audio on Windows: WASAPI loopback of the default output device (ffmpeg has no input for it),
encoded to AAC next to the video while it records and joined to it at the end.

Loopback sends nothing while nothing plays, so packets are placed by their capture time and the gaps
filled with silence: second N of the file is always N seconds after `t0` (monotonic)."""
import ctypes
import os
import subprocess
import threading
import time
from ctypes import wintypes as wt

from ..video import NOWIN, ffmpeg_bin

TOLERANCE_S = 0.03
SILENT = 2  # AUDCLNT_BUFFERFLAGS_SILENT


class Timeline:
    """Turns timed packets into one continuous stream, padding gaps and trimming a fast device clock."""

    def __init__(self, rate: int, align: int):
        self.rate, self.align, self.frames = rate, align, 0

    def place(self, at: float, data: bytes):
        """The bytes to write for a packet captured `at` seconds after the start."""
        off = round(at * self.rate) - self.frames
        if off > TOLERANCE_S * self.rate:
            self.frames += off
            while off > 0:
                n = min(off, self.rate)
                yield bytes(n * self.align)
                off -= n
        elif off < -TOLERANCE_S * self.rate:
            data = data[-off * self.align:]
        if data:
            self.frames += len(data) // self.align
            yield data


class Loopback:
    """An open loopback stream. Create, read and close it on one thread (COM)."""

    def __init__(self):
        from .wincom import GUID, OUT_PTR, check, method, release

        self._method, self._release, self._check = method, release, check
        self._ole = ctypes.WinDLL("ole32")
        self._ole.CoCreateInstance.argtypes = [ctypes.POINTER(GUID), ctypes.c_void_p, wt.DWORD, ctypes.POINTER(GUID), OUT_PTR]
        self._ole.CoCreateInstance.restype = ctypes.c_long
        self._ole.CoTaskMemFree.argtypes = [ctypes.c_void_p]
        self._ole.CoTaskMemFree.restype = None
        check(self._ole.CoInitializeEx(None, 0), "COM")
        self._client, self._capture = ctypes.c_void_p(), ctypes.c_void_p()
        try:
            self._open()
        except BaseException:
            self.close()
            raise

    def _open(self):
        from .wincom import GUID, OUT_PTR, check, guid, method, release

        enumerator, device, fmt = ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_void_p()
        try:
            check(self._ole.CoCreateInstance(ctypes.byref(guid("bcde0395-e52f-467c-8e3d-c4579291692e")), None, 1,
                                             ctypes.byref(guid("a95664d2-9614-4f35-a746-de8db63617e6")), ctypes.byref(enumerator)),
                  "the audio device list")
            check(method(enumerator, 4, ctypes.c_int, ctypes.c_int, OUT_PTR)(0, 0, ctypes.byref(device)), "finding an output device")
            check(method(device, 3, ctypes.POINTER(GUID), wt.DWORD, ctypes.c_void_p, OUT_PTR)(
                ctypes.byref(guid("1cb9ad4c-dbfa-4c32-b178-c2f568a703b2")), 1, None, ctypes.byref(self._client)), "opening the output device")
            check(method(self._client, 8, OUT_PTR)(ctypes.byref(fmt)), "the device's format")
            self.format, self.channels, self.rate, self.align = parse_format(ctypes.string_at(fmt, 18), fmt.value)
            # shared mode, AUDCLNT_STREAMFLAGS_LOOPBACK, a 1 s buffer (100 ns units)
            check(method(self._client, 3, ctypes.c_int, wt.DWORD, ctypes.c_longlong, ctypes.c_longlong, ctypes.c_void_p, ctypes.c_void_p)(
                0, 0x20000, 10_000_000, 0, fmt, None), "starting loopback")
            check(method(self._client, 14, ctypes.POINTER(GUID), OUT_PTR)(
                ctypes.byref(guid("c8adbd64-e71e-48a0-a4de-185c395cd317")), ctypes.byref(self._capture)), "loopback capture")
            check(method(self._client, 10)(), "starting audio")
        finally:  # before close(), which ends COM: releasing after that crashes
            if fmt:
                self._ole.CoTaskMemFree(fmt)
            release(device)
            release(enumerator)

    def read(self):
        """The packets waiting: (capture time on time.perf_counter()'s clock, bytes)."""
        while True:
            data, frames, flags, qpc = ctypes.c_void_p(), wt.UINT(), wt.DWORD(), ctypes.c_ulonglong()
            hr = self._method(self._capture, 3, OUT_PTR, ctypes.POINTER(wt.UINT), ctypes.POINTER(wt.DWORD), ctypes.c_void_p,
                              ctypes.POINTER(ctypes.c_ulonglong))(ctypes.byref(data), ctypes.byref(frames), ctypes.byref(flags), None, ctypes.byref(qpc))
            self._check(hr, "reading audio")
            if not frames.value:
                return
            n = frames.value * self.align
            out = bytes(n) if flags.value & SILENT else ctypes.string_at(data, n)
            self._check(self._method(self._capture, 4, wt.UINT)(frames.value), "reading audio")
            yield qpc.value / 1e7, out

    def close(self):
        if self._capture:
            self._method(self._client, 11)()
        self._release(self._capture)
        self._release(self._client)
        self._capture = self._client = None
        self._ole.CoUninitialize()


def parse_format(head: bytes, address: int = 0) -> tuple[str, int, int, int]:
    """WAVEFORMATEX → (ffmpeg raw format, channels, rate, bytes per frame)."""
    tag, channels = int.from_bytes(head[0:2], "little"), int.from_bytes(head[2:4], "little")
    rate, align, bits = int.from_bytes(head[4:8], "little"), int.from_bytes(head[12:14], "little"), int.from_bytes(head[14:16], "little")
    if tag == 0xFFFE:  # extensible: the real tag starts the SubFormat GUID
        tag = int.from_bytes(ctypes.string_at(address + 24, 2), "little")
    name = {(3, 32): "f32le", (1, 16): "s16le", (1, 24): "s24le", (1, 32): "s32le"}.get((tag, bits))
    if not name:
        raise OSError(f"unsupported audio format (tag {tag}, {bits} bit)")
    return name, channels, rate, align


class AudioRecorder:
    """Records loopback audio into `path` until stop(). Sound is optional: any failure is logged and
    the video goes on without it."""

    def __init__(self, path: str, log=print, source=Loopback):
        self.path, self.log, self.source = path, log, source
        self.t0: float | None = None
        self._stop = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        src = proc = None
        try:
            src = self.source()
            proc = subprocess.Popen(
                [ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-f", src.format, "-ar", str(src.rate), "-ac", str(src.channels),
                 "-i", "pipe:0", "-ac", "2", "-c:a", "aac", "-b:a", "160k", self.path],
                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **NOWIN)
            line = Timeline(src.rate, src.align)
            start = time.perf_counter()
            self.t0 = time.monotonic()
            while True:
                stopping = self._stop.wait(0.05)
                for at, data in src.read():
                    for chunk in line.place(at - start, data):
                        proc.stdin.write(chunk)
                if stopping:
                    break
        except (OSError, AttributeError) as e:
            self.log(f"game audio: {e}; {'the sound ends here' if self.t0 else 'recording without sound'}")
        finally:
            if src:
                src.close()
            if proc:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
                try:
                    proc.wait(20)
                except subprocess.TimeoutExpired:
                    proc.kill()

    def stop(self) -> str | None:
        """The finished file, None if there was no sound."""
        self._stop.set()
        self.thread.join(30)
        ok = self.t0 is not None and not self.thread.is_alive() and os.path.exists(self.path) and os.path.getsize(self.path) > 0
        return self.path if ok else None
