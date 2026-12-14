# 脳と脊髄の膜（硬膜・硬膜下腔・くも膜・くも膜下腔・軟膜・くも膜顆粒）と、嗅神経（I）を分けた嗅球・嗅索・嗅糸の形を作る
# （docs/模型とピンの欠け.md 段階3 その1）。
# 元の形は scripts/meninges/export.mjs が data-raw/meninges/input.json に書く（m）。
# 使い方: python3 scripts/meninges/meninges.py [--check]（numpy と scipy。--check は断面の画像を data-raw/meninges/ に書く＝PyMuPDF）
# 出力: data-raw/meninges/parts.json（部品の名前と、parts.bin の中の位置）と parts.bin（Float32 の点 m・Uint32 の三角形）。scripts/meninges/index.mjs が Z-Anatomy の部品として読む
# （大脳鎌・小脳テント・静脈洞・脊髄・嗅神経など Z-Anatomy の形をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。
#
# 考え方:
# - 頭（0.5mm のボクセル）: 頭蓋骨の中（6つの向きのうち5つ以上で骨に当たる所。大後頭孔の高さより上）を頭蓋腔とする。
#   骨からの距離 dS、硬膜の仕切り（骨・大脳鎌・小脳テント・上矢状静脈洞・横静脈洞）からの距離 dD、脳の面からの距離 dP の場を作り、
#   骨の側から順に 硬膜（dS が DURA まで。形は厚さのまん中の面）→ 硬膜下腔 → くも膜（dD が ARACH の面）→ くも膜下腔 → 軟膜（dP が PIA の面）とする。
#   膜は1枚の閉じた面（袋）、腔は2つの面ではさんだ立体（アプリでは膜も腔も透かして重ねて見せるので、厚さは描かない）。
#   すき間が狭い所（骨と脳の間が数 mm）は、層の厚さをすき間の割合で縮める（t = min(mm, 割合 × すき間)）。
#   脳の面: 脳の語の形を合わせ、脳の外のすき間のうち、骨のすぐ内の空所とつながり骨から 15mm（大脳鎌・小脳テントから 6mm）より浅い所を
#   くも膜下腔（溝の入り口と脳の底の槽）とし、それ以外（脳室や脳の模型の中のすき間）は脳の側に入れる。軟膜はこの面に沿う（溝に入る）。
# - 脊髄（0.5mm のボクセル）: Z-Anatomy の脊髄硬膜は脊髄の面にほぼ張り付き、脊髄の下端（第2腰椎）で終わるので作り直す。
#   椎骨を 6mm 閉じた形の各高さの穴（椎孔）に楕円を当てはめ、穴の取れない高さは上下からなめらかに補い、
#   その 0.8 倍（後ろの硬膜上腔を広く）を硬膜の袋とする。袋は大後頭孔から第2仙椎の高さまで（下の端は丸める。腰椎槽）。
#   袋の中を 硬膜（0.8mm）→ 硬膜下腔 → くも膜 → くも膜下腔、脊髄（と延髄の下の端）の面に軟膜。
# - くも膜顆粒: 上矢状静脈洞の左右に、くも膜の面から洞の中へ突き出すきのこ形（柄と頭）を、洞に沿って間をあけて並べる。
# - 嗅神経（I）: Z-Anatomy の形は嗅糸・嗅球・嗅索（と後ろの嗅条）が1つ。0.2mm のボクセルで太さを測り、前の太い所を嗅球、
#   その下へ下りる細い糸（0.7mm の球が通らない所）を嗅糸（嗅神経の語の部品）、後ろを嗅索とし、三角形を分けて切り口をふさぐ。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "kidney"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
import kidney  # noqa: E402
from kidney import boundary_loops, cap, load, voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "meninges")
CHECK = "--check" in sys.argv
H = 0.5  # ボクセルの大きさ（mm）
# 頭の層（骨・硬膜の仕切りからの距離、mm と すき間に対する割合）
DURA = (1.0, 0.30)
SUBDURAL = ((1.1, 0.34), (1.5, 0.46))
ARACH = (1.7, 0.52)
SUBARACH = (1.85, 0.57)
PIA = (0.3, 0.10)  # 脳の面からの距離
PIA_IN = (0.45, 0.15)  # くも膜下腔の内側の面（軟膜から少し離す）
OPEN_R = 3.5  # 頭蓋腔から、これ（mm）の2倍より細い通り道でしかつながらない所を切る（頭蓋底の孔・すき間からのはみ出し）
DEEP = 15.0  # 骨からこれより浅い脳の外のすき間をくも膜下腔に（mm。溝の入り口と脳の底の槽が入り、脳の中のすき間は入らない）
DEEP_PART = 6.0  # 大脳鎌・小脳テント・静脈洞からこれより近いすき間も（大脳縦裂。脳梁の下の側脳室は入らない）
# 脊髄の層（硬膜の袋の面から内への距離、mm）
SP_DURA = 0.8
SP_SUBDURAL = (0.9, 1.25)
SP_ARACH = 1.4
SP_SUBARACH = 1.55
SP_PIA = 0.3
SP_PIA_IN = 0.45
SAC_SCALE = 0.8  # 椎孔の楕円に対する硬膜の袋の大きさ
SAC_FRONT = 0.12  # 袋の中心を椎孔の前後の半径のこの割合だけ前へ（後ろの硬膜上腔が広い）
SAC_CORD = 2.6  # 袋は脊髄からこの距離（mm）より内に入らない
CANAL_CLOSE = 6.0  # 椎孔を取るために椎骨を閉じる広さ（mm）
SAC_END = 12.0  # 袋の下の端を丸める長さ（mm）
# くも膜顆粒
GRAN_N = 9  # 左右それぞれの数
GRAN_STALK = 0.55  # 柄の半径（mm）
GRAN_HEAD = 1.35  # 頭の半径（mm）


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
        m = np.zeros(self.shape, bool)
        for mesh in meshes:
            P, F = load(mesh)
            if (P.max(0) < self.lo).any() or (P.min(0) > self.lo + np.array(self.shape) * H).any():
                continue
            m |= ndi.binary_fill_holes(voxelize(P, F, self.lo, self.shape))
        return m

    def mark(self, meshes):
        m = np.zeros(self.shape, bool)
        for mesh in meshes:
            P, F = load(mesh)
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


