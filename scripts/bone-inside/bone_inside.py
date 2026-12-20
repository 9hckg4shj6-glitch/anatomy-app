# 長骨の中（骨学の学習「骨の形と内部構造」）: 左右の大腿骨（BodyParts3D）の形の中に、緻密質・海綿質・骨髄腔・骨端線の部品を作る。
# 元の形は scripts/bone-inside/export.mjs が data-raw/bone-inside/input.json に書く（m）。
# 使い方: python3 scripts/bone-inside/bone_inside.py [--check] [--right]（--right は右だけ。形を試すとき）（--check は前頭断・横断の確かめの画像を data-raw/bone-inside/ に書く）
# 出力: data-raw/bone-inside/parts.json（scripts/made/index.mjs が BodyParts3D の部品として読む。BodyParts3D の形だけから作るので CC BY 4.0 のまま）
#
# 形の決め方（模式。厚さ・高さは成人の大腿骨のおよその値。出典と要監修は docs/骨学の学習-整合.md の9回目）:
# - 緻密質: 骨の面から内へ T(y) の層（部品は INSET より内の詰まった形。中の部品がその内に入る）。骨幹の中ほどは太さ（断面の半径 R）の CORTEX_SHAFT 倍（最大 CORTEX_MAX mm）、
#   骨端は CORTEX_END mm。小転子の下と、内転筋結節の上の骨幹端で、なめらかに移る（BLEND mm）。
#   外の面は大腿骨の面から INSET mm 内へ下げる（表示で大腿骨の面と重ならないように）
# - 骨髄腔: 骨幹の緻密質の内。上の端は小転子の高さ（CAVITY_TOP mm 下）、下の端は内転筋結節の CAVITY_BOTTOM mm 上で、
#   端に向かって海綿質の裏打ちが厚くなり、円錐の形に閉じる（CONE mm）
# - 海綿質: 緻密質の内で、骨髄腔と骨端線を除いた所（上の端＝骨頭・頚・転子と、下の端＝顆）
# - 骨端線: 成長が止まったあとの骨端軟骨の跡（厚さ LINE mm の板）。骨頭は骨頭と頚の境（ピン head-of-femur の区域の切る面）、
#   下は内転筋結節の高さの水平の面
# - 骨膜: 大腿骨の面の外の薄い膜（PERIOSTEUM）。関節面（骨頭の切る面より骨頭の側と、内転筋結節の少し下より下の、下・後ろ・前を向く面）は除く
# 中の部品どうしと緻密質の内の面は GAP mm あけて、切り口で面が重ならないようにする。
import json
import os
import sys

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "perineum"))
import perineum as pr  # noqa: E402
from perineum import edt, field, keep_big, mesh_field  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "bone-inside")
CHECK = "--check" in sys.argv
SIDES = {-1: "right", 1: "left"}  # 本人の右が -x

H = 0.5  # ボクセル（mm）
CORTEX_SHAFT = 0.36  # 骨幹の中ほどの緻密質の厚さ（断面の半径に対する割合）
CORTEX_MAX = 6.0  # その上限（mm）
CORTEX_END = 1.2  # 骨端の緻密質の厚さ（mm）
BLEND = 60.0  # 骨端から骨幹へ厚さが移る長さ（mm）
INSET = 0.5  # 緻密質の外の面を大腿骨の面から下げる（mm）
CAVITY_TOP = 0.0  # 骨髄腔の上の端: 小転子の中心から下へ（mm。ここから CONE の長さで円錐に閉じる）
CAVITY_BOTTOM = 30.0  # 骨髄腔の下の端: 内転筋結節から上へ（mm）
CONE = 45.0  # 骨髄腔が円錐に閉じる長さ（mm）
LINE = 1.2  # 骨端線の厚さ（mm）
PERIOSTEUM = (0.1, 0.9)  # 骨膜: 大腿骨の面の外のこの間（mm）
ARTICULAR_SIDE = 0.65  # 下の端で、横を向く面（|法線の x| がこれより大きい＝上顆の面）には骨膜を残す
GAP = 0.25  # 中の部品のあいだ（mm）
GAP_CAVITY = 0.6  # 骨髄腔は海綿質との境（骨幹端の円錐）で面が重ならないよう、もう少し内へ（mm）


def log(*a):
    print(*a, flush=True)


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def mirror(p, side):
    """ピン（本人の右）を side の側へ"""
    p = np.array(p, float)
    if side == 1:
        p[..., 0] *= -1
    return p


