# 腹膜（壁側腹膜・臓側腹膜）・腹膜腔（大腹膜腔・網嚢・網嚢孔・肝腎陥凹）・肝十二指腸間膜の形を作る
# （docs/模型とピンの欠け.md 段階3 その2）。
# 元の形は scripts/peritoneum/export.mjs が data-raw/peritoneum/input.json に書く（m）。
# 使い方: python3 scripts/peritoneum/peritoneum.py [--check]（numpy と scipy。--check は断面の画像を data-raw/peritoneum/ に書く＝PyMuPDF）
# 出力: data-raw/peritoneum/parts.json（部品の名前と、parts.bin の中の位置）と parts.bin（Float32 の点 m・Uint32 の三角形）。
# scripts/peritoneum/index.mjs が Z-Anatomy の部品として読む（Z-Anatomy の腹壁の筋・大網・小網・横行結腸間膜をもとにするので
# CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。
#
# 考え方（1.5mm のボクセル）:
# - 腹腔: 壁（腹壁の筋・腰椎・骨盤・肋骨。すき間を閉じる）に6つの向きのうち5つ以上で当たる所で、横隔膜より下・骨盤底より上。
# - 腹膜の後ろ（と下）: 壁側腹膜は、後腹壁の器官（腎臓・副腎・大血管・尿管・膵臓・十二指腸・上行結腸・下行結腸）の前の面と、
#   骨盤の器官（膀胱・前立腺・精嚢・直腸）の上の面をおおう。前者はそれより後ろ、後者はそれより下を腹膜の外とする。
#   無漿膜野（冠状間膜のピンの輪の中）と下大静脈の溝のまわりの肝臓の後ろも外。
# - 袋 = 腹腔から腹膜の外と壁を除いた所。袋の面が壁側腹膜、腹膜内器官の面（1mm 外）のうち袋の中にある所が臓側腹膜。
# - 腹膜腔 = 袋の中で、腹膜内器官と間膜（大網・小網・横行結腸間膜・腸間膜）より外の所。この模型は器官の間のすき間（脂肪など）が
#   広いので、本当はごく狭いすき間を広く見せる（模式）。網嚢・網嚢孔・肝腎陥凹を分け、残りを大腹膜腔とする。
# - 網嚢: 胃と小網の後ろ・膵臓と左の腎臓の前・横行結腸間膜の上・脾臓まで。仕切り（胃・小網・大網・横行結腸間膜・脾臓・膵臓・
#   肝臓・十二指腸・肝十二指腸間膜）を閉じて、胃の後ろの種から仕切りを越えずに広げた所。
# - 網嚢孔: 肝十二指腸間膜（前）と下大静脈（後ろ）の間、尾状葉（上）と十二指腸上部（下）の間の、網嚢と大腹膜腔をつなぐ所。
# - 肝十二指腸間膜: 肝門から十二指腸上部までの門脈・固有肝動脈・総胆管を包み、小網の右の縁に続く2枚の膜の間の立体。
# - 肝腎陥凹: 肝臓の右葉の下の面と右の腎臓の前の間の、腹膜腔のくぼみ。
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
DIR = os.path.join(ROOT, "data-raw", "peritoneum")
CHECK = "--check" in sys.argv
H = 1.5  # ボクセルの大きさ（mm）
kidney.H = H
LO = np.array([-150.0, 730.0, -15.0])  # 範囲（mm）
HI = np.array([150.0, 1215.0, 230.0])
WALL_CLOSE = 10.0  # 壁のすき間（白線・肋骨の間・筋の間）を閉じる広さ（mm）
WALL_GAP = 1.0  # 袋は壁からこれより離す（mm）
RETRO_CLOSE = 6.0  # 腹膜の外どうしのすき間を閉じる広さ（mm）
RETRO_MARGIN = 1.5  # 後腹壁の器官の前・骨盤の器官の上から、これだけ外へ腹膜の外を広げる（mm）
SAC_MIN = 3.0  # 袋は腹膜内器官のまわりのこの距離を必ず含む（mm）
INTRA_KEEP = 6.0  # 腹膜内器官のまわりのこの距離は腹膜の外にしない（mm。網嚢・肝腎陥凹などのすき間を見えるようにする）
VISCERAL = 1.0  # 臓側腹膜は腹膜内器官の面からこれだけ外（mm）
BARE_DEPTH = 15.0  # 無漿膜野: 冠状間膜の輪の面からこの距離まで（mm）
INTRA = ["liver", "stomach", "spleen", "gallbladder", "small", "cecum", "transverse", "sigmoid"]
BEHIND = ["kidney", "vessels", "pancreas", "duodenum", "ascending", "descending"]  # 腹膜の後ろ
BELOW = ["pelvic", "rectum"]  # 腹膜の下
FOLDS = ["greater", "lesser", "mesocolon", "mesentery"]
HDL_BELOW = 3.0  # 肝十二指腸間膜: 十二指腸の上端からこれだけ下まで（mm）
HDL_WRAP = 4.0  # 肝十二指腸間膜: 門脈・固有肝動脈・総胆管を包む厚さ（mm）
HDL_REACH = 12.0  # 肝十二指腸間膜: 小網のうちこの距離の所をつなぐ（mm）
HDL_CLOSE = 5.0
FORAMEN_SLACK = 8.0  # 網嚢孔: 肝十二指腸間膜と下大静脈からの距離の和が、いちばん狭い所よりこれだけ広い所まで（mm）
BURSA_OPEN = 1.5  # 網嚢: 細いつながりを切る（mm）
RECESS_D = 14.0  # 肝腎陥凹: 肝臓と右の腎臓の両方からこの距離まで（mm）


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
        """閉じた形の中と、面の点（閉じていない膜も壁になるように）"""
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
        return np.clip(np.floor((pts - self.lo) / H).astype(int), 0, np.array(self.shape) - 1)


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


