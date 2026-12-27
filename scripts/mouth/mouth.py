# 口の軟らかい部分（歯肉・硬口蓋の粘膜・軟口蓋・口蓋垂・口蓋弓・口蓋扁桃・口唇・舌）を、骨と歯の形に合わせて作り直す（docs/口の模型.md）。
# 元の形は scripts/mouth/export.mjs が data-raw/mouth/input.json に書く（m）。骨と歯は動かさない。
# 使い方: python3 scripts/mouth/mouth.py [--only gum,palate,lip,tongue]（numpy と scipy だけ。ボクセルは voxels.npz に覚える）
# 出力: data-raw/mouth/parts.json（部品ごとの形、m）。scripts/made/index.mjs が BodyParts3D の部品として読む。
#
# 考え方: 形を「中で負・外で正の距離」の場で表し、なめらかな和（smin）・共通部分（smax）でつなぐ。隣り合う部品は1つの場から切り分けるので、
# 歯肉と口蓋、口蓋と口蓋弓の間にすき間や段ができない。寸法は成人の標準的な値（各関数の表）を使う。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(__file__))
from grid import Grid, largest, load, smax, smin, step  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "mouth")
H = float(os.environ.get("MOUTH_H", 0.3))  # ボクセルの大きさ（mm。試すときは MOUTH_H=0.45）
LO, HI = (-44.0, 1424.0, 92.0), (42.0, 1494.0, 197.0)
MID = -1.0  # 正中（mm。この模型の口蓋と舌の真ん中）
ONLY = set(sys.argv[sys.argv.index("--only") + 1].split(",")) if "--only" in sys.argv else {"gum", "palate", "lip", "tongue"}
F32 = np.float32
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:5.1f}]", *a, flush=True)


# ---------------------------------------------------------------- 元の形のボクセル

def voxels(data, g):
    cache = os.path.join(DIR, f"voxels-{H}.npz")
    key = np.array([H, *g.lo, *g.shape, os.path.getmtime(os.path.join(DIR, "input.json"))], float)
    if os.path.exists(cache):
        z = np.load(cache)
        if np.array_equal(z["key"], key):
            return {k: z[k] for k in z.files if k != "key"}
    V = {}
    lab = np.zeros(g.shape, np.uint8)
    for i, m in enumerate(data["teeth"]):
        lab[g.solid(*load(m))] = i + 1
    V["teeth"] = lab
    for k in ("mandible", "maxilla", "tongue", "lip"):
        V[k] = np.any([g.solid(*load(m), fill=k != "mandible") for m in data[k]], axis=0)
    for k in ("orbicularis", "constrictor", "gingivaLower"):
        V[k] = np.any([g.solid(*load(m)) for m in data[k]], axis=0)
    for k in ("oro", "oral"):
        V[k] = np.any([g.shell(*load(m)) for m in data[k]], axis=0)
    P, F = load(data["skin"][0])
    V["skin"] = g.shell(P, F)
    np.savez_compressed(cache, key=key, **V)
    log("ボクセルを作った", g.shape)
    return V


# ---------------------------------------------------------------- 歯の座標（歯ごとの軸・歯頚の高さ・歯列の向き）

# 歯冠の長さ ÷ 歯の全長（永久歯の平均。中切歯・側切歯・犬歯・第1小臼歯・第2小臼歯・第1〜第3大臼歯）
CROWN = {"upper": (0.45, 0.41, 0.37, 0.40, 0.40, 0.385, 0.39, 0.38), "lower": (0.42, 0.405, 0.41, 0.38, 0.365, 0.35, 0.35, 0.39)}
ORDER = ("central", "lateral", "canine", "first premolar", "second premolar", "first molar", "second molar", "third molar")