def build(data, side):
    sname = SIDES[side]
    meshes = [m for m in data["femur"] if sname in m["name"].lower()]
    P = np.concatenate([np.array(m["positions"], float).reshape(-1, 3) * 1000 for m in meshes])
    pr.H = H
    pr.kidney.H = H
    g = pr.Grid(P.min(0) - 3, P.max(0) + 3)
    B = g.solid(meshes)
    B = ndi.binary_fill_holes(B)
    log(f"== {sname} femur: 格子 {g.shape}・{B.sum() * H ** 3 / 1000:.0f} cm³")
    depth = edt(B)
    ys = g.axis(1)
    pins = {k: np.array(v, float) * 1000 for k, v in data["pins"].items()}
    y_lt = mirror(pins["lesser-trochanter"], side)[:, 1].mean()
    y_at = mirror(pins["adductor-tubercle"], side)[:, 1].mean()
    # 断面の半径（y ごと）
    area = B.sum(axis=(0, 2)) * H * H
    R = np.sqrt(area / np.pi)
    R_s = ndi.uniform_filter1d(R, int(20 / H))
    # 緻密質の厚さ T(y)
    top, bottom = y_lt - CAVITY_TOP, y_at + CAVITY_BOTTOM
    w_shaft = smoothstep((top - ys) / BLEND + 0.5) * smoothstep((ys - bottom) / BLEND + 0.5)
    T = CORTEX_END + (np.minimum(CORTEX_SHAFT * R_s, CORTEX_MAX) - CORTEX_END) * w_shaft
    # 骨髄腔: 緻密質の内で、端へ向かって海綿質の裏打ちが厚くなる
    near_end = np.minimum(top - ys, ys - bottom)  # 骨髄腔の端までの距離（中が正）
    lining = np.where(near_end > 0, 0.0 + 30.0 * (1 - smoothstep(near_end / CONE)), 1e9)
    Ty, Ly = T[None, :, None], lining[None, :, None]
    interior = depth > Ty
    cavity = depth > Ty + Ly
    cavity = pr.largest(cavity)
    # 骨端線
    # 座標の配列は軸ごとに持つ（3次元の配列を3つ作るとメモリが足りなくなる）
    X = g.axis(0)[:, None, None].astype(np.float32)
    Y = ys[None, :, None].astype(np.float32)
    Z = g.axis(2)[None, None, :].astype(np.float32)
    n = np.array(data["head_cut"][:3], float)
    w = data["head_cut"][3] * 1000.0
    if side == 1:
        n = n * np.array([-1, 1, 1])
    s_head = n[0] * X + n[1] * Y + n[2] * Z + w
    line = interior & (np.abs(s_head) < LINE / 2)
    line |= interior & (np.abs(Y - y_at) < LINE / 2)
    del X, Z
    # 骨膜（骨の外の薄い層。関節面を除く）
    dout = edt(~B)
    peri = (dout > PERIOSTEUM[0]) & (dout <= PERIOSTEUM[1])
    del dout
    peri &= s_head < 0
    lowj = int(np.searchsorted(ys, y_at - 6))
    if lowj > 0:
        sub = ndi.gaussian_filter(pr.signed(B[:, :lowj + 4, :]).astype(np.float32), 1.5)[:, :lowj, :]
        gx = np.gradient(sub, axis=0)
        mag = np.sqrt(gx ** 2 + np.gradient(sub, axis=1) ** 2 + np.gradient(sub, axis=2) ** 2) + 1e-6
        side_face = np.abs(gx / mag) > ARTICULAR_SIDE
        peri[:, :lowj, :] &= side_face
        del sub, gx, mag
    spongy = interior & ~cavity & ~line
    # 緻密質は中の詰まった形にする（殻にすると、内の面が海綿質・骨髄腔の面とすぐ近くで重なり、切り口で入れかわって見える。
    # 詰まった形なら、切り口の奥に見える緻密質の裏の面は骨の反対側の面になり、中の部品の裏の面よりずっと遠い）
    cortex = B & (depth > INSET)
    log(f"  骨膜 {peri.sum() * H ** 3 / 1000:.1f} cm³")
    log(f"  緻密質（中まで） {cortex.sum() * H ** 3 / 1000:.1f} cm³・海綿質 {spongy.sum() * H ** 3 / 1000:.1f} cm³・骨髄腔 {cavity.sum() * H ** 3 / 1000:.1f} cm³・骨端線 {line.sum() * H ** 3 / 1000:.2f} cm³")
    log(f"  骨髄腔 y {bottom:.0f}〜{top:.0f} mm・骨幹の中ほどの緻密質 {T[np.argmin(np.abs(ys - (top + bottom) / 2))]:.1f} mm・半径 {R_s[np.argmin(np.abs(ys - (top + bottom) / 2))]:.1f} mm")
    plane = fit_plane(g, B, bottom, top)
    log(f"  切る面（前頭断にそう面）: z = {plane[0]:.4f} x + {plane[1]:.4f} y + {plane[2]:.1f}（mm）")
    if CHECK:
        check(g, B, cortex, spongy, cavity, line, peri, sname, P, plane)
    parts = {}
    parts[f"compact bone of {sname} femur"] = keep_big(*mesh_field(field(cortex, 0.6), g, iterations=4), 200)
    # 中の部品は GAP だけ内へ（緻密質の内の面と切り口で重ならないように）
    parts[f"spongy bone of {sname} femur"] = keep_big(*mesh_field(field(spongy, 0.6) - GAP, g, iterations=4), 200)
    parts[f"medullary cavity of {sname} femur"] = keep_big(*mesh_field(field(cavity, 0.8) - GAP_CAVITY, g, iterations=6), 200)
    parts[f"periosteum of {sname} femur"] = keep_big(*mesh_field(field(peri, 0.5), g, iterations=3), 200)
    parts[f"epiphyseal line of {sname} femur"] = keep_big(*mesh_field(field(line, 0.5) - 0.05, g, iterations=2), 100)
    for k, (V, F) in parts.items():
        log(f"  {k}: {len(V)} 点 {len(F)} 三角形")
    return parts, plane


