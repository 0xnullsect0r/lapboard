# PyInstaller spec for the Lapboard Sim companion (one file, windowed). ffmpeg/ffprobe are bundled
# when present next to this spec (the release workflow downloads them for Windows).
import os
import sys

here = os.path.abspath(os.path.dirname(SPEC))
comp = os.path.join(here, "..", "companion")
bins = []
for n in ("ffmpeg.exe", "ffprobe.exe", "ffmpeg", "ffprobe"):
    p = os.path.join(here, "bin", n)
    if os.path.exists(p):
        bins.append((p, "."))

a = Analysis(
    [os.path.join(here, "entry.py")],
    pathex=[comp],
    binaries=bins,
    datas=[],
    hiddenimports=["lapboard_sim.fakeserver", "pystray._win32", "pystray._xorg", "pystray._appindicator", "PIL._tkinter_finder"],
    excludes=["matplotlib", "scipy", "pandas"],
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    name="LapboardSim",
    console=False,
    icon=os.path.join(here, "icon.ico") if os.path.exists(os.path.join(here, "icon.ico")) else None,
    upx=False,
)