def tooth_info(data):
    out = []
    for m in data["teeth"]:
        n = m["name"].lower().replace("secondary ", "")
        jaw = "upper" if "upper" in n else "lower"
        kind = next(i for i, k in enumerate(ORDER) if k.replace(" ", "") in n.replace(" ", ""))
        P, F = load(m)
        T = P[F]
        area = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1)
        C = T.mean(1)
        c = (C * area[:, None]).sum(0) / area.sum()
        w, U = np.linalg.eigh(np.cov((C - c).T, aweights=area))
        up = np.array([0, 1.0 if jaw == "lower" else -1.0, 0])  # 咬む面の向き
        # 大臼歯は横に太いので、いちばん上下に近い主軸を使う
        a = U[:, np.argmax(np.abs(U.T @ up) * (1 if kind < 5 else 1))]
        a = a * np.sign(a @ up)
        t = (P - c) @ a
        out.append(dict(jaw=jaw, kind=kind, side=1 if n.startswith("left") else -1, axis=a, tip=c + a * t.max(), c=c, length=t.max() - t.min(),
                        crown=CROWN[jaw][kind] * (t.max() - t.min()), pos=(8 - kind) * (-1 if n.startswith("right") else 1)))
    # 歯列の向き（隣の歯の方向。水平）
    for jaw in ("upper", "lower"):
        row = sorted((t for t in out if t["jaw"] == jaw), key=lambda t: (t["side"], t["kind"] if t["side"] > 0 else -t["kind"]))
        neck = np.array([t["tip"] - t["axis"] * t["crown"] for t in row])
        for i, t in enumerate(row):
            d = neck[min(i + 1, len(row) - 1)] - neck[max(i - 1, 0)]
            d[1] = 0
            t["along"] = d / np.linalg.norm(d)
            t["neck"] = neck[i]
            t["row"] = i
    return out


def arch_curve(teeth, jaw):
    """歯列の線（x, z）: 歯頚の中心を通るなめらかな線（右の後ろ → 前 → 左の後ろ）"""
    from scipy.interpolate import CubicSpline

    row = sorted((t for t in teeth if t["jaw"] == jaw), key=lambda t: t["row"])
    P = np.array([t["neck"][[0, 2]] for t in row])
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    return CubicSpline(d, P)(np.linspace(0, d[-1], 400))


def in_polygon(poly, X, Z):
    inside = np.zeros(X.shape, bool)
    for (x0, y0), (x1, y1) in zip(poly, np.roll(poly, -1, 0)):
        inside ^= ((y0 > Z) != (y1 > Z)) & (X < x0 + (Z - y0) * (x1 - x0) / (y1 - y0 + 1e-12))
    return inside


# ---------------------------------------------------------------- 歯肉

GUM_T = 1.5  # 付着歯肉・歯槽粘膜の厚さ（mm）
GUM_EDGE = 0.6  # 歯肉の縁の厚さ（mm）
FREE = 1.0  # 歯肉の縁は歯頚より歯冠の側へ（mm。遊離歯肉）
PAPILLA = (3.6, 3.4, 3.2, 2.8, 2.6, 2.4, 2.2, 2.0)  # 歯間乳頭: 歯と歯の間で縁が歯冠の側へのびる高さ（mm）
DEPTH = {"upper": (12.0, 12.0, 12.5, 12.5, 12.0, 11.5, 11.0, 10.0), "lower": (11.0, 11.0, 11.0, 11.0, 10.5, 9.5, 8.0, 7.0)}  # 縁から口腔前庭の奥（円蓋）までの深さ（歯の種類ごと、mm）
DEPTH_IN = {"upper": (30.0,) * 8, "lower": (10.0, 10.0, 10.5, 11.0, 12.0, 12.0, 11.0, 10.0)}  # 舌側（上は口蓋へ続くので切らない）


