"""Settings and paths. Settings live in a JSON file; the device token in the OS keyring when one is
available, else in a 0600 file next to the settings (docs/spec/sim.md, "Pairing")."""
import json
import os
import sys
from dataclasses import asdict, dataclass, field


def app_dir() -> str:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~\\AppData\\Local")
        return os.path.join(base, "LapboardSim")
    base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    return os.path.join(base, "lapboard-sim")


def config_dir() -> str:
    if sys.platform == "win32":
        return app_dir()
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return os.path.join(base, "lapboard-sim")


@dataclass
class Settings:
    server: str = "https://lapboard.aricummings.com"
    device_name: str = ""
    # video
    capture: str = "auto"          # auto | gsr | obs | ddagrab | x11grab | none
    capture_target: str = "auto"   # monitor name (DP-1, DISPLAY2); auto = the monitor AC is on, else the primary
    resolution: int = 1080         # 720 | 1080 (output height)
    fps: int = 60                  # 30 | 60
    bitrate_mbps: float = 8.0
    audio: bool = False
    obs_url: str = "ws://127.0.0.1:4455"
    obs_password: str = ""
    # upload policy: "best" = best valid lap + laps beating your PB + starred; "all" = every lap; "none" = telemetry only
    upload: str = "auto"  # auto = the website's choice (Settings → Sim racing), else best
    keep_days: int = 7
    udp_port: int = 9777
    check_updates: bool = True
    extra: dict = field(default_factory=dict)


def settings_path() -> str:
    return os.path.join(config_dir(), "settings.json")


def load() -> Settings:
    try:
        with open(settings_path()) as f:
            d = json.load(f)
        known = {k: v for k, v in d.items() if k in Settings.__dataclass_fields__}
        return Settings(**known)
    except (OSError, ValueError, TypeError):
        return Settings()


def save(s: Settings) -> None:
    os.makedirs(config_dir(), exist_ok=True)
    tmp = settings_path() + ".tmp"
    with open(tmp, "w") as f:
        json.dump(asdict(s), f, indent=1)
    os.replace(tmp, settings_path())


# ---------------------------------------------------------------- token

_KR_SERVICE = "lapboard-sim"


def _token_file() -> str:
    return os.path.join(config_dir(), "token")


def get_token(server: str) -> str | None:
    try:
        import keyring  # optional

        t = keyring.get_password(_KR_SERVICE, server)
        if t:
            return t
    except Exception:
        pass
    try:
        with open(_token_file()) as f:
            d = json.load(f)
        return d.get(server)
    except (OSError, ValueError):
        return None


def set_token(server: str, token: str | None) -> None:
    try:
        import keyring

        if token:
            keyring.set_password(_KR_SERVICE, server, token)
        else:
            try:
                keyring.delete_password(_KR_SERVICE, server)
            except Exception:
                pass
        if token:
            return
    except Exception:
        pass
    os.makedirs(config_dir(), exist_ok=True)
    try:
        with open(_token_file()) as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    if token:
        d[server] = token
    else:
        d.pop(server, None)
    fd = os.open(_token_file() + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(d, f)
    os.replace(_token_file() + ".tmp", _token_file())