def smooth(f, s=1.0):
    return ndi.gaussian_filter(f, s)


def thick(t, gap):
    mm, frac = t
    return np.minimum(mm, frac * gap)


def dilate(mask, r):
    return edt(~mask) <= r


def erode(mask, r):
    return edt(mask) > r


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


def face_normals(V, F):
    n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def compact(V, F):
    used = np.unique(F)
    remap = -np.ones(len(V), dtype=np.int64)
    remap[used] = np.arange(len(used))
    return V[used], remap[F]


def drop_cap(V, F, y, top):
    """切った高さ y の平らなふた（上 top=True なら y より上、下なら y より下の、y の向きを向いた三角形）を除く"""
    if not len(F):
        return V, F
    C = V[F].mean(1)
    N = face_normals(V, F)
    near = (V[F][:, :, 1] > y - 1.5 * H).all(1) if top else (V[F][:, :, 1] < y + 1.5 * H).all(1)
    flat = np.abs(N[:, 1]) > 0.7
    keep = ~(near & flat)
    return compact(V, F[keep])


def keep_big(V, F, min_faces=200):
    import scipy.sparse as sp
    from scipy.sparse.csgraph import connected_components

    n = len(V)
    adj = sp.coo_matrix((np.ones(len(F) * 3), (np.repeat(F[:, 0], 3), F.ravel())), shape=(n, n))
    k, comp = connected_components(adj, directed=False)
    size = np.bincount(comp[F[:, 0]], minlength=k)
    return compact(V, F[size[comp[F[:, 0]]] >= min_faces])


# ---------------------------------------------------------------- 大後頭孔と第2仙椎の高さ

def landmarks(data):
    occ = [m for m in data["skull"] if "ccipital" in m["name"]][0]
    PO, _ = load(occ)
    med = np.concatenate([load(m)[0] for m in data["brain"] if "edulla" in m["name"]])
    low = med[med[:, 1] < med[:, 1].min() + 25]
    zm = low[:, 2].mean()
    mid = PO[np.abs(PO[:, 0]) < 3]
    # 延髄の前（大後頭孔の前の縁＝底）と後ろ（後ろの縁）の、延髄から 30mm の中のいちばん低い骨の点
    front = mid[(mid[:, 2] > zm) & (mid[:, 2] < zm + 30)]
    back = mid[(mid[:, 2] < zm) & (mid[:, 2] > zm - 40)]
    basion, opisthion = front[:, 1].min(), back[:, 1].min()
    y_fm = (basion + opisthion) / 2
    sac = [m for m in data["vertebrae"] if m["name"].lower() == "sacrum"][0]
    PS, _ = load(sac)
    y_s2 = PS[:, 1].max() - 0.3 * np.ptp(PS[:, 1])
    log(f"大後頭孔: 底 {basion:.1f}・後ろの縁 {opisthion:.1f} → {y_fm:.1f} mm、第2仙椎 {y_s2:.1f} mm")
    return y_fm, y_s2