def height_field(g, teeth, V, jaw):
    """歯肉の縁からの深さ G（縁で 0、歯根の側で正）と、内側（舌側）か、歯までの距離"""
    ids = [i for i, t in enumerate(teeth) if t["jaw"] == jaw]
    T = np.isin(V["teeth"], [i + 1 for i in ids])
    d, near = ndi.distance_transform_edt(~T, return_indices=True)
    d = d.astype(F32) * g.h
    lab = V["teeth"][tuple(near)]
    del near
    X, Y, Z = g.coords()
    G = np.zeros(g.shape, F32)
    inner = np.zeros(g.shape, F32)
    c = np.array([MID, 0, 130.0])
    for i in ids:
        m = lab == i + 1
        q = np.argwhere(m)
        p = g.lo + (q + 0.5) * g.h
        t = teeth[i]
        r = p - t["tip"]
        s = -(r @ t["axis"])
        e = r + s[:, None] * t["axis"]
        n = np.linalg.norm(e, axis=1) + 1e-6
        prox = np.abs(e @ t["along"]) / n
        # いちばん奥の歯の後ろは乳頭を作らない
        if t["kind"] == 7:
            back = np.sign(t["along"] @ np.array([0, 0, -1.0]))
            prox = np.where((e @ t["along"]) * back > 0, prox * 0.35, prox)
        G[m] = s - (t["crown"] - FREE) + PAPILLA[t["kind"]] * step(prox, 0.5, 1.0) - 0.5 * step(1 - prox, 0.6, 1.0)
        out = np.cross(t["along"], [0, 1.0, 0])
        out *= np.sign(out @ (t["neck"] - c))
        inner[m] = -(e @ out)
    # となりの歯との境をならす（歯のまわりだけ細かく、離れた所は強く）
    near_ = ndi.gaussian_filter(G, 0.7 / g.h)
    far = ndi.gaussian_filter(G, 2.2 / g.h)
    w = step(d, 0.8, 4.0).astype(F32)
    G = near_ * (1 - w) + far * w
    inner = ndi.gaussian_filter(inner, 1.0 / g.h)
    return G, inner, d


def gum(g, teeth, V, jaw):
    """歯肉（縁の遊離歯肉〜付着歯肉〜歯槽粘膜）の外の面の場。返り値 (場, 縁からの深さ G, 内側の座標, 歯までの距離, 芯＝骨と歯の場)"""
    X, Y, Z = g.coords()
    bone = V["mandible" if jaw == "lower" else "maxilla"]
    ids = [i + 1 for i, t in enumerate(teeth) if t["jaw"] == jaw]
    T = np.isin(V["teeth"], ids)
    G, inner, dT = height_field(g, teeth, V, jaw)
    core = bone | (T & (G > -0.5))
    # 骨の小さな穴と、歯と骨の間のすき間は埋めてから厚みをつける
    dc = g.edt(~core)
    closed = g.edt(dc <= 1.8) > 1.8
    dc = g.sdf(closed | core)
    dc = g.blur(dc, 0.45)
    # 歯と歯のすき間は、縁より下では歯間乳頭で埋める
    Tc = g.edt(~T) <= 2.2
    Tc = g.edt(Tc) > 2.2
    dT = g.blur(dT, 1.0)
    dt = g.blur(g.sdf(T | (Tc & (G > 0.2))), 0.3)
    # 縁から円蓋までの深さは、高さ（y）の線として歯列にそってなめらかに決める
    up = 1.0 if jaw == "upper" else -1.0
    row = sorted((t for t in teeth if t["jaw"] == jaw), key=lambda t: t["row"])
    curve = arch_curve(teeth, jaw)
    XX, ZZ = np.meshgrid(g.axis(0), g.axis(2), indexing="ij")
    from scipy.spatial import cKDTree

    _, k = cKDTree(curve).query(np.stack([XX.ravel(), ZZ.ravel()], 1))
    at = np.argmin(np.linalg.norm(curve[:, None] - np.array([t["neck"][[0, 2]] for t in row])[None], axis=2), axis=0)
    line = lambda D: ndi.gaussian_filter1d(np.interp(np.arange(len(curve)), at, [t["neck"][1] + up * D[t["kind"]] for t in row]), 18)  # noqa: E731
    fo, fi = (ndi.gaussian_filter(line(D)[k].reshape(XX.shape), 2.0 / g.h) for D in (DEPTH[jaw], DEPTH_IN[jaw]))
    # 唇小帯（正中）のあたりは少し浅い
    fo = fo - up * 1.6 * np.exp(-((XX - MID) / 2.2) ** 2) * (ZZ > 150)
    w_in = step(inner, 0.0, 1.5)
    floor = fo[:, None, :] * (1 - w_in) + fi[:, None, :] * w_in
    thick = GUM_EDGE + (GUM_T - GUM_EDGE) * step(G, 0, 4.0)
    f = smin(dt, dc, 0.8) - thick
    # 縁は歯のきわだけ。歯から離れた所（臼歯の外の骨のたな・下顎枝の前の縁）では、骨が縁より高くてもおおう
    # 骨の縁が歯頚より高い所は、骨から 1.3mm の厚さでおおう
    db = g.blur(g.sdf(bone), 0.8) - 1.3
    f = smax(f, smin(-(G + 3.5 * np.clip(dT - 1.8, 0, 12)), db, 0.8), 0.7)
    f = smax(f, up * (Y - floor), 0.6)
    # 歯列の後ろ（下は臼後隆起、上は上顎結節）と横への広がり
    back = min(t["neck"][2] for t in row) - 8.0
    reach = np.where(ZZ < back + 14, 6.5, 8.5) if jaw == "lower" else np.full(ZZ.shape, 7.0)
    reach = ndi.gaussian_filter(reach, 2.5 / g.h)[:, None, :] * (1 - w_in) + 14.0 * w_in
    f = smax(f, dT - reach, 1.5)
    f = smax(f, back - Z, 1.5)
    if jaw == "lower":
        # 第3大臼歯のまわり（下顎枝の前の縁・臼後隆起）は、BodyParts3D の歯肉がおおう範囲にそろえる
        old = g.blur(g.sdf(V["gingivaLower"]), 1.5) - 1.0
        k = 1 - step(Z, 133.0, 143.0)
        f = smax(f, old * k - 6.0 * (1 - k), 1.2)
    return f.astype(F32), G, inner, dT, T, closed | core | T


