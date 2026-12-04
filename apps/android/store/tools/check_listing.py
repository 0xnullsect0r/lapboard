#!/usr/bin/env python3
"""Checks store/listing.md against Play's limits and the graphics' sizes.

  python3 apps/android/store/tools/check_listing.py
"""
import re
import sys
from pathlib import Path

STORE = Path(__file__).resolve().parents[1]
LIMITS = {"App name": 30, "Short description": 80, "Full description": 4000}


def sections(md: str) -> dict[str, str]:
    out, cur = {}, None
    for line in md.splitlines():
        m = re.match(r"^## (.+?)(?: \(≤ \d+\))?$", line)
        if m:
            cur = m.group(1)
            out[cur] = []
        elif cur:
            out[cur].append(line)
    return {k: "\n".join(v).strip() for k, v in out.items()}


def main() -> int:
    s = sections((STORE / "listing.md").read_text())
    bad = 0
    for name, limit in LIMITS.items():
        n = len(s[name])
        ok = n <= limit
        bad += not ok
        print(f"{name}: {n}/{limit} {'ok' if ok else 'TOO LONG'}")
    try:
        from PIL import Image
    except ImportError:
        print("(Pillow missing: graphics not checked)")
        return bad
    want = {"icon-512.png": [(512, 512)], "feature-graphic.png": [(1024, 500)]}
    for p in sorted((STORE / "screenshots").glob("*.png")):
        want[f"screenshots/{p.name}"] = [(1080, 1920), (1920, 1080)]
    for f, sizes in want.items():
        im = Image.open(STORE / f)
        ok = im.size in sizes and im.mode == "RGB"
        bad += not ok
        print(f"{f}: {im.size} {im.mode} {'ok' if ok else 'WRONG (needs ' + str(sizes) + ', opaque RGB)'}")
    return bad


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
