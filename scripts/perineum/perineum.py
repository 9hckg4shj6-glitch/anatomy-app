# 会陰と骨盤の浅い筋・肛門管・内肛門括約筋・坐骨肛門窩・外尿道括約筋・尿道球腺、陰嚢・陰茎包皮・精巣挙筋・精巣鞘膜の形を作る
# （docs/模型とピンの欠け.md 段階3 その4）。
# 元の形は scripts/perineum/export.mjs が data-raw/perineum/input.json に書く（m）。
# 使い方: python3 scripts/perineum/perineum.py [--check]（numpy と scipy。--check は断面の画像を data-raw/perineum/ に書く＝PyMuPDF）
# 出力: data-raw/perineum/parts.json（部品の名前と、parts.bin の中の位置）と parts.bin（Float32 の点 m・Uint32 の三角形）。
# scripts/perineum/index.mjs が Z-Anatomy の部品として読む（Z-Anatomy の精索の位置をもとにするので
# CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "kidney"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "oral"))
import kidney  # noqa: E402
from kidney import load, voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "perineum")
CHECK = "--check" in sys.argv
H = 0.5  # ボクセルの大きさ（mm）
kidney.H = H
# 2つの範囲（mm）: 骨盤底と肛門のまわり・陰茎と陰嚢のまわり
REGIONS = {
    "floor": ((-72.0, 742.0, -8.0), (72.0, 835.0, 122.0)),
    "genital": ((-58.0, 670.0, 55.0), (58.0, 830.0, 212.0)),
}
GROUPS = {
    "floor": ["hip", "sacrum", "coccyx", "symphysis", "puborectalis", "pubococcygeus", "iliococcygeus", "coccygeus", "eas", "obturator",
              "rectum", "bladder", "prostate", "urethra", "cavernosum", "spongiosum", "gluteus"],
    "genital": ["hip", "symphysis", "urethra", "cavernosum", "spongiosum", "glans", "testis", "epididymis", "deferens", "cord",
                "prostate", "eas"],
}


def log(*a):
    print(*a, flush=True)


def surface_points(P, F, step):
    """三角形を辺が step より短くなるまで4つに分け、点を返す（閉じていない形の面も壁として扱うため）"""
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


def voxels(data, region):
    lo, hi = REGIONS[region]
    g = Grid(lo, hi)
    cache = os.path.join(DIR, f"voxels-{region}.npz")
    key = np.array([H, *g.lo, *g.shape, os.path.getmtime(os.path.join(DIR, "input.json"))], float)
    if os.path.exists(cache):
        z = np.load(cache)
        if np.array_equal(z["key"], key):
            return g, {k: z[k] for k in z.files if k != "key"}
    V = {}
    for k in GROUPS[region]:
        t = time.time()
        V[k] = g.solid(data[k])
        log(f"  {region} {k}: {V[k].sum() * H ** 3:.0f} mm³（{time.time() - t:.0f} 秒）")
    np.savez_compressed(cache, key=key, **V)
    return g, V


# ---------------------------------------------------------------- 確かめる絵

def save(img, name, scale=2):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