def hollow(g, f, solid, eat=0.35):
    """歯と骨の中を抜く（面が重ならないよう eat だけ食いこませる）"""
    return np.maximum(f, -(g.blur(g.sdf(solid), 0.2) + eat))


# ---------------------------------------------------------------- 口蓋

# 軟口蓋の正中の芯の線（z, y）。骨口蓋の後ろの縁（後鼻棘）から後ろ下へ垂れる（鼻で息をしているときの形）
VELUM = np.array([(134.0, 1477.2), (128.0, 1477.0), (122.0, 1476.2), (116.5, 1474.2), (112.5, 1471.0), (110.0, 1467.0), (108.8, 1463.0), (108.0, 1458.0), (107.6, 1450.0)])
VELUM_T = ((0, 3.6), (6, 4.6), (12, 6.4), (18, 7.0), (24, 6.0), (30, 4.4), (50, 3.0))  # 後鼻棘の 6mm 前からの長さ → 厚さ（mm）
VELUM_END = ((0, 30.5), (3, 30.0), (6, 28.5), (9, 27.5), (14, 28.0), (30, 29.0))  # 正中からの幅 → 自由縁までの長さ（mm）
UVULA = ((108.9, 1465.0, 3.1), (108.4, 1460.0, 2.9), (108.1, 1456.6, 2.4))  # 口蓋垂の芯（z, y）と半径（mm）
VAULT = 0.0125  # 軟口蓋の横断面の丸み（正中からの幅の2乗 × これだけ両わきが下がる）
ARCHES = {
    # 高さ y → 自由縁の、正中からの幅（mm）・前後の位置 z・ひだの厚さ
    "palatoglossal": ((1476, 6.0, 114.5, 3.0), (1472, 11.5, 116.0, 3.2), (1468, 15.3, 117.8, 3.2), (1463, 17.4, 119.6, 3.0), (1457, 18.0, 121.4, 3.0), (1451, 17.2, 122.6, 2.6), (1446, 16.4, 123.4, 2.0)),
    "palatopharyngeal": ((1473, 3.0, 110.6, 3.2), (1468.5, 7.0, 109.2, 3.4), (1464, 10.4, 107.8, 3.4), (1458, 12.4, 106.4, 3.2), (1450, 13.2, 105.2, 2.8), (1443, 13.4, 104.4, 2.2), (1438, 13.8, 104.0, 1.4)),
}
ARCH_WALL = 1.6  # 弓のひだは咽頭の壁からこれだけ外まで（mm）


