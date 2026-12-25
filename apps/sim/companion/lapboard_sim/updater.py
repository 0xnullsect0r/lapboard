"""Checks GitHub for a newer Lapboard Sim release (docs/spec/sim.md, "Distribution"). Read-only."""
import json
import re
import urllib.request

from . import USER_AGENT, VERSION

REPO = "0xnullsect0r/lapboard"


def _ver(s: str) -> tuple:
    out = []
    for p in s.lstrip("v").split("-")[0].split("."):
        try:
            out.append(int(p))
        except ValueError:
            out.append(0)
    return tuple(out)


# Unstamped builds: the companion from source is 0.0.0-dev, the AC app from source was 0.1.0 before
# release.yml stamped it too (and is 0.0.0-dev now). Neither is compared.
DEV_VERSIONS = ("0.0.0", "0.1.0")


def release_version(s) -> tuple | None:
    """(major, minor, patch) of a stamped release version ("0.19.3", "v0.19.3", "0.20.0-rc.1"), or
    None for dev builds and anything that isn't a version."""
    m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)", str(s or "").strip())
    if not m or ".".join(m.groups()) in DEV_VERSIONS:
        return None
    return tuple(int(x) for x in m.groups())


def version_mismatch(app_version, companion_version=VERSION) -> str | None:
    """Which side is out of date when the in-game app and the companion come from different releases:
    "app" (update the AC app), "companion" (update the companion), or None (same release, or either
    is a dev build). Compares major.minor.patch only."""
    a, c = release_version(app_version), release_version(companion_version)
    if a is None or c is None or a == c:
        return None
    return "app" if a < c else "companion"


def latest(timeout=8):
    """{version, url, newer} of the latest release that carries the companion, or None."""
    try:
        req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases/latest", headers={"user-agent": USER_AGENT, "accept": "application/vnd.github+json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.load(r)
    except Exception:
        return None
    if not any(a.get("name", "").startswith("LapboardSim") for a in d.get("assets", [])):
        return None
    tag = d.get("tag_name", "")
    return {"version": tag, "url": d.get("html_url", ""), "newer": _ver(tag) > _ver(VERSION)}
