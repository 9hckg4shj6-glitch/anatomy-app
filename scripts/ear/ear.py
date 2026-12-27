# 耳の中のつくり（骨迷路と膜迷路・鼓室・外耳道・耳管の骨部）の形を作る。
# 迷路の元は IE-Map（63人の MRI から作った平均の内耳、CC BY 4.0。scripts/ear/iemap.py が読んで体の位置に置く）。
# 中耳と外耳の元は scripts/ear/export.mjs が data-raw/ear/input.json に書く（骨に合わせた Z-Anatomy の耳小骨・鼓膜・耳管と、BodyParts3D の側頭骨・外耳。m）。
# 2026-12-27 まで迷路は Z-Anatomy の蝸牛・前庭（元は Dundee 大学の内耳、CC BY-NC-SA で商用に使えない）から作っていた。
# 使い方: python3 scripts/ear/ear.py [--check]（numpy と scipy だけを使う。--check は確かめる絵を data-raw/ear/ に書く＝PIL を使う。約50秒）
# 出力: data-raw/ear/parts.json（部品ごとの形。m）。scripts/ear/index.mjs が Z-Anatomy の部品として読む（Z-Anatomy の GLB に入る）。
#
# 考え方（左の耳は左右を反転して右と同じ手順で作り、できた形を反転して戻す）:
# - 骨迷路: 素材の迷路の輪郭を INSET だけ内へ寄せ、0.1mm のボクセルにして分ける。
#   - アブミ骨の底が前庭窓にはまるように、底の外の空所を除き、底と前庭のすき間を空所にする。
#   - 蝸牛と前庭は、素材の2つの階と膜迷路のどちらに近いかで分ける。前庭・半規管・総脚は、中にある膜迷路の部品のいちばん近いもので分ける。
#   - 蝸牛の中は、素材の前庭階と鼓室階のどちらに近いかで分ける（素材が2つを分けていない頂は、らせんの帯からの高さで分ける）。
#     蝸牛管は素材に無い（らせんの帯だけある）ので、帯から内へ細くなる三角形を模式に作る。頂の HELICO（蝸牛孔）には作らない。
# - 膜迷路（0.06mm のボクセル）: 膜半規管・膨大部・総脚・卵形嚢・球形嚢は素材の形のまま（骨の壁から WALL 離す）。
#   膨大部稜は素材に無いので作る。素材の膨大部は、弧の外側の壁が鞍の形にくぼみ、その上にクプラがのる。くぼみ（凸包との差）を稜とする。
# - 前庭窓: アブミ骨の底の輪をふさぐ薄い板。蝸牛窓: 根もとの鼓室階の壁のうち、鼓室にいちばん近い所の丸い薄い板。
# - 鼓室（0.2mm のボクセル）: 鼓膜・耳小骨・前庭窓・蝸牛窓を包む凸包を CAV_PAD だけ広げ、鼓膜より内側・側頭骨の中・
#   迷路の空所から CAV_WALL 以上離れた所（前庭窓と蝸牛窓のまわりは除く）。耳小骨の所はくりぬく。
# - 外耳道: 鼓膜の外側から、側頭骨と外耳（耳介）の外の空いた所を、外へ x の断面ごとにたどる（前の断面の中心から MEATUS_R 以内）。
#   断面の空いた所が円のほとんどになったら（耳介の外に出たら）終わり。
# - 耳管の骨部: Z-Anatomy の耳管（軟骨部だけ）の外側の端から鼓室の前の壁まで、迷路から離れた道（側頭骨の中の最短の道）に管を作る。
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import scipy.sparse as sp
from scipy import ndimage as ndi
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import ConvexHull, Delaunay, cKDTree

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "kidney"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "heart"))
from nasalseg import surface_nets, taubin  # noqa: E402
import kidney  # noqa: E402
import heart  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import iemap  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "ear")
H_IN = 0.1  # 迷路のボクセル（mm）
H_MID = 0.2  # 鼓室・外耳道のボクセル（mm）
H_MEM = 0.06  # 膜迷路のボクセル（mm）
INSET = 0.04  # 素材の迷路の面を内へ寄せる距離（MRI の輪郭は CT の骨迷路より少し太いので、mm）
CREST_L = 0.42  # 膨大部稜の厚さの半分（管の向き、mm）
WALL = 0.28  # 膜迷路と骨の壁のすき間（mm）
DUCT_W = 0.9  # 蝸牛管の三角形の幅（らせんの帯から内へ。蝸牛の管の半径に対する比）
DUCT_H = 0.5  # 蝸牛管の三角形の高さ（帯の所。同じ）
HELICO = 1.0  # 蝸牛孔（頂のこの長さには蝸牛管を作らない、mm）
DUCT_BASE = 2.5  # 蝸牛管の始まり（帯の根もと＝前庭の中の端からの道のり、mm）
MEMBRANE = ("utricle", "UCp", "sacculus", "Sa", "Aa", "Sp", "Ap", "Sl", "Al", "SC", "CCa", "CCp")  # 膜迷路の部品（iemap.py の名前）
OW_T = 0.3  # 前庭窓の板の厚さ（mm）
RW_R = 0.75  # 蝸牛窓の半径（mm）
RW_T = 0.3  # 蝸牛窓の板の厚さ（mm）
RW_REACH = 6.0  # 蝸牛窓をさがす範囲（らせんの帯の根もとからの道のり、mm）
CAV_PAD = 1.0  # 鼓室（耳小骨などの凸包を広げる距離、mm）
CAV_WALL = 0.4  # 鼓室と迷路の空所の間の骨の厚さ（mm）
MEATUS_R = 5.5  # 外耳道を断面ごとにたどる広さ（前の中心からの半径、mm）
MEATUS_R0 = 3.5  # 外耳道の壁の無い所をつなぐ円の半径の始めの値（mm。壁のある所の太さで更新する）
MEATUS_MAX = 30.0  # 外耳道をたどる長さの上限（鼓膜から、mm）
TUBE_R = (1.4, 0.9)  # 耳管の骨部の半径（鼓室の口、峡部、mm）
TUBE_CLEAR = 1.0  # 耳管の骨部を迷路から離す距離（管の半径に足す、mm）
SNAP = 0.15  # 迷路の外の面を、内へ寄せた素材の面へ吸い付ける距離（mm）
CHECK = "--check" in sys.argv