# ---------------------------------------------------------------- 頭

def cranial(data, y_fm):
    P = np.concatenate([load(m)[0] for m in data["skull"]])
    lo = P.min(0) - 3
    hi = P.max(0) + 3
    lo[1] = y_fm - 3
    g = Grid(lo, hi)
    log("頭のボクセル", g.shape)
    t = time.time()
    cache = os.path.join(DIR, "cranial-voxels.npz")
    key = np.array([H, *g.lo, *g.shape], float)
    if os.path.exists(cache) and np.array_equal(np.load(cache)["key"], key):
        z = np.load(cache)
        B, S, Dm = z["B"], z["S"], z["D"]
    else:
        B = g.solid(data["brain"] + data["pituitary"] + data["olfactory"])
        S = g.solid(data["skull"])
        Dm = g.mark(data["falx"] + data["tentorium"]) | g.solid(data["sss"] + data["transverse"]) | g.mark(data["sss"] + data["transverse"])
        np.savez_compressed(cache, key=key, B=B, S=S, D=Dm)
    log(f"  形をボクセルに {time.time() - t:.0f} 秒、脳 {B.sum() * H ** 3 / 1000:.0f} mL")
    Y = g.axis(1)[None, :, None]
    # 頭蓋腔: 6つの向きのうち5つ以上で骨に当たる所（大後頭孔より上）
    hits = np.zeros(g.shape, np.int8)
    for ax in range(3):
        fwd = np.logical_or.accumulate(S, axis=ax)
        bwd = np.flip(np.logical_or.accumulate(np.flip(S, ax), axis=ax), ax)
        hits += fwd.astype(np.int8) + bwd.astype(np.int8)
    C = ((hits >= 5) & ~S | B) & (Y >= y_fm)
    lab, _ = ndi.label(C)
    C = lab == np.bincount(lab[B & (Y >= y_fm)]).argmax()
    del hits, lab
    # 頭蓋底の孔や骨のすき間を通って、頭蓋底の下（咽頭の後ろ・翼突窩・側頭下窩）や篩骨・蝶形骨の中の空所へ広がった所を切る
    # （そこも「6つの向きのうち5つ以上で骨に当たる」ので頭蓋腔に入り、硬膜が頭蓋底の下へはみ出していた。docs/模型の点検.md）。
    # OPEN_R より細い通り道でしかつながらない所を除き（縮めて脳を含むかたまりだけを残す）、残ったかたまりを OPEN_R だけ戻す。
    # 脳そのものは残す
    E = erode(C, OPEN_R)
    lab, _ = ndi.label(E)
    main_part = lab == np.bincount(lab[B & E]).argmax()
    C = C & (dilate(main_part, OPEN_R + H) | B)
    lab, _ = ndi.label(C)
    C = lab == np.bincount(lab[B & (Y >= y_fm)]).argmax()
    del E, lab, main_part
    B &= C
    log(f"  頭蓋腔 {C.sum() * H ** 3 / 1000:.0f} mL")
    # くも膜下腔になる脳の外のすき間: 骨・硬膜の仕切りから DEEP より浅く、骨のすぐ内の空所とつながる所
    # （脳の模型の中の大きなすき間＝基底核の形の無い所や脳室は、脳の側に入れる）
    dS = smooth(edt(~S), 2.0)
    # 大脳鎌・小脳テントは面の点を塗ったボクセルなので、1つ太らせて閉じてから測る（点の凹凸が膜の面に出ないように）
    Dm = ndi.binary_closing(ndi.binary_dilation(Dm), iterations=1)
    dD = smooth(edt(~(S | Dm)), 2.5)
    R = C & ~B
    shallow = R & ((dS <= DEEP) | (dD <= DEEP_PART))
    lab, _ = ndi.label(shallow)
    outer = np.unique(lab[R & (dD <= 3.0)])
    O = np.isin(lab, outer[outer > 0])
    Pm = C & ~O  # 脳の側（脳・脳室・深い所）
    del lab, shallow, R
    dP = smooth(edt(~Pm) - edt(Pm), 1.5)  # 脳の側の外で正
    sC = smooth(signed(C))
    gS = dS + np.maximum(dP, 0)
    gD = dD + np.maximum(dP, 0)
    # 膜は1枚の閉じた面（袋。硬膜は厚さのまん中）。腔は外の袋と内の袋（裏返し）の2枚の面ではさんだ立体
    # （薄い腔をそのままボクセルの立体にすると面が乱れて減らせないので、なめらかな袋を2枚重ねる）
    bags = {
        "dura": dS - 0.5 * thick(DURA, gS),
        "subdural out": dD - thick(SUBDURAL[0], gD),
        "subdural in": dD - thick(SUBDURAL[1], gD),
        "arachnoid": dD - thick(ARACH, gD),
        "subarachnoid out": dD - thick(SUBARACH, gD),
        "subarachnoid in": thick(PIA_IN, gD) - dP,
        "pia": thick(PIA, gD) - dP,
    }
    out = {}
    for key, f in bags.items():
        V, F = mesh_field(np.minimum(f, sC), g)
        V, F = drop_cap(V, F, y_fm, top=False)
        out[key] = keep_big(V, F)
    parts = assemble(out, "cranial")
    ctx = dict(g=g, B=B, S=S, C=C, Dm=Dm, Pm=Pm, dS=dS, dD=dD, dP=dP, gD=gD, fields={k: np.minimum(f, sC) for k, f in bags.items()})
    return parts, ctx


