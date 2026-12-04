#!/usr/bin/env python3
"""Google Play listing graphics from the app's own mark (res/drawable/ic_launcher_foreground.xml).

  python3 apps/android/store/tools/make_graphics.py      (needs Pillow)

Writes store/icon-512.png (512x512, opaque) and store/feature-graphic.png (1024x500, opaque).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

STORE = Path(__file__).resolve().parents[1]
FONTS = STORE.parent / "app/src/main/res/font"
BG = (8, 11, 15)          # #080B0F, the launcher icon's background
CYAN, WHITE, PURPLE, MUTED = (33, 212, 237), (230, 238, 245), (181, 108, 255), (140, 154, 170)
# The mark in the adaptive icon's 108-unit viewport.
BARS = [
    (CYAN, [(36.4, 32.0), (49.6, 32.0), (39.7, 76.0), (26.5, 76.0)]),
    (WHITE, [(56.2, 32.0), (69.4, 32.0), (59.5, 76.0), (46.3, 76.0)]),
    (PURPLE, [(76.0, 56.2), (81.5, 56.2), (77.1, 76.0), (71.6, 76.0)]),
]
SS = 4  # supersampling


def mark(d: ImageDraw.ImageDraw, x0: float, y0: float, scale: float) -> None:
    """Draws the bars with the viewport's (54, 54) centre at (x0, y0)."""
    for color, pts in BARS:
        d.polygon([((x - 54) * scale + x0, (y - 54) * scale + y0) for x, y in pts], fill=color)


def icon() -> None:
    n = 512 * SS
    im = Image.new("RGB", (n, n), BG)
    # Same proportions as the launcher icon: the mark spans 55 of 108 units.
    mark(ImageDraw.Draw(im), n / 2, n / 2, n / 108)
    im.resize((512, 512), Image.LANCZOS).save(STORE / "icon-512.png", optimize=True)


def feature() -> None:
    w, h = 1024 * SS, 500 * SS
    im = Image.new("RGB", (w, h), BG)
    d = ImageDraw.Draw(im)
    mark(d, 205 * SS, 250 * SS, 4.6 * SS)
    title = ImageFont.truetype(str(FONTS / "fira_sans_condensed_bold.ttf"), 112 * SS)
    tag = ImageFont.truetype(str(FONTS / "fira_sans_regular.ttf"), 38 * SS)
    d.text((380 * SS, 160 * SS), "Lapboard", font=title, fill=WHITE)
    d.text((384 * SS, 318 * SS), "Lap timing, video and telemetry", font=tag, fill=MUTED)
    d.rectangle([(386 * SS, 300 * SS), (446 * SS, 305 * SS)], fill=CYAN)
    im.resize((1024, 500), Image.LANCZOS).save(STORE / "feature-graphic.png", optimize=True)


if __name__ == "__main__":
    icon()
    feature()
    print("wrote", STORE / "icon-512.png", STORE / "feature-graphic.png")