# ラベル
VEST, UTR, SAC, ANT, POST, LAT, CRUS, ANT_D, POST_D, LAT_D, CRUS_D_L, ANT_C, POST_C, LAT_C, SV, CD, ST, OW, RW = range(1, 20)
# 部品: (ラベル, ID の末尾, 名前, 元の面へ吸い付けるか)。名前は Z-Anatomy の部品と同じく左右を前に付ける
PARTS = [
    (VEST, "vestibule", "vestibule proper", True),
    (UTR, "utricle", "utricle", False),
    (SAC, "saccule", "saccule", False),
    (ANT, "anterior_canal", "bony anterior semicircular canal", True),
    (POST, "posterior_canal", "bony posterior semicircular canal", True),
    (LAT, "lateral_canal", "bony lateral semicircular canal", True),
    (CRUS, "common_crus", "common bony limb", True),
    (ANT_D, "anterior_duct", "anterior semicircular duct", False),
    (POST_D, "posterior_duct", "posterior semicircular duct", False),
    (LAT_D, "lateral_duct", "lateral semicircular duct", False),
    (CRUS_D_L, "common_membranous_limb", "common membranous limb", False),
    (ANT_C, "anterior_crest", "ampullary crest of anterior semicircular duct", False),
    (POST_C, "posterior_crest", "ampullary crest of posterior semicircular duct", False),
    (LAT_C, "lateral_crest", "ampullary crest of lateral semicircular duct", False),
    (SV, "scala_vestibuli", "scala vestibuli", True),
    (CD, "cochlear_duct", "cochlear duct", False),
    (ST, "scala_tympani", "scala tympani", True),
    (OW, "oval_window", "oval window", False),
    (RW, "round_window", "round window", False),
]
MEM_LABELS = (UTR, SAC, ANT_D, POST_D, LAT_D, CRUS_D_L, ANT_C, POST_C, LAT_C)  # H_MEM の格子で作るもの
COLORS = {VEST: (190, 150, 210), UTR: (60, 120, 220), SAC: (40, 170, 200), ANT: (230, 90, 90), POST: (240, 190, 60), LAT: (90, 190, 90),
          CRUS: (240, 140, 60), ANT_D: (130, 20, 20), POST_D: (140, 100, 0), LAT_D: (20, 100, 20), CRUS_D_L: (150, 70, 0),
          ANT_C: (255, 255, 255), POST_C: (255, 255, 255), LAT_C: (255, 255, 255), SV: (160, 120, 220), CD: (60, 200, 120), ST: (120, 160, 240),
          OW: (255, 60, 200), RW: (255, 60, 200)}


def load(m, mirror=False):
    P, F = kidney.load(m)
    if mirror:
        P = P * [-1, 1, 1]
        F = F[:, ::-1]
    return P, F


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


class Grid:
    def __init__(self, lo, hi, h):
        self.h = h
        self.lo = np.asarray(lo, dtype=np.float64)
        self.shape = tuple(int(v) for v in np.ceil((np.asarray(hi) - self.lo) / h).astype(int) + 1)

    def voxelize(self, P, F):
        return voxelize(P, F, self.lo, self.shape, self.h)

    def points(self, mask):
        idx = np.argwhere(mask)
        return self.lo + (idx + 0.5) * self.h, idx

    def all_points(self):
        idx = np.indices(self.shape).reshape(3, -1).T
        return self.lo + (idx + 0.5) * self.h

    def edt(self, mask):
        """mask の中の、外までの距離（mm）"""
        return (ndi.distance_transform_edt(mask) * self.h).astype(np.float32)


def voxelize(P, F, origin, shape, h):
    """閉じた形の中のボクセル（kidney.voxelize と同じ。格子の外で交わる分も数えるので、格子より大きな形の一部も正しく取れる）"""
    votes = np.zeros(shape, dtype=np.int8)
    G = (P - origin) / h - 0.5
    tri = G[F]
    for axis in range(3):
        u, v = [a for a in range(3) if a != axis]
        cross = np.zeros(tuple(s + 1 if k == axis else s for k, s in enumerate(shape)), dtype=np.int16)
        lo_all = np.floor(tri.min(1)).astype(int)
        hi_all = np.ceil(tri.max(1)).astype(int)
        keep = (hi_all[:, u] >= 0) & (lo_all[:, u] < shape[u]) & (hi_all[:, v] >= 0) & (lo_all[:, v] < shape[v]) & (lo_all[:, axis] < shape[axis])
        for t in np.nonzero(keep)[0]:
            a, b, c = tri[t]
            lo, hi = lo_all[t], hi_all[t]
            us = np.arange(max(lo[u], 0), min(hi[u], shape[u] - 1) + 1)
            vs = np.arange(max(lo[v], 0), min(hi[v], shape[v] - 1) + 1)
            if not len(us) or not len(vs):
                continue
            UU, VV = np.meshgrid(us, vs, indexing="ij")
            d = (b[u] - a[u]) * (c[v] - a[v]) - (b[v] - a[v]) * (c[u] - a[u])
            if abs(d) < 1e-12:
                continue
            w1 = ((UU - a[u]) * (c[v] - a[v]) - (VV - a[v]) * (c[u] - a[u])) / d
            w2 = ((b[u] - a[u]) * (VV - a[v]) - (b[v] - a[v]) * (UU - a[u])) / d
            w0 = 1 - w1 - w2
            inside = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
            if not inside.any():
                continue
            z = w0 * a[axis] + w1 * b[axis] + w2 * c[axis]
            zi = np.clip(np.ceil(z[inside]).astype(int), 0, shape[axis])  # この添字から先が反対側（格子より手前で交わるものは 0）
            idx = [None] * 3
            idx[u] = UU[inside]
            idx[v] = VV[inside]
            idx[axis] = zi
            np.add.at(cross, tuple(idx), 1)
        sl = [slice(None)] * 3
        sl[axis] = slice(0, shape[axis])
        votes += (np.cumsum(cross, axis=axis)[tuple(sl)] % 2).astype(np.int8)
    return votes >= 2


def geodesic_labels(mask, labels, h):
    """mask の中の 0 のボクセルに、形の中の道のりでいちばん近いラベルを付ける"""
    kidney.H = h
    G, coords = kidney.voxel_graph(mask)
    lab = labels[tuple(coords.T)]
    src = np.nonzero(lab > 0)[0]
    _, _, sources = dijkstra(G, indices=src, min_only=True, return_predecessors=True)
    out = labels.copy()
    ok = sources >= 0
    out[tuple(coords[ok].T)] = lab[sources[ok]]
    return out


def geodesic_from(mask, start, h):
    """mask の中の、start（mask と同じ形の真偽）からの道のり（mm。届かない所は inf）"""
    kidney.H = h
    G, coords = kidney.voxel_graph(mask)
    src = np.nonzero(start[tuple(coords.T)])[0]
    d = dijkstra(G, indices=src, min_only=True)
    out = np.full(mask.shape, np.inf, dtype=np.float32)
    out[tuple(coords.T)] = d
    return out