def assemble(bags, where):
    """袋の面を部品にする。腔は外の袋と、裏返した内の袋"""
    def join(outer, inner):
        # 2枚はすき間の狭い所でほぼ重なるので、index.mjs は袋ごとに減らす（pieces: 三角形の数）
        (Vo, Fo), (Vi, Fi) = outer, inner
        return np.concatenate([Vo, Vi]), np.concatenate([Fo, Fi[:, ::-1] + len(Vo)]), [len(Fo), len(Fi)]
    names = {
        "dura": "cranial dura mater" if where == "cranial" else "spinal dural sac",
        "arachnoid": f"{where} arachnoid mater",
        "pia": f"{where} pia mater",
    }
    parts = {names[k]: bags[k] for k in ("dura", "arachnoid", "pia")}
    parts[f"{where} subdural space"] = join(bags["subdural out"], bags["subdural in"])
    parts[f"{where} subarachnoid space"] = join(bags["subarachnoid out"], bags["subarachnoid in"])
    for name, (V, F, *_) in parts.items():
        log(f"  {name}: {len(V)} 点 {len(F)} 三角形")
    return parts


# ---------------------------------------------------------------- くも膜顆粒

def granulations(data, ctx):
    g, dD, gD = ctx["g"], ctx["dD"], ctx["gD"]
    PS = np.concatenate([load(m)[0] for m in data["sss"]])
    # 洞は正中を前後に弓なりに走る。頭の中心から見た角度で並べ、頭頂（前後のまん中あたり）に間をあけて置く
    center = np.array([0.0, PS[:, 1].min() + 0.35 * np.ptp(PS[:, 1]), np.median(PS[:, 2])])
    ang = np.degrees(np.arctan2(PS[:, 2] - center[2], PS[:, 1] - center[1]))  # 0 が真上、正が前
    rng = np.random.default_rng(7)
    targets = np.linspace(-45, 40, GRAN_N)
    f = np.full(g.shape, -1.0, np.float32)
    X, Yg, Z = g.axis(0), g.axis(1), g.axis(2)
    count = 0
    for s in (-1.0, 1.0):
        for a0 in targets:
            a = a0 + rng.uniform(-3, 3)
            sel = PS[np.abs(ang - a) < 2.5]
            if len(sel) < 6:
                continue
            c = sel.mean(0)
            half = np.abs(sel[:, 0] - c[0]).max()
            inward = center - c
            inward[0] = 0
            inward /= np.linalg.norm(inward)
            # 頭: 洞の中の外側寄り。柄の根もと: 洞の下の外側から内（脳の向き）へ進んで、くも膜の面に届く所
            head = c + np.array([s * half * 0.45, 0, 0]) + inward * rng.uniform(0.0, 1.0)
            start = c + np.array([s * (half + 2.5 + rng.uniform(0, 2)), 0, 0])
            base = None
            for k in np.arange(0, 25, 0.25):
                p = start + inward * k
                i = tuple(g.index(p[None])[0])
                if not ctx["C"][i]:
                    continue
                if dD[i] >= min(ARACH[0], ARACH[1] * gD[i]):
                    base = p
                    break
            if base is None:
                continue
            count += 1
            rh = GRAN_HEAD * rng.uniform(0.8, 1.15)
            lo_i = g.index((np.minimum(base, head) - 4)[None])[0]
            hi_i = g.index((np.maximum(base, head) + 4)[None])[0] + 1
            xs, ys, zs = np.meshgrid(X[lo_i[0]:hi_i[0]], Yg[lo_i[1]:hi_i[1]], Z[lo_i[2]:hi_i[2]], indexing="ij")
            q = np.stack([xs, ys, zs], -1)
            ab = head - base
            t = np.clip(((q - base) @ ab) / (ab @ ab), 0, 1)
            d_stalk = np.linalg.norm(q - (base + t[..., None] * ab), axis=-1)
            d_head = np.linalg.norm(q - head, axis=-1)
            # きのこ形: 柄と、頭の球（少し平たく）
            blob = np.maximum(GRAN_STALK - d_stalk, rh - d_head)
            sub = f[lo_i[0]:hi_i[0], lo_i[1]:hi_i[1], lo_i[2]:hi_i[2]]
            np.maximum(sub, blob.astype(np.float32), out=sub)
    V, F = mesh_field(f, g, iterations=4)
    log(f"  くも膜顆粒: {count} 個、{len(V)} 点 {len(F)} 三角形")
    return V, F


