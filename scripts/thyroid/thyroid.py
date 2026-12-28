# 甲状腺（左右の葉・峡部・錐体葉）の形を、実測の CT から作る。Z-Anatomy の甲状腺は点が 300 ほどの角ばった模式の形だったので置きかえる。
# 元の形: TotalSegmentator dataset v3.0.0（Wasserthal ほか。CC BY 4.0。https://zenodo.org/records/22688904）の s1883（45歳・男性）の
#   thyroid_gland・trachea・common_carotid_artery_left/right（data-raw/thyroid/ct/。1.5mm の格子。人の体に当てはめた印〈マスク〉だけで、CT の画像は使わない）。
# 周りの形: scripts/thyroid/export.mjs が data-raw/thyroid/input.json に書く（アプリの気管・喉頭・頚動脈・内頚静脈・舌骨下筋・食道・上皮小体）。
# 使い方: node scripts/thyroid/export.mjs && python3 scripts/thyroid/thyroid.py
# 出力: data-raw/thyroid/parts.json・parts.bin（ZT_thyroid_gland。m）。scripts/thyroid/index.mjs が Z-Anatomy の部品として読む（Z-Anatomy の頚動脈に合わせて削るので CC BY-SA 4.0）。
#
# 考え方（mm。x が本人の左・y が上・z が前）:
# 1. CT の甲状腺を、CT の気管の中心線から見た位置で表し、アプリの気管の中心線のまわりに置きなおす（CT の気管は細長く、アプリの気管は横に広いので、
#    気管の幅と奥行きの違いの分だけずらす）。峡部は第2〜第4気管軟骨の前（ISTHMUS_Y）に来るようにする。
# 2. 気管・喉頭・総頚動脈・内頚静脈・舌骨下筋・反回神経と重なる所（と、頚動脈の向こうがわ）を除く。CT の甲状腺も隣の形に押されてできた形なので、
#    葉の後ろ外側には総頚動脈の溝が残る。総頚動脈はもとの位置では葉の入る所が無かったので、先に scripts/fit/rules.mjs の neck-carotid で外側・後ろへ寄せた。
# 3. 錐体葉: CT のこの人には無い（半分ほどの人にだけある）。説明とピンがあるので、峡部の上の縁から、正中のやや左を輪状軟骨・甲状軟骨の前へ上る
#    細い葉を足す（模式）。
# 4. ボクセル（H）で1つの形にまとめ、まわりの形から GAP だけ離し、なめらかにする。
import gzip
import json
import os
import struct
import sys

sys.path.append(os.path.expanduser("~/Library/Python/3.9/lib/python/site-packages"))
import numpy as np  # noqa: E402
from scipy import ndimage as ndi  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "..", "ear"), os.path.join(HERE, "..", "nasal")]
from ear import voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

DIR = os.path.join(HERE, "..", "..", "data-raw", "thyroid")
CASE = "s1883"
H = 0.5
LO, HI = np.array([-36.0, 1350.0, 84.0]), np.array([36.0, 1426.0, 140.0])
SHAPE = tuple(((HI - LO) / H).astype(int))
ISTHMUS_Y = 1377.0  # 峡部の真ん中の高さ（輪状軟骨の下の縁 1387 の 10mm 下）
WIDE = 0.80  # 気管の側面からの張り出しを縮める割合（アプリの頚動脈は CT の人より気管に近い）
DEEP = 0.95  # 前後の縮め方
GAP = 0.35  # まわりの形とのすき間
ROUND = 1.8  # これより薄い（半径 mm）はみ出しは落とす
PYRAMID_X, PYRAMID_TOP = 2.6, 1401.0  # 錐体葉の、正中からの寄り（本人の左）と上の端


def log(*a):
    print(*a, flush=True)