def fit_plane(q):
    c = q.mean(0)
    _, s, vt = np.linalg.svd(q - c, full_matrices=False)
    return c, vt[2], vt[0], vt[1], s / np.sqrt(len(q))


def fit_circle(q):
    """点の当てはまる円: (中心, 法線, 半径, 面の中の2つの向き)"""
    c, n, e1, e2, _ = fit_plane(q)
    x, y = (q - c) @ e1, (q - c) @ e2
    A = np.c_[2 * x, 2 * y, np.ones_like(x)]
    (cx, cy, k), *_ = np.linalg.lstsq(A, x * x + y * y, rcond=None)
    return c + cx * e1 + cy * e2, n, np.sqrt(k + cx * cx + cy * cy), e1, e2


def smooth_path(P, k=2):
    P = np.asarray(P, dtype=np.float64)
    out = P.copy()
    for i in range(len(P)):
        lo, hi = max(0, i - k), min(len(P), i + k + 1)
        out[i] = P[lo:hi].mean(0)
    out[0], out[-1] = P[0], P[-1]
    return out


def resample(P, step):
    P = np.asarray(P, dtype=np.float64)
    L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    s = np.linspace(0, L[-1], max(2, int(np.ceil(L[-1] / step)) + 1))
    return np.stack([np.interp(s, L, P[:, k]) for k in range(3)], 1), s