# ---------------------------------------------------------------- 脊髄

def spinal(data, y_fm, y_s2):
    cordP = np.concatenate([load(m)[0] for m in data["cord"] + data["cauda"]])
    lo = np.array([-32.0, y_s2 - 15, cordP[:, 2].min() - 35])
    hi = np.array([32.0, y_fm + 3, cordP[:, 2].max() + 35])
    g = Grid(lo, hi)
    log("脊髄のボクセル", g.shape)
    cache = os.path.join(DIR, "spinal-voxels.npz")
    key = np.array([H, *g.lo, *g.shape], float)
    if os.path.exists(cache) and np.array_equal(np.load(cache)["key"], key):
        z = np.load(cache)
        Vb, Cord = z["V"], z["cord"]
    else:
        occ = [m for m in data["skull"] if "ccipital" in m["name"]]
        Vb = g.solid(data["vertebrae"] + occ)
        Cord = g.solid(data["cord"] + [m for m in data["brain"] if "edulla" in m["name"]])
        np.savez_compressed(cache, key=key, V=Vb, cord=Cord)
    Y = g.axis(1)
    X, Z = g.axis(0), g.axis(2)
    closed = erode(dilate(Vb, CANAL_CLOSE), CANAL_CLOSE) | Vb
    # 高さごとの椎孔の楕円（中心・2つの半径・向き）
    # 上（脊髄のある所）から下へたどる。脊髄の無い高さは馬尾の正中の近く（左右 8mm の中）の点、それも無ければ1つ上の穴の中心を手がかりに
    cauda = np.concatenate([load(m)[0] for m in data["cauda"]])
    cauda = cauda[np.abs(cauda[:, 0]) < 8]
    rows = []
    cc_prev = None
    for j in range(g.shape[1] - 1, -1, -1):
        sl = closed[:, j, :]
        holes = ndi.binary_fill_holes(sl) & ~sl
        lab, n = ndi.label(holes)
        if not n:
            continue
        cpts = Cord[:, j, :]
        near = cauda[np.abs(cauda[:, 1] - Y[j]) < 1.0]
        if cpts.any():
            ref = np.argwhere(cpts).mean(0)
        elif len(near):
            ref = (near[:, [0, 2]].mean(0) - g.lo[[0, 2]]) / H
        else:
            ref = cc_prev
        best = None
        for k in range(1, n + 1):
            idx = np.argwhere(lab == k)
            if len(idx) * H * H < 60:
                continue
            m = idx.mean(0)
            dist = np.linalg.norm(m - ref) if ref is not None else 0
            if dist * H > 15:
                continue
            if best is None or len(idx) > len(best):
                best = idx
        if best is None:
            continue
        m = best.mean(0)
        cc_prev = m
        cov = np.cov((best - m).T) * H * H
        w, vec = np.linalg.eigh(cov)
        r = 2.0 * np.sqrt(np.maximum(w, 1e-6))  # 一様な楕円の分散 r²/4
        ang = np.arctan2(vec[1, 1], vec[0, 1])
        rows.append((Y[j], X[0] + m[0] * H, Z[0] + m[1] * H, r[1], r[0], ang))
    rows = np.array(rows[::-1])
    log(f"  椎孔の取れた高さ {len(rows)} / {g.shape[1]}")
    # 補ってならす（7mm の中央値と 5mm の平均）
    params = []
    for k in range(1, 6):
        v = rows[:, k]
        if k == 5:
            v = np.unwrap(2 * v) / 2
        full = np.interp(Y, rows[:, 0], v)
        full = ndi.median_filter(full, size=int(7 / H) | 1)
        full = ndi.uniform_filter1d(full, size=int(5 / H) | 1)
        params.append(full)
    cx, cz, ra, rb, ang = params
    XX, ZZ = np.meshgrid(X, Z, indexing="ij")
    sac = np.zeros(g.shape, bool)
    for j in range(g.shape[1]):
        if Y[j] < y_s2 or Y[j] > y_fm + 2:
            continue
        a, b = ra[j] * SAC_SCALE, rb[j] * SAC_SCALE
        if Y[j] < y_s2 + SAC_END:
            k = np.sqrt(max((Y[j] - y_s2) / SAC_END, 0.0))
            a, b = a * k, b * k
        ca, sa = np.cos(ang[j]), np.sin(ang[j])
        # 長い半径の向き (ca, sa)。前後の半径の SAC_FRONT 倍だけ前（+z）へ
        x0, z0 = cx[j], cz[j] + SAC_FRONT * rb[j]
        u = (XX - x0) * ca + (ZZ - z0) * sa
        v = -(XX - x0) * sa + (ZZ - z0) * ca
        sac[:, j, :] = (u / max(a, 0.3)) ** 2 + (v / max(b, 0.3)) ** 2 <= 1
    sac |= dilate(Cord, SAC_CORD) & (Y[None, :, None] >= y_s2) & (Y[None, :, None] <= y_fm + 2)
    sac = ndi.binary_closing(sac, iterations=2) & (Y[None, :, None] <= y_fm + 2)
    lab, _ = ndi.label(sac)
    sac = lab == np.bincount(lab[sac & Cord]).argmax()
    vol = sac.sum() * H ** 3 / 1000
    log(f"  硬膜の袋 {vol:.0f} mL、下の端 {y_s2:.0f} mm")
    sS = smooth(signed(sac))
    dC = smooth(edt(~Cord) - edt(Cord))
    top = Y[None, :, None] <= y_fm
    lim = np.where(top, 10.0, -10.0).astype(np.float32)
    bags = {
        "dura": sS - 0.5 * SP_DURA,
        "subdural out": sS - SP_SUBDURAL[0],
        "subdural in": sS - SP_SUBDURAL[1],
        "arachnoid": sS - SP_ARACH,
        "subarachnoid out": sS - SP_SUBARACH,
        "subarachnoid in": SP_PIA_IN - dC,
        "pia": SP_PIA - dC,
    }
    out = {}
    for key, f in bags.items():
        V, F = mesh_field(np.minimum(f, lim), g)
        V, F = drop_cap(V, F, y_fm, top=True)
        out[key] = keep_big(V, F)
    parts = assemble(out, "spinal")
    ctx = dict(g=g, V=Vb, cord=Cord, sac=sac, fields={k: np.minimum(f, lim) for k, f in bags.items()}, rows=rows)
    return parts, ctx