def palate_plan(g, teeth, T):
    """硬口蓋の範囲（上から見た x, z の面）: 歯肉との境までの距離（内で正）と、歯列の内側か"""
    curve = arch_curve(teeth, "upper")
    a, b = curve[0], curve[-1]
    poly = np.vstack([curve, [b[0], 90.0], [a[0], 90.0]])
    X, Z = np.meshgrid(g.axis(0), g.axis(2), indexing="ij")
    inside = in_polygon(poly, X, Z)
    # 歯頚のあたりの歯を真下から見た形
    Y = g.axis(1)
    neck = np.mean([t["neck"][1] for t in teeth if t["jaw"] == "upper"])
    foot = T[:, (Y > neck - 3) & (Y < neck + 3), :].any(1)
    d = ndi.distance_transform_edt(~foot) * g.h
    d = np.where(inside, d, -d)
    # 最後の臼歯より後ろは、歯列の端を後ろへのばした線からの距離
    zb = min(t["neck"][2] for t in teeth if t["jaw"] == "upper")
    half = min(abs(a[0] - MID), abs(b[0] - MID)) - 5.0
    tail = half - np.abs(X - MID)
    w = step(Z, zb - 4, zb + 4)
    d = d * w + np.minimum(tail, 30) * (1 - w)
    return ndi.gaussian_filter(d, 1.8 / g.h).astype(F32), inside


def rugae(X, Z, z0):
    """横口蓋ヒダ・切歯乳頭・口蓋縫線の高さ（mm）。z0: 中切歯の後ろの面の z"""
    dx = np.abs(X - MID)
    h = np.zeros(X.shape, F32)
    # 切歯乳頭（中切歯のすぐ後ろの、前後に長い小さなふくらみ）
    h += 1.7 * np.exp(-((dx / 1.9) ** 2 + ((Z - (z0 - 5.0)) / 3.2) ** 2) ** 1.5)
    # 横口蓋ヒダ: 左右に4本ずつ。正中から外へ、少し後ろへ曲がり、左右で少しずらす
    side = np.sign(X - MID)
    for k, (z, length, bend) in enumerate(((9.5, 9.0, 1.6), (13.0, 11.5, 2.6), (16.8, 11.0, 3.2), (20.2, 8.0, 2.4))):
        zc = z0 - z - 0.35 * side * (1 if k % 2 else -1) - bend * (dx / 12.0) ** 1.5 + 0.45 * np.sin(dx * 0.9 + k * 1.7 + side)
        w = 0.95 + 0.15 * np.sin(dx * 1.3 + k)
        h += 0.85 * np.exp(-((Z - zc) / w) ** 2) * step(dx, 1.0, 2.6) * (1 - step(dx, length - 2.5, length + 0.5))
    # 口蓋縫線
    h += 0.45 * np.exp(-(dx / 0.7) ** 2) * step(z0 - Z, 9.0, 12.0)
    return h


def velum_field(g):
    """軟口蓋（口蓋垂と口蓋弓を除く）の場と、芯の線にそった長さ"""
    X, Y, Z = g.coords()
    from scipy.interpolate import CubicSpline

    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(VELUM, axis=0), axis=1))]
    s = np.linspace(0, d[-1], 500)
    C = CubicSpline(d, VELUM)(s)
    # (z, y) の面で、芯の線までの距離と長さの表を作り、両わきは下げて引く
    zs = g.axis(2)
    ys = np.arange(g.lo[1] - 2, g.lo[1] + g.shape[1] * g.h + 14, g.h)
    ZZ, YY = np.meshgrid(zs, ys, indexing="ij")
    from scipy.spatial import cKDTree

    D, I = cKDTree(C).query(np.stack([ZZ.ravel(), YY.ravel()], 1))
    D, S = D.reshape(ZZ.shape), s[I].reshape(ZZ.shape)
    dx = np.abs(g.axis(0) - MID)
    f = np.empty(g.shape, F32)
    arc = np.empty(g.shape, F32)
    ty, tz = np.interp(S, *zip(*VELUM_T)), None  # noqa: F841
    for i, u in enumerate(dx):
        yi = (g.axis(1) + VAULT * u * u - ys[0]) / g.h
        kk = np.arange(len(zs))
        A, B = np.meshgrid(kk, yi, indexing="ij")
        q = lambda M: ndi.map_coordinates(M, [A, B], order=1, mode="nearest").T  # noqa: E731
        end = np.interp(u, *zip(*VELUM_END))
        sv = q(S)
        f[i] = smax(q(D) - q(ty) / 2, sv - end, 3.0)
        arc[i] = sv
    return f, arc