COLORS = [("hip", (215, 205, 175)), ("sacrum", (215, 205, 175)), ("coccyx", (215, 205, 175)), ("symphysis", (190, 190, 160)),
          ("gluteus", (200, 150, 140)), ("obturator", (170, 110, 100)), ("iliococcygeus", (150, 70, 70)), ("pubococcygeus", (175, 80, 80)),
          ("puborectalis", (200, 90, 90)), ("coccygeus", (140, 60, 60)), ("eas", (230, 60, 60)), ("rectum", (200, 160, 110)),
          ("bladder", (230, 220, 120)), ("prostate", (150, 120, 200)), ("cavernosum", (150, 90, 160)), ("spongiosum", (200, 120, 200)),
          ("glans", (230, 140, 200)), ("urethra", (240, 240, 60)), ("testis", (120, 160, 220)), ("epididymis", (60, 110, 200)),
          ("cord", (120, 200, 160)), ("deferens", (20, 140, 90))]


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

        for key, col in COLORS:
            if key in V:
                paint(V[key], col)
        for m, col in layers:
            paint(m, col, 0.8)
        for i in range(img.shape[0]):
            if int((g.lo[r] + i * H) // 10) != int((g.lo[r] + (i + 1) * H) // 10):
                img[i, ::4] = (120, 120, 200)
        for j in range(img.shape[1]):
            if int((g.lo[c] + j * H) // 10) != int((g.lo[c] + (j + 1) * H) // 10):
                img[::4, j] = (120, 120, 200)
        name = f"check-{tag}-{'xyz'[axis]}{mm:g}.png"
        if axis == 1:
            save(img[::-1], name)  # 上から見て前が上
        else:
            save(img[::-1, ::-1] if axis == 0 else img[::-1], name)  # 矢状断は前が左・前頭断は前から見る


# ---------------------------------------------------------------- 管と帯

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
    P = np.asarray(P, float)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    t = np.arange(0, d[-1] + 1e-9, step)
    if t[-1] < d[-1] - step * 0.3:
        t = np.r_[t, d[-1]]
    return np.stack([np.interp(t, d, P[:, k]) for k in range(3)], 1)


def bezier(P0, P1, P2, n=40):
    t = np.linspace(0, 1, n)[:, None]
    return (1 - t) ** 2 * P0 + 2 * (1 - t) * t * P1 + t ** 2 * P2


def tube(P, rn, rb=None, sides=16, up=None):
    """中心線 P（mm）の管。rn・rb は点ごとの断面の半径（mm。rb を与えると楕円で、rn は up の向き＝帯の幅）。両端はふさぐ。返り値 (点, 三角形)"""
    P = np.asarray(P, float)
    n = len(P)
    rn = np.broadcast_to(np.asarray(rn, float), (n,))
    rb = rn if rb is None else np.broadcast_to(np.asarray(rb, float), (n,))
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    ref = np.asarray(up, float) if up is not None else (np.array([1.0, 0, 0]) if abs(T[0][0]) < 0.9 else np.array([0, 1.0, 0]))
    N = ref - T[0] * np.dot(ref, T[0])
    N /= np.linalg.norm(N)
    ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    V = []
    for i in range(n):
        if up is not None:
            N = ref - T[i] * np.dot(ref, T[i])
        else:
            N = N - T[i] * np.dot(N, T[i])
        N /= np.linalg.norm(N)
        B = np.cross(T[i], N)
        for a in ang:
            V.append(P[i] + rn[i] * np.cos(a) * N + rb[i] * np.sin(a) * B)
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


def taper(n, r, ends=0.55):
    """両端で細る半径（中ほどで r、端で r×ends）"""
    t = np.linspace(0, 1, n)
    return r * (ends + (1 - ends) * np.sin(np.pi * t) ** 0.6)


def mesh_mask(g, V, F):
    """管の形（点 mm）のボクセル（断面の確かめ用）"""
    return g.solid([{"positions": (V / 1000).ravel().tolist(), "indices": F.ravel().tolist()}])


def join(*meshes):
    Vs, Fs, n = [], [], 0
    for V, F in meshes:
        Vs.append(V)
        Fs.append(F + n)
        n += len(V)
    return np.concatenate(Vs), np.concatenate(Fs)


def ellipsoid(c, axes, radii, rings=14, segs=20):
    """中心 c・軸 axes（3本の単位ベクトル）・半径 radii の楕円体（点 mm, 三角形）"""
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
    A = np.stack(axes, 1) * np.asarray(radii)[None, :]
    return np.asarray(c) + V @ A.T, np.array(F, np.int64)


def field(m, sigma=1.0):
    return ndi.gaussian_filter(signed(m), sigma)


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


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def pin(data, name, i=None):
    at = np.array(data["pins"][name], float) * 1000.0
    return at.mean(0) if i is None else at[i]


SIDE = {-1: "right", 1: "left"}  # 本人の右が -x


# ---------------------------------------------------------------- 肛門管・内肛門括約筋・坐骨肛門窩・肛門尾骨靱帯

ANAL_TOP_Y = 781.0  # 肛門直腸接合部（会陰曲のピン、恥骨直腸筋が後ろから引く所）の高さ（mm）
IAS_T = 2.4  # 内肛門括約筋の厚さ（mm）
IAS_LOW = 0.22  # 内肛門括約筋は、肛門管の長さのうち下のこの割合には無い（括約筋間溝より下は外肛門括約筋の皮下部だけ）
FOSSA_FLOOR = 756.0  # 坐骨肛門窩の底（会陰の皮膚の高さ、mm）
FOSSA_FRONT = 54.0  # 坐骨肛門窩の前の端（坐骨結節を結ぶ線より少し前＝尿生殖隔膜の後ろの縁、z mm）
FOSSA_SIDE = 45.0  # 坐骨肛門窩の外側の端（下の部分、正中から mm）
FOSSA_MID = 10.0  # 坐骨肛門窩の内側の端（肛門挙筋と外肛門括約筋の無い低い所では、正中からこの距離、mm）
ACL_W, ACL_T = 4.5, 1.7  # 肛門尾骨靱帯の幅と厚さの半分（mm）


def rectum_center(V, g, y):
    j = int((y - g.lo[1]) / H)
    q = np.argwhere(V["rectum"][:, j, :])
    return np.array([g.axis(0)[q[:, 0]].mean(), y, g.axis(2)[q[:, 1]].mean()])


def anal(V, g, data):
    """肛門管（直腸の、肛門直腸接合部より下の部分）と内肛門括約筋・その軸"""
    A = pin(data, "anus")  # 肛門の輪の真ん中
    J = rectum_center(V, g, ANAL_TOP_Y)
    d = unit(J - A)
    L = float(np.dot(J - A, d))
    X, Y, Z = g.coords()
    s = ((X - A[0]) * d[0] + (Y - A[1]) * d[1] + (Z - A[2]) * d[2]).astype(np.float32)  # 肛門からの軸の向きの距離（mm）
    canal = V["rectum"] & (s < L)
    canal = largest(canal)
    inner = edt(canal)
    ias = canal & (inner <= IAS_T) & (s > IAS_LOW * L) & (s < L - 0.5)
    ias |= dilate(canal, 0.5) & ~canal & (s > IAS_LOW * L) & (s < L - 0.5)
    log(f"  肛門管: 肛門 {A.round(1)} → 接合部 {J.round(1)}、長さ {L:.1f}mm・{canal.sum() * H ** 3:.0f} mm³、内肛門括約筋 {ias.sum() * H ** 3:.0f} mm³")
    return canal, ias, (A, J, d, L)


def ischioanal(V, g, canal):
    """坐骨肛門窩: 肛門挙筋の下・肛門管と外肛門括約筋の外・内閉鎖筋と坐骨（後ろは大殿筋）の内の、何も無い所（左右）"""
    levator = V["puborectalis"] | V["pubococcygeus"] | V["iliococcygeus"] | V["coccygeus"]
    medial = canal | V["rectum"] | V["eas"] | levator
    lateral = V["obturator"] | V["hip"] | V["gluteus"]
    solid = medial | lateral | V["sacrum"] | V["coccyx"] | V["prostate"] | V["bladder"] | V["cavernosum"] | V["spongiosum"]

    def hits(mask, axis, sign):
        """axis の向き sign へ進むと mask に当たるか"""
        m = np.flip(mask, axis) if sign < 0 else mask
        acc = np.flip(np.cumsum(np.flip(m, axis), axis) > 0, axis)  # その所から先（大きい添字の側）に mask がある
        return np.flip(acc, axis) if sign < 0 else acc

    up = hits(levator | V["obturator"], 1, +1)
    xs = g.axis(0)[:, None, None]
    out = {}
    X, Y, Z = g.coords()
    # 肛門と会陰腱中心のまわりの皮膚の下（この模型に形の無い所）も内側の壁とする
    medial = medial | ((np.abs(X) < FOSSA_MID) & (Y < 772))
    # 前の端: 下は尿生殖隔膜の後ろの縁、上は前陥凹として肛門挙筋の下を前へ伸びる
    front = FOSSA_FRONT + np.clip(Y - 764.0, 0, None) * 1.2
    # 外側の端: 下は坐骨結節の内側の面、上は内閉鎖筋へ広がる（坐骨結節と大殿筋の間から外へ漏れないように）
    outer = FOSSA_SIDE + np.clip(Y - 765.0, 0, None) * 0.6
    wall = dilate(lateral, 3.0)  # 坐骨結節と大殿筋の間の細いすき間を外側の壁とみなす
    for side in (-1, 1):
        inward = hits(medial, 0, -side)  # 正中の側
        outward = hits(wall, 0, side)
        back = hits(V["gluteus"] | V["coccyx"] | V["sacrum"] | levator, 2, -1)
        m = ~dilate(solid, 0.5) & up & inward & outward & back & (side * xs > 2) & (Y >= FOSSA_FLOOR) & (Z <= front) & (side * xs <= outer)
        m = open_(m, 2.0)  # 筋の間へ伸びる細い突き出しを除く
        m = largest(m)
        m = close(m, 1.5) & ~solid
        out[side] = m
        log(f"  坐骨肛門窩（{SIDE[side]}）: {m.sum() * H ** 3:.0f} mm³")
    return out


def anococcygeal(V, g, canal, ax, data):
    """肛門尾骨靱帯: 肛門管の後ろ（肛門の少し上）から尾骨の先へ。左右に広い平たい帯"""
    A, J, d, L = ax
    X, Y, Z = g.coords()
    s = (X - A[0]) * d[0] + (Y - A[1]) * d[1] + (Z - A[2]) * d[2]
    # 肛門の輪の後ろの縁（ピンの後ろの2点）の少し下・後ろから
    at = np.array(data["pins"]["anus"]) * 1000.0
    back = at[np.argsort(at[:, 2])[:2]].mean(0)
    P0 = np.array([0.0, back[1] - 1.5, back[2] - 1.5])
    c = np.argwhere(V["coccyx"])
    tip = c[np.argmin(g.axis(1)[c[:, 1]])]
    P2 = np.array([0.0, g.axis(1)[tip[1]] - 0.5, g.axis(2)[tip[2]] + 0.5])
    P1 = (P0 + P2) / 2 + np.array([0, -1.0, -2.0])
    P = resample(bezier(P0, P1, P2), 1.0)
    n = len(P)
    w = np.linspace(ACL_W * 0.75, ACL_W * 1.2, n) * taper(n, 1.0, 0.8)
    log(f"  肛門尾骨靱帯: {P0.round(1)} → 尾骨の先 {P2.round(1)}、長さ {np.linalg.norm(np.diff(P, axis=0), axis=1).sum():.1f}mm")
    return tube(P, w, np.full(n, ACL_T), up=[1, 0, 0])


# ---------------------------------------------------------------- 会陰の浅い筋

MUSCLE_T = 2.2  # 坐骨海綿体筋・球海綿体筋の厚さ（mm）
BULB_LEN = 34.0  # 球海綿体筋が包む、尿道球の後ろの端からの長さ（mm）
STP_R = 2.0  # 浅会陰横筋の太さ（半径 mm）


def lower_half(mask, body, g, lift):
    """body の z の断面ごとの中心より lift だけ上までの mask（筋が下面と両わきをおおう）"""
    out = np.zeros_like(mask)
    ys = g.axis(1)
    for k in range(g.shape[2]):
        b = body[:, :, k]
        if not b.any():
            continue
        yc = ys[np.argwhere(b)[:, 1]].mean()
        out[:, :, k] = mask[:, :, k] & (ys[None, :] < yc + lift)
    return out


def ischiocavernosus(V, g):
    """坐骨海綿体筋: 陰茎脚（左右に分かれた陰茎海綿体）の下面と両わきを包む殻"""
    cav = V["cavernosum"]
    xs = g.axis(0)
    merged = np.where(cav[np.abs(xs) < 1.0].any((0, 1)))[0]
    k_merge = merged.min() if len(merged) else g.shape[2]
    z_merge = g.axis(2)[k_merge]
    others = V["hip"] | V["spongiosum"] | V["puborectalis"] | V["pubococcygeus"] | V["symphysis"]
    out = {}
    for side in (-1, 1):
        crus = cav & (side * xs[:, None, None] > 1.0)
        crus[:, :, k_merge - int(3 / H):] = False
        d = edt(~crus)
        shell = (d > 0.2) & (d <= MUSCLE_T) & ~dilate(others, 0.4) & ~cav  # 切った前の端は陰茎海綿体の中なので除く
        shell = lower_half(shell, crus, g, 1.5)
        m = largest(close(shell, 0.6))
        out[side] = m
        log(f"  坐骨海綿体筋（{SIDE[side]}）: {m.sum() * H ** 3:.0f} mm³（陰茎脚が合わさる所 z {z_merge:.1f}mm）")
    return out


def bulbospongiosus(V, g, data):
    """球海綿体筋: 尿道球（尿道海綿体の後ろの部分）の下面と両わきを包む殻と、会陰腱中心からの起こり"""
    sp = V["spongiosum"]
    q = np.argwhere(sp)
    z0 = g.axis(2)[q[:, 2]].min()
    bulb = sp.copy()
    bulb[:, :, g.index([[0, 0, z0 + BULB_LEN]])[0][2]:] = False
    d = edt(~bulb)
    shell = (d > 0.2) & (d <= MUSCLE_T) & ~dilate(V["cavernosum"] | V["hip"] | V["prostate"], 0.4) & ~sp
    shell = lower_half(shell, bulb, g, 2.0)
    # 会陰腱中心から尿道球の後ろの端の下へ（左右の筋が正中の縫線で合わさる）
    back = q[g.axis(2)[q[:, 2]] < z0 + 2.0]
    B = np.array([0.0, g.axis(1)[back[:, 1]].min() + 2.0, z0 + 3.0])
    PB = pin(data, "perineal-body")
    P = resample(np.stack([PB + np.array([0, 0.5, 0]), B]), 0.5)
    X, Y, Z = g.coords()
    raphe = np.zeros(g.shape, bool)
    for p, r in zip(P, np.linspace(2.0, 3.2, len(P))):
        lo, hi = g.index([p - r - 1]), g.index([p + r + 1])
        sl = tuple(slice(lo[0][k], hi[0][k] + 1) for k in range(3))
        raphe[sl] |= ((X[sl] - p[0]) ** 2 / (r * 1.6) ** 2 + (Y[sl] - p[1]) ** 2 / r ** 2 + (Z[sl] - p[2]) ** 2 / r ** 2) <= 1
    m = largest(close(shell | (raphe & ~sp), 0.6))
    log(f"  球海綿体筋: {m.sum() * H ** 3:.0f} mm³（尿道球の後ろの端 z {z0:.1f}mm・会陰腱中心 {PB.round(1)}）")
    return m


def transverse_perineal(V, g, data):
    """浅会陰横筋: 坐骨結節の内側の面から会陰腱中心へ横に走る細い筋（左右）"""
    PB = pin(data, "perineal-body")
    hip = np.argwhere(V["hip"])
    P = np.stack([g.axis(k)[hip[:, k]] for k in range(3)], 1)
    out = {}
    for side in (-1, 1):
        T = pin(data, "ischial-tuberosity").copy()  # ピンは右だけ
        T[0] = side * abs(T[0])
        near = P[(side * P[:, 0] > 20) & (np.linalg.norm(P - T, axis=1) < 16)]
        S = near[np.argmin(np.linalg.norm(near - PB, axis=1))]
        S = S + unit(PB - S) * 1.5
        E = PB + np.array([side * 3.0, 0.5, 0])
        M = (S + E) / 2 + np.array([0, 1.0, 0])
        C = resample(bezier(S, M, E), 0.8)
        out[side] = tube(C, taper(len(C), STP_R, 0.6), taper(len(C), STP_R * 0.75, 0.6), up=[0, 0, 1])
        log(f"  浅会陰横筋（{SIDE[side]}）: 坐骨結節 {S.round(1)} → 会陰腱中心 {E.round(1)}")
    return out


# ---------------------------------------------------------------- 外尿道括約筋・尿道球腺

EUS_R = 5.0  # 外尿道括約筋の外の半径（mm）
BUG_R = (3.2, 2.8, 2.6)  # 尿道球腺の半径（尿道の向き・左右・前後、mm）
BUG_OFF = (4.6, 2.4)  # 尿道球腺の中心を、膜性部の真ん中から左右・下へ（mm）


def membranous(V, g, data):
    """尿道の膜性部（前立腺の尖から尿道海綿体に入るまで）の中心線（後ろ上から前下へ、mm）。
    この模型の尿道は前立腺を出るとほぼ水平に前へ走り、左右の陰茎脚が合わさる所を通って尿道球に入る"""
    q = np.argwhere(V["urethra"])
    P = np.stack([g.axis(k)[q[:, k]] for k in range(3)], 1)
    inside = V["spongiosum"][tuple(q.T)]
    z0 = pin(data, "apex-of-prostate")[2] - 1.0
    z1 = P[inside, 2].min()
    zs = np.arange(z0, z1 + 0.01, 0.5)
    C = np.array([P[np.abs(P[:, 2] - z) < 0.6].mean(0) for z in zs])
    return smooth_curve(C, 2, 2)


def urethral_sphincter(V, g, C):
    """外尿道括約筋: 膜性部を取り巻く輪（前立腺の尖から尿道球の手前まで）"""
    X, Y, Z = g.coords()
    seg = np.zeros(g.shape, bool)
    for p in resample(C, 0.3):
        seg[tuple(g.index([p])[0])] = True
    d = edt(~seg)
    u = unit(C[-1] - C[0])
    s = (X - C[0][0]) * u[0] + (Y - C[0][1]) * u[1] + (Z - C[0][2]) * u[2]
    L = float(np.dot(C[-1] - C[0], u))
    ring = (d >= 1.3) & (d <= EUS_R) & (s >= -1.0) & (s <= L) & ~V["prostate"] & ~dilate(V["spongiosum"] | V["cavernosum"] | V["hip"], 0.3)
    ring = largest(ring)
    log(f"  外尿道括約筋: 膜性部 {C[0].round(1)} → {C[-1].round(1)}、{ring.sum() * H ** 3:.0f} mm³")
    return ring


def bulbourethral(V, g, C):
    """尿道球腺（左右）と、尿道球の中を前へ下って海綿体部に開く導管"""
    M = C[len(C) // 2]
    u = unit(C[-1] - C[0])  # 尿道の向き（前へ）
    w = unit(np.array([0, -1.0, -0.4]) - u * np.dot([0, -1.0, -0.4], u))  # 尿道の下・後ろ（尿道球の上の面の側）
    ex = np.array([1.0, 0, 0])
    # 尿道海綿体の中の尿道（前へ）
    q = np.argwhere(V["urethra"] & V["spongiosum"])
    U = np.stack([g.axis(k)[q[:, k]] for k in range(3)], 1)
    U = U[U[:, 2] < U[:, 2].min() + 30]
    zs = np.unique(np.round(U[:, 2]))
    Us = np.array([U[np.abs(U[:, 2] - z) < 0.8].mean(0) for z in zs])
    out, masks = {}, []
    for side in (-1, 1):
        c = M + side * BUG_OFF[0] * ex + BUG_OFF[1] * w
        gland = ellipsoid(c, [u, ex, unit(np.cross(u, ex))], BUG_R)
        start = c + u * BUG_R[0] * 0.8
        end = Us[min(len(Us) - 1, int(len(Us) * 0.55))] + np.array([side * 0.8, 0, 0])
        mid = (start + end) / 2 + u * 3.0 + np.array([side * 1.5, 0, 0])
        P = resample(bezier(start, mid, end), 0.5)
        duct = tube(P, np.full(len(P), 0.45), sides=10)
        out[side] = join(gland, duct)
        log(f"  尿道球腺（{SIDE[side]}）: 中心 {c.round(1)}、導管 {len(P) * 0.5:.0f}mm → {end.round(1)}")
    return out


# ---------------------------------------------------------------- 陰嚢・精巣挙筋・精巣鞘膜・陰茎包皮

TV_D = (1.2, 2.0)  # 精巣鞘膜（壁側板）: 精巣と精巣上体の面からの距離（mm）
CREM_D = (3.0, 3.9)  # 精巣挙筋: 精索と精巣の面からの距離（mm）
CREM_TOP = 812.0  # 精巣挙筋の上の端（浅鼡径輪のあたり、mm）
CREM_PERIOD, CREM_BAND = 7.0, 2.2  # 精巣挙筋の輪の間隔と幅（mm）
SCROTUM_IN, SCROTUM_OUT = 5.0, 7.5  # 陰嚢の壁（皮膚と肉様膜）: 中身の面からの距離（mm）
SCROTUM_TOP = 745.0  # 陰嚢の上の端（ここで開いて、精索が上へ出る。mm）
SEPTUM_T = 0.8  # 陰嚢中隔の厚さの半分（mm）
PREPUCE_D = (0.7, 2.6)  # 陰茎包皮: 亀頭の面からの距離（mm）
PREPUCE_BACK, PREPUCE_TIP = 9.0, 4.5  # 包皮: 亀頭冠からこれだけ根もと側から、亀頭の先のこれだけ手前まで（mm）


def in_polygon(poly, pts):
    """2次元の多角形の中か（光線と辺の交わりの偶奇）"""
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    for (x0, y0), (x1, y1) in zip(poly, np.roll(poly, -1, 0)):
        cross = (y0 > y) != (y1 > y)
        xi = x0 + (y - y0) * (x1 - x0) / (y1 - y0 + 1e-12)
        inside ^= cross & (x < xi)
    return inside


def hull_slices(mask, g):
    """横断（y）ごとに、mask を (x, z) の面に映した凸包の中"""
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


def scrotal(V, g):
    """精巣鞘膜（左右）・精巣挙筋（左右）・陰嚢"""
    X, Y, Z = g.coords()
    xs = g.axis(0)[:, None, None]
    penis = V["cavernosum"] | V["spongiosum"] | V["glans"]
    tv, crem, bags = {}, {}, {}
    for side in (-1, 1):
        half = side * xs > 0
        testis = V["testis"] & half
        epi = V["epididymis"] & half
        cord = V["cord"] & half
        duct = V["deferens"] & half
        core = testis | epi
        dt, de = edt(~testis), edt(~epi)
        d = edt(~core)
        top = Y[core].max()
        # 精巣鞘膜: 精巣上体の後ろの縁（精巣から見て精巣上体より向こう）と精索の入る所は包まない
        m = (d >= TV_D[0]) & (d <= TV_D[1]) & ~(dt > de + 2.5) & ~dilate(cord | duct, 2.0) & (Y < top + 3.0)
        tv[side] = largest(m)
        # 精巣挙筋: 精索と精巣・精巣上体をゆるく包む網（斜めの輪）
        inner = core | (cord & (Y < CREM_TOP)) | (duct & (Y < Y[core].max() + 2))
        dc = edt(~inner)
        lat = side * (X - X[core].mean())
        # 2つの向きの斜めの輪が交わる、ゆるい網
        lz = 0.25 * (Z - Z[core].mean())
        loops = (np.mod(Y + 0.5 * lat + lz, CREM_PERIOD) < CREM_BAND) | (np.mod(Y - 0.8 * lat + lz + 1.7, CREM_PERIOD * 1.7) < CREM_BAND * 0.7)
        c = (dc >= CREM_D[0]) & (dc <= CREM_D[1]) & (Y < CREM_TOP) & loops & ~dilate(penis, 0.5)
        crem[side] = c & ~dilate(V["hip"] | V["symphysis"], 0.5)
        # 陰嚢の中身（左右）
        bags[side] = close(dilate(core | (cord & (Y < SCROTUM_TOP)) | (duct & (Y < SCROTUM_TOP)), SCROTUM_OUT), 8.0)
        log(f"  精巣鞘膜（{SIDE[side]}）: {tv[side].sum() * H ** 3:.0f} mm³、精巣挙筋: {crem[side].sum() * H ** 3:.0f} mm³")
    # 左右の中身を横断ごとにまとめて包む1つの袋（左右の間は陰嚢中隔で仕切る）
    # 上の端は開く（上へ少し伸ばした袋で壁の厚さを測ってから切る）
    outer = hull_slices(bags[-1] | bags[1], g) & (Y < SCROTUM_TOP + 8.0)
    outer = ndi.gaussian_filter(signed(close(outer, 3.0)), 3.0) > 0  # 横断ごとの凸包の角を丸める
    outer &= ~dilate(penis, 1.2)
    outer = largest(open_(outer, 2.0))
    wall = outer & (edt(outer) <= SCROTUM_OUT - SCROTUM_IN) & (Y < SCROTUM_TOP)
    outer &= Y < SCROTUM_TOP
    # 陰嚢中隔: 左右の精巣の間の正中の板
    mid = (X[V["testis"] & (xs < 0)].mean() + X[V["testis"] & (xs > 0)].mean()) / 2
    septum = outer & (np.abs(X - mid) <= SEPTUM_T)
    scrotum = wall | septum
    log(f"  陰嚢: 壁 {wall.sum() * H ** 3:.0f} mm³・中隔 {septum.sum() * H ** 3:.0f} mm³（正中 x {mid:.1f}mm）")
    return tv, crem, scrotum


def prepuce(V, g, data):
    """陰茎包皮: 亀頭冠より少し根もと側から亀頭の先の少し手前まで、亀頭を包む二重の皮膚（1枚の殻で示す）"""
    q = np.argwhere(V["glans"])
    P = np.stack([g.axis(k)[q[:, k]] for k in range(3)], 1)
    tip = pin(data, "external-urethral-orifice")
    c = P.mean(0)
    a = unit(tip - c)  # 亀頭の軸: 真ん中から外尿道口へ（この模型の亀頭は形がゆがんでいて、主軸は斜めになる）
    X, Y, Z = g.coords()
    s = (X - c[0]) * a[0] + (Y - c[1]) * a[1] + (Z - c[2]) * a[2]
    s_tip = float(np.dot(tip - c, a))
    s_crown = float(((P - c) @ a).min())
    d = edt(~(V["glans"] | V["cavernosum"] | V["spongiosum"]))
    # 亀頭の軸からの距離（陰茎が曲がるので、遠くの陰茎体を拾わないように）
    R = np.sqrt(np.maximum((X - c[0]) ** 2 + (Y - c[1]) ** 2 + (Z - c[2]) ** 2 - s ** 2, 0))
    near = edt(~V["glans"]) <= PREPUCE_BACK + PREPUCE_D[1]
    m = (d >= PREPUCE_D[0]) & (d <= PREPUCE_D[1]) & (s > s_crown - PREPUCE_BACK) & (s < s_tip - PREPUCE_TIP) & near & (R < 20)
    m = largest(m)
    log(f"  陰茎包皮: 亀頭の軸 {a.round(2)}、亀頭冠 {s_crown:.1f}・先 {s_tip:.1f}mm、{m.sum() * H ** 3:.0f} mm³")
    return m


# ---------------------------------------------------------------- 面と書き出し

ERROR = {"anal canal": 0.1, "internal anal sphincter": 0.06, "ischioanal fossa": 0.15, "anococcygeal ligament": 0.03,
         "ischiocavernosus": 0.06, "bulbospongiosus": 0.06, "superficial transverse perineal muscle": 0.03,
         "external urethral sphincter": 0.05, "bulbourethral gland": 0.02,
         "scrotum": 0.12, "cremaster": 0.06, "tunica vaginalis": 0.06, "prepuce of penis": 0.06}  # index.mjs が形を減らすときのずれ（mm）


def write(parts):
    blobs, entries, offset = [], [], 0
    for name, (Vm, Fm) in parts.items():
        pos = (Vm / 1000.0).astype("<f4").ravel()
        idx = Fm.astype("<u4").ravel()
        base = name.replace("right ", "").replace("left ", "")
        entries.append({"id": "ZG_" + name.replace(" ", "_"), "name": name, "error": ERROR[base], "positions": [offset, len(pos)],
                        "indices": [offset + pos.nbytes, len(idx)]})
        blobs.extend([pos.tobytes(), idx.tobytes()])
        offset += pos.nbytes + idx.nbytes
    with open(os.path.join(DIR, "parts.bin"), "wb") as fh:
        for b in blobs:
            fh.write(b)
    json.dump({"version": 1, "parts": entries}, open(os.path.join(DIR, "parts.json"), "w"), indent=1)
    log("書いた", os.path.join(DIR, "parts.json"), len(entries), "部品")


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    gf, VF = voxels(data, "floor")
    gg, VG = voxels(data, "genital")
    log("骨盤底と肛門", gf.shape)
    canal, ias, ax = anal(VF, gf, data)
    fossa = ischioanal(VF, gf, canal)
    acl = anococcygeal(VF, gf, canal, ax, data)
    ic = ischiocavernosus(VF, gf)
    bs = bulbospongiosus(VF, gf, data)
    stp = transverse_perineal(VF, gf, data)
    C = membranous(VF, gf, data)
    eus = urethral_sphincter(VF, gf, C)
    bug = bulbourethral(VF, gf, C)
    bug_m = {s: mesh_mask(gf, *bug[s]) for s in (-1, 1)}
    eus &= ~dilate(bug_m[-1] | bug_m[1], 0.4)
    log("陰茎と陰嚢", gg.shape)
    tv, crem, scrotum = scrotal(VG, gg)
    prep = prepuce(VG, gg, data)
    if CHECK:
        acl_m = mesh_mask(gf, *acl)
        stp_m = mesh_mask(gf, *stp[-1]) | mesh_mask(gf, *stp[1])
        check(VF, gf, [(canal, (120, 80, 40)), (ias, (250, 140, 40)), (fossa[-1] | fossa[1], (255, 230, 120)), (acl_m, (240, 240, 240)),
                       (ic[-1] | ic[1], (0, 160, 230)), (bs, (0, 200, 120)), (stp_m, (20, 20, 200)), (eus, (255, 0, 200)),
                       (bug_m[-1] | bug_m[1], (0, 230, 230))], "floor",
              [(0, x) for x in (0, -5, -10, -20, -30, -45)] + [(1, y) for y in (756, 760, 765, 770, 776, 782)] +
              [(2, z) for z in (5, 15, 25, 35, 45, 60, 80, 100)])
        check(VG, gg, [(tv[-1] | tv[1], (255, 220, 0)), (crem[-1] | crem[1], (230, 60, 60)), (scrotum, (240, 170, 140)), (prep, (60, 200, 220))],
              "genital", [(0, x) for x in (0, -8, -18, -25)] + [(1, y) for y in (695, 705, 715, 730, 750, 770, 790)] +
              [(2, z) for z in (100, 130, 145, 155, 165, 185)])
    parts = {}
    parts["anal canal"] = keep_big(*mesh_field(field(dilate(canal, 0.4), 0.8), gf))
    parts["internal anal sphincter"] = keep_big(*mesh_field(field(ias, 0.7), gf))
    parts["anococcygeal ligament"] = acl
    parts["bulbospongiosus"] = keep_big(*mesh_field(field(bs, 0.7), gf))
    parts["external urethral sphincter"] = keep_big(*mesh_field(field(eus, 0.7), gf))
    parts["scrotum"] = keep_big(*mesh_field(field(scrotum, 0.8), gg))
    parts["prepuce of penis"] = keep_big(*mesh_field(field(prep, 0.7), gg))
    for side in (-1, 1):
        n = SIDE[side]
        parts[f"{n} ischioanal fossa"] = keep_big(*mesh_field(field(fossa[side], 1.5), gf))
        parts[f"{n} ischiocavernosus"] = keep_big(*mesh_field(field(ic[side], 0.7), gf))
        parts[f"{n} superficial transverse perineal muscle"] = stp[side]
        parts[f"{n} bulbourethral gland"] = bug[side]
        parts[f"{n} cremaster"] = keep_big(*mesh_field(field(crem[side], 0.6), gg, iterations=4), min_faces=40)
        parts[f"{n} tunica vaginalis"] = keep_big(*mesh_field(field(tv[side], 0.7), gg))
    for name, (Vm, Fm) in parts.items():
        log(f"  {name}: {len(Vm)} 点 {len(Fm)} 三角形")
    write(parts)


if __name__ == "__main__":
    main()
