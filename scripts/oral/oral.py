# 口腔前庭・固有口腔・口蓋舌弓・口蓋咽頭弓・咽頭扁桃・舌扁桃の形を作る（docs/模型とピンの欠け.md 段階3 その3）。
# 元の形は scripts/oral/export.mjs が data-raw/oral/input.json に書く（m）。
# 使い方: python3 scripts/oral/oral.py [--check]（numpy と scipy。--check は断面の画像を data-raw/oral/ に書く＝PyMuPDF）
# 出力: data-raw/oral/parts.json（部品の名前と、parts.bin の中の位置）と parts.bin（Float32 の点 m・Uint32 の三角形）。
# scripts/oral/index.mjs が Z-Anatomy の部品として読む（Z-Anatomy の軟口蓋・頬筋・咽頭の形をもとにするので
# CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "kidney"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
import kidney  # noqa: E402
from kidney import load, voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "oral")
CHECK = "--check" in sys.argv
H = 0.5  # ボクセルの大きさ（mm）
kidney.H = H
LO = np.array([-45.0, 1380.0, 75.0])  # 範囲（mm）
HI = np.array([45.0, 1540.0, 200.0])
MID_X = -1.0  # 正中（mm。この模型の舌と口蓋の真ん中）
ARCH_WINDOW = 4.0  # 歯列の内側を決めるとき、上下にこれだけの歯と歯肉を合わせて映す（mm）
VEST_T = 3.0  # 口腔前庭: 歯と歯肉からこの距離まで（mm）
VEST_MIN = 1.0  # 口腔前庭: 口唇・頬の筋と重なってもよい、歯と歯肉からの距離（mm。すき間がこれより狭い所も切れないように）
VEST_BACK = 3.0  # 口腔前庭: 最後の大臼歯の後ろの面からこれだけ後ろまで（mm）
ARCH_ELLIPSE = (MID_X, 125.0, 30.0, 57.0)  # 歯列を囲む楕円（中心 x, z と半径 x, z。mm）。歯列の外と内を分ける
Y_OCCLUSAL = 1457.0
ARCH_R = 1.7  # 口蓋舌弓・口蓋咽頭弓の太さ（半径 mm）
ARCH_IN = 0.9  # 弓の中心線を、空所の面から空所の側へ寄せる距離（mm。半分ほどが壁に埋まり、ひだとしてふくらむ）
PP_TOP, PP_BOTTOM = 1474.0, 1442.0  # 口蓋咽頭弓の上（軟口蓋の後ろの縁）と下の端の高さ（mm）
PP_LUMEN_Z = 112.0  # 口蓋咽頭弓を寄せる向き（空所の中心の z、mm）
TONSIL_Y = 1464.0  # 口蓋扁桃の中心の高さ（mm）
TONSIL_DEPTH = 2.0  # 口蓋扁桃の中心を、空所の面からこれだけ外へ（mm）
TONSIL_R = (9.0, 6.5, 5.0)  # 口蓋扁桃の楕円体の半径（上下・前後・左右、mm）
TONSIL_BULGE = 1.5  # 口蓋扁桃が空所へふくらむ厚さ（mm）
TONSIL_PITS, TONSIL_PIT_R = 8, 0.7  # 扁桃小窩の数と半径（mm）
PT_X = (0.0, 11.0)  # 咽頭扁桃: 正中からの幅（mm）
PT_Y, PT_Z = 1496.0, 114.0  # 咽頭扁桃: これより上・後ろの空所の面（mm）
PT_CENTER = (MID_X, 1488.0, 122.0)  # 咽頭鼻部の空所の中の点（mm。空所の側を決める）
PT_T = 3.2  # 咽頭扁桃の厚さ（正中、mm）
PT_FOLD, PT_GROOVE = 3.4, 0.45  # 咽頭扁桃のひだの間隔と溝の半分の幅（mm）
LT_BEHIND = 2.0  # 舌扁桃: 分界溝からこれだけ後ろから（mm）
LT_BOTTOM = 1441.0  # 舌扁桃: これより上（喉頭蓋谷の上、mm）
LT_HALF = 13.0  # 舌扁桃: 正中からの幅（mm）
LT_SIDE = 0.55  # 舌扁桃: 面の向きの左右の成分がこれより小さい所（舌の横の面には並べない）
LT_SPACING = 3.3  # 舌扁桃: ふくらみの間隔（mm）
LT_R = (1.45, 0.9)  # 舌扁桃: ふくらみの半径（面にそって・面に垂直、mm）
LT_LIFT = 0.25  # 舌扁桃: ふくらみの中心を舌の面からこれだけ外へ（mm）  # 咬合面の高さ（mm。上と下の歯肉を分ける）
FAUCES = ((1474.0, 108.0), (1455.0, 124.0))  # 口峡: 軟口蓋の下の縁（y, z）と舌の外側縁の後ろ（y, z）。content/pins.json の fauces


