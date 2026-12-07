# 嚥下の模型（src/motion-models/swallow.ts）の断面を、アプリの3Dの形（BodyParts3D・Z-Anatomy・自作の喉頭と口蓋）の
# 正中の切り口から作る（docs/動きの図鑑.md「嚥下の模型の作り直し」）。
#
#   node scripts/swallow/slice.mjs            （X=0.002 OUT=data-raw/swallow/slice.json。部品ごとの切り口の輪郭）
#   X=0.011 OUT=data-raw/swallow/slice-lateral.json node scripts/swallow/slice.mjs  （鼻腔の外側の壁＝鼻甲介）
#   python3 scripts/swallow/section.py        （→ src/motion-models/swallow-section.json と確かめる絵）
#
# 1. 部品の輪郭を 0.25mm の格子に塗る（部品ごとに偶奇で塗るので、管の壁は壁だけになる）。後に塗る物が勝つ。
# 2. 部品を見せ方の区分（骨・舌・咽頭の筋・軟骨・脳 など）にまとめる。細い血管・神経は塗らない（まわりの組織になる）。
# 3. 空気の道（鼻腔・咽頭・喉頭・気管）と、口の中のすき間は「空気」。鼻中隔は正中にあるので塗らず、鼻腔の奥の壁（鼻甲介）が見えるようにする。
# 4. 皮膚の輪郭の内で何も塗られなかった所は「軟部組織」、皮膚の縁は「皮膚」。
# 5. 区分ごとに輪郭を取り（マーチングスクエア）、点を間引いて、cm の模型の座標（a＝前・y＝上）にして書き出す。
#    喉頭蓋・軟口蓋は動きが大きいので、塗らずに別の板にする（喉頭蓋は切り口の形をそのまま、軟口蓋は作る）。
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/swallow")
PX = 0.00025  # m
Z0, Z1, Y0, Y1 = -0.035, 0.215, 1.300, 1.655
W = int(round((Z1 - Z0) / PX))
H = int(round((Y1 - Y0) / PX))
# 模型の原点（m）: 舌骨の高さ・咽頭の前のあたり
OZ, OY = 0.100, 1.430


def to_px(z, y):
    return ((z - Z0) / PX, (Y1 - y) / PX)


def to_cm(c, r):
    """格子の点（列, 行）→ 模型の cm（a, y）"""
    z = Z0 + c * PX
    y = Y1 - r * PX
    return (round((z - OZ) * 100, 3), round((y - OY) * 100, 3))


