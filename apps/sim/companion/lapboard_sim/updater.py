"""Checks GitHub for a newer Lapboard Sim release (docs/spec/sim.md, "Distribution"). Read-only."""
import json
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
