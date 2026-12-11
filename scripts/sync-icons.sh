#!/usr/bin/env bash
# Copies Lapboard's icons and Play graphics from the brand repository (0xnullsect0r/nullsector-brand,
# logos/lapboard/), the one source of every project's logo. The website favicon, the Android
# launcher icon, the in-app Logo() (ui/theme/Components.kt, colours by hand) and the Play listing
# all show the same mark. Change the mark there (tools/marks.py), never here.
#   scripts/sync-icons.sh [path to a nullsector-brand checkout, default ~/nullsector-brand]
set -euo pipefail
B="${1:-$HOME/nullsector-brand}/logos/lapboard"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$ROOT/apps/web/public" R="$ROOT/apps/android/app/src/main/res" S="$ROOT/apps/android/store"
cp "$B/logo.svg" "$W/icon.svg"
cp "$B/favicon.ico" "$W/favicon.ico"
cp "$B/png/icon-180.png" "$W/apple-touch-icon.png"
cp "$B/png/icon-192.png" "$W/icon-192.png"
cp "$B/png/icon-512.png" "$W/icon-512.png"
cp "$B/png/maskable-512.png" "$W/icon-maskable-512.png"
cp "$B/android/drawable/ic_launcher_foreground.xml" "$B/android/drawable/ic_launcher_monochrome.xml" "$R/drawable/"
cp "$B/android/values/ic_launcher.xml" "$R/values/ic_launcher.xml"
cp "$B/android/play-icon-512.png" "$S/icon-512.png"
cp "$B/feature-graphic.png" "$S/feature-graphic.png"
echo "icons from nullsector-brand $(git -C "$B" rev-parse --short HEAD)"
