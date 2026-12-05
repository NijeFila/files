"""App icons for public/: the same document glyph as public/favicon.svg, drawn with Pillow.

    python scripts/fixtures/app-icons.py
"""

import os

from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "public")
GREEN = (29, 91, 69, 255)


def icon(size, radius_ratio=7 / 32, pad=0.0):
    s = size * 4  # supersample, then downscale for smooth edges
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if radius_ratio is None:
        d.rectangle([0, 0, s, s], fill=GREEN)
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * radius_ratio), fill=GREEN)
    k = s / 32 * (1 - 2 * pad)
    off = s * pad
    p = lambda x, y: (off + x * k, off + y * k)
    w = max(2, int(2.2 * k))
    d.line([p(10, 6.5), p(18.5, 6.5), p(23.5, 11.5), p(23.5, 25.5), p(10, 25.5), p(10, 6.5)], fill="white", width=w, joint="curve")
    d.line([p(18.5, 6.5), p(18.5, 11.5), p(23.5, 11.5)], fill="white", width=w, joint="curve")
    return img.resize((size, size), Image.LANCZOS)


icon(180, None).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
icon(192).save(os.path.join(OUT, "icon-192.png"))
icon(512).save(os.path.join(OUT, "icon-512.png"))
icon(512, None, pad=0.12).save(os.path.join(OUT, "icon-maskable-512.png"))
icon(48).save(os.path.join(OUT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
print("icons written")