def shadow(mask, axis, toward_low):
    """mask の点から axis の向きに（toward_low なら小さい方へ）たどった所（mask を含む）"""
    if toward_low:
        return np.flip(np.logical_or.accumulate(np.flip(mask, axis), axis=axis), axis)
    return np.logical_or.accumulate(mask, axis=axis)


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


def sample(field, grid, pts):
    return field[tuple(grid.index(pts).T)]


# ---------------------------------------------------------------- ボクセル

def voxels(data, g):
    cache = os.path.join(DIR, "voxels.npz")
    key = np.array([H, *g.lo, *g.shape, os.path.getmtime(os.path.join(DIR, "input.json"))], float)
    if os.path.exists(cache):
        z = np.load(cache)
        if np.array_equal(z["key"], key):
            return {k: z[k] for k in z.files if k != "key"}
    V = {}
    for k, meshes in data.items():
        t = time.time()
        V[k] = g.solid(meshes)
        log(f"  {k}: {V[k].sum() * H ** 3 / 1000:.0f} mL（{time.time() - t:.0f} 秒）")
    np.savez_compressed(cache, key=key, **V)
    return V


# ---------------------------------------------------------------- 腹腔と袋

def in_polygon(poly, pts):
    """2次元の多角形の中か（光線と辺の交わりの偶奇）"""
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    for (x0, y0), (x1, y1) in zip(poly, np.roll(poly, -1, 0)):
        cross = (y0 > y) != (y1 > y)
        xi = x0 + (y - y0) * (x1 - x0) / (y1 - y0 + 1e-12)
        inside ^= cross & (x < xi)
    return inside


