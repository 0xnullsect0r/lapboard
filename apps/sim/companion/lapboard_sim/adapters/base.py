import threading


class Adapter:
    """Runs in its own thread and calls `sink(msg)` for every message."""

    name = "base"

    def __init__(self, sink, status=None):
        self.sink = sink
        self.status = status or (lambda: {})
        self.stop_ev = threading.Event()
        self.thread: threading.Thread | None = None
        self.last_seen = 0.0

    def start(self):
        self.thread = threading.Thread(target=self.run, name=f"adapter-{self.name}", daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_ev.set()

    def run(self):  # pragma: no cover - overridden
        raise NotImplementedError