# ---------------------------------------------------------------- 嗅神経（I）を分ける

def olfactory(mesh):
    P, F = load(mesh)
    h = 0.2
    lo = P.min(0) - 2
    shape = tuple(np.ceil((P.max(0) + 2 - lo) / h).astype(int))
    old = kidney.H
    kidney.H = h
    M = ndi.binary_fill_holes(voxelize(P, F, lo, shape))
    kidney.H = old
    D = ndi.distance_transform_edt(M) * h
    zs = lo[2] + (np.arange(shape[2]) + 0.5) * h
    ys = lo[1] + (np.arange(shape[1]) + 0.5) * h
    # 前後の高さごとの太さ（断面のいちばん深い所）。前（+z）から、太い所が続くまでを嗅球
    rad = D.max(axis=(0, 1))
    zmin, zmax = zs[rad > 0].min(), zs[rad > 0].max()
    mid = (zs > zmin + 0.3 * (zmax - zmin)) & (zs < zmin + 0.6 * (zmax - zmin))
    tract_r = np.median(rad[mid])
    rs = ndi.uniform_filter1d(rad, int(1.0 / h))
    front = zs > zmin + 0.55 * (zmax - zmin)
    k = int(np.argmax(np.where(front, rs, 0)))  # 前の部分でいちばん太い所から後ろへ、太い所が続くまで
    while k > 0 and rs[k] >= 1.2 * tract_r:
        k -= 1
    z_split = zs[k]
    # 細い糸: 0.7mm の球が通らない所（嗅球の下へ下りる嗅糸）
    r_open = 0.7
    core = ndi.distance_transform_edt(M) * h > r_open
    opened = ndi.distance_transform_edt(~core) * h <= r_open + h
    thin = M & ~opened
    Z = zs[None, None, :]
    # 嗅球の下の面より下の細い所
    bulb_core = opened & (Z >= z_split)
    by = ys[np.argwhere(bulb_core)[:, 1]].mean()
    Yv = ys[None, :, None]
    label = np.zeros(shape, np.int8)
    label[M & (Z < z_split)] = 1  # 嗅索
    label[M & (Z >= z_split)] = 2  # 嗅球
    label[thin & (Z >= z_split - 1.0) & (Yv < by)] = 3  # 嗅糸
    _, (ii, jj, kk) = ndi.distance_transform_edt(label == 0, return_indices=True)
    C = P[F].mean(1)
    q = np.clip(np.floor((C - lo) / h).astype(int), 0, np.array(shape) - 1)
    q = (ii[tuple(q.T)], jj[tuple(q.T)], kk[tuple(q.T)])
    fl = label[q]
    out = {}
    for code, name in ((1, "olfactory tract"), (2, "olfactory bulb"), (3, "olfactory nerve fibers")):
        Fk = F[fl == code]
        V, Fk = compact(P, Fk)
        V, Fk, _ = cap(V, Fk)
        out[name] = (V, Fk)
    log(f"  {mesh['name']}: 嗅索の太さ {tract_r:.2f}mm、嗅球は z {z_split:.1f}〜{zmax:.1f}mm、嗅球の中心の高さ {by:.1f}mm、"
        + "、".join(f"{n} {len(f)}" for n, (_, f) in out.items()))
    return out, dict(M=M, label=label, lo=lo, h=h)