def bare_area(g, liver):
    """無漿膜野: 冠状間膜のピンの輪（肝臓の後ろ上）の中の肝臓の面の近く"""
    pins = json.load(open(os.path.join(ROOT, "content", "pins.json")))
    pins = pins.get("pins", pins)
    loop = np.array(pins["coronary-ligament-of-liver"]["at"]) * 1000.0
    c = loop.mean(0)
    # 輪の面（主成分の小さい向き）に写して、輪の中かを2次元で調べる
    _, _, vt = np.linalg.svd(loop - c)
    u, v, n = vt[0], vt[1], vt[2]
    poly = np.stack([(loop - c) @ u, (loop - c) @ v], 1)
    idx = np.argwhere(dilate(liver, 3.0) & ~erode(liver, 6.0))
    P = g.lo + (idx + 0.5) * H
    # 輪の面から遠い所（肝臓の反対側の面）は入れない
    inside = in_polygon(poly, np.stack([(P - c) @ u, (P - c) @ v], 1)) & (np.abs((P - c) @ n) < BARE_DEPTH)
    m = np.zeros(g.shape, bool)
    m[tuple(idx[inside].T)] = True
    return m


def cavity(V, g):
    W = V["wall"]
    Wc = close(W | V["diaphragm"] | V["floor"], WALL_CLOSE)
    hits = np.zeros(g.shape, np.int8)
    for ax in range(3):
        hits += shadow(Wc, ax, False).astype(np.int8) + shadow(Wc, ax, True).astype(np.int8)
    # 横隔膜より下: 縦の列ごとに横隔膜のいちばん上より下（横隔膜の無い列＝正中の継ぎ目や裂孔は、いちばん近い列の高さ）。
    # 骨盤底より上: 骨盤底のある列ではそのいちばん下より上
    D = V["diaphragm"]
    has = D.any(axis=1)
    top = np.where(has, D.shape[1] - 1 - np.argmax(D[:, ::-1, :], axis=1), -1)
    near = ndi.distance_transform_edt(~has, return_distances=False, return_indices=True)
    top = top[near[0], near[1]]
    below_d = np.arange(D.shape[1])[None, :, None] <= top[:, None, :]
    above_f = shadow(V["floor"], 1, False) | ~V["floor"].any(axis=1, keepdims=True)
    inside = below_d & above_f
    A = (hits >= 5) & ~Wc & inside
    intra = np.zeros(g.shape, bool)
    for k in INTRA:
        intra |= V[k]
    A = largest(A | (intra & ~W), intra)
    log(f"  腹腔 {A.sum() * H ** 3 / 1000:.0f} mL")
    return A, inside, intra


def retro(V, g, A, intra):
    """腹膜の外（後腹壁の器官より後ろ・骨盤の器官より下）"""
    behind = np.zeros(g.shape, bool)
    for k in BEHIND:
        behind |= V[k]
    below = V["pelvic"] | V["rectum"]
    R = shadow(dilate(behind, RETRO_MARGIN), 2, True) | shadow(dilate(below, RETRO_MARGIN), 1, True)
    R = close(R, RETRO_CLOSE)
    R |= bare_area(g, V["liver"])
    R &= ~dilate(intra, INTRA_KEEP) | behind | below
    return R & A


def sac_of(V, g, A, R, intra, inside):
    walls = V["wall"] | V["diaphragm"] | V["floor"]
    S = A & ~R & ~dilate(walls, WALL_GAP)
    S = close(open_(S, 3.0), 4.0)
    # 腹膜内器官のまわり SAC_MIN は必ず袋に入れる（器官が壁や腹膜の後ろの器官に接する所・この模型で肝臓が横隔膜や肋骨に少し
    # めりこむ所でも、壁側腹膜が器官を切らないように。横隔膜より上・骨盤底より下には出さない）
    S |= dilate(intra, SAC_MIN) & inside & ~(V["kidney"] | V["vessels"])
    S = largest(S, intra)
    S = ndi.binary_fill_holes(S)
    log(f"  袋 {S.sum() * H ** 3 / 1000:.0f} mL")
    return S


# ---------------------------------------------------------------- 肝十二指腸間膜・腹膜腔・網嚢・網嚢孔・肝腎陥凹