def fit_plane(g, B, lo, hi):
    """骨幹の軸（骨髄腔のある高さの、y ごとの断面の重心の主軸）を含み、前頭面にいちばん近い面。
    返り値 (a, b, c): z = a x + b y + c（mm）。大腿骨は前へ弯曲するので、骨幹に合わせる（両端は太いので少しずれても切り口に中が出る）"""
    xs, ys, zs = g.axis(0), g.axis(1), g.axis(2)
    pts = []
    for j in range(0, B.shape[1], max(1, int(5 / H))):
        if not lo <= ys[j] <= hi:
            continue
        sl = B[:, j, :]
        if sl.sum() < 20:
            continue
        ii, kk = np.nonzero(sl)
        pts.append([xs[ii].mean(), ys[j], zs[kk].mean()])
    pts = np.array(pts)
    p0 = pts.mean(0)
    d = np.linalg.svd(pts - p0)[2][0]
    n = np.array([0.0, 0.0, 1.0]) - d[2] * d
    n /= np.linalg.norm(n)
    # n·(p - p0) = 0 → z = (n·p0 - nx x - ny y) / nz
    return float(-n[0] / n[2]), float(-n[1] / n[2]), float(n @ p0 / n[2])


def check(g, B, cortex, spongy, cavity, line, peri, tag, P, plane):
    # 中心線にそう面の切り口（前から見る。本人の右が画面の左）
    a, b, c = plane
    xs, ys = g.axis(0), g.axis(1)
    Xg, Yg = np.meshgrid(xs, ys, indexing="ij")
    k = np.clip(((a * Xg + b * Yg + c) - g.lo[2]) / H, 0, g.shape[2] - 1).astype(int)
    ii, jj = np.meshgrid(np.arange(len(xs)), np.arange(len(ys)), indexing="ij")
    img = np.full((len(ys), len(xs), 3), 250, np.uint8)
    for m, col in [(peri, (220, 120, 120)), (B, (215, 205, 175)), (cortex, (240, 236, 222)), (spongy, (200, 120, 100)), (cavity, (235, 200, 90)), (line, (255, 255, 255))]:
        img[m[ii, jj, k].T] = col
    save(img[::-1], f"check-{tag}-plane.png")
    layers = [(peri, (220, 120, 120)), (B, (215, 205, 175)), (cortex, (240, 236, 222)), (spongy, (200, 120, 100)), (cavity, (235, 200, 90)), (line, (255, 255, 255))]
    zc = P[:, 2].mean()
    cuts = [(2, zc), (2, zc - 6), (1, 600.0), (1, 480.0), (1, 760.0)]
    for axis, mm in cuts:
        k = int((mm - g.lo[axis]) / H)
        img = np.full((g.shape[1] if axis != 1 else g.shape[2], g.shape[0], 3), 250, np.uint8)
        for m, col in layers:
            sl = np.take(m, k, axis=axis)  # axis=2 → (x, y)・axis=1 → (x, z)
            img[sl.T] = col
        img = img[::-1] if axis == 2 else img[::-1]
        save(img, f"check-{tag}-{'xyz'[axis]}{mm:.0f}.png")


def save(img, name, scale=2):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


# 形の減らし方（m）。骨の中の部品は切ったときにしか見えないので粗めにする（骨格系の GLB を大きくしすぎない）
ERROR = {"periosteum": 0.0003, "compact bone": 0.0003, "spongy bone": 0.0004, "medullary cavity": 0.0003, "epiphyseal line": 0.00015}


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    pins = json.load(open(os.path.join(ROOT, "content", "pins.json")))
    data["head_cut"] = pins["head-of-femur"]["region"]["cut"][0]
    entries = []
    planes = {}
    for side in [-1] if "--right" in sys.argv else SIDES:
        parts, plane = build(data, side)
        planes[SIDES[side]] = plane
        for name, (V, F) in parts.items():
            kind = name.split(" of ")[0]
            entries.append({"id": "BI_" + name.replace(" ", "_"), "name": name, "error": ERROR[kind],
                            "positions": [round(float(v), 7) for v in (V / 1000.0).ravel()], "indices": F.ravel().tolist()})
    json.dump({"parts": entries}, open(os.path.join(DIR, "parts.json"), "w"))
    json.dump(planes, open(os.path.join(DIR, "planes.json"), "w"), indent=1)
    log("書いた", os.path.join(DIR, "parts.json"), len(entries), "部品")


if __name__ == "__main__":
    main()