# ---------------------------------------------------------------- 区分（塗る順。後が勝つ）
CATS = [
    # 名前, 部品の語
    ("soft", []),
    ("muscle-neck", ["ascending-part-of-trapezius", "descending-part-of-trapezius", "transverse-part-of-trapezius", "rotatores", "rhomboid-major", "rhomboid-minor",
                     "semispinalis-cervicis", "semispinalis-thoracis", "serratus-posterior-superior", "spinalis", "splenius-capitis", "splenius-cervicis", "interspinales",
                     "obliquus-capitis-inferior", "rectus-capitis-posterior-major", "rectus-capitis-posterior-minor", "multifidus", "sternocleidomastoid", "platysma",
                     "epicranial-aponeurosis", "frontalis", "procerus", "nasalis", "depressor-septi-nasi", "mentalis", "depressor-labii-inferioris", "orbicularis-oris", "lip"]),
    ("muscle-prevertebral", ["longus-capitis", "longus-colli"]),
    ("brain", ["occipital-lobe", "orbital-gyri", "postcentral-gyrus", "precentral-gyrus", "superior-frontal-gyrus", "superior-parietal-lobule", "cingulate-gyrus"]),
    ("cerebellum", ["cerebellum"]),
    ("brainstem", ["midbrain", "pons", "medulla-oblongata", "cerebral-peduncle", "superior-colliculus", "inferior-colliculus", "red-nucleus", "vestibular-nuclei",
                   "solitary-nucleus", "superior-cerebellar-peduncle", "thalamus", "hypothalamus", "habenula", "mammillary-body", "tuber-cinereum", "optic-chiasm",
                   "optic-tract", "pineal-gland", "adenohypophysis", "neurohypophysis", "caudate-nucleus"]),
    ("white", ["corpus-callosum", "fornix", "anterior-commissure", "posterior-commissure", "septum-pellucidum", "stria-terminalis"]),
    ("csf", ["third-ventricle", "fourth-ventricle", "lateral-ventricle", "interventricular-foramen", "choroid-plexus"]),
    ("dura", ["falx-cerebri", "spinal-dura-mater"]),
    ("cord", ["spinal-cord", "fasciculus-proprius", "anterior-horn", "posterior-horn", "cuneate-fasciculus", "vestibulospinal-tract", "reticulospinal-tract",
              "nucleus-proprius", "posterolateral-tract", "anterior-spinothalamic-tract"]),
    ("ligament", ["anterior-longitudinal-ligament", "posterior-longitudinal-ligament", "ligamenta-flava", "supraspinous-ligament", "interclavicular-ligament",
                  "median-thyrohyoid-ligament", "median-cricothyroid-ligament", "conus-elasticus"]),
    ("bone", ["first-thoracic-vertebra", "second-thoracic-vertebra", "third-thoracic-vertebra", "fourth-thoracic-vertebra", "third-cervical-vertebra",
              "fourth-cervical-vertebra", "fifth-cervical-vertebra", "sixth-cervical-vertebra", "vertebra-prominens", "atlas", "axis", "cervical-vertebrae",
              "ethmoid-bone", "frontal-bone", "maxilla", "nasal-bone", "palatine-bone", "parietal-bone", "occipital-bone", "sphenoid-bone", "vomer", "manubrium",
              "hard-palate"]),
    ("mandible", ["mandible"]),
    ("disc", ["intervertebral-disc"]),
    ("sinus", ["frontal-sinus", "sphenoidal-sinus"]),
    ("tooth", ["central-incisor"]),
    ("gingiva", ["gingiva"]),
    ("muscle-hyoid", ["geniohyoid", "mylohyoid"]),
    ("tongue", ["apex-of-tongue", "genioglossus"]),
    ("pharynx", ["superior-pharyngeal-constrictor", "middle-pharyngeal-constrictor", "inferior-pharyngeal-constrictor", "palatopharyngeus", "levator-veli-palatini",
                 "tensor-veli-palatini"]),
    ("esophagus", ["cervical-part-of-esophagus", "thoracic-part-of-esophagus"]),
    ("gland", ["thyroid-gland", "thymus"]),
    ("hyoid", ["hyoid-bone"]),
    ("cartilage", ["thyroid-cartilage", "cricoid-cartilage", "arytenoid-cartilage", "corniculate-cartilage", "major-alar-cartilage", "lateral-nasal-cartilage"]),
    ("trachea", ["trachea"]),
    ("larynx-muscle", ["oblique-arytenoid", "transverse-arytenoid", "posterior-cricoarytenoid", "straight-part-of-cricothyroid", "thyroarytenoid", "vocalis"]),
    ("fold", ["vocal-fold", "vestibular-fold", "vocal-ligament"]),
]
# 空気にする部品（空気の道の部品と、正中にある鼻中隔）
AIR_PARTS = ["nasal-cavity", "middle-nasal-meatus", "nasal-septum", "infraglottic-cavity", "laryngeal-ventricle"]
# 鼻中隔の骨（鋤骨・篩骨の垂直板）は、鼻腔の範囲では塗らない
NOSE_BOX = (0.104, 0.205, 1.468, 1.535)  # z0 z1 y0 y1


def load(name):
    with open(os.path.join(RAW, name)) as f:
        return json.load(f)