# ---------------------------------------------------------------- 迷路
def frame_of(P, F, start_near, step=0.15):
    """細い帯の形（蝸牛のらせんの帯）の中心線。start_near にいちばん近い端から、面の上の道のりで並べる"""
    e = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    w = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1) + 1e-9
    G = sp.csr_matrix((np.r_[w, w], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(len(P), len(P)))
    first = int(np.argmin(np.linalg.norm(P - start_near, axis=1)))
    g = dijkstra(G, indices=[first])[0]
    base = int(np.argmax(np.where(np.isfinite(g), g, -1)))  # 頂の端
    g = dijkstra(G, indices=[base])[0]
    g = np.where(np.isfinite(g), g, 0)
    g = g.max() - g  # 根もとが 0
    path = [P[(g >= t) & (g < t + 0.3)].mean(0) for t in np.arange(0, g.max(), 0.3) if ((g >= t) & (g < t + 0.3)).any()]
    fine, s = resample(smooth_path(np.array(path), 2), step)
    return fine, s


def bony(grid, ie, V, C):
    """前庭と半規管の空所 V を、中にある膜迷路のいちばん近い所で、前庭・3つの半規管・総脚に分ける"""
    h = grid.h
    groups = {VEST: ("utricle", "UCp", "sacculus"), ANT: ("Sa", "Aa"), POST: ("Sp", "Ap"), LAT: ("Sl", "Al", "SC"), CRUS: ("CCa", "CCp")}
    pts, idx = grid.points(V)
    keys = list(groups)
    d = np.stack([cKDTree(np.vstack([ie[k][0] for k in groups[g]])).query(pts)[0] for g in keys], 1)
    d[:, 0] -= 0.25  # 前庭の壁ぎわは前庭に（膨大部の近くまで半規管にしない）
    labels = np.zeros(V.shape, dtype=np.int16)
    labels[tuple(idx.T)] = np.array(keys)[d.argmin(1)]
    for key in keys:  # それぞれいちばん大きなかたまりだけ残し、かけらは形の中の道のりで付け直す
        cl, ck = ndi.label(labels == key, structure=np.ones((3, 3, 3)))
        if ck > 1:
            labels[(cl > 0) & (cl != np.argmax(np.bincount(cl.ravel())[1:]) + 1)] = 0
    labels = geodesic_labels(V, labels, h)
    E = grid.edt(V)
    for key, name in ((ANT, "前"), (POST, "後"), (LAT, "外側")):
        q, i = grid.points(labels == key)
        _, _, r, _, _ = fit_circle(q)
        path = np.vstack([ie[k][0] for k in groups[key][:1]])
        near = cKDTree(path).query(q)[0] < 0.3
        e = E[tuple(i[near].T)]
        print(f"  {name}半規管: 円の半径 {r:.2f}mm、骨の管の半径 {np.percentile(e, 60):.2f}mm")
    return labels


def cochlea(grid, ie, C):
    """蝸牛の空所 C の中を前庭階・蝸牛管・鼓室階に分ける。前庭階と鼓室階は、素材の2つの階のどちらに近いか。
    蝸牛管は、らせんの帯（素材の蝸牛管の印）から内へ DUCT_W・頂の側へ DUCT_H の三角形（前庭膜が斜めの辺）"""
    path, s = frame_of(*ie["cochlea"], ie["UCp"][0].mean(0))
    pts, idx = grid.points(C)
    d_st = cKDTree(ie["scala_tympani"][0]).query(pts)[0]
    d_sv = cKDTree(ie["scala_vestibuli"][0]).query(pts)[0]
    d_cu = cKDTree(ie["cupula"][0]).query(pts)[0]
    in_st, in_sv = (grid.voxelize(*ie[k])[tuple(idx.T)] for k in ("scala_tympani", "scala_vestibuli"))
    d_st, d_sv = np.where(in_st, -d_st, d_st), np.where(in_sv, -d_sv, d_sv)
    turn = path[s > 5]  # 根もとのまっすぐな所を除いた、らせんの所
    c0 = turn.mean(0)
    axis = fit_plane(turn)[1]
    if (path[s > s[-1] * 0.8].mean(0) - path[(s > 5) & (s < s[-1] * 0.5)].mean(0)) @ axis < 0:
        axis = -axis  # 頂の側へ
    T = unit(np.gradient(ndi.gaussian_filter1d(path, 3, axis=0, mode="nearest"), axis=0))
    j = cKDTree(path).query(pts)[1]
    rel, t = pts - path[j], T[j]
    ax = unit(axis - (t @ axis)[:, None] * t)
    out = np.cross(t, ax)
    away = path[j] - c0
    out *= np.sign(np.sum(out * (away - (away @ axis)[:, None] * axis), 1))[:, None]
    E = grid.edt(C)[tuple(idx.T)]
    R = np.array([E[j == k].max() if (j == k).any() else np.nan for k in range(len(path))])
    ok = np.isfinite(R)
    R = ndi.gaussian_filter1d(np.interp(np.arange(len(path)), np.nonzero(ok)[0], R[ok]), 4, mode="nearest")
    height = np.sum(rel * ax, 1)
    apex = d_cu < np.minimum(d_st, d_sv)
    inward = -np.sum(rel * out, 1)
    r = R[j]
    # 頂（素材が2つの階を分けていない所）は、帯より少し下から上を前庭階とし、蝸牛孔から先は前庭階だけにする
    upper = np.where(apex, (height >= -0.5 * r) | (s[j] > s[-1] - HELICO), d_sv < d_st)
    # 仕切り（基底板）からの高さ: 2つの階の間の面からの距離で測る（面は断面の中で傾いているので、帯の高さだけでは測らない）
    rise = np.where(apex, height + 0.5 * r, (d_st - d_sv) / 2)
    duct = upper & (inward < DUCT_W * r) & (rise <= DUCT_H * r * (1 - np.maximum(inward, 0) / (DUCT_W * r)))
    duct &= (s[j] >= DUCT_BASE) & (s[j] <= s[-1] - HELICO)
    lab = np.where(duct, CD, np.where(upper, SV, ST))
    labels = np.zeros(C.shape, dtype=np.int16)
    labels[tuple(idx.T)] = lab
    # 塗り分けの境をならす（それぞれをぼかして、いちばん濃いもの）
    soft = np.stack([ndi.gaussian_filter((labels == key).astype(np.float32), 1.5) for key in (SV, CD, ST)])
    labels = np.where(C, np.array([SV, CD, ST])[soft.argmax(0)], 0).astype(np.int16)
    for key in (SV, CD, ST):  # かけらを消す
        cl, ck = ndi.label(labels == key, structure=np.ones((3, 3, 3)))
        if ck > 1:
            labels[(cl > 0) & (cl != np.argmax(np.bincount(cl.ravel())[1:]) + 1)] = 0
    labels = geodesic_labels(C, labels, grid.h)
    geo = np.full(C.shape, np.inf, dtype=np.float32)
    geo[tuple(idx.T)] = s[j]
    turns = np.degrees(np.abs(np.unwrap(np.arctan2(*((path - c0) @ np.stack([np.cross(axis, unit(np.cross(axis, [0, 1, 0]))), unit(np.cross(axis, [0, 1, 0]))]).T).T))[-1] - np.unwrap(np.arctan2(*((path - c0) @ np.stack([np.cross(axis, unit(np.cross(axis, [0, 1, 0]))), unit(np.cross(axis, [0, 1, 0]))]).T).T))[0])) / 360
    print(f"  蝸牛: らせんの帯 {s[-1]:.1f}mm・{turns:.2f} 回転、管の半径 {R.min():.2f}〜{R.max():.2f}mm、前庭階 {(labels == SV).sum()} 蝸牛管 {(labels == CD).sum()} 鼓室階 {(labels == ST).sum()} ボクセル")
    return labels, {"path": path, "s": s, "axis": axis, "geo": geo}


def paint_tube(grid, mask_allowed, path, radius):
    """道（点の並び、mm）のまわり radius（点ごと）の中のボクセル（mask_allowed の中だけ）"""
    path, s = resample(path, grid.h * 0.5)
    rad = np.interp(s, np.linspace(0, s[-1], len(radius)), radius)
    lo = np.floor((path.min(0) - rad.max() - grid.h - grid.lo) / grid.h).astype(int)
    hi = np.ceil((path.max(0) + rad.max() + grid.h - grid.lo) / grid.h).astype(int)
    lo, hi = np.maximum(lo, 0), np.minimum(hi, np.array(grid.shape) - 1)
    sub = np.indices(hi - lo + 1).reshape(3, -1).T + lo
    p = grid.lo + (sub + 0.5) * grid.h
    d, i = cKDTree(path).query(p)
    ok = d <= rad[i]
    out = np.zeros(grid.shape, dtype=bool)
    out[tuple(sub[ok].T)] = True
    return out & mask_allowed


def membranous(ie, lumen_at):
    """膜迷路（卵形嚢・球形嚢・膜半規管・膜の総脚・膨大部稜）を H_MEM のボクセルに。どれも素材の形で、膨大部稜だけは作る:
    素材の膨大部は、稜の高まる所（弧の外側の壁）が鞍の形にくぼんでいる。膨大部の凸包からその形を引いた残りのうち、クプラの下の所が稜。
    lumen_at(点) は、骨の空所の中にあるか（骨の壁から出ないように）"""
    all_p = np.vstack([P for k, (P, _) in ie.items() if k in MEMBRANE])
    grid = Grid(all_p.min(0) - 0.6, all_p.max(0) + 0.6, H_MEM)
    labels = np.zeros(grid.shape, dtype=np.int16)
    inner = lumen_at(grid.all_points()).reshape(grid.shape)
    for key, names in ((ANT_D, ("Sa", "Aa")), (LAT_D, ("Sl", "Al", "SC")), (POST_D, ("Sp", "Ap")), (CRUS_D_L, ("CCa", "CCp")), (UTR, ("utricle", "UCp")), (SAC, ("sacculus",))):
        m = np.zeros(grid.shape, dtype=bool)
        for n in names:
            m |= grid.voxelize(*ie[n])
        if len(names) > 1:
            m = ndi.binary_closing(m, iterations=2)  # 素材の部品どうしの細いすき間を閉じる
        labels[m & inner] = key
    membrane = labels > 0
    for key, amp, arc, cup in ((ANT_C, "Aa", "Sa", "Ant"), (LAT_C, "Al", "Sl", "Lat"), (POST_C, "Ap", "Sp", "Post")):
        A = ie[amp][0]
        c0 = ie[f"{cup}_Wall"][0].mean(0)
        t = unit(ie[f"{cup}_Duct"][0].mean(0) - ie[f"{cup}_Ut"][0].mean(0))  # 管の向き
        outw = c0 - ie[arc][0].mean(0)
        outw = unit(outw - (outw @ t) * t)  # 弧の外へ
        pts, idx = grid.points(~membrane & inner)
        near = np.linalg.norm(pts - c0, axis=1) < 2.5
        pts, idx = pts[near], idx[near]
        hull = Delaunay(A).find_simplex(pts) >= 0
        rel = pts - c0
        floor = ((ie[f"{cup}_Wall"][0] - c0) @ outw).max()  # クプラの下の端
        ridge = hull & (np.abs(rel @ t) <= CREST_L) & (rel @ outw > floor - 0.45)
        m = np.zeros(grid.shape, dtype=bool)
        m[tuple(idx[ridge].T)] = True
        cl, ck = ndi.label(m)
        if ck > 1:
            m = cl == np.argmax(np.bincount(cl.ravel())[1:]) + 1
        labels[m] = key
        print(f"  膨大部稜 {cup}: {m.sum() * H_MEM ** 3:.2f}mm³")
    return grid, labels


def seat(ie, stapes):
    """アブミ骨の底の、前庭の側の面の輪と、前庭の中への向き"""
    P = stapes
    c = ie["utricle"][0].mean(0)
    n = unit(c - P.mean(0))
    for _ in range(8):
        d = P @ n
        q = P[d > d.max() - 0.45]
        m = fit_plane(q)[1]
        n2 = m if m @ n > 0 else -m
        if n2 @ n > 0.9999:
            break
        n = unit(n + n2)
    d = P @ n
    q = P[d > d.max() - 0.45]
    center = q.mean(0)
    _, _, e1, e2, _ = fit_plane(q)
    e1 = unit(e1 - (e1 @ n) * n)
    e2 = np.cross(n, e1)
    xy = np.c_[(q - center) @ e1, (q - center) @ e2]
    hull = xy[ConvexHull(xy).vertices]
    top = center + n * (d.max() - center @ n)
    print(f"  アブミ骨の底 {np.ptp(xy[:, 0]):.2f}×{np.ptp(xy[:, 1]):.2f}mm")
    return top + hull[:, :1] * e1 + hull[:, 1:] * e2, n


def inset(P, F, d):
    """面を法線の向きに d だけ内へ"""
    A, B, C = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]
    fn = np.cross(B - A, C - A)
    N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    if np.einsum("ij,ij->i", A, np.cross(B, C)).sum() < 0:
        N = -N
    return P - unit(N) * d


