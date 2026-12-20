import time


class CaptureError(Exception):
    pass


class Capture:
    name = "base"
    #: label shown in the UI
    label = "Capture"
    #: how sure t0 is before sync.py refines it (seconds, 1 sigma)
    t0_uncertainty = 0.3
    #: seconds between the game drawing a frame and the backend capturing it (compositor, scanout):
    #: the picture shows the car this long before its capture time
    display_latency = 0.0

    def __init__(self, settings, log=print):
        self.s = settings
        self.log = log
        self.t0: float | None = None
        self.path: str | None = None

    def available(self) -> tuple[bool, str]:
        return False, "not implemented"

    def start(self, path: str) -> None:
        """Starts recording into `path` (the backend may change the extension: read self.path)."""
        raise NotImplementedError

    def stop(self) -> str | None:
        """Stops and returns the finished file (None if nothing was recorded)."""
        raise NotImplementedError

    @property
    def recording(self) -> bool:
        return self.path is not None and self.t0 is not None

    @staticmethod
    def now() -> float:
        return time.monotonic()


class NoCapture(Capture):
    name = "none"
    label = "Telemetry only"

    def available(self):
        return True, ""

    def start(self, path):
        self.path = None

    def stop(self):
        return None