def hepatoduodenal(V, g, triad, ivc):
    """門脈・固有肝動脈・総胆管の、肝門より下・十二指腸上部より上の所を包み、小網の右の部分とつないだ立体"""
    Y = g.axis(1)[None, :, None]
    liver = V["liver"] | V["caudate"]
    y_duo = g.axis(1)[np.argwhere(V["duodenum"])[:, 1].max()]
    T = triad & ~dilate(liver, 1.5) & (Y > y_duo - HDL_BELOW)
    T = largest(T)
    core = dilate(T, HDL_WRAP) | (V["lesser"] & dilate(T, HDL_REACH))
    L = close(core, HDL_CLOSE) & ~liver & ~V["duodenum"] & ~ivc & ~V["stomach"] & (Y > y_duo - HDL_BELOW)
    L = largest(L)
    lo, hi = g.axis(1)[np.argwhere(L)[:, 1].min()], g.axis(1)[np.argwhere(L)[:, 1].max()]
    log(f"  肝十二指腸間膜 {L.sum() * H ** 3 / 1000:.1f} mL（高さ {lo:.0f}〜{hi:.0f} mm、十二指腸の上端 {y_duo:.0f}）")
    return L


def cavity_parts(V, g, S, R, intra, hdl, ivc):
    X = g.axis(0)[:, None, None]
    Y = g.axis(1)[None, :, None]
    solid = intra | hdl
    for k in FOLDS:
        solid |= V[k]
    cav = S & ~dilate(solid, 0.75)
    log(f"  腹膜腔 {cav.sum() * H ** 3 / 1000:.0f} mL")
    # 網嚢孔: 肝十二指腸間膜と下大静脈の間（2つからの距離の和が最も小さい所の近く）
    dL, dI = edt(~hdl), edt(~ivc)
    both = dL + dI
    gap = both[S & ~hdl & ~ivc & (dL < 20) & (dI < 20)].min()
    hy = np.argwhere(hdl)[:, 1]
    # 下は十二指腸の上端、上は尾状葉の下端まで。腹膜腔の中だけにすると、いちばん狭い所が切れて2つに分かれるので、袋の中で取る
    y_top = g.axis(1)[np.argwhere(V["caudate"])[:, 1].min()] + 3.0
    F0 = S & (both <= gap + FORAMEN_SLACK) & ~hdl & ~ivc & ~V["liver"] & ~V["duodenum"] & (Y >= g.axis(1)[hy.min()]) & (Y <= y_top)
    F0 = largest(F0)
    fx = g.axis(0)[np.argwhere(F0)[:, 0]].mean()
    log(f"  網嚢孔 {F0.sum() * H ** 3 / 1000:.2f} mL（すき間 {gap:.1f} mm、x {fx:.0f}）")
    # 網嚢: 前（胃・小網・肝十二指腸間膜・尾状葉・大網）より後ろ、後ろ（膵臓・腎臓・大血管・横隔膜・脾臓・腹膜の後ろ）より前、
    # 下（横行結腸間膜・横行結腸・十二指腸・膵臓）より上、網嚢孔より左
    front = V["stomach"] | V["lesser"] | hdl | V["caudate"] | V["greater"]
    back = R | V["pancreas"] | V["kidney"] | V["vessels"] | V["diaphragm"] | V["spleen"]
    below = V["mesocolon"] | V["transverse"] | V["duodenum"] | V["pancreas"]
    cand = cav & ~F0 & shadow(front, 2, True) & shadow(back, 2, False) & shadow(below, 1, False) & (X > fx)
    cand = open_(cand, BURSA_OPEN)
    bursa = largest(cand, dilate(F0, 3.0)) if (cand & dilate(F0, 3.0)).any() else largest(cand)
    log(f"  網嚢 {bursa.sum() * H ** 3 / 1000:.0f} mL")
    # 肝腎陥凹: 肝臓と右の腎臓の両方に近い所
    kid_r = V["kidney"] & (X < 0)
    # 腎臓の前（腎臓の後ろの面より前）だけ。腎臓の上の端の後ろ・上は、無漿膜野と腹膜の後ろに続くので入れない
    rec = cav & ~bursa & ~F0 & (edt(~V["liver"]) <= RECESS_D) & (edt(~kid_r) <= RECESS_D) & (X < -20) & shadow(kid_r, 2, False)
    rec = largest(rec)
    log(f"  肝腎陥凹 {rec.sum() * H ** 3 / 1000:.0f} mL")
    return cav, bursa, F0, rec


