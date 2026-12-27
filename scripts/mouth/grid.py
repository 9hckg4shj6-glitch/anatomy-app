# 口の形（scripts/mouth/mouth.py）が使う、ボクセルと距離の場の道具（numpy と scipy だけ）。座標は mm（モデル座標の 1000 倍）。
import os
import sys

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "nasal"))
from nasalseg import surface_nets, taubin  # noqa: E402


def load(m):
    return np.array(m["positions"], float).reshape(-1, 3) * 1000, np.array(m["indices"], np.int64).reshape(-1, 3)


def parity(P, F, lo, h, shape, axis):
    """axis の向きの光線と三角形の交わりの偶奇"""
    u, v = [a for a in range(3) if a != axis]
    G = (P - lo) / h - 0.5
    T = G[F]
    a, b, c = T[:, 0], T[:, 1], T[:, 2]
    # 格子の線にちょうど乗る辺で数えまちがえないように、少しずらす
    ju, jv = 1.37e-4, 2.11e-4
    a, b, c = a.copy(), b.copy(), c.copy()
    for q in (a, b, c):
        q[:, u] += ju
        q[:, v] += jv
    den = (b[:, u] - a[:, u]) * (c[:, v] - a[:, v]) - (b[:, v] - a[:, v]) * (c[:, u] - a[:, u])
    ok = np.abs(den) > 1e-12
    a, b, c, den = a[ok], b[ok], c[ok], den[ok]
    lu = np.ceil(np.minimum(np.minimum(a[:, u], b[:, u]), c[:, u])).astype(int)
    hu = np.floor(np.maximum(np.maximum(a[:, u], b[:, u]), c[:, u])).astype(int)
    lv = np.ceil(np.minimum(np.minimum(a[:, v], b[:, v]), c[:, v])).astype(int)
    hv = np.floor(np.maximum(np.maximum(a[:, v], b[:, v]), c[:, v])).astype(int)
    nu, nv = np.maximum(hu - lu + 1, 0), np.maximum(hv - lv + 1, 0)
    cnt = nu * nv
    cross = np.zeros(shape, np.int8)
    for s in range(0, len(cnt), 200000):
        e = slice(s, s + 200000)
        k = cnt[e]
        rep = np.repeat(np.arange(len(k)), k) + s
        if not len(rep):
            continue
        off = np.arange(len(rep)) - np.repeat(np.cumsum(k) - k, k)
        U = lu[rep] + off // np.maximum(nv[rep], 1)
        W = lv[rep] + off % np.maximum(nv[rep], 1)
        A, B, C, D = a[rep], b[rep], c[rep], den[rep]
        w1 = ((U - A[:, u]) * (C[:, v] - A[:, v]) - (W - A[:, v]) * (C[:, u] - A[:, u])) / D
        w2 = ((B[:, u] - A[:, u]) * (W - A[:, v]) - (B[:, v] - A[:, v]) * (U - A[:, u])) / D
        w0 = 1 - w1 - w2
        z = w0 * A[:, axis] + w1 * B[:, axis] + w2 * C[:, axis]
        zi = np.maximum(np.ceil(z).astype(int), 0)
        good = (w0 >= 0) & (w1 >= 0) & (w2 >= 0) & (U >= 0) & (U < shape[u]) & (W >= 0) & (W < shape[v]) & (zi < shape[axis])
        idx = [None] * 3
        idx[u], idx[v], idx[axis] = U[good], W[good], zi[good]
        np.add.at(cross, tuple(idx), 1)
    return np.cumsum(cross, axis=axis, dtype=np.int16) % 2 == 1


def sample(P, F, step):
    """面の上の点（三角形を step より細かく）"""
    T = P[F]
    e = np.max(np.linalg.norm(T[:, [1, 2, 0]] - T, axis=2), axis=1)
    n = np.clip(np.ceil(e / step).astype(int), 1, 200)
    out = [P]
    for k in np.unique(n):
        t = T[n == k]
        i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1), indexing="ij")
        keep = i + j <= k
        w = np.stack([i[keep], j[keep], k - i[keep] - j[keep]], 1) / k
        out.append(np.einsum("wk,tkd->twd", w, t).reshape(-1, 3))
    return np.concatenate(out)