def nifti(name):
    """CT のマスク → (真偽の格子, 格子の番号から mm への行列)"""
    b = gzip.open(os.path.join(DIR, "ct", f"{CASE}__segmentations__{name}.nii.gz")).read()
    dim = struct.unpack("<8h", b[40:56])
    kind = struct.unpack("<h", b[70:72])[0]
    off = int(struct.unpack("<f", b[108:112])[0])
    dtype = {2: np.uint8, 4: np.int16, 512: np.uint16}[kind]
    a = np.frombuffer(b, dtype, count=int(np.prod(dim[1:4])), offset=off).reshape(dim[1:4], order="F")
    return a > 0, np.array(struct.unpack("<12f", b[280:328])).reshape(3, 4)


def to_app(p):
    """NIfTI（右が +x・前が +y・上が +z）→ アプリの向き（左が +x・上が +y・前が +z）"""
    return np.stack([-p[:, 0], p[:, 2], p[:, 1]], 1)


def orient(V, F):
    a, b, c = (V[F[:, k]] - V.mean(0) for k in range(3))
    return F if np.einsum("ij,ij->", a, np.cross(b, c)) > 0 else F[:, ::-1]


def ct_surface():
    m, aff = nifti("thyroid_gland")
    i = np.argwhere(m)
    lo = i.min(0) - 4
    sub = m[tuple(slice(a, b) for a, b in zip(lo, i.max(0) + 5))].astype(np.float32)
    lab, _ = ndi.label(sub > 0, np.ones((3, 3, 3)))
    sub *= lab == np.bincount(lab.ravel())[1:].argmax() + 1
    k = 3
    f = ndi.zoom(ndi.gaussian_filter(sub, 0.55), k, order=3, grid_mode=True, mode="nearest")
    V, F = surface_nets(f, 0.42)
    V = taubin(V, F, iterations=20)
    V = to_app(((V + 0.5) / k - 0.5 + lo) @ aff[:, :3].T + aff[:, 3])
    return V, orient(V, F)


def section(points, ys, half=1.2):
    """高さごとの (中心 x, 前の端 z, 幅の半分, 奥行き)"""
    out = []
    for y in ys:
        s = points[abs(points[:, 1] - y) < half]
        out.append([(s[:, 0].min() + s[:, 0].max()) / 2, s[:, 2].max(), (s[:, 0].max() - s[:, 0].min()) / 2, s[:, 2].max() - s[:, 2].min()] if len(s) else [np.nan] * 4)
    return np.array(out)


def load(data, *ids):
    return [(np.array(m["positions"], float).reshape(-1, 3) * 1000, np.array(m["indices"], np.int64).reshape(-1, 3), m["id"])
            for g in data.values() for m in g if not ids or m["id"] in ids]


def trachea_frame():
    m, aff = nifti("trachea")
    p = to_app(np.argwhere(m) @ aff[:, :3].T + aff[:, 3])
    return p


def solid(meshes):
    m = np.zeros(SHAPE, bool)
    for V, F, _ in meshes:
        m |= voxelize(V, F, LO, SHAPE, H)
    return m


def place(V, data):
    """CT の甲状腺を、アプリの気管のまわりに置きなおす"""
    t = trachea_frame()
    ys = np.arange(1446, 1462, 1.5)
    s = section(t, ys)
    ok = np.isfinite(s[:, 0])
    cx = np.polyfit(ys[ok], s[ok, 0], 1)
    fz = np.polyfit(ys[ok], s[ok, 1], 1)
    hw = float(np.median(s[ok, 2]))
    app = load(data, "FJ2541")[0][0]
    ya = np.arange(1360, 1390, 4.0)
    a = section(app, ya, 2)
    ax = np.polyfit(ya, a[:, 0], 1)
    az = np.polyfit(ya, a[:, 1], 1)
    ahw = float(np.median(a[:, 2]))
    y0 = 1456.3  # CT の峡部の真ん中
    y = ISTHMUS_Y + (V[:, 1] - y0)
    dx = V[:, 0] - np.polyval(cx, V[:, 1])
    r = np.abs(dx)
    r2 = np.where(r < hw, r * ahw / hw, ahw + (r - hw) * WIDE)
    z = np.polyval(az, y) + DEEP * (V[:, 2] - np.polyval(fz, V[:, 1]))
    return np.stack([np.polyval(ax, y) + np.sign(dx) * r2, y, z], 1)


