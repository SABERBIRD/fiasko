# Draws public/card.png, the picture shown when someone shares the home page
# in a messenger (docs/design.md, «Home page»). Run by hand when the home
# page text changes: python3 scripts/card.py (needs pillow, fonttools, brotli).
import io
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
INK, OUT, PURPLE, WHITE = "#2b1745", "#2b1745", "#7b3fe4", "#ffffff"


def load(*names):
    fonts = []
    for name in names:
        f = TTFont("public/fonts/" + name + ".woff2")
        cmap = set(f.getBestCmap())
        f.flavor = None
        buf = io.BytesIO()
        f.save(buf)
        fonts.append((buf.getvalue(), cmap))
    return fonts


def draw_text(d, xy, text, fonts, size, fill):
    x, y = xy
    faces = [(ImageFont.truetype(io.BytesIO(b), size), cmap) for b, cmap in fonts]
    for ch in text:
        face = next((f for f, cmap in faces if ord(ch) in cmap), faces[0][0])
        d.text((x, y), ch, font=face, fill=fill)
        x += d.textlength(ch, font=face)
    return x


img = Image.new("RGB", (W, H))
stops = [(0, (246, 166, 201)), (0.45, (201, 167, 245)), (0.75, (159, 216, 240)), (1, (183, 245, 216))]
px = img.load()
for x in range(W):
    for y in range(H):
        t = (x / W + y / H) / 2
        for (a, ca), (b, cb) in zip(stops, stops[1:]):
            if a <= t <= b:
                k = (t - a) / (b - a)
                px[x, y] = tuple(round(ca[i] + (cb[i] - ca[i]) * k) for i in range(3))
                break
d = ImageDraw.Draw(img)
for g in range(0, max(W, H), 48):
    d.line([(g, 0), (g, H)], fill=(255, 255, 255), width=1)
    d.line([(0, g), (W, g)], fill=(255, 255, 255), width=1)

x0, y0, x1, y1 = 120, 110, 1080, 520
d.rectangle([x0 + 12, y0 + 12, x1 + 12, y1 + 12], fill=OUT)
d.rounded_rectangle([x0, y0, x1, y1], radius=14, fill=WHITE, outline=OUT, width=4)
d.rounded_rectangle([x0, y0, x1, y0 + 56], radius=14, fill=PURPLE, outline=OUT, width=4)
d.rectangle([x0 + 4, y0 + 40, x1 - 4, y0 + 52], fill=PURPLE)
d.line([(x0, y0 + 56), (x1, y0 + 56)], fill=OUT, width=4)
mono = load("plex-cyrillic-600", "plex-latin-600")
draw_text(d, (x0 + 24, y0 + 12), "фіаско", mono, 26, WHITE)
for i in range(3):
    cx = x1 - 34 - i * 30
    d.ellipse([cx - 9, y0 + 19, cx + 9, y0 + 37], fill=(189, 159, 241))

pixel = load("pixel-cyrillic-400", "pixel-latin-400")
draw_text(d, (x0 + 56, y0 + 120), "ФІАСКО", pixel, 92, PURPLE)
body = load("rubik-cyrillic-500", "rubik-latin-500")
draw_text(d, (x0 + 58, y0 + 268), "Короткі тести на уроці", body, 46, INK)
plain = load("rubik-cyrillic-400", "rubik-latin-400")
draw_text(d, (x0 + 58, y0 + 334), "Безкоштовно, без реклами, без акаунтів для учнів", plain, 32, INK)
img.save("public/card.png", optimize=True)
print("public/card.png", img.size)