def wall_limit(g, V, side):
    """咽頭の側壁（空所の面）の、正中からの幅。(y, z) の表。無い所はまわりで埋める"""
    X = g.axis(0)
    sh = (V["oro"] | V["oral"]) & (side * (X - MID) > 6)[:, None, None]
    dx = np.where(sh, np.abs(X - MID)[:, None, None], 99.0)
    w = dx.min(0)
    ok = w < 90
    _, near = ndi.distance_transform_edt(~ok, return_indices=True)
    w = ndi.median_filter(w[tuple(near)], 7)
    return ndi.gaussian_filter(w, 1.2 / g.h).astype(F32)


def fold(g, table, side, wall):
    """口蓋弓: 自由縁から咽頭の壁までの、前後に薄いひだ"""
    X, Y, Z = g.coords()
    t = np.array(table)[::-1]
    from scipy.interpolate import PchipInterpolator

    y = np.clip(g.axis(1), t[0, 0], t[-1, 0])
    e, zc, th = (PchipInterpolator(t[:, 0], t[:, k])(y).astype(F32)[None, :, None] for k in (1, 2, 3))
    dx = side * (X - MID)
    # 自由縁は丸く、壁に向かって少し厚く
    a = np.abs(Z - zc) - th / 2 - 0.05 * np.clip(dx - e, 0, 12)
    f = smax(a, e - dx, th[0].mean() * 0.9)
    f = smax(f, dx - np.clip(wall[None] + ARCH_WALL, e + 2.4, e + 5.0), 1.6)
    f = smax(f, np.maximum(t[0, 0] - Y, Y - t[-1, 0]), 1.5)
    return f.astype(F32)


def capsule(g, pts):
    """丸い棒（z, y, 半径の列。正中）"""
    X, Y, Z = g.coords()
    f = np.full(g.shape, 99.0, F32)
    for (z0, y0, r0), (z1, y1, r1) in zip(pts, pts[1:]):
        dz, dy = z1 - z0, y1 - y0
        t = np.clip(((Z - z0) * dz + (Y - y0) * dy) / (dz * dz + dy * dy), 0, 1)
        d = np.sqrt((X - MID) ** 2 + (Z - z0 - t * dz) ** 2 + (Y - y0 - t * dy) ** 2) - (r0 + (r1 - r0) * t)
        f = np.minimum(f, d)
    return f.astype(F32)


def tonsil(g, side, wall, folds):
    """口蓋扁桃: 2つの弓の間（扁桃窩）の卵形のふくらみ。面に扁桃小窩（くぼみ）を散らす"""
    X, Y, Z = g.coords()
    y0, z0 = 1461.5, 112.8
    i = g.index([[0, y0, z0]])[0]
    c = np.array([wall[i[1], i[2]] - 0.6, y0, z0])
    r = np.array([4.8, 9.2, 5.6])
    dx = side * (X - MID)
    # 上の端は少し後ろへ傾く
    zt = Z - z0 + 0.16 * (Y - y0)
    k = np.sqrt(((dx - c[0]) / r[0]) ** 2 + ((Y - y0) / r[1]) ** 2 + (zt / r[2]) ** 2)
    f = (k - 1) * r.min() * 1.05
    # 表面のゆるいでこぼこ
    f = f + 0.16 * np.sin(1.25 * Y + 0.7 * zt) * np.cos(1.35 * zt - 0.5 * Y + side)
    n = 15
    for j in range(n):
        # 内側の面に、らせんの並びでくぼみ
        rad = np.sqrt((j + 0.6) / n) * 0.86
        ang = j * 2.39996
        py, pz = y0 + rad * r[1] * np.cos(ang), z0 + rad * r[2] * np.sin(ang) - 0.16 * rad * r[1] * np.cos(ang)
        px = c[0] - r[0] * np.sqrt(max(1 - rad * rad, 0.02))
        q = np.sqrt((dx - px) ** 2 + (Y - py) ** 2 + (Z - pz) ** 2)
        f = smax(f, 0.95 - q, 0.7)
    f = smax(f, dx - (wall[None] + 2.6), 1.5)
    return smax(f, -(folds - 0.05), 0.4).astype(F32)


# ---------------------------------------------------------------- 書き出し

PARTS = []


