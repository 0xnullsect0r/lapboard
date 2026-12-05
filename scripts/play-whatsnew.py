#!/usr/bin/env python3
"""Google Play "What's new" text for a release tag (docs/spec/play.md → CI publishing).

    scripts/play-whatsnew.py v1.2.3 [OUT_DIR]

Writes OUT_DIR/whatsnew-en-US (default distribution/whatsnew): the subjects of the commits since
the previous plain release tag (vX.Y.Z, no pre-release suffix) that touched the Android app,
newest first, one "• " line each, cut to Play's 500-character limit on a line boundary. Falls back
to all commits in the range, then to a generic line. Needs the tags in the clone (fetch-depth 0).
"""
import os
import re
import subprocess
import sys

LIMIT = 500
FALLBACK = "Bug fixes and improvements."
PLAIN = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def previous_tag(tag: str) -> str | None:
    """Newest plain vX.Y.Z tag that is an ancestor of `tag` and isn't `tag` itself."""
    for t in git("tag", "--list", "v*", "--sort=-v:refname").split():
        if t == tag or not PLAIN.match(t):
            continue
        if subprocess.run(["git", "merge-base", "--is-ancestor", t, tag], capture_output=True).returncode == 0:
            return t
    return None


def subjects(rng: str, *paths: str) -> list[str]:
    out = git("log", "--no-merges", "--format=%s", rng, *(["--", *paths] if paths else []))
    seen, lines = set(), []
    for s in out.splitlines():
        s = s.strip()
        if s and s not in seen and not s.lower().startswith(("merge ", "wip")):
            seen.add(s)
            lines.append(s)
    return lines


def compose(lines: list[str]) -> str:
    text = ""
    for s in lines:
        line = f"• {s}"
        candidate = f"{text}\n{line}" if text else line
        if len(candidate) > LIMIT:
            if not text:  # a single long subject: cut it
                text = line[: LIMIT - 1].rstrip() + "…"
            break
        text = candidate
    return text or FALLBACK


def main() -> None:
    tag = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else "distribution/whatsnew"
    prev = previous_tag(tag)
    rng = f"{prev}..{tag}" if prev else tag
    lines = subjects(rng, "apps/android") or subjects(rng)
    if not prev:
        lines = lines[:10]
    text = compose(lines)
    assert len(text) <= LIMIT
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "whatsnew-en-US"), "w", encoding="utf-8") as f:
        f.write(text)  # no trailing newline: Play counts every character
    print(f"What's new for {tag} (since {prev or 'the start'}), {len(text)} chars:\n{text}")


if __name__ == "__main__":
    main()
