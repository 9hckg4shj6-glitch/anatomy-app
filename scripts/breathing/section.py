# 呼吸の模型（src/motion-models/breathing.ts）の断面を、アプリの3Dの形（BodyParts3D・Z-Anatomy・自作の肺区域と胸膜・心臓）の
# 切り口から作る（docs/動きの図鑑.md「呼吸の模型の作り直し」。嚥下の scripts/swallow/section.py と同じ手順）。
#
#   PLANE=coronal Z=0.085 node scripts/breathing/slice.mjs     （気管分岐部を通る前頭断）
#   PLANE=sagittal X=-0.065 node scripts/breathing/slice.mjs   （右肺を通る矢状断）
#   python3 scripts/breathing/section.py                       （→ src/motion-models/breathing-section.json と確かめる絵）
#
# 1. 部品の輪郭を 0.4mm の格子に塗る（部品ごとに偶奇で塗る）。後に塗る物が勝つ。腕は塗らず、体幹だけにする。
# 2. 部品を見せ方の区分（肺・気管支・肋骨・肋間筋・横隔膜・肝臓 など）にまとめる。細い血管・神経・リンパ節は塗らない。
# 3. 気管・気管支・食道・胃の中は空気（または中身）。骨は外の緻密質と中の海綿質に分ける。
# 4. 胸膜腔: 壁側胸膜の袋（肺と壁側胸膜を囲う所）のうち、肺でも胸膜でもない所。肺の下の肋骨横隔洞が見える。
# 5. 区分ごとに輪郭を取り（マーチングスクエア）、点を間引いて、cm の模型の座標にして書き出す。
#    前頭断は (x, y)、矢状断は (a, y)。x は本人の左・a は前（z − 8.5cm）・y は上（y − 120cm）
import json
import os
import re
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
sys.path.insert(0, os.path.join(ROOT, "scripts", "swallow"))
import section as sw  # noqa: E402  （marching・rdp・area・inside）

RAW = os.path.join(ROOT, "data-raw/breathing")
PX = 0.0004  # m
OY = 1.20  # 模型の原点の高さ（m）
OZ = 0.085  # 前頭断の面（m）
FRAMES = {
    # 面の上の横の範囲（m）と高さの範囲
    "coronal": {"h0": -0.175, "h1": 0.175, "y0": 0.995, "y1": 1.405, "h_origin": 0.0},
    "sagittal": {"h0": -0.012, "h1": 0.245, "y0": 0.995, "y1": 1.405, "h_origin": OZ},
}

# ---------------------------------------------------------------- 区分（塗る順。後が勝つ）
CATS = [
    "soft", "muscle", "lung", "gut", "kidney", "spleen", "liver", "stomach", "esophagus", "intercostal", "diaphragm", "pericardium", "myocardium",
    "blood", "artery", "vein", "bronchus", "cartilage", "disc", "bone",
]
EXTRA = ["marrow", "tendon", "fissure", "air", "lumen", "pleural-space", "skin", "outside"]
# 肺区域 → 肺葉（裂を描く）
LOBE = {"r": {"1": 0, "2": 0, "3": 0, "4": 1, "5": 1}, "l": {"1_2": 2, "3": 2, "4": 2, "5": 2}}


def lobe_of(part_id):
    m = re.match(r"ZL_s(\d+(?:_\d+)?)_([rl])", part_id)
    seg, side = m.group(1), m.group(2)
    return LOBE[side].get(seg, 3 if side == "r" else 4)
NAMES = CATS + EXTRA
IX = {n: i for i, n in enumerate(NAMES)}

ARM = re.compile(r"humer|radius|ulna|deltoid|biceps|brachi|coracobrach|antebrach|carpi|digitor|pollicis|pronator|supinator|elbow|shoulder-joint|glenohumeral|"
                 r"coracohumeral|subdeltoid|palmaris|anconeus|triceps|cubital|basilic|cephalic|interosseous|axillary|circumflex-humeral|median-nerve|ulnar|radial")


