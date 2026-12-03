#!/usr/bin/env python3
"""Lapboard route tool (owner use): put a planned route on a track, or fetch one.

    route-tool.py put --track 3 --file route.json [--server URL] [--source osm|lap|gpx|drawn]
    route-tool.py get --track 3 [--out route.json] [--server URL]

Talks to the device API (docs/spec/navigation.md) with the phone's token, read from
~/.config/lapboard/device.json ({"server": "https://…", "token": "lbd_…"}) unless --server /
--token / --config say otherwise.

route.json is the PUT body: {"points": [[lat, lon], …], "roadNames"?: [[index, "name"], …],
"sideRoads"?: [{"name", "paved", "points"}], "source": "osm"}. A bare list of [lat, lon] points
works too, and so does a route fetched with `get` (the server recomputes corners and spacing).

Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

SOURCES = ("osm", "lap", "gpx", "drawn")
DEFAULT_CONFIG = os.path.expanduser("~/.config/lapboard/device.json")


def load_config(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            cfg = json.load(f)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        sys.exit(f"Can't read {path}: {e}")
    return cfg if isinstance(cfg, dict) else {}


def request(method: str, url: str, token: str, body: object | None = None, timeout: float = 120) -> dict:
    data = None if body is None else json.dumps(body, separators=(",", ":")).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", "application/json")
    req.add_header("User-Agent", "Lapboard route tool")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("error", "")
        except ValueError:
            msg = ""
        sys.exit(f"{method} {url}: HTTP {e.code}{': ' + msg if msg else ''}")
    except urllib.error.URLError as e:
        sys.exit(f"{method} {url}: {e.reason}")


def read_body(path: str, source: str | None) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except (OSError, ValueError) as e:
        sys.exit(f"Can't read {path}: {e}")
    if isinstance(doc, dict) and isinstance(doc.get("route"), dict):
        doc = doc["route"]  # a saved GET answer
    if isinstance(doc, list):
        doc = {"points": doc}
    if not isinstance(doc, dict) or not isinstance(doc.get("points"), list):
        sys.exit(f"{path}: expected {{\"points\": [[lat, lon], …], …}} or a list of points")
    body = {"points": [[float(p[0]), float(p[1])] for p in doc["points"]]}
    if doc.get("roadNames"):
        body["roadNames"] = doc["roadNames"]
    if doc.get("sideRoads"):
        body["sideRoads"] = doc["sideRoads"]
    body["source"] = source or doc.get("source") or "drawn"
    if body["source"] not in SOURCES:
        sys.exit(f"source must be one of {', '.join(SOURCES)}")
    return body


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Put or get a track's planned route on a Lapboard server.")
    ap.add_argument("--config", default=DEFAULT_CONFIG, help=f"device config with server and token (default {DEFAULT_CONFIG})")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("put", "get"):
        p = sub.add_parser(name)
        p.add_argument("--track", type=int, required=True, help="track id")
        p.add_argument("--server", help="server URL (default: from the config)")
        p.add_argument("--token", help="device token (default: from the config)")
        if name == "put":
            p.add_argument("--file", required=True, help="route JSON")
            p.add_argument("--source", choices=SOURCES, help="override the file's source")
        else:
            p.add_argument("--out", help="write the route here instead of stdout")
    a = ap.parse_args(argv)

    cfg = load_config(a.config)
    server = (a.server or cfg.get("server") or "").rstrip("/")
    token = a.token or cfg.get("token") or ""
    if not server:
        sys.exit(f"No server: pass --server or put \"server\" in {a.config}")
    if not token:
        sys.exit(f"No device token: pass --token or put \"token\" in {a.config}")
    url = f"{server}/api/device/tracks/{a.track}/route"

    if a.cmd == "put":
        body = read_body(a.file, a.source)
        route = request("PUT", url, token, body).get("route") or {}
        corners = route.get("corners") or []
        km = (route.get("lengthM") or 0) / 1000
        print(f"Track {a.track}: route saved, {len(route.get('points') or [])} points, {km:.2f} km, {len(corners)} corners, source {route.get('source')}.")
        return 0

    route = request("GET", url, token).get("route")
    if route is None:
        print(f"Track {a.track} has no route.", file=sys.stderr)
        return 1
    text = json.dumps(route, indent=1)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(text + "\n")
        print(f"Track {a.track}: route written to {a.out}.")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