def mask_of(loops):
    """偶奇で塗る"""
    img = Image.new("1", (W, H), 0)
    acc = np.zeros((H, W), bool)
    for loop in loops:
        if len(loop) < 3:
            continue
        img.paste(0, (0, 0, W, H))
        ImageDraw.Draw(img).polygon([to_px(z, y) for z, y in loop], fill=1, outline=1)
        acc ^= np.array(img, bool)
    return acc


def main():
    parts = load("slice.json")
    by_term = {}
    for p in parts:
        by_term.setdefault(p["term"], []).append(p)
    names = [c[0] for c in CATS] + ["air", "skin", "outside"]
    label = np.full((H, W), names.index("outside"), np.int16)

    # 皮膚は外と内の2つの面の輪郭（体の下まで続く）。外の面で塗る
    skin = np.zeros((H, W), bool)
    for p in by_term["FJ2810"]:
        for l in p["loops"]:
            skin |= mask_of([l])
    label[skin] = names.index("soft")

    zz = Z0 + (np.arange(W) + 0.5) * PX
    yy = Y1 - (np.arange(H) + 0.5) * PX
    nose = (zz[None, :] > NOSE_BOX[0]) & (zz[None, :] < NOSE_BOX[1]) & (yy[:, None] > NOSE_BOX[2]) & (yy[:, None] < NOSE_BOX[3])

    for k, (cat, terms) in enumerate(CATS):
        for t in terms:
            for p in by_term.get(t, []):
                m = mask_of(p["loops"]) & skin
                if cat == "bone" and t in ("vomer", "ethmoid-bone"):
                    m &= ~nose
                label[m] = k
    names_i = {n: i for i, n in enumerate(names)}
    air = np.zeros((H, W), bool)
    for t in AIR_PARTS:
        for p in by_term.get(t, []):
            air |= mask_of(p["loops"])
    air &= skin
    air[nose & (label == names_i["bone"])] = False
    label[air] = names_i["air"]

    # 空気の道（咽頭・口の中・喉頭の前庭）: 手で引いた多角形のうち、軟部組織（何も塗られなかった所）を空気に。
    # Z-Anatomy の咽頭は薄い殻なので、後ろの壁はその線（咽頭の粘膜）、前は舌根・喉頭蓋・披裂部から読んだ（cm、a＝前・y＝上）
    soft_i = names_i["soft"]
    for poly, also in AIRWAY:
        m = poly_mask(poly)
        ok = label == soft_i
        for extra in also:
            ok |= label == names_i[extra]
        label[m & ok] = names_i["air"]
    # 鼻の穴（正中では鼻柱で閉じているので、息の通る口をあける）
    label[poly_mask(NOSTRIL) & (label != names_i["outside"])] = names_i["air"]
    # 気管の内腔（気管の形は詰まった形なので、壁 2.5mm を残して中を空気に）
    tr = label == names_i["trachea"]
    inner = ndi.binary_erosion(tr, iterations=10)
    label[inner] = names_i["air"]
    # 食道の内腔（ふだんはつぶれている）: 食道の真ん中に細いすき間を切る。食塊が通るときに開く
    eso = label == names_i["esophagus"]
    rows, cents = [], []
    for r in range(H):
        cols = np.nonzero(eso[r])[0]
        if len(cols) >= 8:
            rows.append(r)
            cents.append(cols.mean())
    # 行ごとの真ん中はぎざぎざなので、5mm ほどでならす（食塊の道すじも同じ線を使う）
    cents = ndi.gaussian_filter1d(np.array(cents), 20, mode="nearest")
    lumen = [to_cm(c, r) for r, c in zip(rows, cents)]
    for (r, c), (_, y) in zip(zip(rows, cents), lumen):
        # 食道の初め（y > -4.2）は切らない。食道入口部のすき間（下）を、食塊の道すじ（swallow.ts の PATH）と同じ点でつなぐ
        if y > -4.2:
            continue
        c = int(round(c))
        label[r, c - 3:c + 3] = names_i["air"]
    # 下咽頭の後ろの壁（咽頭収縮筋と空気の間）に残る軟部組織の細い切れ端は、咽頭の筋にまとめる（食塊で押されると、細い切れ端が歯のようにとがって見えた）
    cols, rows_ = np.meshgrid(np.arange(W), np.arange(H))
    a_cm = (Z0 + cols * PX - OZ) * 100
    y_cm = (Y1 - rows_ * PX - OY) * 100
    back = (a_cm > -1.6) & (a_cm < -0.3) & (y_cm > -4.2) & (y_cm < -1.2) & (label == names_i["soft"])
    label[back] = names_i["pharynx"]
    # ぎざぎざをならす（半径 0.5mm の多数決。空気と外はそのまま）
    label = mode_filter(label, names_i)
    # 小さなかけら（0.25mm 四方が 120 より少ない＝7.5mm²。細い骨のかけら・血管や筋の切れ端）は、となりの区分にする
    small = np.zeros((H, W), bool)
    for i in range(len(names)):
        lab, n = ndi.label(label == i)
        if n:
            sizes = ndi.sum(np.ones_like(lab), lab, index=np.arange(1, n + 1))
            small |= np.isin(lab, np.nonzero(sizes < (40 if names[i] in ("air", "tooth", "hyoid", "fold") else 120))[0] + 1)
    _, (ri, ci) = ndi.distance_transform_edt(small, return_indices=True)
    label[small] = label[ri[small], ci[small]]
    # 下咽頭から食道の内腔までの、ふだん閉じている所（輪状軟骨の後ろ＝食道入口部）にも細いすき間を切る（食塊が通るときに開く）
    slit = Image.new("1", (W, H), 0)
    # 幅 6 画素（1.5mm）で、角を丸く。細すぎると輪郭にするときのぼかしで玉が並んだ形に切れ、食塊で開くと間の組織がのこぎりの歯のように見えた
    # 食道の内腔の初めの所は、道すじ（swallow.ts の PATH: 食道の中心線を 12 行ごとに取り y < -4.2）と同じ点を通して、つなぎ目に角ができないようにする
    head = [p for p in lumen[::12] if -5.0 < p[1] < -4.2]
    ImageDraw.Draw(slit).line([to_px(OZ + a / 100, OY + y / 100) for a, y in UES_SLIT + head], fill=1, width=6, joint="curve")
    slit = np.array(slit, bool) & ~np.isin(label, [names_i["outside"], names_i["skin"]])
    label[slit] = names_i["air"]
    # 皮膚（外の縁 1.2mm）
    outside = label == names_i["outside"]
    near = ndi.distance_transform_edt(~outside) < 4.8
    label[near & ~outside] = names_i["skin"]
    np.save(os.path.join(RAW, "label.npy"), label)
    with open(os.path.join(RAW, "label-names.json"), "w") as f:
        json.dump(names, f)
    preview(label, names, os.path.join(RAW, "label.png"))
    print("labels", {n: int((label == i).sum()) for i, n in enumerate(names)})

    # ---------------------------------------------------------------- 輪郭
    # 組織の区分は 1 目（0.25mm）ふくらませて、となりと少し重ねる（輪郭を別々になめらかにすると、間に細い割れ目ができるので）。
    # 重なった所は、塗る順の後の区分が手前（模型で前に少しずらす）。空気はふくらませない
    regions = []
    for i, n in enumerate(names):
        if n == "outside":
            continue
        m = label == i
        if n not in ("air", "sinus"):
            m = ndi.binary_dilation(m) & ~np.isin(label, [names_i["outside"], names_i["air"], names_i["sinus"]])
        shapes = vectorize(m, tol=0.8)
        if shapes:
            regions.append({"cat": n, "shapes": shapes})
    # 喉頭蓋（塗らずに別の板）: 切り口の2つの輪郭をつないだ形
    epi = np.zeros((H, W), bool)
    for p in by_term["epiglottis"]:
        for l in p["loops"]:
            epi |= mask_of([l])
    epi = ndi.binary_closing(epi, iterations=6)
    epi_shapes = vectorize(epi, tol=0.8)
    # 鼻腔の外側の壁（鼻甲介）: 正中から 1.1cm 外の切り口。鼻腔の奥の壁に浮き出させる
    lateral = load("slice-lateral.json")
    conchae = []
    for p in lateral:
        if "concha" in p["term"]:
            m = np.zeros((H, W), bool)
            for l in p["loops"]:
                m |= mask_of([l])
            conchae += vectorize(m, tol=1.0)
    out = {
        "source": "BodyParts3D 4.0・Z-Anatomy・自作の喉頭と口蓋（アプリの3Dの形）を x = 0.2cm（本人の左へ）で切った。scripts/swallow/section.py",
        "origin": [OZ, OY],
        "regions": regions,
        "epiglottis": epi_shapes,
        "conchae": conchae,
        "esophagus": lumen[::12],
        "centroids": {n: centroid(label == names_i[n]) for n in ["hyoid", "mandible"]},
    }
    path = os.path.join(ROOT, "src/motion-models/swallow-section.json")
    with open(path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(path, os.path.getsize(path), "bytes", sum(len(s["outer"]) + sum(len(h) for h in s["holes"]) for r in regions for s in r["shapes"]), "points")


def mode_filter(label, names_i, radius=2):
    """多数決でならす（円の中でいちばん多い区分）。空気・外の所は変えない"""
    n = int(label.max()) + 1
    yy, xx = np.mgrid[-radius:radius + 1, -radius:radius + 1]
    disk = (xx * xx + yy * yy) <= radius * radius
    best = np.zeros(label.shape, np.float32)
    out = label.copy()
    for i in range(n):
        count = ndi.convolve((label == i).astype(np.float32), disk.astype(np.float32), mode="nearest")
        better = count > best
        out[better] = i
        best[better] = count[better]
    keep = np.isin(label, [names_i["air"], names_i["outside"]])
    out[keep] = label[keep]
    out[np.isin(out, [names_i["air"], names_i["outside"]]) & ~keep] = label[np.isin(out, [names_i["air"], names_i["outside"]]) & ~keep]
    return out


def centroid(m):
    r, c = np.nonzero(m)
    return to_cm(c.mean(), r.mean())


def poly_mask(poly):
    img = Image.new("1", (W, H), 0)
    ImageDraw.Draw(img).polygon([to_px(OZ + a / 100, OY + y / 100) for a, y in poly], fill=1, outline=1)
    return np.array(img, bool)


# 食道入口部のすき間の通る点（cm）。src/motion-models/swallow.ts の食塊の道すじと同じ
UES_SLIT = [(-0.54, -2.1), (-0.66, -2.6), (-0.8, -3.0), (-0.85, -3.5)]
NOSTRIL = [(8.6, 4.55), (9.6, 4.45), (9.7, 4.95), (8.8, 5.05)]

# 空気の道の多角形（cm）と、そこで空気にしてよいほかの区分
AIRWAY = [
    # 鼻咽頭・中咽頭・下咽頭（後ろの壁 → 食道入口部 → 披裂部の後ろ → 喉頭の入口 → 喉頭蓋の前 → 舌根 → 口の中 → 硬口蓋の下 → 鼻腔の後ろ）
    ([(0.6, 7.9), (0.0, 7.2), (-0.4, 6.0), (-0.4, 5.0), (-0.35, 4.0), (-0.3, 3.0), (-0.3, 2.0), (-0.3, 1.0), (-0.36, 0.0), (-0.48, -1.0), (-0.62, -2.0),
      (-0.8, -2.5), (-1.0, -3.0), (-0.7, -3.25), (-0.45, -2.7), (-0.4, -2.0), (-0.2, -1.7), (1.3, -1.7), (1.4, -1.6), (1.15, 0.0), (1.1, 0.6),
      (1.25, 0.1), (1.6, 1.0), (3.0, 2.4), (6.6, 2.6), (6.6, 4.45), (3.0, 4.45), (2.9, 4.6), (2.7, 5.3), (2.7, 7.6)], []),
    # 喉頭の前庭と声門（正中では声帯の間＝声門裂）
    ([(-0.2, -1.7), (1.3, -1.7), (1.15, -2.2), (1.0, -2.75), (0.0, -2.75), (-0.15, -2.2)], ["fold", "larynx-muscle", "ligament"]),
]


def rdp(points, tol):
    """閉じた輪郭の点を間引く（Douglas–Peucker）"""
    pts = np.asarray(points)
    if len(pts) < 8:
        return pts
    # いちばん遠い2点で2つに分けて、それぞれ間引く
    d = np.linalg.norm(pts - pts[0], axis=1)
    k = int(d.argmax())

    def simplify(seg):
        keep = np.zeros(len(seg), bool)
        keep[0] = keep[-1] = True
        stack = [(0, len(seg) - 1)]
        while stack:
            i, j = stack.pop()
            if j <= i + 1:
                continue
            a, b = seg[i], seg[j]
            ab = b - a
            L = np.hypot(*ab)
            sub = seg[i + 1:j]
            if L < 1e-9:
                dist = np.linalg.norm(sub - a, axis=1)
            else:
                dist = np.abs(ab[0] * (sub[:, 1] - a[1]) - ab[1] * (sub[:, 0] - a[0])) / L
            m = int(dist.argmax())
            if dist[m] > tol:
                keep[i + 1 + m] = True
                stack += [(i, i + 1 + m), (i + 1 + m, j)]
        return seg[keep]

    first = simplify(np.vstack([pts[:k + 1]]))
    second = simplify(np.vstack([pts[k:], pts[:1]]))
    return np.vstack([first[:-1], second[:-1]])


def marching(mask):
    """2値の形の輪郭（ぼかしてから 0.5 の等高線）。格子の点（列, 行）の閉じた輪郭の並び"""
    f = ndi.gaussian_filter(np.pad(mask.astype(np.float32), 2), 1.0)
    h, w = f.shape
    v = f >= 0.5
    tl, tr, br, bl = v[:-1, :-1], v[:-1, 1:], v[1:, 1:], v[1:, :-1]
    case = tl * 8 + tr * 4 + br * 2 + bl * 1
    rows, cols = np.nonzero((case > 0) & (case < 15))

    def point(edge):
        kind, r, c = edge
        if kind == "h":  # (r,c)-(r,c+1)
            a, b = f[r, c], f[r, c + 1]
            t = (0.5 - a) / (b - a)
            return (c + t, r)
        a, b = f[r, c], f[r + 1, c]
        t = (0.5 - a) / (b - a)
        return (c, r + t)

    links = {}

    def link(e1, e2):
        links.setdefault(e1, []).append(e2)
        links.setdefault(e2, []).append(e1)

    for r, c in zip(rows, cols):
        k = case[r, c]
        top, right, bottom, left = ("h", r, c), ("v", r, c + 1), ("h", r + 1, c), ("v", r, c)
        if k in (1, 14):
            link(left, bottom)
        elif k in (2, 13):
            link(bottom, right)
        elif k in (3, 12):
            link(left, right)
        elif k in (4, 11):
            link(top, right)
        elif k in (6, 9):
            link(top, bottom)
        elif k in (7, 8):
            link(left, top)
        elif k in (5, 10):
            center = (f[r, c] + f[r, c + 1] + f[r + 1, c] + f[r + 1, c + 1]) / 4 >= 0.5
            if (k == 5) == center:
                link(left, top)
                link(bottom, right)
            else:
                link(left, bottom)
                link(top, right)
    loops = []
    seen = set()
    for start in links:
        if start in seen:
            continue
        loop = [start]
        seen.add(start)
        prev, cur = None, start
        while True:
            nxt = [e for e in links[cur] if e != prev and e not in seen]
            if not nxt:
                break
            prev, cur = cur, nxt[0]
            seen.add(cur)
            loop.append(cur)
        if len(loop) >= 6:
            loops.append(np.array([point(e) for e in loop]) - 2)
    return loops


def area(pts):
    x, y = pts[:, 0], pts[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def inside(pt, poly):
    x, y = pt
    xs, ys = poly[:, 0], poly[:, 1]
    xj, yj = np.roll(xs, 1), np.roll(ys, 1)
    cross = ((ys > y) != (yj > y)) & (x < (xj - xs) * (y - ys) / (yj - ys + 1e-12) + xs)
    return bool(cross.sum() % 2)


def vectorize(mask, tol=1.2, min_area=24):
    loops = [l for l in marching(mask) if abs(area(l)) >= min_area]
    loops = [rdp(l, tol) for l in loops]
    loops = [l for l in loops if len(l) >= 3]
    depth = [sum(inside(l[0], o) for j, o in enumerate(loops) if j != i) for i, l in enumerate(loops)]
    shapes = []
    for i, l in enumerate(loops):
        if depth[i] % 2:
            continue
        holes = [h for j, h in enumerate(loops) if depth[j] == depth[i] + 1 and inside(h[0], l)]
        cm = lambda pts: [list(to_cm(c, r)) for c, r in pts]
        shapes.append({"outer": cm(l), "holes": [cm(h) for h in holes]})
    return shapes


PALETTE = {
    "soft": (240, 214, 196), "muscle-neck": (176, 98, 90), "muscle-prevertebral": (170, 80, 75), "brain": (205, 178, 172), "cerebellum": (190, 160, 156),
    "brainstem": (226, 208, 196), "white": (240, 232, 220), "csf": (160, 196, 214), "dura": (200, 190, 170), "cord": (232, 220, 206), "ligament": (226, 220, 200),
    "bone": (238, 226, 202), "mandible": (238, 226, 202), "disc": (190, 210, 220), "sinus": (40, 30, 40), "tooth": (252, 249, 240), "gingiva": (226, 150, 150),
    "muscle-hyoid": (190, 80, 70), "tongue": (210, 95, 90), "pharynx": (196, 70, 70), "esophagus": (200, 110, 95), "gland": (160, 75, 70), "hyoid": (245, 236, 210),
    "cartilage": (200, 220, 225), "trachea": (205, 222, 226), "larynx-muscle": (180, 85, 80), "fold": (240, 190, 175), "air": (30, 25, 40), "skin": (230, 180, 160),
    "outside": (255, 255, 255),
}


def preview(label, names, path):
    rgb = np.zeros(label.shape + (3,), np.uint8)
    for i, n in enumerate(names):
        rgb[label == i] = PALETTE[n]
    img = Image.fromarray(rgb)
    d = ImageDraw.Draw(img)
    for cm in range(int(Z0 * 100), int(Z1 * 100) + 1):
        x = (cm / 100 - Z0) / PX
        d.line([(x, 0), (x, 6)], fill=(0, 0, 0))
        d.text((x + 1, 6), str(cm), fill=(0, 0, 0))
    for cm in range(int(Y0 * 100) + 1, int(Y1 * 100) + 1):
        y = (Y1 - cm / 100) / PX
        d.line([(0, y), (6, y)], fill=(0, 0, 0))
        d.text((8, y - 5), str(cm), fill=(0, 0, 0))
    img.save(path)


if __name__ == "__main__":
    main()