def category(part):
    """部品 → 区分（None は塗らない）"""
    t, i, s = part["term"], part["id"], part.get("system", "")
    if ARM.search(t):
        return None
    if i.startswith("ZL_"):
        return "lung"
    if i.startswith("ZP_"):
        # 胸膜の部品は、肋骨横隔洞・肋骨縦隔洞の形だけ使う（ほかの膜は切り口が閉じた輪にならない）。胸膜は肺の形から作る
        return "recess" if "costodiaphragmatic" in i or "costomediastinal" in i else None
    if i == "FJ2810":
        return None
    if t in ("trachea", "main-bronchus") or t.endswith("-bronchus") or t == "segmental-bronchi" or "lobar-bronch" in t:
        return "bronchus"
    if t == "diaphragm":
        return "diaphragm"
    if re.search(r"intercostal|transversus-thoracis|subcostal(?!-(artery|vein))|levatores-costarum", t) and not re.search(r"artery|arteries|vein|nerve", t):
        return "intercostal"
    if re.search(r"costal-cartilage|costal-arch", t):
        return "cartilage"
    if re.search(r"intervertebral-disc|nucleus-pulposus|anulus", t):
        return "disc"
    if s == "skeletal" or re.search(r"rib$|vertebra|sternum|clavicle|scapula|manubrium|xiphoid", t):
        return "bone" if not re.search(r"ligament|membrane", t) else None
    if t in ("fibrous-pericardium", "parietal-layer-of-serous-pericardium", "pericardial-cavity"):
        return "pericardium"
    if t == "epicardium" or i in ("HT_ias", "HT_ivs"):
        return "myocardium"
    if i.startswith("HT_") and re.search(r"atrium|ventricle", t):
        return "blood"
    if re.search(r"esophag", t):
        return "esophagus"
    if t == "stomach":
        return "stomach"
    if re.search(r"liver|hepat.*lobe|caudate|quadrate", t) and not re.search(r"vein|artery|duct", t):
        return "liver"
    if t == "spleen":
        return "spleen"
    if re.search(r"renal|calyx|kidney|adrenal|suprarenal-gland", t) and not re.search(r"artery|vein|fascia|fat", t):
        return "kidney"
    if re.search(r"colon|jejun|ileum|duoden|pancrea|taenia|omentum|mesentery", t):
        return "gut"
    if re.search(r"aort|trunk$|pulmonary-trunk|artery|arteries", t):
        return "artery" if re.search(r"aort|pulmonary|segmental-artery|lingular-artery|basal-segmental-artery", t) else None
    if re.search(r"vena-cava|pulmonary-vein|vein-of-lung|basal-vein|lobe-vein|azygos|hepatic-vein|vein-of-lower-lobe", t):
        return "vein"
    if s == "muscular" and not re.search(r"fascia|aponeurosis|bursa|tendon-sheath", t):
        return "muscle"
    return None


def load(plane):
    with open(os.path.join(RAW, f"slice-{plane}.json")) as f:
        return json.load(f)


