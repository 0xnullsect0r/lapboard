"""The companion's icon (the Lapboard mark, drawn), as PNG or ICO."""
import sys

from PIL import Image, ImageDraw

out = sys.argv[1]
img = Image.new("RGBA", (256, 256), (11, 13, 16, 255))
d = ImageDraw.Draw(img)
d.rectangle((24, 24, 232, 232), outline=(233, 230, 223, 255), width=16)
d.line((88, 192, 120, 64), fill=(59, 130, 246, 255), width=26)
d.line((144, 192, 176, 64), fill=(233, 230, 223, 255), width=26)
img.save(out, sizes=[(256, 256), (64, 64), (32, 32), (16, 16)] if out.endswith(".ico") else None)
