#!/usr/bin/env bash
# LapboardSim-x86_64.AppImage: the PyInstaller binary in an AppDir, packed with appimagetool.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$here/dist/LapboardSim"
[ -x "$bin" ] || { echo "build the PyInstaller binary first"; exit 1; }
app="$(mktemp -d)/LapboardSim.AppDir"
mkdir -p "$app/usr/bin"
cp "$bin" "$app/usr/bin/LapboardSim"
cat > "$app/AppRun" <<'R'
#!/bin/sh
exec "$(dirname "$(readlink -f "$0")")/usr/bin/LapboardSim" "$@"
R
chmod +x "$app/AppRun"
cat > "$app/lapboard-sim.desktop" <<'D'
[Desktop Entry]
Type=Application
Name=Lapboard Sim
Exec=LapboardSim
Icon=lapboard-sim
Categories=Game;
D
python3 "$here/make_icon.py" "$app/lapboard-sim.png"
tool="$here/appimagetool"
[ -x "$tool" ] || { curl -fsSL -o "$tool" https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage; chmod +x "$tool"; }
chmod -R a+rX "$app"
ARCH=x86_64 "$tool" --appimage-extract-and-run "$app" "$here/dist/LapboardSim-x86_64.AppImage"
