# 女性の体の残りの形（docs/模型とピンの欠け.md 段階5 その2）。HRA に形が無いので、骨・器官の位置から模式の形を作る。
# 1. 皮膚の陰部: BodyParts3D の皮膚（男性）の陰茎・陰嚢の所を、箱の中だけボクセルで女性の形（恥丘・大陰唇・陰裂・腿の間のすき間）に作り直す。
#    箱の外は data-raw/female/skin-base.json（scripts/female/build.mjs）のまま継ぐ → data-raw/female/skin.json（アプリの FM_skin）
# 2. 外陰部: 大陰唇・小陰唇（と陰核包皮）・腟前庭・腟口・処女膜・陰核（陰核亀頭・陰核体）・陰核脚・前庭球・大前庭腺・尿道傍腺
# 3. 子宮腔（HRA の子宮の中の面から）・子宮内膜
# 4. 直腸子宮窩
# 5. 乳房後隙
# 元の形: data-raw/female/parts.json・skin-base.json（scripts/female/build.mjs）と shapes-input.json（scripts/female/shapes-export.mjs）。
# 使い方: python3 scripts/female/shapes.py [--check] [--only skin,vulva,uterus,pouch,breast]
#   （numpy と scipy。--check は断面の画像を data-raw/female/ に書く＝PyMuPDF）
# 出力: data-raw/female/shapes.json（部品 FM_…。scripts/made/index.mjs が BodyParts3D の部品として読む）と skin.json。
# BodyParts3D と HRA（どちらも CC BY 4.0）の形だけから作るので、BodyParts3D の GLB に入る。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "kidney"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
import kidney  # noqa: E402
from kidney import voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "female")
CHECK = "--check" in sys.argv
ONLY = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None


def log(*a):
    print(*a, flush=True)


# ---------------------------------------------------------------- 形とボクセル

def mm(m):
    return np.array(m["positions"], float).reshape(-1, 3) * 1000.0, np.array(m["indices"], np.int64).reshape(-1, 3)


def join(*meshes):
    Vs, Fs, n = [], [], 0
    for V, F in meshes:
        Vs.append(V)
        Fs.append(F + n)
        n += len(V)
    return np.concatenate(Vs), np.concatenate(Fs)


def components(F, n):
    A = coo_matrix((np.ones(len(F) * 3), (F.ravel(), F[:, [1, 2, 0]].ravel())), shape=(n, n))
    return connected_components(A, directed=False)[1]


def shells(V, F):
    """つながりごとに分けた形（点の多い順）"""
    lab = components(F, len(V))
    out = []
    for c in np.argsort(-np.bincount(lab)):
        keep = lab[F[:, 0]] == c
        if keep.sum():
            out.append(compact(V, F[keep]))
    return out


def compact(V, F):
    used = np.unique(F)
    remap = -np.ones(len(V), dtype=np.int64)
    remap[used] = np.arange(len(used))
    return V[used], remap[F]


class Grid:
    def __init__(self, lo, hi, h):
        self.h = h
        self.lo = np.asarray(lo, float)
        self.shape = tuple(np.ceil((np.asarray(hi) - self.lo) / h).astype(int) + 1)

    def axis(self, k):
        return self.lo[k] + (np.arange(self.shape[k]) + 0.5) * self.h

    def coords(self):
        return np.meshgrid(self.axis(0), self.axis(1), self.axis(2), indexing="ij", sparse=True)

    def index(self, pts):
        return np.clip(np.floor((np.asarray(pts) - self.lo) / self.h).astype(int), 0, np.array(self.shape) - 1)

    def inside(self, pts):
        q = np.floor((np.asarray(pts) - self.lo) / self.h).astype(int)
        return ((q >= 0) & (q < self.shape)).all(1)

    def solid(self, V, F):
        """閉じた形の中（kidney.voxelize）と面"""
        kidney.H = self.h
        m = ndi.binary_fill_holes(voxelize(V, F, self.lo, self.shape))
        pts = sample(V, F, self.h * 0.5)[0]
        ok = self.inside(pts)
        m[tuple(self.index(pts[ok]).T)] = True
        return m

    def surface(self, V, F):
        pts = sample(V, F, self.h * 0.5)[0]
        m = np.zeros(self.shape, bool)
        ok = self.inside(pts)
        m[tuple(self.index(pts[ok]).T)] = True
        return m