def inside_poly(points2, poly):
    """2次元の多角形の中か（偶奇）"""
    x, y = points2[:, 0], points2[:, 1]
    inside = np.zeros(len(points2), dtype=bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        cond = (y1 > y) != (y2 > y)
        xi = x1 + (y - y1) * (x2 - x1) / np.where(y2 - y1 == 0, 1e-12, y2 - y1)
        inside ^= cond & (x < xi)
    return inside


def make_windows(grid, labels, ow_loop, coch_info, target, C):
    c = ow_loop.mean(0)
    _, n, e1, e2, _ = fit_plane(ow_loop)
    if (target - c) @ n > 0:
        n = -n  # n は前庭の中へ向ける（鼓室の反対）
    poly = np.c_[(ow_loop - c) @ e1, (ow_loop - c) @ e2] * 1.05
    pts, idx = grid.points(np.isin(labels, (VEST, UTR, SAC, SV, ST)))
    rel = pts - c
    depth = rel @ n
    ow = (depth >= -0.05) & (depth <= OW_T) & inside_poly(np.c_[rel @ e1, rel @ e2], poly)
    labels[tuple(idx[ow].T)] = OW
    print(f"  前庭窓 {ow.sum()} ボクセル（穴の半径 {np.linalg.norm(ow_loop - c, axis=1).mean():.2f}mm）")
    # 蝸牛窓: 鼓室階の、蝸牛の形の面に近いボクセルのうち、根もとの近くで鼓室（target）にいちばん近い所
    geo = coch_info["geo"]
    st = labels == ST
    shell = st & ~ndi.binary_erosion(C, iterations=int(np.ceil(RW_T / grid.h)))
    pts, idx = grid.points(shell & (geo <= RW_REACH))
    if not len(pts):
        raise SystemExit("蝸牛窓の場所が見つかりません")
    p = pts[np.argmin(np.linalg.norm(pts - target, axis=1))]
    pts, idx = grid.points(shell)
    rw = np.linalg.norm(pts - p, axis=1) <= RW_R
    labels[tuple(idx[rw].T)] = RW
    print(f"  蝸牛窓 {rw.sum()} ボクセル、前庭窓の中心から {np.linalg.norm(p - c):.1f}mm")
    return labels, {"oval": c, "oval_normal": n, "round": p}


def labyrinth(d):
    ie = iemap.place(d["ossicles"])
    Po, Fo = ie["labyrinth"]
    outer = (inset(Po, Fo, INSET), Fo)
    grid = Grid(Po.min(0) - 1.0, Po.max(0) + 1.0, H_IN)
    lumen = grid.voxelize(*outer)
    # アブミ骨の底を前庭窓に合わせる: 底の外は空所から除き、底から前庭までのすき間は空所にする
    ow_loop, n = seat(ie, d["stapes"][0])
    c = ow_loop.mean(0)
    _, _, e1, e2, _ = fit_plane(ow_loop)
    poly = np.c_[(ow_loop - c) @ e1, (ow_loop - c) @ e2] * 1.05
    pts = grid.all_points()
    near = np.nonzero(np.linalg.norm(pts - c, axis=1) < 3.5)[0]
    rel = pts[near] - c
    depth = rel @ n
    foot = inside_poly(np.c_[rel @ e1, rel @ e2], poly)
    flat = lumen.reshape(-1)
    plug, fill = near[foot & (depth < 0) & (depth > -2.0)], near[foot & (depth >= 0) & (depth < 0.8)]
    print(f"  前庭窓のまわり: 底の外の空所 {flat[plug].sum()} ボクセルを除き、すき間 {(~flat[fill]).sum()} ボクセルを足す")
    flat[plug] = False
    flat[fill] = True
    cl, _ = ndi.label(lumen)
    lumen = cl == np.argmax(np.bincount(cl.ravel())[1:]) + 1
    # 蝸牛と前庭: それぞれの中のつくりのどちらに近いか
    pts, idx = grid.points(lumen)
    dc = cKDTree(np.vstack([ie[k][0] for k in ("scala_tympani", "scala_vestibuli", "cupula")])).query(pts)[0]
    dv = cKDTree(np.vstack([ie[k][0] for k in MEMBRANE])).query(pts)[0]
    C = np.zeros(grid.shape, dtype=bool)
    C[tuple(idx[dc < dv].T)] = True
    cl, _ = ndi.label(C)
    C = cl == np.argmax(np.bincount(cl.ravel())[1:]) + 1
    V = lumen & ~C
    print(f"  迷路の格子 {grid.shape}、蝸牛 {C.sum() * H_IN ** 3:.0f}mm³、前庭と半規管 {V.sum() * H_IN ** 3:.0f}mm³")
    labels = bony(grid, ie, V, C)
    clab, cinfo = cochlea(grid, ie, C)
    labels[C] = clab[C]
    E = grid.edt(lumen)

    def lumen_at(p):
        i = np.floor((p - grid.lo) / grid.h).astype(int)
        ok = ((i >= 0) & (i < grid.shape)).all(1)
        out = np.zeros(len(p), dtype=bool)
        out[ok] = E[tuple(i[ok].T)] >= WALL
        return out

    mgrid, mlab = membranous(ie, lumen_at)
    # 骨迷路から膜迷路の所をくりぬく（断面で膜の管が見えるように）
    mp, mi = mgrid.points(mlab > 0)
    i = np.floor((mp - grid.lo) / grid.h).astype(int)
    count = np.zeros(grid.shape, dtype=np.int32)
    np.add.at(count, tuple(i.T), 1)
    # （くりぬく所は膜より 0.1mm 広くして、断面で骨の面と膜の面が重ならないようにする。骨迷路の外の面からは 0.22mm 残す）
    hollow = ndi.binary_dilation(count > 0.5 * (H_IN / H_MEM) ** 3)
    labels[hollow & (E >= 0.22) & np.isin(labels, (VEST, ANT, POST, LAT, CRUS))] = 0
    # 球形嚢と蝸牛管をつなぐ結合管（細い管。蝸牛管に入れる）
    sac_c = ie["sacculus"][0].mean(0)
    sac_v = ie["sacculus"][0]
    cd_pts, _ = grid.points((labels == CD) & (cinfo["geo"] < 4.0))  # 蝸牛の根もと
    start = cd_pts[np.argmin(np.linalg.norm(cd_pts - sac_c, axis=1))]
    edge = sac_v[np.argmin(np.linalg.norm(sac_v - start, axis=1))]
    labels[paint_tube(grid, np.isin(labels, (0, VEST, SV, ST)) & (E >= 0.22), np.array([edge, start]), np.array([0.24, 0.24]))] = CD
    return grid, labels, mgrid, mlab, cinfo, lumen, C, ow_loop, outer


# ---------------------------------------------------------------- 鼓室・外耳道・耳管
def middle(d, lab_grid, labels, win, lumen_lab):
    TM = d["tympanic membrane"][0]
    oss = [d[k] for k in ("malleus", "incus", "stapes")]
    Pb, Fb = d["temporal bone"]
    Pe, Fe = d["external ear"]
    tube_P = d["auditory tube"][0]
    lo = np.minimum(TM.min(0), lab_grid.lo) - [MEATUS_MAX, 8, 8]
    hi = np.maximum(TM.max(0), lab_grid.lo + np.array(lab_grid.shape) * lab_grid.h) + [2, 6, 6]
    hi[0] = max(hi[0], tube_P[:, 0].min() + 3)
    grid = Grid(lo, hi, H_MID)
    print(f"  中耳の格子 {grid.shape}")
    bone = grid.voxelize(Pb, Fb)
    ear = grid.voxelize(Pe, Fe)
    ossm = np.zeros(grid.shape, dtype=bool)
    for P, F in oss:
        ossm |= grid.voxelize(P, F)
    ossm = ndi.binary_dilation(ossm)
    # 迷路の空所（0.1mm の格子から写す）
    pts = grid.all_points()
    li = np.floor((pts - lab_grid.lo) / lab_grid.h).astype(int)
    ok = ((li >= 0) & (li < lab_grid.shape)).all(1)
    lum = np.zeros(len(pts), dtype=bool)
    lum[ok] = lumen_lab[tuple(li[ok].T)]
    lum = lum.reshape(grid.shape)
    dist_lum = (ndi.distance_transform_edt(~lum) * grid.h).astype(np.float32)
    # 鼓膜の面: 鼓膜の点の法線（外側＝ -x の向き）で、鼓膜の近くの点がどちらの側かを決める
    tm_c = TM.mean(0)
    _, tm_n, _, _, _ = fit_plane(TM)
    if tm_n[0] > 0:
        tm_n = -tm_n  # tm_n は外へ
    tm_tree = cKDTree(TM)
    dd, ii = tm_tree.query(pts)
    side = (pts - TM[ii]) @ tm_n  # 正なら外側
    plane_side = (pts - tm_c) @ tm_n
    lateral = np.where(dd < 3.0, side > 0.05, plane_side > 0.05).reshape(grid.shape)
    medial = np.where(dd < 3.0, side < -0.05, plane_side < -0.05).reshape(grid.shape)
    # 鼓室
    hull_pts = np.vstack([TM] + [P for P, _ in oss] + [win["oval"][None], win["round"][None]])
    hull = Delaunay(hull_pts)
    inhull = (hull.find_simplex(pts) >= 0).reshape(grid.shape)
    cav = ndi.binary_dilation(inhull, iterations=int(round(CAV_PAD / grid.h)))
    near_win = (np.linalg.norm(pts - win["oval"], axis=1) < 1.2) | (np.linalg.norm(pts - win["round"], axis=1) < 1.0)
    cav &= medial & bone & ((dist_lum >= CAV_WALL) | near_win.reshape(grid.shape)) & ~lum
    cav &= ~ossm
    cl, ck = ndi.label(cav)
    cav = cl == (np.argmax(np.bincount(cl.ravel())[1:]) + 1)
    print(f"  鼓室 {cav.sum() * grid.h ** 3:.0f}mm³")
    # 外耳道: 鼓膜の外から x の断面ごとに
    free = ~bone & ~ear & lateral & ~ossm
    meat = np.zeros(grid.shape, dtype=bool)
    center = tm_c[1:].copy()
    ys = grid.lo[1] + (np.arange(grid.shape[1]) + 0.5) * grid.h
    zs = grid.lo[2] + (np.arange(grid.shape[2]) + 0.5) * grid.h
    YY, ZZ = np.meshgrid(ys, zs, indexing="ij")
    ix0 = int((tm_c[0] + 2.5 - grid.lo[0]) / grid.h)
    r_est = MEATUS_R0
    track = []
    seen_ear = False
    for ix in range(min(ix0, grid.shape[0] - 1), -1, -1):
        x = grid.lo[0] + (ix + 0.5) * grid.h
        dy, dz = YY - center[0], ZZ - center[1]
        disk = dy ** 2 + dz ** 2 <= MEATUS_R ** 2
        rim = disk & (dy ** 2 + dz ** 2 > (MEATUS_R - 2 * grid.h) ** 2)
        if (ear[ix] & disk).any():
            seen_ear = True
        elif seen_ear or x < tm_c[0] - MEATUS_MAX:
            print(f"  外耳道: x={x:.1f} で耳介の外に出た（鼓膜から {tm_c[0] - x:.1f}mm）")
            break
        sl = free[ix] & disk
        if not sl.any():
            continue
        lab2, _ = ndi.label(sl)
        pts2 = np.argwhere(lab2 > 0)
        dc = (ys[pts2[:, 0]] - center[0]) ** 2 + (zs[pts2[:, 1]] - center[1]) ** 2
        comp = lab2 == lab2[tuple(pts2[np.argmin(dc)])]
        if (comp & rim).sum() > 0.25 * rim.sum():
            # 壁の無い所（骨と耳介の間のすき間など）: これまでの太さの円でつなぐ
            comp &= dy ** 2 + dz ** 2 <= r_est ** 2
        else:
            r_est = 0.8 * r_est + 0.2 * np.sqrt(comp.sum() * grid.h ** 2 / np.pi)
        if not comp.any():
            continue
        c_new = np.array([YY[comp].mean(), ZZ[comp].mean()])
        center = 0.7 * center + 0.3 * c_new
        track.append((ix, *c_new, np.sqrt(comp.sum() * grid.h ** 2 / np.pi)))
    # 断面ごとの中心と太さをならし、その円（少し広げて壁に沿わせる）のうち空いた所を外耳道にする（段のない管になるように）
    track = np.array(track)
    cy = ndi.gaussian_filter1d(track[:, 1], 6, mode="nearest")
    cz = ndi.gaussian_filter1d(track[:, 2], 6, mode="nearest")
    rr = ndi.gaussian_filter1d(track[:, 3], 6, mode="nearest") * 1.15
    for (ix, _, _, _), y0, z0, r0 in zip(track, cy, cz, rr):
        meat[int(ix)] = free[int(ix)] & ((YY - y0) ** 2 + (ZZ - z0) ** 2 <= r0 ** 2)
    meat = ndi.binary_opening(meat, iterations=1)
    ml, mk = ndi.label(meat)
    meat = ml == (np.argmax(np.bincount(ml.ravel())[1:]) + 1)
    print(f"  外耳道 {meat.sum() * grid.h ** 3:.0f}mm³")
    # 耳管の骨部: Z-Anatomy の耳管の外側の端から鼓室まで、迷路と鼓室の外を通る最短の道
    # 軟骨部の軸（主成分）と外側の端（軸の上でいちばん外の 1.5mm の点の重心）
    tm0, axis_in, _, _, _ = fit_plane(tube_P)
    axis_in = unit(np.linalg.svd(tube_P - tm0, full_matrices=False)[2][0])
    if axis_in[0] < 0:
        axis_in = -axis_in  # 内側（+x）へ
    tt0 = (tube_P - tm0) @ axis_in
    end_pts = tube_P[tt0 < tt0.min() + 1.5]
    tube_end = end_pts.mean(0)
    rel_end = end_pts - tube_end
    tube_r = np.linalg.norm(rel_end - np.outer(rel_end @ axis_in, axis_in), axis=1).max()
    allowed = (bone | cav) & (dist_lum >= TUBE_R[1] + TUBE_CLEAR * 0.5) & ~ossm
    allowed |= (np.linalg.norm(pts - tube_end, axis=1) < tube_r + 1).reshape(grid.shape)
    kidney.H = grid.h
    G, coords = kidney.voxel_graph(allowed)
    cpts = grid.lo + (coords + 0.5) * grid.h
    # 道は迷路から離れるほど通りやすく
    cost = 1 + 3.0 * np.clip((TUBE_R[0] + TUBE_CLEAR - dist_lum[tuple(coords.T)]) / TUBE_CLEAR, 0, 1)
    G = sp.diags(cost) @ G
    start = np.argmin(np.linalg.norm(cpts - tube_end, axis=1))
    in_cav = cav[tuple(coords.T)]
    dist, pred = dijkstra(G, indices=[start], return_predecessors=True)
    dist, pred = dist[0], pred[0]
    goal_c = np.nonzero(in_cav)[0]
    goal = goal_c[np.argmin(dist[goal_c])]
    chain = [goal]
    while chain[-1] != start and pred[chain[-1]] >= 0:
        chain.append(pred[chain[-1]])
    tube_path, _ = resample(cpts[chain], 0.4)  # 鼓室 → 耳管の端
    for _ in range(6):
        tube_path = smooth_path(tube_path, 4)
    # 終わりの 4mm は、軟骨部の向き（軸）に沿って入るように曲線で付けかえる
    k = np.nonzero(np.linalg.norm(tube_path - tube_end, axis=1) > 4.0)[0].max()
    p0, ctrl = tube_path[k], tube_end - axis_in * 2.5
    tt = np.linspace(0, 1, 12)[1:, None]
    tube_path = np.vstack([tube_path[: k + 1], (1 - tt) ** 2 * p0 + 2 * (1 - tt) * tt * ctrl + tt ** 2 * tube_end])
    Lp = np.r_[0, np.cumsum(np.linalg.norm(np.diff(tube_path, axis=0), axis=1))]
    f = Lp / Lp[-1]
    # 半径: 鼓室の口 TUBE_R[0] → 峡部（2/3）TUBE_R[1] → 軟骨部の端 tube_r
    rad = np.where(f < 0.67, TUBE_R[0] + (TUBE_R[1] - TUBE_R[0]) * f / 0.67, TUBE_R[1] + (tube_r * 0.9 - TUBE_R[1]) * (f - 0.67) / 0.33)
    # 軟骨部の中へ少し入れてつなげる
    tube_path = np.vstack([tube_path, tube_end + axis_in * 0.8])
    rad = np.r_[rad, rad[-1]]
    print(f"  耳管の骨部: 長さ {Lp[-1]:.1f}mm、半径 {rad.min():.2f}〜{rad.max():.2f}mm")
    return grid, {"cavity": cav, "meatus": meat, "bone": bone, "ear": ear}, (tube_path, rad)


# ---------------------------------------------------------------- 面
def mask_surface(grid, mask, outer=None, smooth=0.7, level=0.56, min_faces=40, snap=SNAP):
    if not mask.any():
        return None
    lo_i = np.maximum(np.argwhere(mask).min(0) - 4, 0)
    hi_i = np.minimum(np.argwhere(mask).max(0) + 5, np.array(grid.shape))
    sub = mask[tuple(slice(lo_i[k], hi_i[k]) for k in range(3))]
    origin = grid.lo + lo_i * grid.h
    f = ndi.gaussian_filter(np.pad(sub, 2).astype(np.float32), smooth)
    v, faces = surface_nets(f, level)
    if not len(faces):
        return None
    v = taubin(v, faces, iterations=10)
    mm = origin + (v - 2 + 0.5) * grid.h
    if outer is not None:
        mm, _ = kidney.snap(mm, *outer, reach=snap)
    n = len(mm)
    adj = sp.coo_matrix((np.ones(len(faces) * 3), (np.repeat(faces[:, 0], 3), faces.ravel())), shape=(n, n))
    k, comp = connected_components(adj, directed=False)
    size = np.bincount(comp[faces[:, 0]], minlength=k)
    faces = faces[size[comp[faces[:, 0]]] >= min_faces]
    if not len(faces):
        return None
    used = np.unique(faces)
    remap = -np.ones(n, dtype=np.int64)
    remap[used] = np.arange(len(used))
    return mm[used], remap[faces]


def merge(*meshes):
    Ps, Fs, o = [], [], 0
    for P, F in meshes:
        Ps.append(P)
        Fs.append(F + o)
        o += len(P)
    return np.vstack(Ps), np.vstack(Fs)


# ---------------------------------------------------------------- 確かめる絵
def first_hit(L):
    nz = L > 0
    i = np.argmax(nz, axis=-1)
    v = np.take_along_axis(L, i[..., None], -1)[..., 0]
    v[~nz.any(-1)] = 0
    return v


def color_of(lab):
    img = np.full(lab.shape + (3,), 30, dtype=np.uint8)
    for k, c in COLORS.items():
        img[lab == k] = c
    return img


def check_images(side, grid, labels, mid=None):
    from PIL import Image

    def save(img, name, scale):
        im = Image.fromarray(img)
        im.resize((im.width * scale, im.height * scale), Image.NEAREST).save(os.path.join(DIR, f"check-{side}-{name}.png"))

    # 外から見た形（外側＝左から右へ見る・上から・後ろから）。膜迷路は骨迷路を外したもの
    bony = np.isin(labels, (VEST, ANT, POST, LAT, CRUS, SV, ST, OW, RW))
    for name, lab in (("bony", np.where(bony, labels, 0)), ("membranous", np.where(bony, 0, labels))):
        views = [
            first_hit(np.moveaxis(lab, 0, -1))[::-1, :],  # 外側から（右の耳。前が右）
            first_hit(np.moveaxis(lab, 1, -1)[:, :, ::-1]).T[::-1, :],  # 上から（後ろが上、内側が右）
            first_hit(lab).T[::-1, ::-1],  # 後ろから
        ]
        hmax = max(v.shape[0] for v in views)
        row = np.concatenate([np.pad(color_of(v), ((0, hmax - v.shape[0]), (0, 6), (0, 0))) for v in views], 1)
        save(row, name, 3)
    # 断面: 蝸牛の軸を通る面など、x・y・z の真ん中あたり
    rows = []
    for axis in range(3):
        cuts = []
        for frac in (0.35, 0.5, 0.65):
            k = int(grid.shape[axis] * frac)
            sl = [slice(None)] * 3
            sl[axis] = k
            img = color_of(labels[tuple(sl)])
            cuts.append(np.pad(img.transpose(1, 0, 2)[::-1], ((0, 0), (0, 4), (0, 0))))
        hmax = max(c.shape[0] for c in cuts)
        rows.append(np.concatenate([np.pad(c, ((0, hmax - c.shape[0]), (0, 0), (0, 0))) for c in cuts], 1))
    wmax = max(r.shape[1] for r in rows)
    save(np.concatenate([np.pad(r, ((0, 4), (0, wmax - r.shape[1]), (0, 0))) for r in rows], 0), "sections", 2)
    if mid is not None:
        g, m = mid
        lab = np.zeros(g.shape, dtype=np.int16)
        lab[m["bone"]] = 1
        lab[m["ear"]] = 2
        lab[m["cavity"]] = 3
        lab[m["meatus"]] = 4
        pal = np.array([(250, 250, 250), (225, 215, 190), (235, 190, 170), (80, 160, 230), (240, 120, 80)], dtype=np.uint8)
        cuts = []
        for frac in (0.3, 0.45, 0.6, 0.75):
            k = int(g.shape[2] * frac)
            cuts.append(np.pad(pal[lab[:, :, k]].transpose(1, 0, 2)[::-1], ((0, 0), (0, 4), (0, 0))))
        save(np.concatenate(cuts, 1), "middle-z", 3)
        cuts = []
        for frac in (0.3, 0.45, 0.6):
            k = int(g.shape[1] * frac)
            cuts.append(np.pad(pal[lab[:, k, :]].transpose(1, 0, 2)[::-1], ((0, 0), (0, 4), (0, 0))))
        save(np.concatenate(cuts, 1), "middle-y", 3)


# ---------------------------------------------------------------- 全体
def build_side(side, data):
    mirror = side == "left"
    d = {k: load(m, mirror) for k, m in data[side].items()}
    d["external ear"] = load(data["both"]["external ear"], mirror)
    print(f"{side}:")
    d["ossicles"] = {k: (load(data["right"][k])[0], d[k][0]) for k in ("malleus", "incus", "stapes", "tympanic membrane")}
    grid, labels, memgrid, memlab, cinfo, lumen, C, ow_loop, outer_lab = labyrinth(d)
    target = d["tympanic membrane"][0].mean(0)
    labels, win = make_windows(grid, labels, ow_loop, cinfo, target, C)
    mgrid, mid, tube = middle(d, grid, labels, win, lumen)
    if CHECK:
        check_images(side, grid, labels, (mgrid, mid))
    parts = []

    def add(slug, name, mesh):
        if mesh is None:
            raise SystemExit(f"{side} {name} の形ができません")
        P, F = mesh
        if mirror:
            P = P * [-1, 1, 1]
            F = F[:, ::-1]
        parts.append({"id": f"ZE_{slug}_{side[0]}", "name": f"{side} {name}", "positions": np.round(P / 1000.0, 6).ravel().tolist(), "indices": np.asarray(F).ravel().tolist()})
        print(f"  {name}: {len(P)} 点 {len(F)} 三角形")

    for lab, slug, name, snapped in PARTS:
        thin = lab in (ANT_C, POST_C, LAT_C, OW, RW)
        if lab in MEM_LABELS:
            add(slug, name, mask_surface(memgrid, memlab == lab, smooth=1.0, level=0.5, min_faces=20))
            continue
        add(slug, name, mask_surface(grid, labels == lab, outer=outer_lab if snapped else None, smooth=0.6 if thin else 0.7,
                                    level=0.45 if thin else 0.66 if lab in (SV, CD, ST) else 0.56, min_faces=10 if thin else 40))
    bone_mesh = merge(d["temporal bone"], d["external ear"])
    add("meatus", "external acoustic meatus", mask_surface(mgrid, mid["meatus"], outer=bone_mesh, smooth=1.0, snap=0.3))
    add("cavity", "tympanic cavity", mask_surface(mgrid, mid["cavity"], smooth=0.9))
    path, rad = tube
    P, F = heart.tube(path, rad, sides=14)
    add("bony_tube", "bony part of auditory tube", (P * 1000.0, F))
    return parts


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    with ProcessPoolExecutor(2) as pool:  # 左右を並べて
        parts = sum(pool.map(build_side, ("right", "left"), (data, data)), [])
    with open(os.path.join(DIR, "parts.json"), "w") as f:
        json.dump({"parts": parts}, f)
    print(os.path.join(DIR, "parts.json"), len(parts), "部品")


if __name__ == "__main__":
    main()