# ---------------------------------------------------------------- 確かめる絵

def save(img, name, scale=2):
    import fitz

    img = np.ascontiguousarray(np.repeat(np.repeat(img, scale, 0), scale, 1))
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], img.tobytes(), 0).save(os.path.join(DIR, name))


def check_cranial(ctx):
    g, f = ctx["g"], ctx["fields"]
    for axis, value, tag in ((0, 4.0, "sag"), (2, 40.0, "cor40"), (2, 95.0, "cor95"), (2, 135.0, "cor135"), (1, 1560.0, "ax1560")):
        k = int((value - g.lo[axis]) / H)
        sl = lambda a: np.take(a, k, axis)  # noqa: E731
        img = np.full(sl(ctx["S"]).shape + (3,), 252, np.uint8)
        img[sl(ctx["C"])] = (235, 235, 225)
        img[sl(ctx["B"])] = (235, 180, 170)
        img[(sl(f["subarachnoid out"]) > 0) & (sl(f["subarachnoid in"]) < 0)] = (150, 210, 245)
        img[(sl(f["subdural out"]) > 0) & (sl(f["subdural in"]) < 0)] = (240, 200, 60)
        for key, col in (("dura", (40, 60, 150)), ("arachnoid", (40, 160, 80)), ("pia", (200, 60, 180))):
            img[np.abs(sl(f[key])) < 0.2] = col
        img[sl(ctx["Dm"]) & ~sl(ctx["S"])] = (30, 30, 30)
        img[sl(ctx["S"])] = (150, 150, 150)
        if axis == 0:  # (y, z): 上が上、右が前
            img = np.flipud(img)
        else:  # (x, y) は上が上、(x, z) は上が前。右が本人の左
            img = np.flipud(img.swapaxes(0, 1))
        save(img, f"check-cranial-{tag}.png")