def sample(V, F, step):
    """三角形を辺が step より短くなるまで4つに分けた点と、その三角形の法線（単位）"""
    T = V[F]
    N = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    pts, nrm = [], []
    while len(T):
        e = np.max(np.linalg.norm(T[:, [1, 2, 0]] - T, axis=2), axis=1)
        small = e <= step
        pts += [T[small].mean(1), T[small].reshape(-1, 3)]
        nrm += [N[small], np.repeat(N[small], 3, 0)]
        T, N = T[~small], N[~small]
        if not len(T):
            break
        a, b, c = T[:, 0], T[:, 1], T[:, 2]
        ab, bc, ca = (a + b) / 2, (b + c) / 2, (c + a) / 2
        T = np.concatenate([np.stack(t, 1) for t in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
        N = np.tile(N, (4, 1))
    return np.concatenate(pts), np.concatenate(nrm)


def edt(mask, h):
    return ndi.distance_transform_edt(mask).astype(np.float32) * h


def signed(mask, h):
    """mask の中で正・外で負の距離（mm）"""
    return edt(mask, h) - edt(~mask, h)


def dilate(mask, r, h):
    return edt(~mask, h) <= r


def erode(mask, r, h):
    return edt(mask, h) > r


def largest(mask):
    lab, n = ndi.label(mask)
    if not n:
        return mask
    return lab == np.bincount(lab.ravel())[1:].argmax() + 1


def sdf_shell(V, F, g, outward=None, band=1.6):
    """閉じていない面（箱で切った皮膚など）の符号付き距離（mm、面の法線の向きの反対側＝中で正）。
    面のそばは面の点の法線で、離れた所はつながり（面のそばの帯で区切られる）ごとに符号を決める"""
    lo, hi = g.lo - 4, g.lo + np.array(g.shape) * g.h + 4
    keep = ((V[F] >= lo) & (V[F] <= hi)).all(2).any(1)
    pts, nrm = sample(V, F[keep], g.h * 0.5)
    if outward is not None:
        # 法線を外向きにそろえる: outward の向きにいちばん出た点の法線が outward を向く
        k = np.argmax(pts @ outward)
        if nrm[k] @ outward < 0:
            nrm = -nrm
    S = np.zeros(g.shape, bool)
    ok = g.inside(pts)
    S[tuple(g.index(pts[ok]).T)] = True
    dist = edt(~S, g.h)
    tree = cKDTree(pts)
    near = dist <= band
    X, Y, Z = g.axis(0), g.axis(1), g.axis(2)
    idx = np.argwhere(near)
    P = np.stack([X[idx[:, 0]], Y[idx[:, 1]], Z[idx[:, 2]]], 1)
    d, j = tree.query(P, workers=-1)
    inside = np.einsum("ij,ij->i", P - pts[j], nrm[j]) < 0
    out = np.zeros(g.shape, np.float32)
    out[tuple(idx.T)] = np.where(inside, d, -d)
    lab, n = ndi.label(~near)
    if n:
        reps = ndi.minimum_position(dist, lab, index=np.arange(1, n + 1))
        R = np.array([[X[i], Y[j_], Z[k]] for i, j_, k in reps])
        _, jj = tree.query(R, workers=-1)
        ins = np.einsum("ij,ij->i", R - pts[jj], nrm[jj]) < 0
        sgn = np.where(np.r_[False, ins], 1.0, -1.0).astype(np.float32)
        far = ~near
        out[far] = sgn[lab[far]] * dist[far]
    return out


def mesh_field(f, g, level=0.0, iterations=6):
    """f > level の所の面（点 mm, 三角形）。面の法線は外向き"""
    inside = f > level
    if not inside.any():
        return np.zeros((0, 3)), np.zeros((0, 3), np.int64)
    idx = np.argwhere(inside)
    a = np.maximum(idx.min(0) - 2, 0)
    b = np.minimum(idx.max(0) + 3, np.array(f.shape))
    sub = f[a[0]:b[0], a[1]:b[1], a[2]:b[2]] - level
    sub = np.pad(sub, 1, constant_values=-1.0)
    v, faces = surface_nets(sub, 0.0)
    if iterations:
        v = taubin(v, faces, iterations=iterations)
    return g.lo + (v - 1 + a + 0.5) * g.h, faces


def part_mesh(mask, g, sigma=0.6, iterations=6, min_faces=60):
    f = ndi.gaussian_filter(signed(mask, g.h), sigma / g.h)
    V, F = mesh_field(f, g, 0.0, iterations)
    return keep_big(V, F, min_faces)


def keep_big(V, F, min_faces=60):
    if not len(F):
        return V, F
    lab = components(F, len(V))
    size = np.bincount(lab[F[:, 0]])
    return compact(V, F[size[lab[F[:, 0]]] >= min_faces])


def clip_planes(V, F, planes):
    """面を平面（軸, 値）で分ける（平面にかかる三角形は分けて、どの三角形も平面をまたがないようにする）"""
    V = [tuple(v) for v in V]
    V = np.array(V, float)
    for axis, val in planes:
        P = list(map(tuple, V))
        cut = {}

        def mid(a, b):
            k = (a, b) if a < b else (b, a)
            if k not in cut:
                pa, pb = np.array(P[a]), np.array(P[b])
                t = (val - pa[axis]) / (pb[axis] - pa[axis])
                q = pa + t * (pb - pa)
                q[axis] = val
                cut[k] = len(P)
                P.append(tuple(q))
            return cut[k]

        side = np.array([p[axis] for p in P]) >= val
        s = side[F]
        mixed = ~(s.all(1) | (~s).all(1))
        out = [F[~mixed]]
        new = []
        for tri in F[mixed]:
            up = side[tri]
            for keep in (True, False):
                poly = []
                for k in range(3):
                    a, b = tri[k], tri[(k + 1) % 3]
                    if up[k] == keep:
                        poly.append(a)
                    if up[k] != up[(k + 1) % 3]:
                        poly.append(mid(a, b))
                for k in range(1, len(poly) - 1):
                    new.append((poly[0], poly[k], poly[k + 1]))
        if new:
            out.append(np.array(new, np.int64))
        F = np.concatenate(out)
        V = np.array(P, float)
    return V, F


def resample(P, step):
    P = np.asarray(P, float)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    t = np.arange(0, d[-1] + 1e-9, step)
    if t[-1] < d[-1] - step * 0.3:
        t = np.r_[t, d[-1]]
    return np.stack([np.interp(t, d, P[:, k]) for k in range(3)], 1)


def smooth_curve(P, k=2, rounds=3):
    P = np.asarray(P, float)
    for _ in range(rounds):
        Q = P.copy()
        for i in range(1, len(P) - 1):
            a, b = max(i - k, 0), min(i + k + 1, len(P))
            Q[i] = P[a:b].mean(0)
        P = Q
    return P


def catmull(P, n=12):
    """点を通るなめらかな線（Catmull-Rom）"""
    P = np.asarray(P, float)
    P = np.concatenate([[2 * P[0] - P[1]], P, [2 * P[-1] - P[-2]]])
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for t in np.linspace(0, 1, n, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2])
    return np.array(out)


def tube_mask(g, C, rx, ry=None, up=(0, 1, 0)):
    """中心線 C（mm）のまわりの、断面が楕円（rx: 左右の向き・ry: up の向き）の管のボクセル。両端は丸い"""
    C = np.asarray(C, float)
    n = len(C)
    rx = np.broadcast_to(np.asarray(rx, float), (n,))
    ry = rx if ry is None else np.broadcast_to(np.asarray(ry, float), (n,))
    m = np.zeros(g.shape, bool)
    T = np.gradient(C, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    up = np.asarray(up, float)
    R = max(rx.max(), ry.max()) + 1
    lo, hi = g.index([C.min(0) - R])[0], g.index([C.max(0) + R])[0] + 1
    sl = tuple(slice(lo[k], hi[k]) for k in range(3))
    X, Y, Z = np.meshgrid(g.axis(0)[sl[0]], g.axis(1)[sl[1]], g.axis(2)[sl[2]], indexing="ij")
    Q = np.stack([X, Y, Z], -1)
    best = np.full(X.shape, np.inf)
    for i in range(n):
        N = up - T[i] * (up @ T[i])
        N /= np.linalg.norm(N)
        B = np.cross(T[i], N)
        d = Q - C[i]
        a = d @ B / rx[i]
        b = d @ N / ry[i]
        c = d @ T[i] / max(min(rx[i], ry[i]), 0.3)
        # 中ほどの点は線の向きには伸ばさない（次の点との間はつながる）
        if 0 < i < n - 1:
            c = np.where(np.abs(d @ T[i]) < np.linalg.norm(C[min(i + 1, n - 1)] - C[i]) * 0.75, 0, c)
        best = np.minimum(best, a * a + b * b + c * c)
    m[sl] = best <= 1
    return m


def ellipsoid_mask(g, c, axes, radii):
    X, Y, Z = g.coords()
    d = [X - c[0], Y - c[1], Z - c[2]]
    s = 0
    for ax, r in zip(axes, radii):
        ax = np.asarray(ax, float) / np.linalg.norm(ax)
        s = s + ((d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]) / r) ** 2
    return s <= 1


def interp(z, table):
    zs, vs = zip(*table)
    return np.interp(z, zs, vs)


# ---------------------------------------------------------------- 確かめる絵

def save(img, name, scale=2):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


def check(g, layers, tag, cuts):
    """断面: 矢状断（x）・横断（y）・前頭断（z）。layers は [(mask, 色, 濃さ)]（下から順に塗る）"""
    for axis, at in cuts:
        k = int((at - g.lo[axis]) / g.h)
        if not 0 <= k < g.shape[axis]:
            continue
        r, c = {0: (1, 2), 1: (2, 0), 2: (1, 0)}[axis]
        img = np.full((g.shape[r], g.shape[c], 3), 250, np.uint8)
        for m, col, alpha in layers:
            sl = np.take(m, k, axis=axis)
            sl = sl if [a for a in range(3) if a != axis] == [r, c] else sl.T
            img[sl] = (alpha * np.array(col) + (1 - alpha) * img[sl]).astype(np.uint8)
        for i in range(img.shape[0]):
            if int((g.lo[r] + i * g.h) // 10) != int((g.lo[r] + (i + 1) * g.h) // 10):
                img[i, ::4] = (120, 120, 200)
        for j in range(img.shape[1]):
            if int((g.lo[c] + j * g.h) // 10) != int((g.lo[c] + (j + 1) * g.h) // 10):
                img[::4, j] = (120, 120, 200)
        name = f"check-{tag}-{'xyz'[axis]}{at:g}.png"
        scale = max(1, int(round(1.0 / g.h)))
        if axis == 1:
            save(img[::-1], name, scale)  # 上から見て前が上
        else:
            save(img[::-1, ::-1] if axis == 0 else img[::-1], name, scale)  # 矢状断は前が左・前頭断は前から見る


# ---------------------------------------------------------------- 1. 皮膚の陰部

# 作り直す箱（mm）。陰茎・陰嚢がすべて入り、面は腿・下腹・会陰のなめらかな所を切る
SKIN_BOX = ((-60.0, 680.0, 15.0), (60.0, 812.0, 215.0))
SKIN_H = 0.5
SKIN_T = 2.2  # 皮膚の2枚の面の間（mm、BodyParts3D の皮膚の厚さの中央値）
FACE_KEEP = (3.0, 9.0)  # 箱の面からこの距離までは元の皮膚のまま（そこから先で女性の形に移る、mm）
# 女性の陰部の正中の輪郭（矢状断、(z, y) mm）。後ろの会陰から前へ、大陰唇の下の縁（陰裂の下の端）・前陰唇交連・恥丘の前の面・下腹へ。
# 後ろの端（z ≤ 32）と前の上の端（y ≥ 800）は男性の皮膚のまま（実際の値は皮膚から取る）
PROFILE = [(40, 746.5), (46, 745.0), (55, 741.0), (65, 738.5), (80, 737.0), (95, 737.5), (108, 740.0), (120, 745.0), (130, 750.5),
           (140, 757.0), (148, 763.0), (156, 770.0), (162, 778.0), (166, 786.0), (169, 794.0)]
LABIA_RISE = 0.035  # 大陰唇の下の面が正中から外へ上がる割合（y += LABIA_RISE × x²）
MONS_ROUND = 0.012  # 恥丘の前の面が正中から外へ下がる割合（z -= MONS_ROUND × x²）
GENITAL_REACH = 9.0  # 陰茎・陰嚢の中身から皮膚までの厚さ（mm。ここまでの男性の形は削る）
SLOT_TOP = 765.0  # 腿の間で男性の形を削るのはこの高さ（mm）より下だけ（上は恥丘と下腹で、陰茎のまわりだけ削る）
OPEN_R = 6.0  # 削った後の小さなこぶを落とす半径（mm）
CLOSE_R = 5.0  # 削った後の細いすき間を埋める半径（mm）
SMOOTH = 2.0  # 女性の形をならす幅（mm、ガウスの σ）
SMOOTH_FAR = 5.0  # 正中から離れた所（腿の内側の面）をならす幅（mm）
MESH_H = 1.0  # 皮膚の面を取り出すボクセル（mm）。細かいと三角形が多すぎる
# 陰裂（左右の大陰唇の間のすき間）: 前後の範囲・深さ（正中の輪郭から上へ mm）・幅の半分
CLEFT_DEPTH = [(46, 0.0), (52, 4.0), (62, 8.0), (80, 9.0), (100, 9.0), (120, 7.0), (134, 3.0), (141, 0.0)]
CLEFT_W = 0.75


def profile_field(g, skin_sdf):
    """女性の陰部の正中の輪郭の内側（体の側）で正の、矢状断の (z, y) の距離（mm）"""
    ys, zs = g.axis(1), g.axis(2)
    # 後ろの端と上の端は男性の皮膚の正中の輪郭に合わせる
    i0 = int((0 - g.lo[0]) / g.h)
    mid = skin_sdf[i0]
    def lowest(z):
        k = int((z - g.lo[2]) / g.h)
        col = np.where(mid[:, k] > 0)[0]
        return ys[col.min()] if len(col) else np.nan
    def front(y):
        j = int((y - g.lo[1]) / g.h)
        row = np.where(mid[j, :] > 0)[0]
        return zs[row.max()] if len(row) else np.nan
    back = [(z, lowest(z)) for z in (16.0, 24.0, 32.0)]
    top = [(front(y), y) for y in (800.0, 806.0, 811.5)]
    poly = back + PROFILE + top
    log("  陰部の正中の輪郭:", " ".join(f"({z:.0f},{y:.0f})" for z, y in poly))
    # 体の側を閉じた多角形にして塗る（上と後ろへ広げる）
    poly2 = poly + [(top[-1][0], 900.0), (-50.0, 900.0), (-50.0, back[0][1])]
    Zg, Yg = np.meshgrid(zs, ys, indexing="ij")
    inside = in_polygon(np.array(poly2), np.stack([Zg.ravel(), Yg.ravel()], 1)).reshape(Zg.shape)
    return ndi.distance_transform_edt(inside).astype(np.float32) * g.h - ndi.distance_transform_edt(~inside).astype(np.float32) * g.h


def in_polygon(poly, pts):
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    for (x0, y0), (x1, y1) in zip(poly, np.roll(poly, -1, 0)):
        cross = (y0 > y) != (y1 > y)
        xi = x0 + (y - y0) * (x1 - x0) / (y1 - y0 + 1e-12)
        inside ^= cross & (x < xi)
    return inside


def labia_weight(z):
    """大陰唇の下の面を横へ上げる強さ（後ろの会陰と前の恥丘で 0）"""
    return interp(z, [(36, 0.0), (46, 1.0), (128, 1.0), (146, 0.0)])


def female_inside(g, pf):
    """矢状断の輪郭を、横へ行くほど大陰唇は上へ・恥丘は後ろへずらして3次元にした、体の側の距離（mm、近似）"""
    X, Y, Z = g.axis(0), g.axis(1), g.axis(2)
    out = np.empty(g.shape, np.float32)
    zi = (Z - g.lo[2]) / g.h - 0.5
    yi = (Y - g.lo[1]) / g.h - 0.5
    ZZ, YY = np.meshgrid(zi, yi, indexing="ij")
    w = labia_weight(Z)[:, None]
    for i, x in enumerate(X):
        dz = MONS_ROUND * x * x / g.h
        dy = LABIA_RISE * x * x * w / g.h
        out[i] = ndi.map_coordinates(pf, [ZZ + dz, YY - dy], order=1, mode="nearest").T
    return out


def hull_slices(mask, g):
    """横断（y）ごとに、mask を (x, z) に映した凸包の中"""
    from scipy.spatial import ConvexHull

    X, Z = np.meshgrid(g.axis(0), g.axis(2), indexing="ij")
    pts = np.stack([X.ravel(), Z.ravel()], 1)
    out = np.zeros(g.shape, bool)
    for j in range(g.shape[1]):
        q = np.argwhere(mask[:, j, :])
        if len(q) < 10:
            continue
        xy = np.stack([g.axis(0)[q[:, 0]], g.axis(2)[q[:, 1]]], 1)
        try:
            hull = ConvexHull(xy)
        except Exception:
            continue
        out[:, j, :] = in_polygon(xy[hull.vertices], pts).reshape(X.shape)
    return out


def skin(data, base):
    """皮膚の陰部を作り直す。返り値: (女性の体のボクセル F, 外の面の距離 sdf_f, 箱の Grid, 皮膚 (V, F))"""
    t0 = time.time()
    g = Grid(*SKIN_BOX, SKIN_H)
    V0, F0 = base
    lab = components(F0, len(V0))
    outer_c = np.bincount(lab).argmax()
    sizes = np.bincount(lab)
    inner_c = np.argsort(-sizes)[1]
    Vo, Fo = compact(V0, F0[lab[F0[:, 0]] == outer_c])
    Vi, Fi = compact(V0, F0[lab[F0[:, 0]] == inner_c])
    cache = os.path.join(DIR, "skin-sdf.npz")
    key = np.array([SKIN_H, *g.lo, *g.shape, os.path.getmtime(os.path.join(DIR, "skin-base.json"))], float)
    if os.path.exists(cache) and np.array_equal(np.load(cache)["key"], key):
        z = np.load(cache)
        sdf_o, sdf_i = z["outer"], z["inner"]
    else:
        sdf_o = sdf_shell(Vo, Fo, g, outward=np.array([0, 0, 1.0]))
        sdf_i = sdf_shell(Vi, Fi, g, outward=np.array([0, 0, 1.0]))
        np.savez_compressed(cache, key=key, outer=sdf_o, inner=sdf_i)
    log(f"  皮膚の距離: 外の面・内の面（{time.time() - t0:.0f} 秒、箱 {g.shape}）")
    M = sdf_o > 0
    X, Y, Z = g.coords()
    # 腿の内側の面: 陰嚢より下の高さ（y 683）での、正中にいちばん近い体の所（z ごと、左右）
    j = int((683.0 - g.lo[1]) / g.h)
    xs = g.axis(0)
    wall = {}
    for side in (-1, 1):
        w = np.full(g.shape[2], 60.0)
        for k in range(g.shape[2]):
            col = np.where(M[:, j, k] & (side * xs > 0))[0]
            if len(col):
                w[k] = np.min(side * xs[col])
        w = ndi.median_filter(w, 9)
        wall[side] = ndi.gaussian_filter1d(w, 2.0 / g.h)
    pf = profile_field(g, sdf_o)
    fin = female_inside(g, pf)
    # 男性の陰茎・陰嚢: 中身（精巣・精巣上体・尿道海綿体・亀頭と、左右が合わさった所より前の陰茎海綿体）を横断ごとに包んだ形から GENITAL_REACH まで
    gen = np.zeros(g.shape, bool)
    for m in data["genital"]:
        gen |= g.solid(*mm(m))
    for m in data["cavernosum"]:
        V, F = mm(m)
        cav = g.solid(V, F)
        cav &= (Z > 100.0)
        gen |= cav
    near = dilate(hull_slices(gen, g), GENITAL_REACH, g.h)
    slot = (X > -wall[-1][None, None, :]) & (X < wall[1][None, None, :]) & (Z > 33.0)
    carve = M & (fin <= 0) & (near | (slot & (Y < SLOT_TOP)))
    fill = (fin > 0) & slot & (Y < 790.0) & (Z > 38.0) & (Z < 150.0) & (Y > 730.0)
    F = (M & ~carve) | fill
    # 削った所のそばに残る小さなこぶ（陰嚢が当たっていた腿の面など）は落とし、細いすき間（大陰唇と腿の間など）は、元の男性の体の中なら埋め戻す
    zone = dilate(carve, OPEN_R, g.h)
    F &= dilate(erode(F, OPEN_R, g.h), OPEN_R, g.h) | ~zone
    F |= erode(dilate(F, CLOSE_R, g.h), CLOSE_R, g.h) & M
    log(f"  削る {carve.sum() * g.h ** 3 / 1000:.1f} cm³・足す {(fill & ~M).sum() * g.h ** 3 / 1000:.1f} cm³")
    # 変えた所のまわりだけ、ならした女性の形にする（箱の面のそばは元の皮膚のまま）
    changed = F != M
    near_change = edt(~changed, g.h)
    face = np.minimum(np.minimum(np.minimum(X - g.lo[0], g.lo[0] + g.shape[0] * g.h - X),
                                 np.minimum(Y - g.lo[1], g.lo[1] + g.shape[1] * g.h - Y)),
                      np.minimum(Z - g.lo[2], g.lo[2] + g.shape[2] * g.h - Z))
    w_face = np.clip((face - FACE_KEEP[0]) / (FACE_KEEP[1] - FACE_KEEP[0]), 0, 1)
    w = (np.clip((8.0 - near_change) / 5.0, 0, 1) * w_face).astype(np.float32)
    sd = np.clip(signed(F, g.h), -12, 12)
    # 正中のそば（外陰部）は細かく、外（腿の内側の面: 陰嚢の当たっていた跡が残る）は大きくならす
    k = np.clip((np.abs(X) - 10.0) / 8.0, 0, 1).astype(np.float32)
    sF = (1 - k) * ndi.gaussian_filter(sd, SMOOTH / g.h) + k * ndi.gaussian_filter(sd, SMOOTH_FAR / g.h)
    sdf_f = w * sF + (1 - w) * sdf_o
    sdf_fi = w * (sF - SKIN_T) + (1 - w) * sdf_i
    # 陰裂: 正中の細いすき間（下の縁は面取り）
    depth = interp(Z, CLEFT_DEPTH)
    bottom = interp(Z, PROFILE)
    lip = np.clip(1 - (Y - bottom) / 2.5, 0, 1)
    cleft = np.abs(X) - (CLEFT_W + 1.6 * lip)
    zone = (depth > 0) & (Y < bottom + depth) & (Y > bottom - 6)
    sdf_f = np.where(zone, np.minimum(sdf_f, cleft), sdf_f)
    sdf_fi = np.where(zone, np.minimum(sdf_fi, cleft - SKIN_T), sdf_fi)
    log(f"  女性の陰部の形（{time.time() - t0:.0f} 秒）")
    # 面を取り出し、箱で切って、箱の外の元の皮膚と継ぐ
    lo, hi = g.lo + 1.0, g.lo + np.array(g.shape) * g.h - 1.0
    planes = [(k, lo[k]) for k in range(3)] + [(k, hi[k]) for k in range(3)]
    def inner_part(V, F):
        V, F = clip_planes(V, F, planes)
        c = V[F].mean(1)
        keep = ((c > lo) & (c < hi)).all(1)
        return compact(V, F[keep])
    def outer_part(V, F):
        V, F = clip_planes(V, F, planes)
        c = V[F].mean(1)
        keep = ~((c > lo) & (c < hi)).all(1)
        return compact(V, F[keep])
    # 面は粗いボクセル（MESH_H）で取り出す
    step = int(round(MESH_H / g.h))
    gc = Grid(g.lo, g.lo + np.array(g.shape) * g.h, g.h * step)
    gc.lo = g.lo + (0.5 * g.h - 0.5 * gc.h)
    Vn_o, Fn_o = inner_part(*mesh_field(sdf_f[::step, ::step, ::step], gc, 0.0, 4))
    Vn_i, Fn_i = inner_part(*mesh_field(sdf_fi[::step, ::step, ::step], gc, 0.0, 4))
    # 内の面は法線を内へ（元の皮膚の内の面と同じ向き）
    Fn_i = Fn_i[:, ::-1] if inner_flipped(V0, F0, lab, inner_c) else Fn_i
    Vk, Fk = outer_part(V0, F0)
    Vs, Fs = join((Vk, Fk), (Vn_o, Fn_o), (Vn_i, Fn_i))
    log(f"  皮膚: 箱の外 {len(Fk)}・箱の中の外の面 {len(Fn_o)}・内の面 {len(Fn_i)} 三角形（{time.time() - t0:.0f} 秒）")
    return F, sdf_f, g, (Vs, Fs), (M, wall)


def inner_flipped(V, F, lab, inner_c):
    """元の皮膚の内の面の法線が、体の外を向かない（内を向く）か"""
    keep = lab[F[:, 0]] == inner_c
    T = V[F[keep]]
    c = T.mean(1)
    k = np.argmax(c[:, 2])
    n = np.cross(T[k, 1] - T[k, 0], T[k, 2] - T[k, 0])
    return n[2] < 0



# ---------------------------------------------------------------- 2. 外陰部

VULVA_BOX = ((-40.0, 730.0, 34.0), (40.0, 792.0, 156.0))
# 陰核（mm）: 左右の陰核脚が合わさる所（恥骨弓の下）・陰核体の曲がり（陰核角）・陰核亀頭の真ん中
CLIT_J = np.array([0.0, 768.5, 102.0])
CLIT_K = np.array([0.0, 768.0, 110.5])
CLIT_G = np.array([0.0, 760.0, 116.0])
GLANS_R = (3.4, 2.9, 2.9)  # 陰核亀頭の半径（陰核体の向き・左右・それに直交）
BODY_R = (3.4, 2.6)  # 陰核体の断面の半径（左右・上下）
CRUS_R = (3.0, 1.6)  # 陰核脚の太さ（付け根・後ろの端の半径）
LM_T = 1.15  # 小陰唇の厚さの半分
LM_IN = 0.22  # 小陰唇が下へ行くほど正中へ寄る割合
HOOD_D = (1.3, 2.7)  # 陰核包皮: 陰核亀頭と陰核体の面からの距離
# 前庭球の中心線（左右は side を掛ける）と半径（左右・上下）。x は腟の外側の面から離す最小の値
BULB = [((3.2, 765.0, 102.0), 1.0, 1.6), ((7.0, 762.0, 95.5), 2.0, 3.0), ((10.2, 759.0, 87.0), 2.6, 4.0),
        ((11.8, 757.4, 77.0), 2.8, 4.3), ((12.0, 756.6, 68.0), 2.8, 4.3), ((10.8, 755.6, 60.0), 2.2, 3.4)]
BULB_GAP = 3.5  # 前庭球の中心を腟の外側の面からこれだけ外へ（mm 以上）
GVG_R = (4.2, 3.0, 3.3)  # 大前庭腺の半径（前後・左右・上下）
PUG_R = (2.4, 1.25, 1.25)  # 尿道傍腺の半径（尿道の向き・左右・前後）
DUCT_R = (0.45, 0.35)  # 大前庭腺・尿道傍腺の導管の半径


def vulva_frame(fparts):
    """腟口（腟の切り口の輪）と外尿道口から、腟前庭の高さ・幅などを決める"""
    V, F = compact(*mm(fparts["FM_vagina"]))
    cut = V[:, 1].min()  # 腟は下の端を開いてある（build.mjs の openBelow。外の面と内の面が切り口の帯で1つにつながる）
    rim = V[np.abs(V[:, 1] - cut) < 0.01]
    U, _ = mm(fparts["FM_urethra"])
    low = U[np.argmin(U[:, 1])]
    euo = U[np.linalg.norm(U - low, axis=1) < 4.0].mean(0)
    z0, z1 = rim[:, 2].min(), rim[:, 2].max()
    four = z0 - 9.0  # 陰唇小帯（腟前庭の後ろの端）
    front = 106.0  # 陰核小帯（腟前庭の前の端）
    yv = [(four, cut - 3.0), (four + 6, cut - 1.2), (z0, cut - 0.4), (z1, cut - 0.2), (euo[2], euo[1] - 0.6), (100.0, 756.4), (front, 758.6),
          (112.0, 762.0), (118.0, 764.5)]
    half = max(-rim[:, 0].min() + rim[:, 0].mean(), rim[:, 0].max() - rim[:, 0].mean())
    wv = [(four, 0.0), (four + 6, 3.6), (z0, half + 1.4), ((z0 + z1) / 2, half + 2.0), (z1, half + 1.6), (euo[2], 5.0), (100.0, 3.6), (front, 2.6),
          (112.0, 3.0), (118.0, 3.6)]
    h = [(four, 0.0), (four + 5, 5.0), ((z0 + z1) / 2, 10.0), (euo[2], 10.0), (100.0, 8.0), (front, 6.0), (112.0, 3.0), (118.0, 1.0)]
    log(f"  腟口: y {cut:.1f}・z {z0:.1f}〜{z1:.1f}・中心 x {rim[:, 0].mean():.1f}、外尿道口 {euo.round(1)}、腟前庭 z {four:.1f}〜{front:.1f}")
    return dict(cut=cut, rim=rim, euo=euo, four=four, front=front, yv=yv, wv=wv, h=h, cx=rim[:, 0].mean(), cz=rim[:, 2].mean(), vagina=(V, F))


def polar(points, c, bins=72, inner=False):
    """(x, z) の点の、中心 c のまわりの角度ごとの半径（なめらかにつないだ関数）。inner なら内の輪（いちばん小さい半径）"""
    d = points[:, [0, 2]] - c
    ang = np.arctan2(d[:, 1], d[:, 0])
    r = np.linalg.norm(d, axis=1)
    edges = np.linspace(-np.pi, np.pi, bins + 1)
    rr = np.full(bins, np.nan)
    for i in range(bins):
        m = (ang >= edges[i]) & (ang < edges[i + 1])
        if m.any():
            rr[i] = r[m].min() if inner else r[m].max()
    good = ~np.isnan(rr)
    mids = (edges[:-1] + edges[1:]) / 2
    rr = np.interp(mids, mids[good], rr[good], period=2 * np.pi)
    rr = ndi.gaussian_filter1d(rr, 1.5, mode="wrap")
    return lambda th: np.interp(np.mod(th + np.pi, 2 * np.pi) - np.pi, mids, rr, period=2 * np.pi)


def section(V, F, y):
    """面を高さ y で切った線の点"""
    T = V[F]
    d = T[:, :, 1] - y
    s = d > 0
    mixed = ~(s.all(1) | (~s).all(1))
    out = []
    for t, dd in zip(T[mixed], d[mixed]):
        for a, b in ((0, 1), (1, 2), (2, 0)):
            if (dd[a] > 0) != (dd[b] > 0):
                out.append(t[a] + dd[a] / (dd[a] - dd[b]) * (t[b] - t[a]))
    return np.array(out)


def ring_mesh(c, y, r_mid, r_tube, n=72, m=12, flat=1.0):
    """中心 c（x, z）・高さ y のまわりの輪（角度ごとの半径 r_mid・管の半径 r_tube の関数）"""
    th = np.linspace(-np.pi, np.pi, n, endpoint=False)
    ph = np.linspace(0, 2 * np.pi, m, endpoint=False)
    V = []
    for t in th:
        R, rt = r_mid(t), r_tube(t)
        for p in ph:
            rr = R + rt * np.cos(p)
            V.append((c[0] + rr * np.cos(t), y + rt * flat * np.sin(p), c[1] + rr * np.sin(t)))
    F = []
    for i in range(n):
        for j in range(m):
            a, b = i * m + j, i * m + (j + 1) % m
            c2, d = ((i + 1) % n) * m + j, ((i + 1) % n) * m + (j + 1) % m
            F += [(a, b, c2), (b, d, c2)]
    return np.array(V), np.array(F, np.int64)


def washer_mesh(c, y, r_out, r_in, thick, n=72):
    """中心 c（x, z）・高さ y の、角度ごとの外と内の半径の平たい輪（処女膜）"""
    th = np.linspace(-np.pi, np.pi, n, endpoint=False)
    V = []
    for yy in (y - thick / 2, y + thick / 2):
        for r in (r_out, r_in):
            for t in th:
                V.append((c[0] + r(t) * np.cos(t), yy, c[1] + r(t) * np.sin(t)))
    V = np.array(V)
    lo_o, lo_i, hi_o, hi_i = 0, n, 2 * n, 3 * n
    F = []
    for i in range(n):
        j = (i + 1) % n
        F += [(lo_o + i, lo_i + i, lo_o + j), (lo_o + j, lo_i + i, lo_i + j)]  # 下の面
        F += [(hi_o + i, hi_o + j, hi_i + i), (hi_o + j, hi_i + j, hi_i + i)]  # 上の面
        F += [(lo_o + i, lo_o + j, hi_o + i), (lo_o + j, hi_o + j, hi_o + i)]  # 外のふち
        F += [(lo_i + i, hi_i + i, lo_i + j), (lo_i + j, hi_i + i, hi_i + j)]  # 内のふち
    F = np.array(F, np.int64)
    # 法線を外へ: 下の面は -y を向くように
    a, b, d = V[F[0, 0]], V[F[0, 1]], V[F[0, 2]]
    if np.cross(b - a, d - a)[1] > 0:
        F = F[:, ::-1]
    return V, F


def tube_mesh(P, r, sides=10):
    """中心線 P の管（両端をふさぐ）"""
    P = np.asarray(P, float)
    n = len(P)
    r = np.broadcast_to(np.asarray(r, float), (n,))
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    ref = np.array([1.0, 0, 0]) if abs(T[0][0]) < 0.9 else np.array([0, 1.0, 0])
    N = ref - T[0] * (ref @ T[0])
    N /= np.linalg.norm(N)
    ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    V = []
    for i in range(n):
        N = N - T[i] * (N @ T[i])
        N /= np.linalg.norm(N)
        B = np.cross(T[i], N)
        for a in ang:
            V.append(P[i] + r[i] * (np.cos(a) * N + np.sin(a) * B))
    F = []
    for i in range(n - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            F += [(a, a + sides, b), (b, a + sides, b + sides)]
    V.append(P[0])
    V.append(P[-1])
    s0, s1 = len(V) - 2, len(V) - 1
    for j in range(sides):
        F.append((s0, (j + 1) % sides, j))
        F.append((s1, (n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides))
    return np.array(V), np.array(F, np.int64)


def bezier(P0, P1, P2, n=30):
    t = np.linspace(0, 1, n)[:, None]
    return (1 - t) ** 2 * P0 + 2 * (1 - t) * t * P1 + t ** 2 * P2


def vulva(data, fparts, skinf):
    t0 = time.time()
    gs, sdf_f = skinf
    g = Grid(*VULVA_BOX, gs.h)
    # 皮膚の箱と同じ升目にそろえて、女性の体の距離を切り出す
    off = np.round((g.lo - gs.lo) / gs.h).astype(int)
    g.lo = gs.lo + off * gs.h
    body = sdf_f[off[0]:off[0] + g.shape[0], off[1]:off[1] + g.shape[1], off[2]:off[2] + g.shape[2]]
    g.shape = body.shape
    fr = vulva_frame(fparts)
    X, Y, Z = g.coords()
    yv = interp(Z, fr["yv"])
    wv = interp(Z, fr["wv"])
    h = interp(Z, fr["h"])
    zin = (Z > fr["four"] - 1) & (Z < 120.0)
    # 元の形
    Vv, Fv = fr["vagina"]
    vag_surf = g.surface(Vv, Fv)
    # 腟の壁と内腔: 横断ごとに外の面の中を塗る（下の端は開いている）
    vag = np.zeros(g.shape, bool)
    for j in range(g.shape[1]):
        vag[:, j, :] = ndi.binary_fill_holes(vag_surf[:, j, :])
    vag |= vag_surf
    ure = g.solid(*mm(fparts["FM_urethra"]))
    hip = np.zeros(g.shape, bool)
    for m in data["hip"]:
        hip |= g.solid(*mm(m))
    cav = np.zeros(g.shape, bool)
    for m in data["cavernosum"]:
        cav |= g.solid(*mm(m))
    log(f"  元の形（{time.time() - t0:.0f} 秒）")
    # 陰核: 陰核体（陰核脚の合わさる所から陰核角を経て亀頭へ）と陰核亀頭
    ax = (CLIT_G - CLIT_K) / np.linalg.norm(CLIT_G - CLIT_K)
    side_ax = np.array([1.0, 0, 0])
    third = np.cross(ax, side_ax)
    glans = ellipsoid_mask(g, CLIT_G, [ax, side_ax, third], GLANS_R)
    body_c = catmull([CLIT_J, (CLIT_J + CLIT_K) / 2 + [0, 0.4, 0], CLIT_K, CLIT_G - ax * GLANS_R[0] * 0.6], 10)
    cbody = tube_mask(g, body_c, BODY_R[0], BODY_R[1]) & ~glans
    # 陰核脚: 男性の陰茎脚（陰茎海綿体の左右に分かれた所）の中心を通り、陰核体の付け根へ
    crura = {}
    xs = g.axis(0)
    for side in (-1, 1):
        q = np.argwhere(cav & (side * X > 2.0) & (Z < 99.0))
        P = np.stack([g.axis(k)[q[:, k]] for k in range(3)], 1)
        zs = np.arange(np.ceil(P[:, 2].min() + 1.5), 99.0, 2.0)
        C = np.array([P[np.abs(P[:, 2] - z) < 1.2].mean(0) for z in zs])
        C = smooth_curve(C, 1, 2)
        C = np.concatenate([C, [(C[-1] + CLIT_J) / 2 + [0, -0.5, 1.0], CLIT_J + [side * 1.5, 0, 0.5]]])
        C = resample(catmull(C, 6), 0.8)
        r = np.linspace(CRUS_R[1], CRUS_R[0], len(C))
        crura[side] = tube_mask(g, C, r, r * 0.85) & ~dilate(hip, 0.4, g.h)
        log(f"  陰核脚（{SIDE[side]}）: 後ろの端 {C[0].round(1)} → 陰核体の付け根 {C[-1].round(1)}、長さ {np.linalg.norm(np.diff(C, axis=0), axis=1).sum():.0f}mm")
    cbody &= ~dilate(hip, 0.4, g.h)
    # 小陰唇: 腟前庭の左右のふちから下がる薄いひだ。前の端は陰核亀頭の上をおおう陰核包皮につながる
    lm = {}
    for side in (-1, 1):
        xc = side * (wv + 1.4 - LM_IN * np.maximum(yv - Y, 0))
        m = (np.abs(X - xc) <= LM_T) & (Y <= yv + 0.6) & (Y >= yv - h) & zin & (h > 0.3)
        lm[side] = m
    gb = glans | (cbody & (Z > CLIT_K[2] - 2))
    dg = edt(~gb, g.h)
    hood = (dg >= HOOD_D[0]) & (dg <= HOOD_D[1]) & ((Y > CLIT_G[1] - 1.0) | (Z < CLIT_G[2] - 2.5)) & (Z > 103.0) & (Z < CLIT_G[2] + GLANS_R[0] * 0.8)
    hood &= ~(cbody | glans)
    # 腟前庭: 左右の小陰唇の間のすき間（屋根に外尿道口と腟口が開く）
    xin = wv + 1.4 - LM_IN * np.maximum(yv - Y, 0) - LM_T - 0.2
    vest = (np.abs(X) < xin) & (Y <= yv + 0.2) & (Y >= yv - 0.8 * h) & (Z > fr["four"] + 1) & (Z < fr["front"]) & (h > 0.3)
    vest &= ~dilate(vag_surf | ure, 0.3, g.h)
    # 前庭球
    vrange = {}
    for side in (-1, 1):
        sel = vag & (np.abs(Y - 757.0) < 2.0)
        q = np.argwhere(sel)
        vrange[side] = np.max(side * xs[q[:, 0]])
    bulbs = {}
    for side in (-1, 1):
        pts = []
        for (x, y, z), rx, ry in BULB:
            near_orifice = fr["rim"][:, 2].min() - 4 < z < fr["rim"][:, 2].max() + 4
            x = max(x, vrange[side] + BULB_GAP) if near_orifice else x
            pts.append(((side * x, y, z), rx, ry))
        C = catmull([p for p, _, _ in pts], 8)
        rx = np.interp(np.linspace(0, 1, len(C)), np.linspace(0, 1, len(pts)), [a for _, a, _ in pts])
        ry = np.interp(np.linspace(0, 1, len(C)), np.linspace(0, 1, len(pts)), [b for _, _, b in pts])
        m = tube_mask(g, C, rx, ry)
        m &= ~dilate(vag | ure | lm[side] | cbody | glans | crura[side], 0.4, g.h)
        bulbs[side] = largest(m)
    # 大前庭腺（前庭球の後ろの端）と、腟口のわき（処女膜の外、5時・7時の向き）に開く導管
    rim_c = np.array([fr["cx"], fr["cz"]])
    r_rim = polar(fr["rim"], rim_c)
    gvg, gvg_duct = {}, {}
    for side in (-1, 1):
        c = np.array([side * (max(10.5, vrange[side] + 2.0)), fr["cut"] + 0.8, fr["rim"][:, 2].min() - 4.5])
        m = ellipsoid_mask(g, c, [(0, 0, 1), (1, 0, 0), (0, 1, 0)], GVG_R) & ~dilate(bulbs[side] | vag, 0.3, g.h)
        gvg[side] = m
        th = np.arctan2(-0.75, side * 0.66)  # 後ろ外側
        r = r_rim(th) + 1.8
        end = np.array([rim_c[0] + r * np.cos(th), yv_at(fr, rim_c[1] + r * np.sin(th)) - 0.3, rim_c[1] + r * np.sin(th)])
        start = c + np.array([-side * 2.0, -0.6, 2.6])
        mid = (start + end) / 2 + np.array([side * 0.8, -0.8, 0.0])
        gvg_duct[side] = tube_mesh(resample(bezier(start, mid, end), 0.4), np.linspace(DUCT_R[0], DUCT_R[0] * 0.8, len(resample(bezier(start, mid, end), 0.4))))
        log(f"  大前庭腺（{SIDE[side]}）: 中心 {c.round(1)}、導管の口 {end.round(1)}")
    # 尿道傍腺（尿道の下の端のわき）と、外尿道口のわきに開く導管
    euo = fr["euo"]
    uax = np.array([0, 1.0, -0.25]) / np.linalg.norm([0, 1.0, -0.25])
    pug, pug_duct = {}, {}
    for side in (-1, 1):
        c = euo + np.array([side * 4.9, 2.6, -1.2])
        m = ellipsoid_mask(g, c, [uax, (1, 0, 0), np.cross(uax, (1, 0, 0))], PUG_R) & ~dilate(ure, 0.2, g.h)
        pug[side] = m
        start = c + np.array([-side * 0.4, -1.8, 0.5])
        end = euo + np.array([side * 3.4, -1.0, 1.3])
        P = resample(bezier(start, (start + end) / 2 + [side * 0.3, 0, 0], end), 0.3)
        pug_duct[side] = tube_mesh(P, np.full(len(P), DUCT_R[1]), sides=8)
        log(f"  尿道傍腺（{SIDE[side]}）: 中心 {c.round(1)}、導管の口 {end.round(1)}")
    # 腟口（切り口の帯を包む輪）と処女膜（腟口のすぐ内の、後ろが広い三日月形の薄いひだ）
    sec = section(Vv, Fv, fr["cut"] + 0.05)
    r_o, r_i = polar(sec, rim_c), polar(sec, rim_c, inner=True)
    ring = ring_mesh(rim_c, fr["cut"] - 0.2, lambda t: (r_o(t) + r_i(t)) / 2, lambda t: max((r_o(t) - r_i(t)) / 2 + 0.45, 0.9), flat=0.8)
    yh = fr["cut"] + 0.9
    r_h = polar(section(Vv, Fv, yh), rim_c, inner=True)
    post = -np.pi / 2  # 後ろ（-z）
    width = lambda t: 1.0 + 2.2 * np.clip(np.cos(t - post), 0, None) ** 1.5  # noqa: E731
    hymen = washer_mesh(rim_c, yh, lambda t: r_h(t) + 0.5, lambda t: max(r_h(t) - width(t), 0.8), 0.7)
    # 大陰唇: 陰裂の左右の、皮下脂肪の多いふくらみ（下は皮膚の 0.6mm 内まで、上と外は丸い形で切る）
    deep = vag | ure | cbody | glans | crura[-1] | crura[1] | bulbs[-1] | bulbs[1] | gvg[-1] | gvg[1] | pug[-1] | pug[1] | hip
    inter = lm[-1] | lm[1] | vest | hood
    y0 = interp(Z, PROFILE)
    lmaj = {}
    for side in (-1, 1):
        zz = g.axis(2)
        cxz = interp(zz, [(44, 3.5), (52, 6.5), (65, 8.5), (85, 9.5), (105, 9.5), (122, 9.0), (136, 7.0), (146, 4.0)])
        cyz = interp(zz, [(44, 3.5), (52, 6.0), (65, 7.5), (85, 8.0), (105, 8.5), (122, 9.0), (136, 9.0), (146, 8.0)])
        # 前後の端（前陰唇交連・後陰唇交連）へ細くなる
        rxz = interp(zz, [(41, 0.8), (47, 5.0), (58, 9.0), (125, 9.5), (138, 7.5), (148, 3.8), (154, 0.8)])
        ryz = interp(zz, [(41, 0.8), (47, 5.0), (58, 9.0), (125, 9.0), (138, 7.5), (148, 4.2), (154, 0.8)])
        env = ((X - side * cxz[None, None, :]) / rxz[None, None, :]) ** 2 + ((Y - (y0 + cyz[None, None, :])) / ryz[None, None, :]) ** 2 <= 1
        env &= (Z > 40.0) & (Z < 155.0)
        m = env & (body > 0.6) & (side * X > 0.3) & ~dilate(inter, 0.6, g.h) & ~dilate(deep, 0.6, g.h)
        lmaj[side] = largest(m)
    log(f"  形（{time.time() - t0:.0f} 秒）")
    if CHECK:
        lay = [(body > 0, (235, 215, 195), 1.0), (hip, (215, 205, 175), 1.0), (vag, (200, 90, 150), 0.9), (ure, (240, 220, 60), 1.0),
               (lmaj[-1] | lmaj[1], (240, 180, 120), 0.9), (lm[-1] | lm[1] | hood, (220, 110, 130), 1.0), (vest, (120, 200, 230), 0.8),
               (cbody | glans, (160, 40, 120), 1.0), (crura[-1] | crura[1], (120, 40, 160), 1.0), (bulbs[-1] | bulbs[1], (90, 90, 220), 1.0),
               (gvg[-1] | gvg[1], (40, 180, 90), 1.0), (pug[-1] | pug[1], (20, 140, 60), 1.0)]
        check(g, lay, "vulva", [(0, x) for x in (0, -1.2, -4, -8, -11, -14)] + [(2, z) for z in (58, 64, 70, 78, 86, 92, 100, 108, 116, 124, 134)] +
              [(1, y) for y in (742, 748, 751, 754, 758, 763, 768)])
    parts = []
    for side in (-1, 1):
        s = "R" if side < 0 else "L"
        n = SIDE[side]
        parts.append((f"FM_labium_majus_{s}", f"{n} labium majus", part_mesh(lmaj[side], g, 0.9)))
        parts.append((f"FM_labium_minus_{s}", f"{n} labium minus", part_mesh(lm[side], g, 0.45)))
        parts.append((f"FM_crus_clitoris_{s}", f"{n} crus of clitoris", part_mesh(crura[side], g, 0.5)))
        parts.append((f"FM_bulb_vestibule_{s}", f"{n} bulb of vestibule", part_mesh(bulbs[side], g, 0.5)))
        parts.append((f"FM_greater_vestibular_gland_{s}", f"{n} greater vestibular gland", join(part_mesh(gvg[side], g, 0.4, min_faces=20), gvg_duct[side])))
        parts.append((f"FM_paraurethral_gland_{s}", f"{n} paraurethral gland", join(part_mesh(pug[side], g, 0.3, iterations=3, min_faces=10), pug_duct[side])))
    parts.append(("FM_prepuce_clitoris", "prepuce of clitoris", part_mesh(hood, g, 0.7)))
    parts.append(("FM_vestibule", "vestibule of vagina", part_mesh(vest, g, 0.45)))
    parts.append(("FM_glans_clitoris", "glans of clitoris", part_mesh(glans, g, 0.4)))
    parts.append(("FM_body_clitoris", "body of clitoris", part_mesh(cbody, g, 0.5)))
    parts.append(("FM_vaginal_orifice", "vaginal orifice", ring))
    parts.append(("FM_hymen", "hymen", hymen))
    for pid, name, (V, F) in parts:
        log(f"  {name}: {len(V)} 点 {len(F)} 三角形")
    return parts


def yv_at(fr, z):
    return float(interp(z, fr["yv"]))


SIDE = {-1: "right", 1: "left"}  # 本人の右が -x



# ---------------------------------------------------------------- 3. 子宮腔・子宮内膜

UTERUS_H = 0.3
ENDO_T = 1.8  # 子宮内膜の厚さ（mm）
CAVITY_CORE = 0.72  # 子宮腔: 輪切りのいちばん深い所に対するこの割合より深い所
FUNDUS_WALL = 7.0  # 子宮底の壁の厚さ（mm）


def uterus(fparts):
    """子宮腔: 子宮体と子宮底の形の真ん中の層（模式）。HRA の子宮の内の面は、骨盤に合わせて動かすと外の面に寄って重なるので使わない。
    子宮の長い軸（子宮底へ）に垂直な輪切りごとに、外の面からの距離がその輪切りのいちばん深い所の CAVITY_CORE 以上の所を子宮腔とする
    （前後に平たい子宮では、前頭面に広がる三角形の細いすき間になる）。下は内子宮口（HRA の子宮体の内の面の下の端）まで、上は子宮底の壁を残す。
    子宮内膜: 子宮腔を包む ENDO_T の層"""
    t0 = time.time()
    names = ["FM_uterus_body", "FM_uterus_fundus", "FM_uterus_isthmus", "FM_uterus_cervix"]
    meshes = {n: mm(fparts[n]) for n in names}
    allV = np.concatenate([meshes[n][0] for n in names])
    g = Grid(allV.min(0) - 3, allV.max(0) + 3, UTERUS_H)
    surf = np.zeros(g.shape, bool)
    for n in names:
        surf |= g.surface(*meshes[n])
    surf = dilate(surf, 0.45, g.h)
    U = np.zeros(g.shape, bool)
    for i in range(g.shape[0]):  # 矢状断ごとに塗る（卵管の入る子宮角の穴は外側にあるので、真ん中の断面は閉じる）
        U[i] = ndi.binary_fill_holes(surf[i])
    d = edt(U, g.h)
    # 子宮の長い軸: 子宮峡部の真ん中から子宮底の真ん中へ（子宮は左右に広く平たいので、点の主成分は左右の向きになる）
    bf = np.concatenate([meshes["FM_uterus_body"][0], meshes["FM_uterus_fundus"][0]])
    c0 = bf.mean(0)
    a1 = meshes["FM_uterus_fundus"][0].mean(0) - meshes["FM_uterus_isthmus"][0].mean(0)
    a1 /= np.linalg.norm(a1)
    X, Y, Z = g.coords()
    S = (X - c0[0]) * a1[0] + (Y - c0[1]) * a1[1] + (Z - c0[2]) * a1[2]
    inner_body = shells(*meshes["FM_uterus_body"])[1][0]
    s_os = float(np.percentile((inner_body - c0) @ a1, 2))
    s_top = float(((meshes["FM_uterus_fundus"][0] - c0) @ a1).max())
    sb = np.floor(S / 1.0).astype(np.int32)
    sb = np.broadcast_to(sb, g.shape)
    lab = np.where(U, sb - sb.min() + 1, 0)
    dmax = ndi.maximum(d, lab, index=np.arange(1, lab.max() + 1))
    thr = np.zeros(lab.max() + 1, np.float32)
    thr[1:] = CAVITY_CORE * dmax
    cavity = U & (d >= thr[lab]) & (S > s_os) & (S < s_top - FUNDUS_WALL)
    cavity = largest(cavity)
    endo = dilate(cavity, ENDO_T, g.h) & ~cavity & U & (d > 0.8) & (S > s_os - 1.0)
    log(f"  子宮腔: {cavity.sum() * g.h ** 3 / 1000:.2f} cm³（長い軸 {a1.round(2)}、内子宮口から子宮底まで {s_top - s_os:.0f}mm）、"
        f"子宮内膜 {endo.sum() * g.h ** 3 / 1000:.2f} cm³（{time.time() - t0:.0f} 秒）")
    if CHECK:
        c = np.argwhere(cavity).mean(0) * g.h + g.lo
        check(g, [(U, (225, 170, 180), 1.0), (endo, (240, 160, 60), 0.9), (cavity, (60, 160, 230), 0.9)], "uterus",
              [(0, round(c[0])), (0, round(c[0]) - 8), (0, round(c[0]) + 8), (2, round(c[2])), (2, round(c[2]) + 8), (2, round(c[2]) - 8),
               (1, round(c[1])), (1, round(c[1]) + 4)])
    return [("FM_uterine_cavity", "uterine cavity", part_mesh(cavity, g, 0.35)), ("FM_endometrium", "endometrium", part_mesh(endo, g, 0.35))]


# ---------------------------------------------------------------- 4. 直腸子宮窩

POUCH_H = 0.5
POUCH_FLOOR = 11.0  # 腟の上の端（後腟円蓋）から下へ（mm）: 窩のいちばん低い所
POUCH_TOP = 8.0  # 子宮体の内の面の下の端（内子宮口）から上へ（mm）: 窩の上の端（ここより上は広い腹膜腔）


def pouch(data, fparts):
    """直腸子宮窩: 子宮（子宮体の下部・子宮頚）と腟の上部の後ろ、直腸の前、左右の仙骨子宮靱帯の間の、腹膜の落ちこんだすき間"""
    t0 = time.time()
    front = ["FM_uterus_body", "FM_uterus_isthmus", "FM_uterus_cervix", "FM_uterus_vaginal_part", "FM_vagina"]
    Vs = np.concatenate([mm(fparts[n])[0] for n in front])
    R = [mm(m) for m in data["rectum"] + data["sigmoid"]]
    lo = np.array([-38.0, Vs[:, 1].min() - 2, min(Vs[:, 2].min(), 0) - 25])
    hi = np.array([38.0, Vs[:, 1].max(), Vs[:, 2].max()])
    g = Grid(lo, hi, POUCH_H)
    X, Y, Z = g.coords()
    A = np.zeros(g.shape, bool)
    for n in front:
        V, F = mm(fparts[n])
        surf = g.surface(V, F)
        # 外の面の中（横断ごとに塗る。子宮と腟は上下に長いので横断で閉じる）
        for j in range(g.shape[1]):
            A[:, j, :] |= ndi.binary_fill_holes(dilate(surf[:, j, :], 0.3, g.h))
    rect = np.zeros(g.shape, bool)
    for V, F in R:
        rect |= g.solid(V, F)
    usl = np.zeros(g.shape, bool)
    for n in ("FM_uterosacral_ligament_R", "FM_uterosacral_ligament_L"):
        usl |= g.solid(*mm(fparts[n]))
    vag_top = mm(fparts["FM_vagina"])[0][:, 1].max()
    os_y = shells(*mm(fparts["FM_uterus_body"]))[1][0][:, 1].min()
    floor, top = vag_top - POUCH_FLOOR, os_y + POUCH_TOP

    def hits(mask, axis, sign):
        m = np.flip(mask, axis) if sign < 0 else mask
        acc = np.flip(np.cumsum(np.flip(m, axis), axis) > 0, axis)
        return np.flip(acc, axis) if sign < 0 else acc

    between = hits(A, 2, +1) & hits(rect, 2, -1) & ~A & ~rect
    # 左右は仙骨子宮靱帯の内側まで（靱帯の無い高さでは直腸の幅まで）
    xs = g.axis(0)
    lat = np.zeros(g.shape, bool)
    for j in range(g.shape[1]):
        q = np.argwhere(usl[:, j, :])
        r = np.argwhere(rect[:, j, :])
        for side in (-1, 1):
            cand = [np.min(side * xs[q[:, 0]][side * xs[q[:, 0]] > 0])] if len(q) and (side * xs[q[:, 0]] > 0).any() else []
            if len(r):
                cand.append(np.max(side * xs[r[:, 0]]))
            w = min(cand) if cand else 0
            lat[:, j, :] |= ((side * xs > -0.01) & (side * xs < w))[:, None]
    m = between & lat & (Y > floor) & (Y < top) & ~dilate(usl, 0.5, g.h)
    m = largest(m)
    # 底を丸く: 床のそばでは前後の真ん中のまわりだけ
    m = ndi.binary_opening(m, structure=ndi.generate_binary_structure(3, 1), iterations=6)  # 腟のわきへ垂れる細い所を落とす
    m = largest(m)
    log(f"  直腸子宮窩: y {floor:.1f}〜{top:.1f}（腟の上の端 {vag_top:.1f}・内子宮口 {os_y:.1f}）、{m.sum() * g.h ** 3 / 1000:.2f} cm³（{time.time() - t0:.0f} 秒）")
    if CHECK:
        check(g, [(A, (220, 120, 160), 1.0), (rect, (190, 150, 110), 1.0), (usl, (230, 210, 120), 1.0), (m, (60, 160, 230), 0.8)], "pouch",
              [(0, 0), (0, -6), (0, 6), (1, round(floor) + 3), (1, round((floor + top) / 2)), (2, 45), (2, 55)])
    return [("FM_rectouterine_pouch", "rectouterine pouch", part_mesh(m, g, 0.8))]


# ---------------------------------------------------------------- 5. 乳房後隙

BREAST_H = 0.5
RETRO_MAX = 14.0  # 胸壁からこれより離れた所は乳房後隙に入れない（mm。HRA の乳房は下の方で胸壁から少し浮く）
RETRO_T = 2.0  # 乳房後隙の層の厚さ（mm）


def retromammary(data, fparts):
    """乳房後隙: 乳房（脂肪）の後ろの面と胸壁（大胸筋の筋膜）の前の面の間の薄いすき間（左右）"""
    t0 = time.time()
    wall_m = [mm(m) for m in data["wall"]]
    parts = []
    for s, side in (("R", -1), ("L", 1)):
        fat = mm(fparts[f"FM_breast_fat_{s}"])
        lo, hi = fat[0].min(0) - np.array([6, 6, 20]), fat[0].max(0) + np.array([6, 6, 2])
        g = Grid(lo, hi, BREAST_H)
        F_ = g.solid(*fat)
        # 胸壁（大胸筋・肋骨など）は箱の中の面だけを使う（形全体を細かく分けるとメモリが足りない）
        W = np.zeros(g.shape, bool)
        top = g.lo + np.array(g.shape) * g.h
        for V, F in wall_m:
            T = V[F]
            keep = ((T.max(1) >= g.lo - 2) & (T.min(1) <= top + 2)).all(1)
            if keep.any():
                W |= g.surface(*compact(V, F[keep]))
        # 前後の列ごとに、乳房のいちばん後ろの面より後ろ
        k = np.arange(g.shape[2])[None, None, :]
        f_back = np.where(F_.any(2), np.argmax(F_, axis=2), -1)[:, :, None]
        # 乳房の後ろの面のすぐ後ろの薄い層（乳房と胸壁が重なる所もあるので、すき間の厚さは RETRO_T にそろえる）。胸壁から離れた所（乳房の下の垂れた所など）は除く
        behind = (k < f_back) & (f_back >= 0)
        dF, dW = edt(~F_, g.h), edt(~W, g.h)
        m = behind & (dF > 0) & (dF <= RETRO_T) & (dW <= RETRO_MAX)
        m = largest(ndi.binary_closing(m, iterations=2) & ~F_)
        log(f"  乳房後隙（{SIDE[side]}）: {m.sum() * g.h ** 3 / 1000:.2f} cm³、胸壁までの中央値 {np.median(dW[m]):.1f}mm（{time.time() - t0:.0f} 秒）")
        if CHECK:
            c = np.argwhere(m).mean(0) * g.h + g.lo
            check(g, [(W, (200, 110, 100), 1.0), (F_, (240, 210, 170), 1.0), (m, (60, 160, 230), 0.9)], f"retro-{s}",
                  [(0, round(c[0])), (1, round(c[1])), (1, round(c[1]) + 30)])
        parts.append((f"FM_retromammary_space_{s}", f"{SIDE[side]} retromammary space", part_mesh(m, g, 0.6)))
    return parts


# ---------------------------------------------------------------- 書き出し

ERROR = {"retromammary space": 0.0002, "labium majus": 0.0001, "endometrium": 0.0001}  # 部品の名前（左右を外す）→ scripts/made/index.mjs が形を減らすときのずれ（m）。広くなめらかな形は粗く


def write_parts(parts):
    """部品を書く。--only で一部だけ作ったときは、前に書いたほかの部品を残す"""
    out = []
    file = os.path.join(DIR, "shapes.json")
    new = {pid for pid, _, _ in parts}
    if ONLY is not None and os.path.exists(file):
        out = [p for p in json.load(open(file))["parts"] if p["id"] not in new]
    for pid, name, (V, F) in parts:
        base = name.replace("right ", "").replace("left ", "")
        out.append({"id": pid, "name": name, "error": ERROR.get(base, 0.00005),
                    "positions": [round(float(v), 6) for v in (V / 1000.0).ravel()], "indices": [int(i) for i in F.ravel()]})
    json.dump({"about": "女性の体の外陰部・子宮腔・子宮内膜・直腸子宮窩・乳房後隙の模式の形（scripts/female/shapes.py）", "parts": out},
              open(file, "w"))
    log("書いた", os.path.join(DIR, "shapes.json"), len(out), "部品")


def write_skin(V, F):
    base = json.load(open(os.path.join(DIR, "skin-base.json")))
    json.dump({"about": "女性の体の皮膚（BodyParts3D の皮膚の胸を乳房の前へ出し、陰部を女性の形に作り直したもの。scripts/female/build.mjs と shapes.py）",
               "id": base["id"], "name": base["name"],
               "positions": [round(float(v), 6) for v in (V / 1000.0).ravel()], "indices": [int(i) for i in F.ravel()]},
              open(os.path.join(DIR, "skin.json"), "w"))
    log("書いた", os.path.join(DIR, "skin.json"), len(F), "三角形")


def main():
    data = json.load(open(os.path.join(DIR, "shapes-input.json")))
    fparts = {p["id"]: p for p in json.load(open(os.path.join(DIR, "parts.json")))["parts"]}
    base = json.load(open(os.path.join(DIR, "skin-base.json")))
    want = lambda k: ONLY is None or k in ONLY  # noqa: E731
    if want("skin"):
        log("皮膚の陰部")
        Fbody, sdf_f, gs, (Vs, Fs), (M, wall) = skin(data, mm(base))
        if CHECK:
            check(gs, [(M, (215, 200, 180), 1.0), (Fbody, (230, 150, 130), 0.6), (sdf_f > 0, (120, 60, 40), 0.5)], "skin",
                  [(0, x) for x in (0, -5, -12, -25)] + [(2, z) for z in (40, 55, 70, 90, 110, 130, 150, 165)] + [(1, y) for y in (700, 730, 745, 760)])
        write_skin(Vs, Fs)
        np.savez_compressed(os.path.join(DIR, "skin-female.npz"), lo=gs.lo, h=gs.h, sdf=sdf_f.astype(np.float16))
    parts = []
    if want("vulva"):
        log("外陰部")
        z = np.load(os.path.join(DIR, "skin-female.npz"))
        gs = Grid(SKIN_BOX[0], SKIN_BOX[1], SKIN_H)
        gs.lo = z["lo"]
        parts += vulva(data, fparts, (gs, z["sdf"].astype(np.float32)))
    if want("uterus"):
        log("子宮腔・子宮内膜")
        parts += uterus(fparts)
    if want("pouch"):
        log("直腸子宮窩")
        parts += pouch(data, fparts)
    if want("breast"):
        log("乳房後隙")
        parts += retromammary(data, fparts)
    if parts:
        write_parts(parts)


if __name__ == "__main__":
    main()