def visceral(V, g, S, bare, ivc):
    """腹膜内器官ごとの面（VISCERAL 外）のうち、無漿膜野・下大静脈の溝・胆嚢と肝臓の接する所・袋の外を除く"""
    out = []
    dIvc = edt(~ivc)
    bare_d = dilate(bare, 2.0)
    for k in INTRA:
        f = ndi.gaussian_filter(signed(V[k]) + VISCERAL, 1.0)
        Vt, Ft = mesh_field(f, g)
        C = Vt[Ft].mean(1)
        drop = sample(bare_d, g, C) | (sample(dIvc, g, C) < 2.5) | ~sample(dilate(S, 2.0), g, C)
        if k == "gallbladder":
            drop |= sample(edt(~V["liver"]), g, C) < 2.5
        if k == "liver":
            drop |= sample(edt(~V["gallbladder"]), g, C) < 2.5
        Vt, Ft = keep_big(*compact(Vt, Ft[~drop]), min_faces=50)
        log(f"    {k}: {len(Ft)} 三角形")
        out.append((Vt, Ft))
    n = 0
    Fs = []
    for Vt, Ft in out:
        Fs.append(Ft + n)
        n += len(Vt)
    return np.concatenate([v for v, _ in out]), np.concatenate(Fs)


# ---------------------------------------------------------------- 確かめる絵

def save(img, name, scale=3):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


COLORS = [("wall", (205, 195, 165)), ("diaphragm", (170, 90, 80)), ("floor", (170, 90, 80)), ("liver", (150, 80, 60)), ("stomach", (230, 170, 120)),
          ("spleen", (120, 40, 90)), ("gallbladder", (60, 160, 60)), ("small", (240, 200, 170)), ("cecum", (200, 140, 80)),
          ("transverse", (210, 150, 90)), ("sigmoid", (190, 130, 80)), ("kidney", (170, 60, 60)), ("vessels", (60, 60, 200)),
          ("pancreas", (240, 220, 100)), ("duodenum", (250, 180, 60)), ("ascending", (180, 120, 70)), ("descending", (180, 120, 70)),
          ("rectum", (160, 100, 60)), ("pelvic", (230, 230, 60)), ("mesentery", (100, 200, 200)), ("greater", (0, 200, 100)),
          ("lesser", (255, 0, 255)), ("mesocolon", (0, 120, 255)), ("porta", (0, 0, 0))]


def check(V, g, layers, tag):
    """断面: 矢状断（x）・横断（y）・前頭断（z）。layers は [(mask, 色)]（器官の上に重ねる）"""
    cuts = [(0, x) for x in (-45, -25, 0, 30, 60)] + [(1, y) for y in (1120, 1085, 1060, 1030, 960, 880, 820)] + [(2, z) for z in (70, 110, 150)]
    for axis, mm in cuts:
        k = int((mm - g.lo[axis]) / H)
        r, c = {0: (1, 2), 1: (2, 0), 2: (1, 0)}[axis]
        img = np.full((g.shape[r], g.shape[c], 3), 250, np.uint8)

        def paint(m, col, alpha=1.0):
            sl = np.take(m, k, axis=axis)
            sl = sl if [a for a in range(3) if a != axis] == [r, c] else sl.T
            img[sl] = (alpha * np.array(col) + (1 - alpha) * img[sl]).astype(np.uint8)

        for m, col in layers[:1]:
            paint(m, col)
        for key, col in COLORS:
            paint(V[key], col)
        for m, col in layers[1:]:
            paint(m, col, 0.75)
        save(img[::-1], f"check-{tag}-{'xyz'[axis]}{mm}.png")


