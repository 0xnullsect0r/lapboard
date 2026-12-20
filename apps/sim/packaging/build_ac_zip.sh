#!/usr/bin/env bash
# lapboard-sim-ac-app.zip: apps/python/lapboard/… as Content Manager and AC expect.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/dist/lapboard-sim-ac-app.zip}"
ver="${2:-dev}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/apps/python/lapboard/stdlib64" "$(dirname "$out")"
cp "$here/../ac-app/lapboard/lapboard.py" "$here/../ac-app/lapboard/lapboard_core.py" "$tmp/apps/python/lapboard/"
cp "$here/../ac-app/lapboard/stdlib64/"* "$tmp/apps/python/lapboard/stdlib64/"
sed -i "s/^APP_VERSION = .*/APP_VERSION = \"${ver#v}\"/" "$tmp/apps/python/lapboard/lapboard_core.py"
rm -f "$out"
(cd "$tmp" && zip -qr -X "$out" apps)
echo "$out"