def add(id_, name, mesh, error):
    V, F = mesh
    PARTS.append({"id": id_, "name": name, "error": error, "positions": np.round(V / 1000.0, 7).ravel().tolist(), "indices": np.asarray(F).ravel().astype(int).tolist()})
    log(f"  {name}: {len(V)} 点 {len(F)} 三角形 {V.min(0).round(1)} → {V.max(0).round(1)}")


def clean(f, min_mm3=20, base=None):
    """小さな切れ端を捨てる（base があれば、切り分ける前の場 base の方から消して返す）"""
    lab, n = ndi.label(f < 0)
    if n > 1:
        size = np.bincount(lab.ravel()) * H ** 3
        size[0] = 1e9
        f = np.where(size[lab] < min_mm3, H, f if base is None else base)
    elif base is not None:
        f = base
    return f.astype(F32)


def sub(g, V, lo, hi):
    c, k = g.crop(lo, hi)
    return c, {n: v[k] for n, v in V.items()}


def do_lower_gum(g, teeth, V):
    g, V = sub(g, V, (-44, 1424, 104), (42, 1471, 184))
    low, G, *_, T, core = gum(g, teeth, V, "lower")
    add("MO_gingiva_lower", "Gingiva of lower jaw", g.mesh(clean(hollow(g, low, core))), 0.00004)


