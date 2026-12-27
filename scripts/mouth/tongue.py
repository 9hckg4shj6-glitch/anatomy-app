# 舌: BodyParts3D の舌（276点の粗い形）を大きさと位置の元にして、なめらかな形に作り直し、舌正中溝・分界溝・舌盲孔・舌乳頭・舌小帯を付ける。
# 溝と乳頭は 0.3mm のボクセルでは表せないので、面を作ってから点を動かして彫る。
import numpy as np

from grid import smax, smin, step

MID = -1.0
# 分界溝（V字。頂点が後ろの舌盲孔）: 頂点の z、横へ 1mm ごとに前へ進む量、いちばん外の幅
SULCUS_Z, SULCUS_SLOPE, SULCUS_X = 124.6, 0.72, 16.5
VALLATE = 9  # 有郭乳頭の数（8〜12個）
VALLATE_R, VALLATE_AHEAD = 1.25, 3.2  # 乳頭の半径と、分界溝から前へ（mm）


def base_field(g, teeth, V):
    """なめらかにした舌の場。歯と歯肉（0.4mm）には当たらない"""
    X, Y, Z = g.coords()
    f = g.blur(g.sdf(V["tongue"]), 1.5)
    f = f + 0.25 * g.blur(np.abs(f).clip(0, 2), 2.0) - 0.25  # ならしてやせた分を戻す
    return f


def build(g, teeth, V, data, add):
    from mouth import clean, log, sub

    g, V = sub(g, V, (-27, 1426, 104), (25, 1473, 176))
    X, Y, Z = g.coords()
    f = base_field(g, teeth, V)
    # 舌尖は薄く丸く（粗い形のとがった角をとる）
    # 舌小帯: 舌の下の面の正中から口腔底へ張る薄いひだ
    dx = np.abs(X - MID)
    zf = Z - 157.5
    yb = 1440.5 + 0.35 * np.clip(zf, 0, 12)  # 下の縁
    fren = smax(dx - 0.55 - 0.10 * np.clip(1448 - Y, 0, 8), np.maximum(np.maximum(150.0 - Z, Z - (165.2 - 0.10 * (1452 - Y) ** 1.0)), np.maximum(yb - Y, Y - 1451.5)), 0.8)
    fren = smax(fren, f - 7.0, 1.0)
    f = smin(f, fren, 1.6)
    # 歯・歯肉と重ねない
    bone = g.blur(g.sdf(V["mandible"]), 0.4)
    tooth = g.blur(g.sdf(V["teeth"] > 0), 0.3)
    f = smax(f, 2.0 - bone, 0.8)
    f = smax(f, 0.5 - tooth, 0.6)
    P, T = g.mesh(clean(f, 500), 10)
    P = carve(g, f, P, T)
    log("舌の体積", int((f < 0).sum() * g.h ** 3), "mm³（元", int(V["tongue"].sum() * g.h ** 3), "）")
    add("MO_tongue", "Tongue", (P, T), 0.00003)


def normals(P, T):
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, T[:, k], n)
    return N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-12)


def dome(d, r, h):
    """半径 r・高さ h の、縁の立った丸いふくらみ"""
    t = np.clip(1 - (d / r) ** 2, 0, None)
    return h * np.sqrt(t)


def carve(g, f, P, T):
    N = normals(P, T)
    x, y, z = P[:, 0] - MID, P[:, 1], P[:, 2]
    ax = np.abs(x)
    top = step(N[:, 1], 0.15, 0.55)  # 上を向いた面（舌背）
    back = step(-N[:, 2], 0.2, 0.7)
    dorsum = np.maximum(top, back * step(y, 1444, 1450))
    zs = SULCUS_Z + SULCUS_SLOPE * ax  # 分界溝の z
    ds = (z - zs) / np.hypot(1, SULCUS_SLOPE)
    h = np.zeros(len(P))
    # 舌正中溝（分界溝の前。舌尖へ浅くなる）
    h -= 0.9 * np.exp(-(ax / 1.5) ** 2) * step(ds, 1.0, 6.0) * (1 - step(z, 158, 168)) * top
    # 分界溝と舌盲孔
    h -= 0.75 * np.exp(-(ds / 0.8) ** 2) * (1 - step(ax, SULCUS_X - 3, SULCUS_X)) * dorsum
    h -= 1.5 * np.exp(-((ax ** 2 + (z - SULCUS_Z) ** 2) / 1.15 ** 2)) * dorsum
    # 有郭乳頭: 分界溝のすぐ前に V 字に並ぶ。まわりを深いみぞが囲み、その外が少し盛り上がる
    c = np.linspace(-1, 1, VALLATE) * (SULCUS_X - 3.5)
    vz = SULCUS_Z + SULCUS_SLOPE * np.abs(c) + VALLATE_AHEAD
    vd = np.full(len(P), 99.0)
    for cx, cz in zip(c, vz):
        # 面にそった距離（舌背の傾きを y で補う）
        i = np.argmin(np.where(top > 0.3, (x - cx) ** 2 + (z - cz) ** 2, 1e9))
        vd = np.minimum(vd, np.linalg.norm(P - P[i], axis=1))
    h += np.where(vd < VALLATE_R, 0.35 + 0.15 * np.sqrt(np.clip(1 - (vd / VALLATE_R) ** 2, 0, 1)), 0)
    h -= 0.8 * np.exp(-((vd - VALLATE_R - 0.4) / 0.32) ** 2)
    h += 0.3 * np.exp(-((vd - VALLATE_R - 1.15) / 0.45) ** 2)
    # 葉状乳頭: 舌の外側縁の後ろ（分界溝の前）の、上下に走る平行なひだ
    lat = step(np.abs(N[:, 0]), 0.45, 0.75) * step(y, 1448.5, 1451) * (1 - step(y, 1459, 1461.5))
    span = step(z, 129.0, 131.0) * (1 - step(z, 139.5, 141.5))
    h += 0.32 * np.sin(2 * np.pi * z / 1.9) * lat * span
    # 茸状乳頭: 舌尖と外側縁に多い、小さく丸いふくらみ
    rng = np.random.default_rng(3)
    cand = np.nonzero((top > 0.5) & (ds > 6) & (vd > 3))[0]
    w = 0.12 + step(z[cand], 150, 168) + 0.8 * step(ax[cand], 7, 15)
    pick, kept = rng.permutation(len(cand)), []
    u = rng.random(len(cand))
    for i in pick:
        if u[i] < w[i] * 0.5 and all(np.sum((P[cand[i]] - P[j]) ** 2) > 2.5 ** 2 for j in kept):
            kept.append(cand[i])
        if len(kept) >= 90:
            break
    from scipy.spatial import cKDTree

    d, _ = cKDTree(P[kept]).query(P)
    h += dome(d, 0.55, 0.32)
    # 舌根（分界溝の後ろ）のリンパ小節（舌扁桃）は別の部品（scripts/oral/oral.py）なので、面はなめらかなまま
    # 舌の下の面: 正中の両わきの采状ヒダ
    under = step(-N[:, 1], 0.25, 0.6) * step(z, 152, 158)
    h += 0.45 * np.exp(-((ax - 6.5 + 0.18 * (z - 152)) / 0.6) ** 2) * under
    return P + N * h[:, None]
