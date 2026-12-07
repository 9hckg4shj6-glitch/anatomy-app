# 区分の絵を範囲で切り、cm（模型の座標 a, y）の目盛りと、指定した部品の切り口の線を重ねる（確かめる絵）。
# python3 scripts/swallow/zoom.py <out.png> a0 a1 y0 y1 [語,…]
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(__file__))
import section as S
out, a0, a1, y0, y1 = sys.argv[1], *map(float, sys.argv[2:6])
terms = sys.argv[6].split(",") if len(sys.argv) > 6 else []
label = np.load(os.path.join(S.RAW, "label.npy"))
names = json.load(open(os.path.join(S.RAW, "label-names.json")))
rgb = np.zeros(label.shape + (3,), np.uint8)
for i, n in enumerate(names):
    rgb[label == i] = S.PALETTE.get(n, (255, 0, 255))
def px(a, y):
    return ((S.OZ + a / 100 - S.Z0) / S.PX, (S.Y1 - (S.OY + y / 100)) / S.PX)
c0, r0 = px(a0, y1)
c1, r1 = px(a1, y0)
img = Image.fromarray(rgb).crop((int(c0), int(r0), int(c1), int(r1)))
k = 1400 / img.width
img = img.resize((1400, int(img.height * k)), Image.NEAREST)
d = ImageDraw.Draw(img)
def P(a, y):
    c, r = px(a, y)
    return ((c - int(c0)) * k, (r - int(r0)) * k)
for a in np.arange(np.ceil(a0 * 2) / 2, a1, 0.5):
    x = P(a, 0)[0]
    d.line([(x, 0), (x, img.height)], fill=(0, 0, 0) if a % 1 == 0 else (150, 150, 150), width=1)
    if a % 1 == 0: d.text((x + 2, 2), f"{a:g}", fill=(0, 0, 0))
for y in np.arange(np.ceil(y0 * 2) / 2, y1, 0.5):
    yy = P(0, y)[1]
    d.line([(0, yy), (img.width, yy)], fill=(0, 0, 0) if y % 1 == 0 else (150, 150, 150), width=1)
    if y % 1 == 0: d.text((2, yy + 2), f"{y:g}", fill=(0, 0, 0))
parts = json.load(open(os.path.join(S.RAW, "slice.json")))
cols = [(0, 90, 255), (0, 170, 60), (230, 0, 160), (255, 120, 0), (120, 0, 200), (0, 160, 170)]
for i, t in enumerate(terms):
    for p in parts:
        if p["term"] != t: continue
        for l in p["loops"]:
            pts = [P((z - S.OZ) * 100, (y - S.OY) * 100) for z, y in l]
            d.line(pts + [pts[0]], fill=cols[i % len(cols)], width=2)
            d.text(pts[0], t, fill=cols[i % len(cols)])
img.save(out)