def do_palate(g, teeth, V):
    g, V = sub(g, V, (-44, 1434, 98), (42, 1490, 190))
    up, G, inner, dT, T, core = gum(g, teeth, V, "upper")
    X, Y, Z = g.coords()
    plan, inside = palate_plan(g, teeth, T)
    z0 = max(t["neck"][2] for t in teeth if t["jaw"] == "upper") - 3.0
    XX, ZZ = np.meshgrid(g.axis(0), g.axis(2), indexing="ij")
    # 硬口蓋の粘膜: 骨口蓋（穴とみぞを埋めた形）の下の面から、正中で薄く両わきの後ろで厚い層
    bone = V["maxilla"]
    closed = g.edt(g.edt(~bone) <= 3.5) > 3.5
    db = g.blur(g.sdf(closed | bone), 0.6)
    dx = np.abs(XX - MID)
    t = 1.5 + 1.5 * step(dx, 3.0, 11.0) * step(-ZZ, -160.0, -140.0)
    t = ndi.gaussian_filter(t, 1.0 / g.h) + rugae(XX, ZZ, z0)
    # 骨の鼻腔の側の面には付けない: 列ごとに骨のいちばん下の面より下だけ
    ys = np.arange(g.shape[1])[None, :, None]
    b = closed | bone
    bottom = np.where(b, ys, 10 ** 6).min(1)
    cover = np.where(bottom < 10 ** 6, np.minimum(g.lo[1] + bottom * g.h, 1477.5), np.nan)
    ok = ~np.isnan(cover)
    _, nb = ndi.distance_transform_edt(~ok, return_indices=True)
    cover = ndi.gaussian_filter(cover[tuple(nb)], 0.8 / g.h)
    hard = np.maximum(db - t[:, None, :], Y - (cover[:, None, :] + 1.2)).astype(F32)
    back = 128.5  # 骨口蓋の後ろの縁より少し後ろ（mm）
    top = cover[:, None, :] + 1.2
    up = np.where(inside[:, None, :] & (inner > -0.3), smax(up, Y - top, 0.5), up).astype(F32)
    hard = smax(hard, (back - 3.0) - Z, 1.5)
    hard = smax(hard, -(plan[:, None, :] + 3.0), 1.0)
    vel, arc = velum_field(g)
    # 軟口蓋は歯列の後ろで、両わきは咽頭の壁（上顎結節・内側翼突筋の内側）まで
    walls = {s: wall_limit(g, V, s) for s in (-1, 1)}
    side_w = np.where(XX < MID, walls[-1][g.shape[1] // 2][None, :], walls[1][g.shape[1] // 2][None, :])
    del side_w
    dxx = np.abs(X - MID)
    half = np.interp(g.axis(2), (104, 108, 114, 119, 124, 130, 140), (14.5, 16.5, 20.5, 22.0, 20.0, 17.0, 16.0)).astype(F32)[None, None, :]
    vel = smax(vel, dxx - half, 2.0)
    pg = np.minimum(fold(g, ARCHES["palatoglossal"], -1, walls[-1]), fold(g, ARCHES["palatoglossal"], 1, walls[1]))
    pp = np.minimum(fold(g, ARCHES["palatopharyngeal"], -1, walls[-1]), fold(g, ARCHES["palatopharyngeal"], 1, walls[1]))
    uv = capsule(g, UVULA)
    soft = smin(smin(vel, uv, 3.5), smin(pg, pp, 0.5), 3.0)
    low_teeth = g.blur(g.sdf(V["teeth"] > 0), 0.3)
    soft = smax(soft, 0.6 - low_teeth, 0.6)
    whole = smin(smin(up, hard, 1.5), soft, 2.0)
    del vel, uv, hard
    solid = core | b
    whole = np.maximum(whole, -(g.blur(g.sdf(solid), 0.2) + 0.35))
    log("口蓋の場")
    # 切り分け: 歯肉と硬口蓋は歯から 4mm の線、硬口蓋と軟口蓋は骨の後ろの縁
    P_ = plan[:, None, :]
    gumline = np.minimum(P_ - 3.2, inner - 0.5)  # 正で硬口蓋
    behind = back - 1.0 - Z  # 正で軟口蓋
    def cut(id_, name, region, error, small=20):
        add(id_, name, g.mesh_cut(clean(np.maximum(whole, region), small, whole), region.astype(F32)), error)

    cut("MO_gingiva_upper", "Gingiva of upper jaw", np.maximum(gumline, up - 0.8), 0.00004)
    cut("MO_hard_palate", "Mucosa of hard palate", np.maximum(-gumline, behind), 0.00003, 60)
    # 口蓋垂: 軟口蓋の下の縁より下の、正中の円い所
    uvz = np.maximum(Y - 1465.0, dxx - 5.2)
    cut("MO_uvula", "Uvula of palate", np.maximum(-behind, uvz), 0.00002)
    not_uv = np.maximum(-behind, -uvz)
    # 口蓋弓: 高さごとに、軟口蓋の縁の横から下
    zone = {"palatoglossal": np.maximum(np.maximum(Y - 1471.5, 9.0 - dxx), 114.8 - Z), "palatopharyngeal": np.maximum(np.maximum(Y - 1466.5, 5.2 - dxx), Z - 112.6)}
    taken = np.full(g.shape, 99.0, F32)
    for name, fld in (("palatoglossal", pg), ("palatopharyngeal", pp)):
        region = np.maximum(zone[name], fld - 1.0)
        taken = np.minimum(taken, region)
        for s, sn in ((-1, "Right"), (1, "Left")):
            cut(f"MO_{sn.lower()}_{name}_arch", f"{sn} {name} arch", np.maximum(np.maximum(not_uv, region), -s * (X - MID)), 0.00002)
    cut("MO_soft_palate", "Soft palate", np.maximum(not_uv, -taken), 0.00004, 60)
    folds = np.minimum(pg, pp)
    for s, sn in ((-1, "Right"), (1, "Left")):
        add(f"MO_{sn.lower()}_palatine_tonsil", f"{sn} palatine tonsil", g.mesh(clean(smax(tonsil(g, s, walls[s], folds), 0.6 - low_teeth, 0.5))), 0.00002)


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    g = Grid(LO, HI, H)
    V = voxels(data, g)
    teeth = tooth_info(data)
    log("歯", len(teeth))
    if "gum" in ONLY:
        do_lower_gum(g, teeth, V)
    if "palate" in ONLY:
        do_palate(g, teeth, V)
    if "lip" in ONLY:
        import lip
        lip.build(g, teeth, V, data, add)
    if "tongue" in ONLY:
        import tongue
        tongue.build(g, teeth, V, data, add)
    out = os.path.join(DIR, "parts.json")
    old = {p["id"]: p for p in json.load(open(out))["parts"]} if os.path.exists(out) and len(ONLY) < 4 else {}
    old.update({p["id"]: p for p in PARTS})
    json.dump({"version": 1, "parts": list(old.values())}, open(out, "w"))
    log("書いた", out, len(old), "部品")


if __name__ == "__main__":
    sys.modules["mouth"] = sys.modules["__main__"]
    main()