class Grid:
    def __init__(self, lo, hi, h):
        self.lo = np.asarray(lo, float)
        self.h = h
        self.shape = tuple(np.ceil((np.asarray(hi, float) - self.lo) / h).astype(int))

    def axis(self, k):
        return (self.lo[k] + (np.arange(self.shape[k]) + 0.5) * self.h).astype(np.float32)

    def coords(self):
        """X, Y, Z（そのまま足し引きできる形）"""
        return self.axis(0)[:, None, None], self.axis(1)[None, :, None], self.axis(2)[None, None, :]

    def index(self, pts):
        return np.clip(np.floor((np.asarray(pts, float) - self.lo) / self.h).astype(int), 0, np.array(self.shape) - 1)

    def shell(self, P, F):
        m = np.zeros(self.shape, bool)
        q = np.floor((sample(P, F, self.h * 0.7) - self.lo) / self.h).astype(int)
        q = q[((q >= 0) & (q < self.shape)).all(1)]
        m[tuple(q.T)] = True
        return m

    def solid(self, P, F, fill=False):
        """閉じた形の中（3方向の偶奇の多数決）。fill: 面の点も入れて穴をふさぐ（開いた形・裂け目のある形）"""
        n = sum(parity(P, F, self.lo, self.h, self.shape, k).astype(np.int8) for k in range(3))
        m = n >= 2
        return ndi.binary_fill_holes(m | self.shell(P, F)) if fill else m

    def edt(self, m):
        return ndi.distance_transform_edt(m).astype(np.float32) * self.h

    def sdf(self, m):
        """中で負、外で正の距離（mm）"""
        return self.edt(~m) - self.edt(m) + np.where(m, 0.5, -0.5).astype(np.float32) * self.h

    def blur(self, f, mm):
        return ndi.gaussian_filter(f, mm / self.h)

    def crop(self, lo, hi):
        """箱（mm）で切った小さい格子と、配列を切る添字"""
        a, b = self.index(lo), self.index(hi) + 1
        g = Grid(self.lo + a * self.h, self.lo + b * self.h, self.h)
        g.shape = tuple(int(v) for v in b - a)
        return g, tuple(slice(int(i), int(j)) for i, j in zip(a, b))

    def at(self, f, P):
        """場 f の点 P での値と傾き"""
        q = ((P - self.lo) / self.h - 0.5).T
        v = ndi.map_coordinates(f, q, order=1, mode="nearest")
        e = 0.6
        n = np.stack([ndi.map_coordinates(f, q + e * np.eye(3)[k][:, None], order=1, mode="nearest") - ndi.map_coordinates(f, q - e * np.eye(3)[k][:, None], order=1, mode="nearest") for k in range(3)], 1) / (2 * e * self.h)
        return v, n

    def clip(self, V, T, f):
        """面を場 f < 0 の側だけに切る（切り口は f = 0 の線の上）"""
        d = self.at(f, V)[0]
        keep = d < 0
        n = keep[T].sum(1)
        out = [T[n == 3]]
        P, extra, cache = [V], 0, {}

        def cross(i, j):
            nonlocal extra
            k = (min(i, j), max(i, j))
            if k not in cache:
                t = d[i] / (d[i] - d[j])
                P.append((V[i] + t * (V[j] - V[i]))[None])
                cache[k] = len(V) + extra
                extra += 1
            return cache[k]

        new = []
        for t in T[(n == 1) | (n == 2)]:
            one = keep[t].sum() == 1
            r = int(np.nonzero(keep[t] == one)[0][0])
            a, b, c = t[r], t[(r + 1) % 3], t[(r + 2) % 3]
            ab, ac = cross(a, b), cross(a, c)
            new += [(a, ab, ac)] if one else [(ab, b, c), (ab, c, ac)]
        if new:
            out.append(np.array(new, np.int64))
        T = np.concatenate(out)
        V = np.concatenate(P)
        used = np.unique(T)
        m = np.zeros(len(V), np.int64)
        m[used] = np.arange(len(used))
        return V[used], m[T]

    def mesh_cut(self, whole, region, iterations=6):
        """場 whole を region < 0 の所で切り分けた部品の面。外の面は全体の面を線で切ったもの（となりの部品とぴったり続く）、切り口は別の面でふさぐ"""
        near = np.maximum(whole, region - 2.0).astype(np.float32)
        V, T = self.clip(*self.mesh(near, iterations), region)
        C, U = self.clip(*self.mesh(np.maximum(region, whole - 1.2).astype(np.float32), 3), whole)
        if len(U):
            C, U = self.clip(C, U, region - 0.15)
        return np.concatenate([V, C]), np.concatenate([T, U + len(V)])

    def mesh(self, f, iterations=6):
        """f < 0 の所の面"""
        idx = np.argwhere(f < 0)
        a, b = np.maximum(idx.min(0) - 2, 0), np.minimum(idx.max(0) + 3, self.shape)
        sub = np.pad(-f[a[0]:b[0], a[1]:b[1], a[2]:b[2]], 1, constant_values=-self.h)
        V, T = surface_nets(sub, 0.0)
        V = taubin(V, T, iterations=iterations)
        V = self.lo + (V - 1 + a + 0.5) * self.h
        A, B, C = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
        if np.einsum("ij,ij->i", A, np.cross(B, C)).sum() < 0:
            T = T[:, ::-1]
        return V, T


def smin(a, b, k):
    """なめらかな和（k mm の丸み）"""
    h = np.clip(k - np.abs(a - b), 0, None) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def step(x, a, b):
    """a で 0、b で 1 になるなめらかな段"""
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def largest(m):
    lab, n = ndi.label(m)
    return m if n < 2 else lab == np.bincount(lab.ravel())[1:].argmax() + 1
