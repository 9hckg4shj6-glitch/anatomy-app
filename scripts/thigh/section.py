"""大腿の中央の横断の3枚（写真・CT・色分け）を作る。計画は docs/使えそうな素材とUI.md の③。

元: NLM の Visible Human Project（男性）。Courtesy of the U.S. National Library of Medicine
  写真 thighs/a_vm2090.png、凍らせる前の CT radiological/normalCT/cvm<番号>f.png（data-raw/vhp/ に置く。git の対象外）
出力: content/sections/thigh-{photo,ct,map}.webp（同じ大きさ・同じ所が重なる）→ node scripts/plates.mjs thigh-midsection

写真は前が下に写っているので、上下を裏返して CT と同じ向き（前が上・本人の右が向かって左。足の側から見た向き）にする。
CT は凍らせる前に撮ったもので姿勢が少し違うので、皮膚の輪郭・筋・大腿骨が写真に重なるように、縮め・回し・ずらし（アフィン変換）だけで合わせる。
色分けは、写真の筋膜の明るい線を境に領域を分ける（watershed）。線が写らない境（内側広筋と中間広筋など）は BARRIERS に読んだ線を書く。

使い方: python3 -I scripts/thigh/section.py [確認画像を置くフォルダー]
"""
import os, site, sys
sys.path.append(site.getusersitepackages())
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.optimize import minimize

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
RAW = os.path.join(ROOT, "data-raw/vhp")
OUT = os.path.join(ROOT, "content/sections")
CHECK = sys.argv[1] if len(sys.argv) > 1 else None
SLICE = 2090
CT_SLICES = [2088]  # 2078・2083・2088・2093・2098 を比べて、写真といちばん重なったもの（Dice の損失 0.057）
CROP = (380, 130, 1080, 860)  # 右の大腿（元の写真の中）
S = 2  # 拡大。座標はすべて拡大したあと（1400×1460）
PAPER = np.array([251, 248, 241], float)

photo = Image.open(f"{RAW}/a_vm{SLICE}.png").convert("RGB").crop(CROP).transpose(Image.FLIP_TOP_BOTTOM)
photo = photo.resize((photo.width * S, photo.height * S), Image.LANCZOS)
rgb = np.asarray(photo).astype(float)
H, W = rgb.shape[:2]


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


def biggest(mask):
    lab, n = nd.label(mask)
    if not n:
        return mask
    return lab == 1 + np.argmax(nd.sum(mask, lab, range(1, n + 1)))


# 脚の範囲: 青い氷（青が赤より強い）でない所のいちばん大きい塊
warm = (nd.gaussian_filter(rgb[..., 0] - rgb[..., 2], 1.5) > 6)
bright = rgb.sum(2) > 60
limb = nd.binary_fill_holes(biggest(nd.binary_opening(warm & bright, disk(5))))
small = nd.binary_opening(np.pad(limb[::4, ::4], 40), disk(36))[40:-40, 40:-40]
limb = limb & (nd.zoom(nd.gaussian_filter(small.astype(float), 1.5), 4, order=1)[:H, :W] > 0.45)
limb = nd.gaussian_filter(limb.astype(float), 5) > 0.5  # 右の端にかかる反対の脚と、皮膚に付いた氷を外す

lum = rgb.mean(2)
femur = Image.new("L", (W, H))
ImageDraw.Draw(femur).polygon([(480, 610), (490, 570), (515, 545), (550, 533), (590, 532), (625, 545), (650, 570), (660, 595), (661, 625), (650, 655), (630, 685), (612, 712), (590, 728), (560, 733), (540, 715), (510, 685), (488, 650)], fill=1)
femur = np.asarray(femur) > 0
muscle = (lum < 118) & limb & ~nd.binary_dilation(femur, disk(3))
muscle = nd.binary_closing(muscle, disk(5))
muscle = nd.binary_opening(muscle, disk(4)) & ~femur
lab, count = nd.label(muscle)  # 皮下の細い血管の点を外す
muscle &= np.isin(lab, 1 + np.flatnonzero(nd.sum(muscle, lab, range(1, count + 1)) > 1500))