def check_spinal(ctx):
    g, f = ctx["g"], ctx["fields"]

    def paint(img, cut, bone, cord):
        img[bone] = (150, 150, 150)
        img[(cut(f["subarachnoid out"]) > 0) & (cut(f["subarachnoid in"]) < 0)] = (150, 210, 245)
        img[(cut(f["subdural out"]) > 0) & (cut(f["subdural in"]) < 0)] = (240, 200, 60)
        img[cord] = (235, 180, 170)
        for key, col in (("dura", (40, 60, 150)), ("arachnoid", (40, 160, 80)), ("pia", (200, 60, 180))):
            img[np.abs(cut(f[key])) < 0.2] = col

    k = int((0.0 - g.lo[0]) / H)
    img = np.full((g.shape[1], g.shape[2], 3), 252, np.uint8)
    paint(img, lambda a: a[k], ctx["V"][k], ctx["cord"][k])
    save(np.flipud(img), "check-spinal-sag.png", scale=1)
    for y in (1440, 1300, 1150, 1030, 960, 905):
        j = int((y - g.lo[1]) / H)
        im = np.full((g.shape[0], g.shape[2], 3), 252, np.uint8)
        paint(im, lambda a: a[:, j], ctx["V"][:, j], ctx["cord"][:, j])
        save(np.flipud(im.swapaxes(0, 1)), f"check-spinal-ax{y}.png", scale=4)


def check_olf(name, o):
    lab = o["label"]
    cols = {1: (90, 160, 90), 2: (230, 150, 60), 3: (80, 120, 220)}
    img = np.full((lab.shape[1], lab.shape[2], 3), 252, np.uint8)  # 横から（y, z）
    for code, col in cols.items():
        img[(lab == code).any(0)] = col
    save(np.flipud(img), f"check-olfactory-{name.split()[0]}.png", scale=4)


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    y_fm, y_s2 = landmarks(data)
    parts = []

    blobs = []
    offset = [0]

    def error_of(name):
        # index.mjs が形を減らすときのずれ（mm）。頭の膜は大きいので粗く（GLB を重くしない）、嗅神経は細いので細かく
        if name.startswith("cranial"):
            return 0.45 if ("pia" in name or "subarachnoid" in name) else 0.35
        if name.startswith("spinal"):
            return 0.2
        return 0.03 if "olfactory" in name else 0.12

    def add(pid, name, V, F, pieces=None):
        # 点が多い（頭の膜は百万点ほど）ので、Float32（m）と Uint32 の2進で parts.bin に続けて書く。減らすのは index.mjs
        pos = (V / 1000.0).astype("<f4").ravel()
        idx = F.astype("<u4").ravel()
        parts.append({"id": pid, "name": name, "error": error_of(name), "positions": [offset[0], len(pos)], "indices": [offset[0] + pos.nbytes, len(idx)],
                      "pieces": pieces or [len(F)]})
        blobs.extend([pos.tobytes(), idx.tobytes()])
        offset[0] += pos.nbytes + idx.nbytes

    log("嗅神経（I）")
    for m in data["olfactory"]:
        side = "right" if m["name"].startswith("right") else "left"
        pieces, o = olfactory(m)
        for name, (V, F) in pieces.items():
            add(f"ZM_{name.replace('olfactory ', 'olf_').replace(' ', '_')}_{side[0]}", f"{side} {name}", V, F)
        if CHECK:
            check_olf(m["name"], o)
    log("頭")
    cr, cctx = cranial(data, y_fm)
    for name, (V, F, *pieces) in cr.items():
        add("ZM_" + name.replace(" ", "_"), name, V, F, *pieces)
    V, F = granulations(data, cctx)
    add("ZM_arachnoid_granulations", "arachnoid granulations", V, F)
    if CHECK:
        check_cranial(cctx)
    del cctx
    log("脊髄")
    sp_, sctx = spinal(data, y_fm, y_s2)
    for name, (V, F, *pieces) in sp_.items():
        add("ZM_" + name.replace(" ", "_"), name, V, F, *pieces)
    if CHECK:
        check_spinal(sctx)
    with open(os.path.join(DIR, "parts.bin"), "wb") as fh:
        for b in blobs:
            fh.write(b)
    json.dump({"version": 2, "y_fm": y_fm, "y_s2": y_s2, "parts": parts}, open(os.path.join(DIR, "parts.json"), "w"), indent=1)
    log("書いた", os.path.join(DIR, "parts.json"), len(parts), "部品")


if __name__ == "__main__":
    main()