def main():
    out = {"source": "BodyParts3D 4.0・Z-Anatomy・自作の肺区域と胸膜・心臓（アプリの3Dの形）の切り口。scripts/breathing/section.py", "origin": [OY, OZ]}
    for plane in ("coronal", "sagittal"):
        out[plane] = build(plane)
    path = os.path.join(ROOT, "src/motion-models/breathing-section.json")
    with open(path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(path, os.path.getsize(path), "bytes")


def build(plane):
    F = FRAMES[plane]
    W = int(round((F["h1"] - F["h0"]) / PX))
    H = int(round((F["y1"] - F["y0"]) / PX))

    def to_px(a, y):
        return ((a - F["h0"]) / PX, (F["y1"] - y) / PX)

    def mask_of(loops):
        img = Image.new("1", (W, H), 0)
        acc = np.zeros((H, W), bool)
        for loop in loops:
            if len(loop) < 3:
                continue
            img.paste(0, (0, 0, W, H))
            ImageDraw.Draw(img).polygon([to_px(a, y) for a, y in loop], fill=1, outline=1)
            acc ^= np.array(img, bool)
        return acc

    data = load(plane)
    parts = data["parts"]
    skin = np.zeros((H, W), bool)
    for p in parts:
        if p["id"] == "FJ2810":
            for l in p["loops"]:
                skin |= mask_of([l])
    label = np.full((H, W), IX["outside"], np.int16)
    masks = {}
    for p in parts:
        c = category(p)
        if c is None:
            continue
        m = mask_of(p["loops"]) & skin
        masks.setdefault(c, []).append(m)
    cat_mask = {c: np.any(ms, axis=0) for c, ms in masks.items()}

    # 体幹だけ（腕を外す）: 行ごとに、胸壁・腹壁の骨と筋のいちばん外の所に 7mm を足した内
    hh = F["h0"] + (np.arange(W) + 0.5) * PX
    yy = F["y1"] - (np.arange(H) + 0.5) * PX
    trunk = skin.copy()
    if plane == "coronal":
        wall = np.zeros((H, W), bool)
        for c in ("bone", "intercostal"):
            if c in cat_mask:
                wall |= cat_mask[c]
        # 肋骨と肋間筋（鎖骨・肩甲骨は外の所が肩へ出るので、胸の高さの肋骨だけ）
        wall &= (np.abs(hh)[None, :] < 0.15)
        half = np.array([np.abs(hh[wall[r]]).max() if wall[r].any() else 0 for r in range(H)])
        half = ndi.maximum_filter1d(half, 40)
        half = ndi.gaussian_filter1d(half, 25) + 0.02
        trunk &= np.abs(hh)[None, :] <= half[:, None]
        # 肩より上（首のつけ根）は、首の幅まで
        trunk &= yy[:, None] < 1.385
    else:
        trunk &= yy[:, None] < 1.372
        lab, n = ndi.label(trunk)
        if n > 1:
            sizes = ndi.sum(np.ones_like(lab), lab, index=np.arange(1, n + 1))
            trunk = lab == (1 + int(np.argmax(sizes)))
    label[trunk] = IX["soft"]
    for c in CATS[1:]:
        if c in cat_mask:
            label[cat_mask[c] & trunk] = IX[c]
    # 心臓: 心膜の袋の中は心筋、左心房などの部屋の中は血液（部屋の形は壁の輪なので穴を埋める）
    if "pericardium" in cat_mask:
        sac = ndi.binary_fill_holes(cat_mask["pericardium"] | cat_mask.get("blood", False) | cat_mask.get("myocardium", False)) & trunk
        label[sac & (label == IX["soft"])] = IX["myocardium"]
        if "blood" in cat_mask:
            label[ndi.binary_fill_holes(cat_mask["blood"]) & sac & ~ndi.binary_dilation(cat_mask["pericardium"], iterations=2)] = IX["blood"]

    # 肺: 区域の形のすき間（胸壁・縦隔・横隔膜との間の 1cm ほどの脂肪）を、まわりの軟部組織へ 8mm まで広げて埋める（実際の肺は胸壁に接する）。
    # 肺葉の境は裂（臓側胸膜が入りこむ線）
    lobes = np.full((H, W), -1, np.int16)
    for p in parts:
        if p["id"].startswith("ZL_"):
            lobes[mask_of(p["loops"]) & trunk & (label == IX["lung"])] = lobe_of(p["id"])
    lung = label == IX["lung"]
    soft = label == IX["soft"]
    for _ in range(20):
        grow = ndi.binary_dilation(lung) & soft & ~lung
        if not grow.any():
            break
        _, (ri, ci) = ndi.distance_transform_edt(lobes < 0, return_indices=True)
        lobes[grow] = lobes[ri[grow], ci[grow]]
        lung |= grow
    label[lung] = IX["lung"]
    _, (ri, ci) = ndi.distance_transform_edt(lobes < 0, return_indices=True)
    lobes[lung] = lobes[ri[lung], ci[lung]]
    edge = np.zeros((H, W), bool)
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        a = lobes
        b = np.roll(np.roll(lobes, dr, 0), dc, 1)
        edge |= (a >= 0) & (b >= 0) & (a != b)
    label[ndi.binary_dilation(edge, iterations=1) & lung] = IX["fissure"]
    # 胸膜腔: 肺のまわりの細いすき間（1.2mm。壁側胸膜と臓側胸膜の間）と、肋骨横隔洞・肋骨縦隔洞（胸膜の部品の形の中の軟部組織）
    ring = ndi.binary_dilation(lung, iterations=3) & ~lung & np.isin(label, [IX["soft"], IX["muscle"]])
    recess = cat_mask.get("recess", np.zeros_like(lung)) & trunk & np.isin(label, [IX["soft"]])
    label[ring | recess] = IX["pleural-space"]

    # 気管・気管支の中は空気（壁 1.2〜2.4mm）
    br = label == IX["bronchus"]
    lab, n = ndi.label(br)
    for k in range(1, n + 1):
        comp = lab == k
        size = comp.sum()
        it = 6 if size > 4000 else 3
        inner = ndi.binary_erosion(comp, iterations=it)
        label[inner] = IX["air"]
    # 食道・胃の中（食道はふだんつぶれているので細いすき間。胃は壁 4mm を残して中身）
    for c, it in (("esophagus", 5), ("stomach", 10)):
        m = label == IX[c]
        inner = ndi.binary_erosion(m, iterations=it)
        label[inner] = IX["lumen"]
    # 骨: 外の緻密質（0.8mm）と中の海綿質
    bone = label == IX["bone"]
    label[ndi.binary_erosion(bone, iterations=2)] = IX["marrow"]
    # 横隔膜の腱中心（前頭断の真ん中、心臓の下）
    if plane == "coronal":
        dia = label == IX["diaphragm"]
        label[dia & (np.abs(hh)[None, :] < 0.05) & (yy[:, None] > 1.12)] = IX["tendon"]

    label = sw.mode_filter(label, {"air": IX["air"], "outside": IX["outside"]})
    # 小さなかけら（7mm² 未満）は、となりの区分にする
    small = np.zeros((H, W), bool)
    for i, n_ in enumerate(NAMES):
        if n_ == "outside":
            continue
        lab, n = ndi.label(label == i)
        if n:
            sizes = ndi.sum(np.ones_like(lab), lab, index=np.arange(1, n + 1))
            limit = 12 if n_ in ("air", "fissure", "pleural-space", "bone", "marrow", "artery", "vein", "bronchus", "cartilage") else 44
            small |= np.isin(lab, np.nonzero(sizes < limit)[0] + 1)
    _, (ri, ci) = ndi.distance_transform_edt(small, return_indices=True)
    label[small] = label[ri[small], ci[small]]
    # 皮膚（外の縁 1.6mm）
    outside = label == IX["outside"]
    near = ndi.distance_transform_edt(~outside) < 4.0
    label[near & ~outside] = IX["skin"]
    np.save(os.path.join(RAW, f"label-{plane}.npy"), label)
    preview(label, os.path.join(RAW, f"label-{plane}.png"))
    print(plane, {n: int((label == i).sum()) for i, n in enumerate(NAMES) if (label == i).any()})

    def to_cm(c, r):
        a = F["h0"] + c * PX
        y = F["y1"] - r * PX
        return [round((a - F["h_origin"]) * 100, 3), round((y - OY) * 100, 3)]

    regions = []
    for i, n_ in enumerate(NAMES):
        if n_ == "outside":
            continue
        m = label == i
        if not m.any():
            continue
        if n_ not in ("air", "lumen", "pleural-space"):
            m = ndi.binary_dilation(m) & ~np.isin(label, [IX["outside"], IX["air"], IX["lumen"], IX["pleural-space"]])
        shapes = vectorize(m, to_cm, tol=0.7, min_area=10)
        if shapes:
            regions.append({"cat": n_, "shapes": shapes})
    return {"regions": regions, "frame": [round((F["h0"] - F["h_origin"]) * 100, 2), round((F["h1"] - F["h_origin"]) * 100, 2), round((F["y0"] - OY) * 100, 2), round((F["y1"] - OY) * 100, 2)]}


def vectorize(mask, to_cm, tol=0.8, min_area=16):
    loops = [l for l in sw.marching(mask) if abs(sw.area(l)) >= min_area]
    loops = [sw.rdp(l, tol) for l in loops]
    loops = [l for l in loops if len(l) >= 3]
    depth = [sum(sw.inside(l[0], o) for j, o in enumerate(loops) if j != i) for i, l in enumerate(loops)]
    shapes = []
    for i, l in enumerate(loops):
        if depth[i] % 2:
            continue
        holes = [h for j, h in enumerate(loops) if depth[j] == depth[i] + 1 and sw.inside(h[0], l)]
        cm = lambda pts: [to_cm(c, r) for c, r in pts]
        shapes.append({"outer": cm(l), "holes": [cm(h) for h in holes]})
    return shapes


PALETTE = {
    "soft": (240, 214, 196), "muscle": (176, 98, 90), "gut": (214, 160, 150), "kidney": (150, 70, 70), "spleen": (120, 50, 70), "liver": (140, 70, 55),
    "stomach": (215, 140, 130), "esophagus": (200, 110, 95), "intercostal": (190, 75, 70), "diaphragm": (185, 60, 55), "pericardium": (230, 220, 200),
    "myocardium": (170, 60, 60), "blood": (110, 20, 30), "lung": (238, 160, 165), "artery": (200, 50, 50), "vein": (70, 80, 150), "bronchus": (210, 225, 228),
    "fissure": (250, 250, 240), "cartilage": (200, 220, 225), "disc": (190, 210, 220), "bone": (238, 226, 202), "marrow": (220, 190, 160), "tendon": (240, 235, 220),
    "air": (30, 25, 40), "lumen": (120, 60, 60), "pleural-space": (120, 170, 210), "skin": (230, 180, 160), "outside": (255, 255, 255),
}


def preview(label, path):
    rgb = np.zeros(label.shape + (3,), np.uint8)
    for i, n in enumerate(NAMES):
        rgb[label == i] = PALETTE[n]
    Image.fromarray(rgb).save(path)


if __name__ == "__main__":
    main()