def signed(mask):
    """mask の中で正・外で負の距離（mm）"""
    return (ndi.distance_transform_edt(mask) - ndi.distance_transform_edt(~mask)).astype(np.float32) * H


def smax(a, b, k):
    """なめらかな和（つなぎ目を k mm 丸める）"""
    h = np.clip(0.5 + 0.5 * (a - b) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def shadow(mask, cx, cz):
    """高さごとに、気管の中心から見て mask（頚動脈・内頚静脈）の向こうがわ"""
    out = np.zeros(SHAPE, bool)
    X, Z = np.meshgrid(LO[0] + (np.arange(SHAPE[0]) + 0.5) * H, LO[2] + (np.arange(SHAPE[2]) + 0.5) * H, indexing="ij")
    for j in range(SHAPE[1]):
        s = mask[:, j]
        if not s.any():
            continue
        dx, dz = X - cx, Z - cz[j]
        ang = ((np.arctan2(dz, dx) + np.pi) / (2 * np.pi) * 720).astype(int) % 720
        r = np.hypot(dx, dz)
        near = np.full(720, np.inf)
        np.minimum.at(near, ang[s], r[s])
        # 1度ほどのとびを埋める
        near = np.minimum.reduce([np.roll(near, k) for k in range(-3, 4)])
        out[:, j] = r >= near[ang]
    return out


def tube_field(points, radii):
    """中心線（mm）と半径の管の、中で正の距離"""
    P = np.asarray(points, float)
    R = np.asarray(radii, float)
    G = np.stack(np.meshgrid(*[LO[k] + (np.arange(SHAPE[k]) + 0.5) * H for k in range(3)], indexing="ij"), -1)
    best = np.full(SHAPE, -99.0, np.float32)
    for a, b, ra, rb in zip(P[:-1], P[1:], R[:-1], R[1:]):
        d = b - a
        t = np.clip(((G - a) @ d) / (d @ d), 0, 1)
        best = np.maximum(best, (ra + (rb - ra) * t) - np.linalg.norm(G - (a + t[..., None] * d), axis=-1))
    return best


def build(data):
    V, F = ct_surface()
    P = place(V, data)
    lobe = signed(solid([(P, F, "ct")]))
    M = {g: solid(load({g: data[g]})) for g in data}
    trachea = load(data, "FJ2541")[0][0]
    ys = LO[1] + (np.arange(SHAPE[1]) + 0.5) * H
    s = section(trachea, np.arange(1360, 1390, 4.0), 2)
    cz = np.polyval(np.polyfit(np.arange(1360, 1390, 4.0), s[:, 1] - s[:, 3] / 2, 1), ys)
    cx = float(s[:, 0].mean())
    front = np.polyval(np.polyfit(np.arange(1360, 1390, 4.0), s[:, 1], 1), ys)
    X, Y, Z = np.meshgrid(*[LO[k] + (np.arange(SHAPE[k]) + 0.5) * H for k in range(3)], indexing="ij")
    # 気道は中もふさぐ（喉頭・咽頭の膜は管なので、高さごとの切り口の穴を埋める）
    airway = M["airway"].copy()
    for j in range(SHAPE[1]):
        airway[:, j] = ndi.binary_fill_holes(ndi.binary_closing(np.pad(airway[:, j], 8), iterations=6)[8:-8, 8:-8])
    wall = -signed(airway)  # 気道の外で正の距離
    # 葉の内側を気管・喉頭の壁に沿わせる（葉から 3mm 以内のすき間を埋める）
    lobe = smax(lobe, np.minimum(3.0 - wall, lobe + 3.0), 2.0)
    # 峡部: CT では格子（1.5mm）より薄く写って 3.6mm × 4.6mm しかないので、気管の前に沿う高さ 12mm・厚さ 4mm ほどの帯を足す（葉に近いほど高くする）
    side = np.abs(X - cx)
    band = np.minimum.reduce([4.0 - wall, 5.2 + 0.018 * side ** 2 - np.abs(Y - ISTHMUS_Y - 0.006 * side ** 2), Z - cz[None, :, None] - 1.0])
    band = ndi.gaussian_filter(band, 2.4)
    f = smax(lobe, band, 5.0)
    # 錐体葉（模式）: 峡部の上の縁から、正中のやや左を、輪状軟骨・甲状軟骨の前の面に沿って上る先細りの葉
    path = []
    for y in np.arange(ISTHMUS_Y + 1, PYRAMID_TOP + 0.1, 1.5):
        j = int((y - LO[1]) / H)
        t = (y - ISTHMUS_Y) / (PYRAMID_TOP - ISTHMUS_Y)
        x = cx + PYRAMID_X * min(1, 1.6 * t)
        i = int((x - LO[0]) / H)
        col = np.nonzero(airway[max(i - 3, 0):i + 4, max(j - 5, 0):j + 6].any((0, 1)))[0]
        z = LO[2] + (col.max() + 1) * H if len(col) else np.nan
        path.append([x, y, z, 3.0 * (1 - t) + 1.6 * t])
    path = np.array(path)
    z = np.maximum(path[:, 2], np.interp(path[:, 1], [ISTHMUS_Y, PYRAMID_TOP], [path[0, 2], path[-1, 2]]) - 1.5)  # 輪状軟骨と甲状軟骨のくぼみは渡る
    path[:, 2] = ndi.gaussian_filter1d(z, 2.0, mode="nearest") + 0.75 * path[:, 3]
    pyramid = tube_field(path[:, :3], path[:, 3])
    # まわりの形（すき間 GAP）と、頚動脈・内頚静脈の向こうがわを除く
    block = airway | M["vessel"] | M["muscle"] | M["nerve"] | M["gland"]
    free = -signed(block) - GAP
    far = -signed(shadow(ndi.binary_dilation(M["vessel"], iterations=1), cx, cz))
    f = np.minimum(f, np.minimum(free, far))
    # 筋と血管の間にはみ出した薄い所を落として、錐体葉をつなぐ
    m = f > 0
    core = ndi.distance_transform_edt(m) * H > ROUND
    m = ndi.distance_transform_edt(~core) * H <= ROUND
    lab, _ = ndi.label(m)
    m = lab == np.bincount(lab.ravel())[1:].argmax() + 1
    f = smax(signed(m), np.minimum(pyramid, free), 3.0)
    f = np.minimum(ndi.gaussian_filter(f, 1.6), free + 0.15)
    v, faces = surface_nets(f, 0.0)
    v = LO + (taubin(v, faces, iterations=10) + 0.5) * H
    faces = orient(v, np.asarray(faces))
    return v, faces, f > 0


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    V, F, m = build(data)
    lab = np.ones(len(V), bool)
    log(f"甲状腺: {m.sum() * H ** 3 / 1000:.1f}mL・点 {lab.sum()}・三角形 {len(F)}・範囲 {V.min(0).round(1)} 〜 {V.max(0).round(1)}")
    hit = solid([x for g in ("airway", "vessel", "muscle") for x in load({g: data[g]})]) & m
    log(f"まわりの形との重なり {hit.sum() * H ** 3:.0f} mm³")
    pos, idx = (V / 1000).astype("<f4").ravel(), F.astype("<u4").ravel()
    with open(os.path.join(DIR, "parts.bin"), "wb") as fh:
        fh.write(pos.tobytes() + idx.tobytes())
    json.dump({"about": "甲状腺（scripts/thyroid/thyroid.py。TotalSegmentator dataset v3.0.0 の s1883 の形を合わせたもの）",
               "parts": [{"id": "ZT_thyroid_gland", "name": "thyroid gland", "error": 0.06, "positions": [0, len(pos)], "indices": [pos.nbytes, len(idx)]}]},
              open(os.path.join(DIR, "parts.json"), "w"))


if __name__ == "__main__":
    main()