def log(*a):
    print(*a, flush=True)


def surface_points(P, F, step):
    """三角形を辺が step より短くなるまで4つに分け、点を返す（閉じていない膜を壁として扱うため）"""
    T = P[F]
    pts = [P]
    while len(T):
        e = np.max(np.linalg.norm(T[:, [1, 2, 0]] - T, axis=2), axis=1)
        pts.append(T.mean(1))
        big = T[e > step]
        if not len(big):
            break
        a, b, c = big[:, 0], big[:, 1], big[:, 2]
        ab, bc, ca = (a + b) / 2, (b + c) / 2, (c + a) / 2
        T = np.concatenate([np.stack(t, 1) for t in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
        pts.append(np.concatenate([ab, bc, ca]))
    return np.concatenate(pts)


class Grid:
    def __init__(self, lo, hi):
        self.lo = np.asarray(lo, float)
        self.shape = tuple(np.ceil((np.asarray(hi) - self.lo) / H).astype(int) + 1)

    def axis(self, k):
        return self.lo[k] + (np.arange(self.shape[k]) + 0.5) * H

    def solid(self, meshes):
        """閉じた形の中と、面の点"""
        m = np.zeros(self.shape, bool)
        for mesh in meshes:
            P, F = load(mesh)
            if (P.max(0) < self.lo).any() or (P.min(0) > self.lo + np.array(self.shape) * H).any():
                continue
            m |= ndi.binary_fill_holes(voxelize(P, F, self.lo, self.shape))
            q = np.floor((surface_points(P, F, H * 0.5) - self.lo) / H).astype(int)
            ok = ((q >= 0) & (q < self.shape)).all(1)
            m[tuple(q[ok].T)] = True
        return m

    def index(self, pts):
        return np.clip(np.floor((np.asarray(pts) - self.lo) / H).astype(int), 0, np.array(self.shape) - 1)

    def coords(self):
        return np.meshgrid(self.axis(0), self.axis(1), self.axis(2), indexing="ij")


def edt(mask):
    return ndi.distance_transform_edt(mask).astype(np.float32) * H


def signed(mask):
    """mask の中で正・外で負の距離（mm）"""
    return edt(mask) - edt(~mask)


def dilate(mask, r):
    return edt(~mask) <= r


def erode(mask, r):
    return edt(mask) > r


def close(mask, r):
    return erode(dilate(mask, r), r)


def open_(mask, r):
    return dilate(erode(mask, r), r)


def largest(mask, seed=None):
    lab, n = ndi.label(mask)
    if not n:
        return mask
    if seed is not None:
        ids = np.bincount(lab[seed & mask], minlength=n + 1)
        ids[0] = 0
        return lab == ids.argmax()
    return lab == np.bincount(lab.ravel())[1:].argmax() + 1


def mesh_field(f, grid, iterations=8):
    """f > 0 の所の面（ボクセルの外は外とみなす）。返り値 (点 mm, 三角形)"""
    inside = f > 0
    if not inside.any():
        return np.zeros((0, 3)), np.zeros((0, 3), np.int64)
    idx = np.argwhere(inside)
    a = np.maximum(idx.min(0) - 2, 0)
    b = np.minimum(idx.max(0) + 3, np.array(f.shape))
    sub = f[a[0]:b[0], a[1]:b[1], a[2]:b[2]]
    sub = np.pad(sub, 1, constant_values=-1.0)
    v, faces = surface_nets(sub, 0.0)
    v = taubin(v, faces, iterations=iterations)
    return grid.lo + (v - 1 + a + 0.5) * H, faces


def compact(V, F):
    used = np.unique(F)
    remap = -np.ones(len(V), dtype=np.int64)
    remap[used] = np.arange(len(used))
    return V[used], remap[F]


def keep_big(V, F, min_faces=200):
    import scipy.sparse as sp
    from scipy.sparse.csgraph import connected_components

    if not len(F):
        return V, F
    n = len(V)
    adj = sp.coo_matrix((np.ones(len(F) * 3), (np.repeat(F[:, 0], 3), F.ravel())), shape=(n, n))
    k, comp = connected_components(adj, directed=False)
    size = np.bincount(comp[F[:, 0]], minlength=k)
    return compact(V, F[size[comp[F[:, 0]]] >= min_faces])


def voxels(data, g):
    cache = os.path.join(DIR, "voxels.npz")
    key = np.array([H, *g.lo, *g.shape, os.path.getmtime(os.path.join(DIR, "input.json"))], float)
    if os.path.exists(cache):
        z = np.load(cache)
        if np.array_equal(z["key"], key):
            return {k: z[k] for k in z.files if k != "key"}
    V = {}
    for k, meshes in data.items():
        if k == "pins":
            continue
        t = time.time()
        V[k] = g.solid(meshes)
        log(f"  {k}: {V[k].sum() * H ** 3:.0f} mm³（{time.time() - t:.0f} 秒）")
    np.savez_compressed(cache, key=key, **V)
    return V


# ---------------------------------------------------------------- 口腔前庭と固有口腔

def in_polygon(poly, pts):
    """2次元の多角形の中か（光線と辺の交わりの偶奇）"""
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    for (x0, y0), (x1, y1) in zip(poly, np.roll(poly, -1, 0)):
        cross = (y0 > y) != (y1 > y)
        xi = x0 + (y - y0) * (x1 - x0) / (y1 - y0 + 1e-12)
        inside ^= cross & (x < xi)
    return inside


def arch_hull(D, g):
    """歯列の内側: 横断（y）ごとに、上下 ARCH_WINDOW の歯と歯肉を (x, z) の面に映した凸包の中"""
    from scipy.spatial import ConvexHull

    w = int(ARCH_WINDOW / H)
    X, Z = np.meshgrid(g.axis(0), g.axis(2), indexing="ij")
    pts = np.stack([X.ravel(), Z.ravel()], 1)
    out = np.zeros(g.shape, bool)
    for j in range(g.shape[1]):
        if not D[:, j, :].any():
            continue
        proj = D[:, max(j - w, 0):j + w + 1, :].any(1)
        q = np.argwhere(proj)
        if len(q) < 10:
            continue
        xy = np.stack([g.axis(0)[q[:, 0]], g.axis(2)[q[:, 1]]], 1)
        try:
            hull = ConvexHull(xy)
        except Exception:
            continue
        out[:, j, :] = in_polygon(xy[hull.vertices], pts).reshape(X.shape)
    return out


def fauces_z(y):
    """口峡（口蓋舌弓）の前後の位置: 軟口蓋の下の縁（上）から舌の外側縁の後ろ（下）へ。y（mm）→ z（mm）"""
    (y0, z0), (y1, z1) = FAUCES
    t = np.clip((y - y0) / (y1 - y0), 0, 1)
    return z0 + t * (z1 - z0)


def oral_parts(V, g):
    """口腔前庭と固有口腔のボクセル"""
    D = V["teeth"] | V["gingiva"]
    W = V["lip"] | V["orbicularis"] | V["buccinator"]
    tissue = D | W | V["tongue"] | V["hardPalate"] | V["softPalate"] | V["uvula"] | V["mandible"] | V["maxilla"] | V["floor"]
    hull = arch_hull(D, g)
    X, Y, Z = g.coords()
    dD = edt(~D)
    # 口腔前庭: 歯列の外で、歯と歯肉から VEST_T 以内。口唇・頬の筋とは重ねない（すき間が狭い所は VEST_MIN までは入れる）。
    # 後ろは最後の大臼歯の後ろの面から VEST_BACK まで（左右ごと）
    teeth = np.argwhere(V["teeth"])
    tz = g.axis(2)[teeth[:, 2]]
    tx = g.axis(0)[teeth[:, 0]]
    back = {s: tz[np.sign(tx - MID_X) == s].min() - VEST_BACK for s in (-1, 1)}
    zback = np.where(X < MID_X, back[-1], back[1])
    # 歯列の外か内か: いちばん近い歯・歯肉の点より、歯列を囲む楕円（ARCH_ELLIPSE）の上で外にあるか
    _, near = ndi.distance_transform_edt(~D, return_indices=True)
    cx, cz, ax, az = ARCH_ELLIPSE
    rad = lambda x, z: np.hypot((x - cx) / ax, (z - cz) / az)  # noqa: E731
    px, pz = g.axis(0)[near[0]], g.axis(2)[near[2]]
    outside = rad(X, Z) > rad(px, pz)
    del near, px, pz
    vest = outside & ~D & (dD <= VEST_T) & (Z >= zback) & (~W | (dD <= VEST_MIN)) & ~V["mandible"] & ~V["maxilla"]
    # 口唇・頬の内側だけ（外の皮膚の側には出さない）: 口唇・頬の筋と歯列を合わせた凸包の中
    vest &= arch_hull(D | W, g)
    vest = open_(vest, 0.5)
    vest = largest(vest)
    # 固有口腔: 歯列の内側で、上は口蓋（硬口蓋・軟口蓋・上の歯肉・上顎骨）の下、下は口腔底（筋・舌下腺・下顎骨・下の歯肉）の上、
    # 口峡より前。舌の中は除く。列（x, z）ごとに、口蓋のいちばん下と口腔底のいちばん上を取る
    big = 10 ** 6
    ys = np.arange(g.shape[1])[None, :, None]
    roof = V["hardPalate"] | V["softPalate"] | V["maxilla"] | (V["gingiva"] & (Y > Y_OCCLUSAL))
    ground = V["floor"] | V["mandible"] | (V["gingiva"] & (Y <= Y_OCCLUSAL))
    roof_lo = np.where(roof, ys, big).min(1)
    ground_hi = np.where(ground, ys, -1).max(1)
    prop = hull & ~outside & ~tissue & (ys < roof_lo[:, None, :]) & (ys > ground_hi[:, None, :]) & (Z >= fauces_z(Y))
    prop &= (roof_lo < big)[:, None, :] & (ground_hi >= 0)[:, None, :]
    prop = open_(prop, 0.5)
    prop = largest(prop)
    log(f"口腔前庭 {vest.sum() * H ** 3:.0f} mm³、固有口腔 {prop.sum() * H ** 3:.0f} mm³、後ろの端 z={back}")
    return vest, prop


# ---------------------------------------------------------------- 咽頭の壁・口蓋弓・扁桃

def wall_x(V, g, y, z, side):
    """(y, z) の列で、咽頭と口腔の空所の面（Z-Anatomy の咽頭の形）のうち、正中にいちばん近い side（-1 右・+1 左）の点の x（mm）。
    空所の面が無い所は舌の外側の面。無ければ None"""
    i = g.index([[0, y, z]])[0]
    xs = g.axis(0)
    shell = V["naso"][:, i[1], i[2]] | V["oro"][:, i[1], i[2]] | V["oral"][:, i[1], i[2]] | V["laryngo"][:, i[1], i[2]]
    on = shell & (side * (xs - MID_X) > 4)
    if on.any():
        x = xs[on]
        return float(x[np.argmin(np.abs(x - MID_X))])
    t = V["tongue"][:, i[1], i[2]] & (side * (xs - MID_X) > 0)
    if t.any():
        x = xs[t]
        return float(x[np.argmax(np.abs(x - MID_X))])
    return None


def smooth_curve(P, k=2, rounds=3):
    P = np.asarray(P, float)
    for _ in range(rounds):
        Q = P.copy()
        for i in range(1, len(P) - 1):
            a, b = max(i - k, 0), min(i + k + 1, len(P))
            Q[i] = P[a:b].mean(0)
        P = Q
    return P


def resample(P, step):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    t = np.arange(0, d[-1] + 1e-9, step)
    if t[-1] < d[-1] - step * 0.3:
        t = np.r_[t, d[-1]]
    return np.stack([np.interp(t, d, P[:, k]) for k in range(3)], 1)


def tube(P, radius, sides=14):
    """中心線 P（mm）の管。radius は点ごとの半径（mm）。両端はふさぐ。返り値 (点, 三角形)"""
    P = np.asarray(P, float)
    n = len(P)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    # 平行移動の枠
    ref = np.array([1.0, 0, 0]) if abs(T[0][0]) < 0.9 else np.array([0, 1.0, 0])
    N = np.cross(T[0], ref)
    N /= np.linalg.norm(N)
    frames = []
    for i in range(n):
        N = N - T[i] * np.dot(N, T[i])
        N /= np.linalg.norm(N)
        frames.append((N, np.cross(T[i], N)))
    ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    V = []
    for i in range(n):
        N, B = frames[i]
        for a in ang:
            V.append(P[i] + radius[i] * (np.cos(a) * N + np.sin(a) * B))
    F = []
    for i in range(n - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            c, d = a + sides, b + sides
            F += [(a, c, b), (b, c, d)]
    V.append(P[0])
    V.append(P[-1])
    s0, s1 = len(V) - 2, len(V) - 1
    for j in range(sides):
        F.append((s0, (j + 1) % sides, j))
        F.append((s1, (n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides))
    return np.array(V), np.array(F, np.int64)


def palatoglossal(V, g, side):
    """口蓋舌弓の中心線: 口峡の線（FAUCES）にそって、軟口蓋の下の縁から舌の外側縁の後ろまで、咽頭と口腔の空所の外側の壁の上"""
    (y0, _), (y1, _) = FAUCES
    pts = []
    for y in np.linspace(y0 + 1.0, y1, 30):
        z = float(fauces_z(y))
        x = wall_x(V, g, y, z, side)
        if x is not None:
            pts.append((x - side * ARCH_IN, y, z))
    P = smooth_curve(np.array(pts))
    return resample(P, 0.6)


def palatopharyngeal(V, g, side):
    """口蓋咽頭弓の中心線: 軟口蓋の後ろの縁の横から、口蓋咽頭筋に沿って咽頭の側壁を下る。高さごとに口蓋咽頭筋のいちばん近い空所の面の点"""
    xs, ys_, zs = g.axis(0), g.axis(1), g.axis(2)
    shell = V["oro"] | V["laryngo"] | V["naso"]
    pts = []
    for y in np.arange(PP_TOP, PP_BOTTOM, -1.0):
        j = g.index([[0, y, 0]])[0][1]
        m = V["palatopharyngeus"][:, j, :]
        q = np.argwhere(m)
        q = q[side * (xs[q[:, 0]] - MID_X) > 0]
        if not len(q):
            continue
        c = np.array([xs[q[:, 0]].mean(), zs[q[:, 1]].mean()])
        sh = np.argwhere(shell[:, j, :])
        sh = sh[side * (xs[sh[:, 0]] - MID_X) > 3]
        if not len(sh):
            continue
        w = np.stack([xs[sh[:, 0]], zs[sh[:, 1]]], 1)
        p = w[np.argmin(np.linalg.norm(w - c, axis=1))]
        # 空所の側へ ARCH_IN 寄せる（空所の中心 = 正中の、PP_LUMEN_Z の所へ向かって）
        d = np.array([MID_X, PP_LUMEN_Z]) - p
        p = p + d / np.linalg.norm(d) * ARCH_IN
        pts.append((p[0], y, p[1]))
    P = smooth_curve(np.array(pts), k=3)
    return resample(P, 0.6)


def taper(P, r, top=3.0, bottom=6.0):
    """管の半径を、上の端（軟口蓋に入る所）と下の端（壁に消えていく所）で細くする"""
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    L = d[-1]
    k = np.minimum(np.clip(d / top, 0, 1) * 0.4 + 0.6, np.clip((L - d) / bottom, 0, 1) * 0.75 + 0.25)
    return r * k


def palatine_tonsil(V, g, side, pg, pp):
    """口蓋扁桃: 口蓋舌弓と口蓋咽頭弓の間のくぼみ（扁桃窩）で、空所の面から TONSIL_BULGE だけ空所へふくらみ、外は上咽頭収縮筋まで。
    楕円体（TONSIL_R）の中に限る。表面に扁桃小窩（くぼみ）を開ける"""
    X, Y, Z = g.coords()
    # 2つの弓の、高さ TONSIL_Y での前後の位置の間
    zf = np.interp(TONSIL_Y, pg[::-1, 1], pg[::-1, 2])
    zb = np.interp(TONSIL_Y, pp[::-1, 1], pp[::-1, 2])
    zc = (zf + zb) / 2
    xw = wall_x(V, g, TONSIL_Y, zc, side)
    c = np.array([xw + side * TONSIL_DEPTH, TONSIL_Y, zc])
    ry, rz, rx = TONSIL_R
    ell = ((X - c[0]) / rx) ** 2 + ((Y - c[1]) / ry) ** 2 + ((Z - c[2]) / rz) ** 2 <= 1
    # 空所の面より TONSIL_BULGE 内（正中の側）には出さない: 列ごとの壁の x
    lumen = np.zeros(g.shape, bool)
    box = np.argwhere(ell)
    lo, hi = box.min(0), box.max(0)
    for j in range(lo[1], hi[1] + 1):
        for k in range(lo[2], hi[2] + 1):
            xw2 = wall_x(V, g, g.axis(1)[j], g.axis(2)[k], side)
            if xw2 is None:
                continue
            lumen[:, j, k] = side * (g.axis(0) - (xw2 - side * TONSIL_BULGE)) < 0
    T = ell & ~lumen & ~dilate(V["constrictor"], 0.5) & ~V["tongue"] & ~V["softPalate"] & ~V["palatopharyngeus"]
    for arch in (pg, pp):
        T &= ~tube_mask(g, arch, ARCH_R + 0.3, lo, hi)
    T = largest(open_(T, 0.75))
    # 扁桃小窩: 正中の側の面に、TONSIL_PITS 個の小さなくぼみ
    surf = T & ~erode(T, H)
    med = np.argwhere(surf & (side * (X - c[0]) < -0.3 * rx))
    if len(med):
        rng = np.random.default_rng(7 if side < 0 else 11)
        pick = med[rng.choice(len(med), size=min(TONSIL_PITS, len(med)), replace=False)]
        pits = np.zeros(g.shape, bool)
        pits[tuple(pick.T)] = True
        T &= ~dilate(pits, TONSIL_PIT_R)
    log(f"  口蓋扁桃（{'右' if side < 0 else '左'}）: 中心 {np.round(c, 1)}、{T.sum() * H ** 3:.0f} mm³")
    return T


def tube_mask(g, P, r, lo, hi):
    """中心線 P から r 以内のボクセル（lo〜hi の箱の中だけ）"""
    m = np.zeros(g.shape, bool)
    xs, ys_, zs = g.axis(0)[lo[0]:hi[0] + 1], g.axis(1)[lo[1]:hi[1] + 1], g.axis(2)[lo[2]:hi[2] + 1]
    Xs, Ys, Zs = np.meshgrid(xs, ys_, zs, indexing="ij")
    Q = np.stack([Xs, Ys, Zs], -1)
    best = np.full(Xs.shape, np.inf)
    for p in P:
        best = np.minimum(best, np.linalg.norm(Q - p, axis=-1))
    m[lo[0]:hi[0] + 1, lo[1]:hi[1] + 1, lo[2]:hi[2] + 1] = best <= r
    return m


def pharyngeal_tonsil(V, g):
    """咽頭扁桃: 咽頭鼻部の天井から後ろの壁（空所の面の後ろ上の部分）の空所の側に、厚さ PT_T の板。前後に走るひだ（溝で分ける）"""
    X, Y, Z = g.coords()
    shell = V["naso"] | V["oro"]
    x0, x1 = PT_X
    sel = shell & (np.abs(X - MID_X) <= x1) & (Y >= PT_Y) & (Z <= PT_Z)
    d, near = ndi.distance_transform_edt(~sel, return_indices=True)
    d = d.astype(np.float32) * H
    C = np.array(PT_CENTER)
    P = np.stack([g.axis(0)[near[0]], g.axis(1)[near[1]], g.axis(2)[near[2]]], -1)
    del near
    Q = np.stack([X, Y, Z], -1)
    inner = np.linalg.norm(Q - C, axis=-1) < np.linalg.norm(P - C, axis=-1)
    del P, Q
    # 厚さは正中で PT_T、両わきへ細る
    t = PT_T * np.clip(1 - ((X - MID_X) / x1) ** 2, 0.25, 1)
    pad = inner & (d <= t) & ~V["softPalate"] & ~V["uvula"] & ~dilate(V["tube"], 1.0)
    # 前後に走るひだ: 正中と、PT_FOLD ごとの溝（深さは厚さの半分より奥から）
    u = np.mod(X - MID_X + PT_FOLD / 2, PT_FOLD) - PT_FOLD / 2
    groove = (np.abs(u) < PT_GROOVE) & (d > t * 0.45)
    pad &= ~groove
    pad = largest(open_(pad, 0.5))
    log(f"  咽頭扁桃: {pad.sum() * H ** 3:.0f} mm³")
    return pad


def lingual_tonsil(V, g, pins):
    """舌扁桃: 分界溝（ピン）より後ろの舌根の背面に、リンパ小節の小さなふくらみ（平たい楕円体）を LT_SPACING ごとに並べる。返り値 (点, 三角形)"""
    tongue = V["tongue"]
    f = ndi.gaussian_filter(signed(tongue), 1.5)
    gy, gx, gz = np.gradient(f, H)[1], np.gradient(f, H)[0], np.gradient(f, H)[2]
    surf = tongue & ~erode(tongue, H)
    q = np.argwhere(surf)
    pts = g.lo + (q + 0.5) * H
    n = -np.stack([gx[tuple(q.T)], gy[tuple(q.T)], gz[tuple(q.T)]], 1)
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    sul = np.array(pins["terminal-sulcus-of-tongue"]) * 1000
    sul = sul[np.argsort(sul[:, 0])]
    zv = np.interp(pts[:, 0], sul[:, 0], sul[:, 2], left=sul[0, 2], right=sul[-1, 2])
    ok = (pts[:, 2] < zv - LT_BEHIND) & (pts[:, 1] > LT_BOTTOM) & (np.abs(pts[:, 0] - MID_X) < LT_HALF) & (n[:, 1] - n[:, 2] > 0.35) & (np.abs(n[:, 0]) < LT_SIDE)
    pts, n = pts[ok], n[ok]
    # 間をあけて選ぶ（決まった順で）
    order = np.lexsort((pts[:, 0], pts[:, 2], pts[:, 1]))
    chosen = []
    for i in order:
        if all(np.linalg.norm(pts[i] - pts[j]) >= LT_SPACING for j in chosen):
            chosen.append(i)
    Vs, Fs, o = [], [], 0
    rt, rn = LT_R
    for i in chosen:
        p, nn = pts[i], n[i]
        a = np.cross(nn, [1.0, 0, 0])
        if np.linalg.norm(a) < 0.3:
            a = np.cross(nn, [0, 1.0, 0])
        a /= np.linalg.norm(a)
        b = np.cross(nn, a)
        sv, sf = uv_sphere(8, 12)
        P = p + nn * LT_LIFT + sv[:, :1] * rt * a + sv[:, 1:2] * rt * b + sv[:, 2:3] * rn * nn
        Vs.append(P)
        Fs.append(sf + o)
        o += len(P)
    log(f"  舌扁桃: {len(chosen)} 個のふくらみ")
    return np.vstack(Vs), np.vstack(Fs)


def uv_sphere(rings, segs):
    V = [(0, 0, 1)]
    for i in range(1, rings):
        th = np.pi * i / rings
        for j in range(segs):
            ph = 2 * np.pi * j / segs
            V.append((np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)))
    V.append((0, 0, -1))
    V = np.array(V)
    F = []
    for j in range(segs):
        F.append((0, 1 + j, 1 + (j + 1) % segs))
    for i in range(rings - 2):
        for j in range(segs):
            a = 1 + i * segs + j
            b = 1 + i * segs + (j + 1) % segs
            F += [(a, a + segs, b), (b, a + segs, b + segs)]
    last = len(V) - 1
    base = 1 + (rings - 2) * segs
    for j in range(segs):
        F.append((last, base + (j + 1) % segs, base + j))
    return V, np.array(F, np.int64)


# ---------------------------------------------------------------- 面と書き出し

ERROR = {"oral vestibule": 0.12, "oral cavity proper": 0.2, "palatoglossal arch": 0.03, "palatopharyngeal arch": 0.03,
         "palatine tonsil in fossa": 0.08, "pharyngeal tonsil": 0.08, "lingual tonsil": 0.02}  # index.mjs が形を減らすときのずれ（mm）
SIDE = {-1: "right", 1: "left"}


def field(m, sigma=1.0):
    return ndi.gaussian_filter(signed(m), sigma)


def meshes(g, vest, prop, arches, tons, pt, lt):
    """部品の面。返り値 {名前: (点 mm, 三角形)}"""
    out = {}
    out["oral vestibule"] = keep_big(*mesh_field(field(vest), g), min_faces=50)
    out["oral cavity proper"] = keep_big(*mesh_field(field(prop), g))
    for side in (-1, 1):
        for key, name in (("pg", "palatoglossal arch"), ("pp", "palatopharyngeal arch")):
            P = arches[(key, side)]
            out[f"{SIDE[side]} {name}"] = tube(P, taper(P, np.full(len(P), ARCH_R)))
        out[f"{SIDE[side]} palatine tonsil in fossa"] = keep_big(*mesh_field(field(tons[side], 0.8), g), min_faces=50)
    out["pharyngeal tonsil"] = keep_big(*mesh_field(field(pt, 0.7), g, iterations=6), min_faces=50)
    out["lingual tonsil"] = lt
    for name, (Vm, Fm) in out.items():
        log(f"  {name}: {len(Vm)} 点 {len(Fm)} 三角形")
    return out


def write(parts):
    blobs, entries, offset = [], [], 0
    for name, (Vm, Fm) in parts.items():
        pos = (Vm / 1000.0).astype("<f4").ravel()
        idx = Fm.astype("<u4").ravel()
        base = name.replace("right ", "").replace("left ", "")
        entries.append({"id": "ZO_" + name.replace(" ", "_"), "name": name, "error": ERROR[base], "positions": [offset, len(pos)],
                        "indices": [offset + pos.nbytes, len(idx)]})
        blobs.extend([pos.tobytes(), idx.tobytes()])
        offset += pos.nbytes + idx.nbytes
    with open(os.path.join(DIR, "parts.bin"), "wb") as fh:
        for b in blobs:
            fh.write(b)
    json.dump({"version": 1, "parts": entries}, open(os.path.join(DIR, "parts.json"), "w"), indent=1)
    log("書いた", os.path.join(DIR, "parts.json"), len(entries), "部品")


# ---------------------------------------------------------------- 確かめる絵

def save(img, name, scale=2):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


COLORS = [("mandible", (215, 205, 175)), ("maxilla", (215, 205, 175)), ("occipital", (215, 205, 175)), ("longus", (170, 110, 100)),
          ("constrictor", (150, 80, 80)), ("palatopharyngeus", (120, 60, 150)), ("salpingo", (90, 60, 170)), ("levator", (160, 90, 90)),
          ("buccinator", (180, 100, 100)), ("orbicularis", (180, 100, 100)), ("lip", (200, 110, 108)), ("floor", (170, 100, 90)),
          ("tongue", (210, 127, 120)), ("gingiva", (240, 176, 176)), ("teeth", (250, 245, 225)), ("hardPalate", (224, 160, 160)),
          ("softPalate", (192, 96, 112)), ("uvula", (160, 64, 96)), ("epiglottis", (210, 210, 64)), ("tonsil", (230, 190, 40)),
          ("tube", (50, 160, 50))]
AIR = [("naso", (110, 150, 215)), ("oro", (100, 180, 215)), ("laryngo", (80, 110, 160)), ("oral", (150, 210, 150))]


def check(V, g, layers, tag, cuts):
    """断面: 矢状断（x）・横断（y）・前頭断（z）。layers は [(mask, 色)]（器官の上に重ねる）"""
    for axis, mm in cuts:
        k = int((mm - g.lo[axis]) / H)
        r, c = {0: (1, 2), 1: (2, 0), 2: (1, 0)}[axis]
        img = np.full((g.shape[r], g.shape[c], 3), 250, np.uint8)

        def paint(m, col, alpha=1.0):
            sl = np.take(m, k, axis=axis)
            sl = sl if [a for a in range(3) if a != axis] == [r, c] else sl.T
            img[sl] = (alpha * np.array(col) + (1 - alpha) * img[sl]).astype(np.uint8)

        for key, col in AIR:
            paint(V[key], col, 0.35)
        for key, col in COLORS:
            paint(V[key], col)
        for m, col in layers:
            paint(m, col, 0.8)
        # 10mm ごとの目盛り
        for i in range(img.shape[0]):
            if int((g.lo[r] + i * H) // 10) != int((g.lo[r] + (i + 1) * H) // 10):
                img[i, ::4] = (120, 120, 200)
        for j in range(img.shape[1]):
            if int((g.lo[c] + j * H) // 10) != int((g.lo[c] + (j + 1) * H) // 10):
                img[::4, j] = (120, 120, 200)
        if axis == 1:
            save(img[::-1], f"check-{tag}-{'xyz'[axis]}{mm}.png")  # 上から見て前が上
        else:
            save(img[::-1, ::-1] if axis == 0 else img[::-1], f"check-{tag}-{'xyz'[axis]}{mm}.png")


CUTS = [(0, x) for x in (0, -6, -12, -18, -24)] + [(1, y) for y in (1440, 1452, 1460, 1468, 1476, 1490, 1505)] + \
       [(2, z) for z in (95, 102, 110, 118, 126, 140, 160)]


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    g = Grid(LO, HI)
    log("ボクセル", g.shape)
    V = voxels(data, g)
    vest, prop = oral_parts(V, g)
    arches = {}
    for side in (-1, 1):
        arches[("pg", side)] = palatoglossal(V, g, side)
        arches[("pp", side)] = palatopharyngeal(V, g, side)
    tons = {side: palatine_tonsil(V, g, side, arches[("pg", side)], arches[("pp", side)]) for side in (-1, 1)}
    pt = pharyngeal_tonsil(V, g)
    lt = lingual_tonsil(V, g, data["pins"])
    if CHECK:
        lo, hi = np.zeros(3, int), np.array(g.shape) - 1
        am = np.zeros(g.shape, bool)
        for P in arches.values():
            am |= tube_mask(g, P, ARCH_R, g.index(P.min(0) - 3), g.index(P.max(0) + 3))
        ltm = g.solid([{"positions": (lt[0] / 1000).ravel().tolist(), "indices": lt[1].ravel().tolist()}])
        check(V, g, [(vest, (240, 120, 40)), (prop, (60, 170, 90)), (am, (20, 20, 220)), (tons[-1] | tons[1], (255, 150, 0)), (pt, (220, 0, 160)),
                     (ltm, (0, 200, 200))], "oral", CUTS)
    write(meshes(g, vest, prop, arches, tons, pt, lt))


if __name__ == "__main__":
    main()