# 語 → 種（折れ線）。色は区画ごとに同じ系統（前＝赤〜橙、内側＝緑、後ろ＝青〜紫）
SEEDS = {
    "rectus-femoris": [(500, 200), (610, 230), (740, 215)],
    "vastus-lateralis": [(380, 200), (230, 420), (170, 640), (230, 820), (320, 960), (430, 830)],
    "vastus-intermedius": [(470, 330), (420, 480), (380, 640), (440, 730)],
    "vastus-medialis": [(800, 280), (780, 450), (720, 620), (660, 690)],
    "sartorius": [(930, 420), (980, 450), (1030, 520)],
    "adductor-longus": [(1010, 590), (900, 610), (810, 680)],
    "adductor-magnus": [(600, 800), (800, 850), (1000, 800), (1080, 1000)],
    "gracilis": [(1130, 690), (1155, 850), (1140, 960)],
    "short-head-of-biceps-femoris": [(535, 780), (480, 870)],
    "long-head-of-biceps-femoris": [(440, 960), (480, 1100), (560, 1180), (590, 1000)],
    "semitendinosus": [(650, 1010), (640, 1130), (720, 1180), (760, 1150)],
    "semimembranosus": [(760, 1030), (880, 1100), (990, 1130)],
}
COLORS = {
    "rectus-femoris": "#e8896a", "vastus-lateralis": "#d9694f", "vastus-intermedius": "#f0b08a", "vastus-medialis": "#c9573f", "sartorius": "#f2c46b",
    "adductor-longus": "#8cc084", "adductor-magnus": "#5f9e6b", "gracilis": "#b7d69a",
    "short-head-of-biceps-femoris": "#a9a3d9", "long-head-of-biceps-femoris": "#7f8fce", "semitendinosus": "#6fb3d6", "semimembranosus": "#a77fc0",
}
# 筋膜の線がうすくて途切れる境（写真を拡大して読んだ線）
BARRIERS = [
    # 外側広筋と中間広筋（中間広筋の表の腱膜。後ろは、大腿骨の後ろの粗線へ向かう薄い線。外側広筋は粗線まで回り込む）
    [(455, 270), (400, 335), (350, 405), (325, 445), (308, 500), (285, 550), (272, 600), (270, 650), (276, 712), (308, 728), (342, 742), (425, 766), (470, 776), (518, 780)],
    # 中間広筋と内側広筋
    [(655, 306), (682, 318), (691, 342), (670, 378), (657, 410), (656, 450), (668, 500), (677, 540), (662, 592)],
    # 大腿二頭筋長頭と半腱様筋
    [(622, 985), (607, 1012), (604, 1045), (606, 1100), (603, 1180), (598, 1255)],
    # 大腿二頭筋短頭と大内転筋
    [(562, 738), (545, 790), (525, 840), (500, 890)],
    # 大内転筋と半膜様筋
    [(678, 972), (715, 984), (760, 1005), (800, 1025), (900, 1057), (1000, 1086), (1040, 1096)],
    # 内側広筋と長内転筋
    [(655, 704), (700, 678), (743, 650), (790, 612), (830, 574)],
]
names = list(SEEDS)
ridge = lum - nd.gaussian_filter(lum, 12)
cost = np.clip(60 + nd.gaussian_filter(ridge, 1) * 3, 0, 200).astype("uint8")
walls = Image.new("L", (W, H))
draw = ImageDraw.Draw(walls)
for line in BARRIERS:
    draw.line(line, fill=1, width=5)
walls = np.asarray(walls) > 0
cost[walls] = 250
cost[~muscle] = 255
seeds = Image.new("I", (W, H))
draw = ImageDraw.Draw(seeds)
for i, name in enumerate(names):
    draw.line(SEEDS[name], fill=i + 1, width=5)
seeds = np.asarray(seeds).astype("int32")
seeds[~muscle & (seeds == 0) & nd.binary_erosion(~muscle, disk(3))] = -1  # 筋でない所は背景
region = nd.watershed_ift(cost, seeds, structure=np.ones((3, 3)))
region = np.where((region > 0) & muscle, region, 0)
# 境のでこぼこを、ぼかした面積の多い方でならす
score = np.stack([nd.gaussian_filter((region == i + 1).astype("float32"), 3) for i in range(len(names))])
region = np.where(muscle, np.argmax(score, 0) + 1, 0)

VEINS = [((1112, 530), (12, 14)), ((912, 268), (12, 12))]
GREAT_VESSELS = {"femoral-artery": ([(894, 516), (906, 513), (919, 517), (922, 525), (912, 530), (898, 526)], "#d23b2f"),
                 "femoral-vein": ([(832, 566), (850, 540), (872, 524), (893, 524), (902, 533), (886, 549), (858, 560)], "#3f6fc4")}
SCIATIC = [(545, 948), (560, 944), (590, 950), (612, 966), (626, 984), (606, 987), (585, 979), (562, 973)]


def hexrgb(c):
    return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], float)


def soft_paper(img, mask):
    a = nd.gaussian_filter(mask.astype(float), 1.2)[..., None]
    return PAPER * (1 - a) + img * a


photo_out = soft_paper(np.clip(rgb * 1.22, 0, 255), nd.binary_erosion(limb, disk(3)))

flat = np.zeros((H, W, 3))
flat[:] = hexrgb("#f6ecc9")
flat[limb & ~nd.binary_erosion(limb, disk(9))] = hexrgb("#e3b999")
shade = np.clip(1 + (lum - nd.gaussian_filter(lum, 25)) / 500, 0.9, 1.12)[..., None]
for i, name in enumerate(names):
    flat[region == i + 1] = hexrgb(COLORS[name])
