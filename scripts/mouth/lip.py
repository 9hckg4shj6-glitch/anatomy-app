# 口唇: BodyParts3D の口唇（厚みの無い、裂け目のある膜）の輪郭を元に、歯の前まで厚みのある上唇と下唇を作る。
# 前の面: 皮膚の面を口唇の範囲へなめらかに延ばした面に、上唇結節・下唇のふくらみと口裂のくぼみを足す。後ろの面: 歯と歯肉の 0.5mm 前。
# 口は閉じているので、上唇と下唇は口裂のみぞで触れ合った1つの形にする。
import numpy as np
from scipy import ndimage as ndi

from grid import load, smax, step

MID = -0.6
SKIN_GAP = 0.3  # 前の面を、皮膚の面よりこれだけ前に保つ（皮膚が口唇の上に出ないように。mm）


def fill_smooth(M, ok, rounds=1500):
    """ok の所の値を保ち、ほかをなめらかに埋める（ラプラス方程式）"""
    _, near = ndi.distance_transform_edt(~ok, return_indices=True)
    A = M[tuple(near)].astype(float)
    for s in (24, 16, 10, 6, 4, 3, 2, 1.5, 1, 1, 1, 1, 1, 1, 1, 1):
        for _ in range(6):
            A = np.where(ok, M, ndi.gaussian_filter(A, s))
    for _ in range(rounds // 10):
        B = 0.25 * (np.roll(A, 1, 0) + np.roll(A, -1, 0) + np.roll(A, 1, 1) + np.roll(A, -1, 1))
        A = np.where(ok, M, B)
    return A


def outline(data):
    """口唇の輪郭: x → 赤唇縁の上の y・下の y（左右の平均をまぜて、裂け目のぎざぎざをならす）"""
    P, F = load(data["lip"][0])
    from grid import sample

    Q = sample(P, F, 0.3)
    xs = np.arange(-27.0, 26.0, 0.25)
    up, lo = np.full(len(xs), np.nan), np.full(len(xs), np.nan)
    for i, x in enumerate(xs):
        q = Q[np.abs(Q[:, 0] - x) < 0.3]
        if len(q):
            up[i], lo[i] = q[:, 1].max(), q[:, 1].min()
    ok = ~np.isnan(up)
    xl, xr = xs[ok][0], xs[ok][-1]
    mid = (xl + xr) / 2
    f = lambda a: 0.5 * np.interp(xs, xs[ok], a[ok]) + 0.5 * np.interp(2 * mid - xs, xs[ok], a[ok])  # noqa: E731
    up, lo = ndi.gaussian_filter1d(f(up), 2.5), ndi.gaussian_filter1d(f(lo), 4)
    return xs, up, lo, xl, xr, mid


def build(g, teeth, V, data, add):
    from mouth import clean, log, sub

    g, V = sub(g, V, (-32, 1440, 158), (30, 1472, 196))
    X, Y, Z = g.coords()
    xa, ya, za = g.axis(0), g.axis(1), g.axis(2)
    xs, up, lo, xl, xr, mid = outline(data)
    log("口唇の幅", round(xr - xl, 1), "口角", round(xl, 1), round(xr, 1))
    half = (xr - xl) / 2
    u = (xa - mid) / half  # 口角で ±1
    in_x = np.clip(1 - np.abs(u) ** 2.6, 0, 1)
    yu, yl = np.interp(xa, xs, up), np.interp(xa, xs, lo)
    # 口裂の線: 真ん中（上唇結節）で少し下がり、口角へ向かって少し上がってから下がる
    corner = 0.5 * (np.interp(xl + 0.6, xs, (up + lo) / 2) + np.interp(xr - 0.6, xs, (up + lo) / 2))
    ym = corner + (yu[len(yu) // 2] * 0.42 + yl[len(yl) // 2] * 0.58 - corner) * np.clip(1 - np.abs(u) ** 1.6, 0, 1)
    ym = ym - 0.7 * np.exp(-(u / 0.16) ** 2) + 0.35 * np.exp(-((np.abs(u) - 0.34) / 0.16) ** 2)
    yu, yl = np.maximum(yu, ym + 0.2), np.minimum(yl, ym - 0.2)
    # 皮膚の前の面（いちばん前の点）を、口唇の輪郭の外から中へなめらかに延ばす
    sk = V["skin"]
    top = np.where(sk.any(2), za[g.shape[2] - 1 - np.argmax(sk[:, :, ::-1], axis=2)], np.nan)
    XX, YY = np.meshgrid(xa, ya, indexing="ij")
    out_y = np.maximum(YY - yu[:, None], yl[:, None] - YY)  # 正で輪郭の外
    out_ = np.maximum(out_y, (np.abs(u) - 1)[:, None] * half)
    ok = ~np.isnan(top) & (out_ > 1.2)
    skin = fill_smooth(np.nan_to_num(top), ok)
    skin = ndi.gaussian_filter(skin, 0.6 / g.h)
    real = ndi.gaussian_filter(np.where(np.isnan(top), 0, top), 0.5 / g.h) * (~np.isnan(top))
    # ふくらみ
    hu, hl = np.maximum(yu - ym, 0.3), np.maximum(ym - yl, 0.3)
    s = np.where(YY > ym[:, None], (YY - ym[:, None]) / hu[:, None], (ym[:, None] - YY) / hl[:, None])
    s = np.clip(s, 0, 1.3)
    upper = YY > ym[:, None]
    side = np.clip(1 - np.abs(u) ** 2.2, 0, 1)[:, None]
    tub = np.exp(-(u / 0.17) ** 2)[:, None]
    bu = (2.5 + 0.9 * tub) * side ** 0.8 * np.sin(np.pi * np.clip(s, 0, 1) ** 0.62) ** 0.8 + 0.7 * side * (1 - np.clip(s, 0, 1))
    bl = (3.5 + 0.35 * np.exp(-((np.abs(u) - 0.24) / 0.17) ** 2)[:, None]) * side ** 0.8 * np.sin(np.pi * np.clip(s, 0, 1) ** 0.68) ** 0.8 + 0.7 * side * (1 - np.clip(s, 0, 1))
    front = skin + np.where(upper, bu, bl)
    # 赤唇の細かい縦じわ
    front -= 0.07 * np.sin(XX * 5.2 + 0.8 * np.sin(XX * 0.9)) * side * np.clip(1.2 - s, 0, 1)
    # 口裂のくぼみ: 上唇と下唇が丸く内へ巻きこむ
    gap = np.abs(YY - ym[:, None])
    front -= 3.0 * np.exp(-gap / 0.7) * np.clip(1 - np.abs(u) ** 6, 0.25, 1)[:, None]
    front = np.maximum(front, real + SKIN_GAP)
    front = ndi.gaussian_filter(front, 0.2 / g.h)
    # 奥行きの場
    f = (Z - front[:, :, None]).astype(np.float32) * 0.85
    depth = np.clip(front[:, :, None] - Z, 0, 20)
    # 上下の範囲: 前の面では赤唇縁、奥（粘膜の側）では少し広い
    f = smax(f, out_[:, :, None] - np.minimum(np.clip(depth - 1.0, 0, 9) * 0.55, 2.8), 0.9)
    # 後ろ: 歯・歯肉・口輪筋の前
    f = smax(f, 1.9 - g.blur(g.sdf(V["maxilla"] | V["mandible"]), 0.8), 1.0)
    f = smax(f, 0.55 - g.blur(g.sdf(V["teeth"] > 0), 0.8), 1.0)
    f = smax(f, 0.2 - g.blur(g.sdf(V["orbicularis"]), 0.5), 0.8)
    f = smax(f, depth - (3.5 + 5.0 * np.clip(1 - np.abs(u) ** 2.5, 0, 1))[:, None, None], 1.5)
    f = g.blur(f, 0.35)
    add("MO_lip", "Lip", g.mesh(clean(f, 50), 5), 0.00003)