def meshes(V, g, S, intra, hdl, cav, bursa, F0, rec, bare, ivc):
    """部品の面。返り値 {名前: (点 mm, 三角形)}"""
    solid = intra | hdl
    for k in FOLDS:
        solid |= V[k]
    sS = ndi.gaussian_filter(signed(S), 1.0)
    out = {}
    out["parietal peritoneum"] = keep_big(*mesh_field(sS, g))
    log("  臓側腹膜")
    out["visceral peritoneum"] = visceral(V, g, S, bare, ivc)
    # 腹膜腔: 壁側腹膜と腹膜内器官・間膜の間（腹膜の部品は強調したときだけ描くので、面が壁側腹膜・臓側腹膜と重なってもよい）
    fcav = ndi.gaussian_filter(np.minimum(signed(S), edt(~solid) - 0.75), 1.0)
    fcav = np.where(cav | dilate(cav, 1.5), fcav, -1.0)
    out["peritoneal cavity"] = keep_big(*mesh_field(fcav, g))
    for name, m in (("omental bursa", bursa), ("hepatorenal recess", rec)):
        out[name] = keep_big(*mesh_field(np.minimum(fcav, ndi.gaussian_filter(signed(m), 1.0)), g), min_faces=50)
    out["omental foramen"] = keep_big(*mesh_field(ndi.gaussian_filter(signed(F0), 1.0), g), min_faces=50)
    out["hepatoduodenal ligament"] = keep_big(*mesh_field(ndi.gaussian_filter(signed(hdl), 1.0), g))
    for name, (Vm, Fm) in out.items():
        log(f"  {name}: {len(Vm)} 点 {len(Fm)} 三角形")
    return out


ERROR = {"parietal peritoneum": 0.4, "visceral peritoneum": 0.3, "peritoneal cavity": 0.4, "omental bursa": 0.2, "omental foramen": 0.1,
         "hepatorenal recess": 0.2, "hepatoduodenal ligament": 0.15}  # index.mjs が形を減らすときのずれ（mm）


def write(parts):
    blobs, entries, offset = [], [], 0
    for name, (Vm, Fm) in parts.items():
        pos = (Vm / 1000.0).astype("<f4").ravel()
        idx = Fm.astype("<u4").ravel()
        entries.append({"id": "ZR_" + name.replace(" ", "_"), "name": name, "error": ERROR[name], "positions": [offset, len(pos)],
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
    g = Grid(LO, HI)
    log("ボクセル", g.shape)
    V = voxels(data, g)
    triad = g.solid([m for m in data["porta"] if m["name"].lower() != "common hepatic artery"])
    ivc = g.solid([m for m in data["vessels"] if m["name"].lower() == "inferior vena cava"])
    A, inside, intra = cavity(V, g)
    R = retro(V, g, A, intra)
    S = sac_of(V, g, A, R, intra, inside)
    bare = bare_area(g, V["liver"])
    hdl = hepatoduodenal(V, g, triad, ivc)
    cav, bursa, F0, rec = cavity_parts(V, g, S, R, intra, hdl, ivc)
    if CHECK:
        check(V, g, [(A, (225, 235, 250)), (R & ~S, (150, 150, 150)), (cav, (120, 170, 235)), (bursa, (240, 120, 40)), (F0, (220, 0, 0)),
                     (rec, (0, 160, 80)), (hdl, (255, 0, 200)), (bare, (60, 60, 60))], "sac")
    write(meshes(V, g, S, intra, hdl, cav, bursa, F0, rec, bare, ivc))


if __name__ == "__main__":
    main()
