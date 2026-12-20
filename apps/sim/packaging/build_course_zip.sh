#!/usr/bin/env bash
# willamina_loop.zip from the willamina-loop repo's dist (a Lapboard Course, docs/spec/sim.md).
# Not built in CI (the track repo is local): build it here and attach it to a release by hand.
set -euo pipefail
src="${1:-$HOME/Projects/willamina-loop/dist/willamina_loop}"
out="${2:-$(cd "$(dirname "$0")" && pwd)/dist/willamina_loop.zip}"
mkdir -p "$(dirname "$out")"
rm -f "$out"
(cd "$(dirname "$src")" && zip -qr -X "$out" "$(basename "$src")")
echo "$out"