flat = np.where((region > 0)[..., None], np.clip(flat * shade, 0, 255), flat)
edge = np.zeros((H, W), bool)
for i in range(len(names)):
    m = region == i + 1
    edge |= m & ~nd.binary_erosion(m, disk(2))
flat[edge] = hexrgb("#5b3a30")
canvas = Image.fromarray(flat.astype("uint8"))
draw = ImageDraw.Draw(canvas)
pts = np.argwhere(femur & ~nd.binary_erosion(femur, disk(1)))
bone = np.asarray(canvas).astype(float).copy()
bone[nd.binary_dilation(femur, disk(3))] = hexrgb("#6b5236")
bone[femur] = hexrgb("#efe3c4")
marrow = nd.binary_erosion(femur, disk(34))
bone[marrow] = hexrgb("#f7d98a")
canvas = Image.fromarray(bone.astype("uint8"))
draw = ImageDraw.Draw(canvas)
for poly, color in GREAT_VESSELS.values():
    draw.polygon(poly, fill=color, outline="#3a2a2a")
for (cx, cy), (rx, ry) in VEINS:
    draw.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill="#3f6fc4", outline="#2a3a5a", width=2)
draw.polygon(SCIATIC, fill="#f4d03a", outline="#6b5a1a")
draw.polygon([(630, 716), (645, 708), (655, 712), (650, 724), (638, 727)], fill="#3f6fc4", outline="#2a3a5a")
map_out = soft_paper(np.asarray(canvas).astype(float), nd.binary_erosion(limb, disk(3)))

# CT を写真に合わせる（アフィン変換）。筋・大腿骨・脚の輪郭の重なり（Dice）がいちばん良いものを選ぶ
q = 5  # 合わせるときの間引き
targets = [nd.gaussian_filter(m.astype(float), 6)[::q, ::q] for m in (limb, region > 0, femur)]
yy, xx = np.mgrid[0:H:q, 0:W:q].astype(float)


def sample(img, p, x, y, order=1):
    a, b, c, d, e, f = p
    return nd.map_coordinates(img, [d * (x - 700) + e * (y - 730) + f, a * (x - 700) + b * (y - 730) + c], order=order, cval=0)


best = None
for n in CT_SLICES:
    ct = np.asarray(Image.open(f"{RAW}/normal_{n}.png")).astype(float)
    half = ct.copy()
    half[:, 258:] = 0  # 右の脚だけ
    half[395:, :] = 0  # 台
    body = biggest(half > 750)
    body = nd.binary_fill_holes(body)
    masks = [body, nd.binary_opening((half > 990) & (half < 1140) & body), biggest((half > 1250) & body)]
    masks[2] = nd.binary_fill_holes(masks[2])
    masks = [nd.gaussian_filter(m.astype(float), 0.8) for m in masks]
    cy, cx = nd.center_of_mass(masks[0])
    k = 0.33 / S / 0.9375

    def loss(v):
        p = (v[0] * k, v[1] * k, cx + v[2], v[3] * k, v[4] * k, cy + v[5])
        total = 0
        for m, t, w in zip(masks, targets, (1, 1, 0.7)):
            s = sample(m, p, xx, yy)
            total += w * (1 - 2 * np.minimum(s, t).sum() / (s.sum() + t.sum()))
        return total

    r = minimize(loss, [1, 0, 0, 0, 1, 0], method="Powell", options={"maxiter": 12, "xtol": 1e-3, "ftol": 1e-4})
    print(n, round(r.fun, 4), np.round(r.x, 3))
    if best is None or r.fun < best[0]:
        v = r.x
        best = (r.fun, n, half * body, (v[0] * k, v[1] * k, cx + v[2], v[3] * k, v[4] * k, cy + v[5]))
_, ct_slice, ct, p = best
Y, X = np.mgrid[0:H, 0:W].astype(float)
val = sample(nd.gaussian_filter(ct, 0.45), p, X, Y, order=3)
g = np.clip((val - 850) / (1130 - 850), 0, 1) * 255
ct_out = np.repeat(g[..., None], 3, 2) * nd.gaussian_filter(nd.binary_dilation(limb, disk(12)).astype(float), 2)[..., None]
print("CT", ct_slice)

box = (38, 54, 1304, 1373)  # 切り出し（脚のまわりに 28px の余白）。organs.json の px はこの左上から数えるので固定
os.makedirs(OUT, exist_ok=True)
for name, img in (("photo", photo_out), ("ct", ct_out), ("map", map_out)):
    im = Image.fromarray(np.clip(img, 0, 255).astype("uint8")).crop(box)
    im.save(f"{OUT}/thigh-{name}.webp", quality=93, method=6)
    if CHECK:
        im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(f"{CHECK}/thigh-{name}.png")
