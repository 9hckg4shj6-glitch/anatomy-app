#!/usr/bin/env python3
"""面のピン: 部位の印（content/pins.json の球）を、骨・器官の実際の範囲（窩の縁・関節面・胃体の境など）に作り直す。

球のままだと、胃体も肩甲下窩も「丸い印」にしか見えない。ここでは、球の位置を種にして、アプリが表示する形（GLB）の面の上で
範囲の縁を求め、縁からの距離（中が＋、m）を小さな立体の格子（最大 5.2万点）に書く。格子は形の点の番号によらないので、GLB を作り直しても使える。
表示は src/viewer.ts のスポット（patch）、タップの判定は src/patches.ts。

範囲の求め方（scripts/areas/rules.py の RULES・GROUPS）:
  auto   球の中を「中」、球から離れた所を「外」とし、形の折れ目（窩は縁の稜、突起は根もとのくびれ）で切れやすくした
         ランダムウォーク（Grady 2006、面の上では Lai 2008）で境を求める
  group  同じ器官の部位どうし（胃底・胃体・幽門洞…）を一度に分ける。すき間も重なりもできない
  near   相手の形（関節で向かい合う骨・肝臓に触れる胃など）までの距離で範囲を決める（関節面・圧痕）
使い方: python3 scripts/areas/areas.py [--only id,id] [--jobs 4]   （先に node scripts/areas/export.mjs）
出力: data-raw/areas/fields/<ID>.npz（格子）と、確かめる絵のための data-raw/areas/paint/<ID>.npz（点・三角形・値）
"""
import argparse, json, os, sys, time
from concurrent.futures import ProcessPoolExecutor, as_completed
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../.."))
RAW = os.path.join(ROOT, "data-raw/areas")
sys.path.insert(0, HERE)
from rules import RULES, GROUPS, AUTO, LEFT_ONLY  # noqa: E402

META = json.load(open(os.path.join(RAW, "mesh.json")))
BIN = np.memmap(os.path.join(RAW, "mesh.bin"), dtype=np.uint8, mode="r")
PINS = json.load(open(os.path.join(ROOT, "content/pins.json")))


def term_table():
    out = {}
    folder = os.path.join(ROOT, "content/terms")
    for f in sorted(os.listdir(folder)):
        d = json.load(open(os.path.join(folder, f)))
        for u in d["units"]:
            for t in u["terms"]:
                out[t["id"]] = dict(t, system=d["system"])
    return out


TERMS = term_table()


def load(element):
    p = META["parts"][element]
    a, n = p["points"]
    b, m = p["indices"]
    v = np.frombuffer(BIN[a:a + n * 4].tobytes(), np.float32).reshape(-1, 3).astype(np.float64)
    f = np.frombuffer(BIN[b:b + m * 4].tobytes(), np.uint32).reshape(-1, 3).astype(np.int64)
    # 量子化で分かれた点をまとめる
    key = np.round(v * 1e5).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    f = inv.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return v[first], f


def merge(elements):
    vs, fs, at = [], [], 0
    for e in elements:
        v, f = load(e)
        vs.append(v)
        fs.append(f + at)
        at += len(v)
    return np.concatenate(vs), np.concatenate(fs)


def outer(elements, gap=0.0011):
    """部品どうしが向かい合う内側の壁（区域の境の面など）を除いた、外の面だけの形"""
    parts = [load(e) for e in elements]
    vs, fs, at = [], [], 0
    mids = [v[f].mean(1) for v, f in parts]
    ns = []
    for v, f in parts:
        n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        ns.append(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-15))
    for k, (v, f) in enumerate(parts):
        lo, hi = v.min(0) - gap, v.max(0) + gap
        keep = np.ones(len(f), bool)
        for j, (w, g) in enumerate(parts):
            if j == k or (w.min(0) > hi).any() or (w.max(0) < lo).any():
                continue
            d, i = cKDTree(mids[j]).query(mids[k], distance_upper_bound=0.006)
            ok = np.isfinite(d)
            i = np.where(ok, i, 0)
            # 相手の面までの、面に直角な距離
            off = np.abs(((mids[k] - mids[j][i]) * ns[j][i]).sum(1))
            keep &= ~(ok & (off < gap) & ((ns[k] * ns[j][i]).sum(1) < -0.35))
        a, b = compact(v, f[keep])
        vs.append(a)
        fs.append(b + at)
        at += len(a)
    return np.concatenate(vs), np.concatenate(fs)


def hull(elements, h=0.0014, grow=4):
    """いくつもの部品（心臓の壁・中隔・弁など）をひとまとめにした、外がわの面だけの形"""
    from scipy import ndimage as ndi
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "nasal"))
    from nasalseg import surface_nets, taubin
    v, f = merge(elements)
    v, f = refine(v, f, h * 1.2, lambda m, l: np.ones(len(m), bool))
    pts = np.concatenate([v, v[f].mean(1)])
    pad = grow + 3
    lo = pts.min(0) - pad * h
    shape = np.ceil((pts.max(0) - lo) / h).astype(int) + pad
    m = np.zeros(shape, bool)
    m[tuple(np.round((pts - lo) / h).astype(int).T)] = True
    # ふくらませてすき間をふさぎ、外とつながらない所をうめて、同じだけ縮める
    far = ndi.distance_transform_edt(~m)
    full = ndi.binary_fill_holes(far <= grow)
    d = ndi.distance_transform_edt(full) - ndi.distance_transform_edt(~full) - grow
    a, b = surface_nets(ndi.gaussian_filter(d, 0.7), 0.0)
    a = lo + taubin(a, b, iterations=6) * h
    if np.einsum("ij,ij->i", a[b[:, 0]], np.cross(a[b[:, 1]], a[b[:, 2]])).sum() < 0:
        b = b[:, ::-1]
    return a, b


def refine(v, f, limit, inside):
    """長い辺を2つに割って、辺を limit 以下にする（inside(中点) の所だけ）"""
    for _ in range(12):
        e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
        u, inv = np.unique(e, axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        l = np.linalg.norm(v[u[:, 0]] - v[u[:, 1]], axis=1)
        mid = (v[u[:, 0]] + v[u[:, 1]]) / 2
        cut = (l > limit) & inside(mid, l)
        if not cut.any():
            break
        new = np.full(len(u), -1)
        new[cut] = len(v) + np.arange(cut.sum())
        v = np.concatenate([v, mid[cut]])
        n = len(f)
        a, b, c = f.T
        ab, bc, ca = new[inv[:n]], new[inv[n:2 * n]], new[inv[2 * n:]]
        k = (ab >= 0).astype(int) + (bc >= 0) + (ca >= 0)
        out = [f[k == 0]]
        s = k == 3
        out += [np.stack(x, 1) for x in ((a[s], ab[s], ca[s]), (ab[s], b[s], bc[s]), (ca[s], bc[s], c[s]), (ab[s], bc[s], ca[s]))]
        for (p, q, r, pq, qr, rp) in ((a, b, c, ab, bc, ca), (b, c, a, bc, ca, ab), (c, a, b, ca, ab, bc)):
            s = (k == 1) & (pq >= 0)
            out += [np.stack((p[s], pq[s], r[s]), 1), np.stack((pq[s], q[s], r[s]), 1)]
            s = (k == 2) & (rp < 0)
            out += [np.stack((pq[s], q[s], qr[s]), 1), np.stack((p[s], pq[s], qr[s]), 1), np.stack((p[s], qr[s], r[s]), 1)]
        f = np.concatenate(out)
    return v, f


def normals(v, f):
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    out = np.zeros_like(v)
    for k in range(3):
        np.add.at(out, f[:, k], n)
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def edges_of(f):
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    return np.unique(e, axis=0)


def compact(v, f):
    used = np.unique(f)
    new = np.full(len(v), -1)
    new[used] = np.arange(len(used))
    return v[used], new[f]


class Surface:
    """部位ののる面（近くだけを細かくしたもの）と、折れ目の強さ"""

    def __init__(self, elements, center, reach, limit, scale, shell=False):
        v, f = hull(elements) if shell == "hull" else outer(elements) if shell else merge(elements)
        box = lambda p, l: np.linalg.norm(p - center, axis=1) < reach + l
        keep = box(v[f].mean(1), 0.02 + limit * 4)
        v, f = compact(v, f[keep]) if keep.any() else (v, f)
        size = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum() / 2
        limit = max(limit, (size / MOST * 1.6) ** 0.5)
        self.limit = limit
        v, f = refine(v, f, limit, box)
        keep = np.linalg.norm(v[f].mean(1) - center, axis=1) < reach + limit
        self.v, self.f = compact(v, f[keep])
        self.n = normals(self.v, self.f)
        self.e = edges_of(self.f)
        if shell and shell != "hull":
            self.e = np.unique(np.concatenate([self.e, self.bridges(max(limit * 1.6, 0.0022))]), axis=0)
        self.l = np.maximum(np.linalg.norm(self.v[self.e[:, 0]] - self.v[self.e[:, 1]], axis=1), 1e-6)
        self.scale = scale
        if scale:  # 付着面（attach.py）は折れを使わないので計算しない
            self.curve = self.curvature(scale)

    def bridges(self, reach, along=0.0):
        """別の部品どうし（肺の区域・肝臓の区域・脳の回）の、すぐ近くの点をつなぐ辺"""
        n = len(self.v)
        g = sp.coo_matrix((np.ones(len(self.e)), (self.e[:, 0], self.e[:, 1])), shape=(n, n))
        _, lab = sp.csgraph.connected_components(g, directed=False)
        # 部品のふちどうしだけをつなぐ（点が多いと組の数がふくらむので、点ごとに近い方から6つまで）
        d, i = cKDTree(self.v).query(self.v, k=7, distance_upper_bound=reach)
        a = np.repeat(np.arange(n), 6)
        b = i[:, 1:].reshape(-1)
        ok = b < n
        pairs = np.stack([a[ok], b[ok]], 1)
        keep = lab[pairs[:, 0]] != lab[pairs[:, 1]]
        keep &= (self.n[pairs[:, 0]] * self.n[pairs[:, 1]]).sum(1) > along
        return np.sort(pairs[keep], axis=1).astype(self.e.dtype)

    def adjacency(self, w=None):
        n = len(self.v)
        w = np.ones(len(self.e)) if w is None else w
        a = sp.coo_matrix((np.r_[w, w], (np.r_[self.e[:, 0], self.e[:, 1]], np.r_[self.e[:, 1], self.e[:, 0]])), shape=(n, n))
        return a.tocsr()

    def smooth(self, x, scale):
        """面の上で scale ぶんならす（熱の広がり）"""
        w = 1.0 / self.l
        a = self.adjacency(w)
        d = np.asarray(a.sum(1)).ravel()
        area = np.zeros(len(self.v))
        t = np.linalg.norm(np.cross(self.v[self.f[:, 1]] - self.v[self.f[:, 0]], self.v[self.f[:, 2]] - self.v[self.f[:, 0]]), axis=1) / 6
        for k in range(3):
            np.add.at(area, self.f[:, k], t)
        # 辺の重み 1/l の和はおよそ「1点あたり 面積÷l³」なので、長さの2乗で割り戻す
        lm = np.median(self.l)
        m = sp.diags(np.maximum(area, 1e-12) / np.median(np.maximum(area, 1e-12)))
        lap = (sp.diags(d) - a) * lm
        return spla.splu((m + (scale / lm) ** 2 / 4 * lap).tocsc()).solve(x)

    def curvature(self, scale):
        """scale ほどの大きさで見た折れ（隣の点への傾き。へこみが＋、出っぱりが−）× scale"""
        n = self.smooth(self.n, scale * 0.5)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        i, j = self.e.T
        d = self.v[j] - self.v[i]
        k = -((n[j] - n[i]) * d).sum(1) / self.l ** 2  # 出っぱりが − になる向き
        s, c = np.zeros(len(self.v)), np.zeros(len(self.v))
        for a in (i, j):
            np.add.at(s, a, k)
            np.add.at(c, a, 1)
        self.edge_curve = k * scale
        return s / np.maximum(c, 1) * scale

    def walk(self, seeds, kind, beta):
        """seeds: 点ごとの札（-1 は未定、0.. は札）。札ごとの確からしさを返す"""
        k = self.edge_curve
        # 突起（up）は根もとのへこみで、窩（down）は縁の出っぱりで切れやすくする
        stop = np.maximum(k, 0) if kind == "up" else np.maximum(-k, 0) if kind == "down" else np.abs(k) if kind == "both" else np.zeros(len(k))
        w = np.exp(-beta * stop) / self.l * np.median(self.l) + 1e-5
        a = self.adjacency(w)
        lap = (sp.diags(np.asarray(a.sum(1)).ravel()) - a).tocsr()
        free = np.flatnonzero(seeds < 0)
        fixed = np.flatnonzero(seeds >= 0)
        count = seeds.max() + 1
        x = np.zeros((len(seeds), count))
        x[fixed, seeds[fixed]] = 1
        if len(free):
            m = lap[free][:, free] + sp.identity(len(free)) * 1e-9
            rhs = -lap[free][:, fixed] @ x[fixed]
            x[free] = spla.splu(m.tocsc()).solve(np.asarray(rhs))
        return x

    def part_of(self, mask, points):
        """mask の中で、points に近いかたまりだけを残す"""
        sel = mask[self.e[:, 0]] & mask[self.e[:, 1]]
        n = len(self.v)
        g = sp.coo_matrix((np.ones(sel.sum()), (self.e[sel, 0], self.e[sel, 1])), shape=(n, n))
        _, lab = sp.csgraph.connected_components(g, directed=False)
        tree = cKDTree(self.v[mask]) if mask.any() else None
        if tree is None:
            return mask
        ids = np.flatnonzero(mask)
        near = {lab[ids[i]] for i in tree.query(points)[1]}
        return mask & np.isin(lab, list(near))

    def holes(self, mask):
        """範囲に囲まれて残った穴（いちばん大きい外側のほかの、範囲の外のかたまり）"""
        sel = ~mask[self.e[:, 0]] & ~mask[self.e[:, 1]]
        n = len(self.v)
        g = sp.coo_matrix((np.ones(sel.sum()), (self.e[sel, 0], self.e[sel, 1])), shape=(n, n))
        _, lab = sp.csgraph.connected_components(g, directed=False)
        count = np.bincount(lab[~mask], minlength=lab.max() + 1)
        # 範囲にふちで接するものだけ（つながっていない切れ端は穴ではない）
        i, j = self.e.T
        touch = np.zeros(len(count), bool)
        touch[lab[i[~mask[i] & mask[j]]]] = True
        touch[lab[j[~mask[j] & mask[i]]]] = True
        return ~mask & touch[lab] & (lab != count.argmax()) & (count[lab] < mask.sum() * 0.3)

    def border(self, score):
        """score = 0 の線からの距離（中が＋）"""
        i, j = self.e.T
        cross = (score[i] > 0) != (score[j] > 0)
        if not cross.any():
            return np.where(score > 0, 0.05, -0.05)
        a, b = score[i[cross]], score[j[cross]]
        t = (a / (a - b))[:, None]
        line = self.v[i[cross]] * (1 - t) + self.v[j[cross]] * t
        d, _ = cKDTree(line).query(self.v, k=min(3, len(line)))
        d = d.reshape(len(self.v), -1)[:, 0]
        return np.where(score > 0, d, -d)


def elements_of(term_id, side="right"):
    """語の部品。両側あるときは右（x<0）だけ"""
    t = META["terms"].get(term_id)
    if not t:
        return []
    ids = [e for e in t["elements"] if e in META["parts"]]
    if side == "all" or len(ids) < 2:
        return ids
    mid = {e: (META["parts"][e]["bounds"][0][0] + META["parts"][e]["bounds"][1][0]) / 2 for e in ids}
    right = [e for e in ids if mid[e] < 0.004]
    return right or ids


def pin_points(pid):
    """ピンの点。左だけの部位（LEFT_ONLY）は、右の形で求めて最後に写すので、右へ写した点を返す"""
    return np.array(PINS[pid]["at"], float) * ([-1, 1, 1] if pid in LEFT_ONLY else [1, 1, 1])


def near_distance(v, terms, side="all"):
    es = [e for t in terms for e in (elements_of(t, side) if t in META["terms"] else [t])]
    c = v.mean(0)
    r = np.linalg.norm(v - c, axis=1).max() + 0.03
    pts = []
    for e in es:
        p, f = load(e)
        keep = np.linalg.norm(p[f].mean(1) - c, axis=1) < r + 0.02
        if keep.any():
            q, g = compact(p, f[keep])
            q, g = refine(q, g, max(0.0022, r / 60), lambda m, l: np.ones(len(m), bool))
            pts.append(q)
    if not pts:
        return np.full(len(v), 9.0)
    return cKDTree(np.concatenate(pts)).query(v)[0]


MOST = 16000  # 1つの面で解く点の数のめやす
CELLS = 42000  # 1つの格子の点の数の上限（1点1バイト）


def grid_of(s, value, face, thick=0, flat=None):
    """縁からの距離（value）を格子に書く。face があれば、その向きを向いた点だけから。thick: 面からこの距離までは塗る。
    flat は境が平らな面のときの距離の式（straight）。格子の点でじかに計算すると、縁がまっすぐになる"""
    inside = value > 0
    if not inside.any():
        raise ValueError("範囲が空")
    use = np.ones(len(s.v), bool)
    if face is not None:
        use = s.n @ face > -0.25
    p = s.v[use]
    val = value[use]
    lo = s.v[inside].min(0)
    hi = s.v[inside].max(0)
    span = (hi - lo).max()
    pad = max(0.0022, span * 0.07)
    lo, hi = lo - pad, hi + pad
    box = hi - lo
    h = max(0.00035, s.limit * 0.42)
    while np.prod(np.ceil(box / h) + 1) > CELLS or box.max() / h > 250:
        h *= 1.04
    dims = np.maximum(np.ceil(box / h).astype(int) + 1, 2)
    axes = [lo[k] + h * np.arange(dims[k]) for k in range(3)]
    g = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3)
    near = (p > lo - 3 * h).all(1) & (p < hi + 3 * h).all(1)
    tree = cKDTree(p[near])
    dist, idx = tree.query(g, k=4, workers=1)
    w = 1 / (dist + h * 0.15) ** 2
    out = (val[near][idx] * w).sum(1) / w.sum(1)
    if flat is not None:
        # 式では中なのに範囲から外した所（つながっていないかたまり）は、点の値のまま（境から 1.5 mm までの小さなかけらは式に任せる）
        cut = (flat(p[near]) > 0.0015) & (val[near] <= 0)
        out = np.where(cut[idx[:, 0]], out, flat(g))
    # 格子の点が面から遠いほど外に寄せる（裏側や、となりの骨を塗らないように）
    far = dist[:, 0] - max(1.8 * h, s.limit * 1.1, thick)
    limit = max(4 * h, 0.0055)
    out = np.where(far > 0, -limit, out)
    q = np.clip(np.round(out / limit * 127) + 128, 1, 255).astype(np.uint8)
    q[far > 0] = 1
    return dict(lo=lo, h=h, dims=dims, limit=limit, data=q.reshape(dims))


_TWIN = {}


def twin(element):
    """左右の反対側の部品。正中の部品（左右で1つ）はそれ自身。見つからなければ None"""
    if element not in _TWIN:
        lo, hi = (np.array(x) for x in META["parts"][element]["bounds"])
        if lo[0] < -0.004 and hi[0] > 0.004:
            _TWIN[element] = element
        else:
            c, size, best, gap = (lo + hi) / 2 * [-1, 1, 1], hi - lo, None, 0.012
            for e, p in META["parts"].items():
                a, b = (np.array(x) for x in p["bounds"])
                d = np.linalg.norm((a + b) / 2 - c) + np.abs((b - a) - size).max()
                if e != element and d < gap:
                    best, gap = e, d
            _TWIN[element] = best
    return _TWIN[element]


def both_sides(s, value, elements, shell=False):
    """右側の範囲を、左の部品の面にも写す。アプリは左側の点を折り返して同じ格子を読むが、左の形は右と 1〜数mm 違うので、
    右の面だけで格子を書くと、左では範囲が欠けて点々になる。左の面（右へ折り返したもの）の点と値を足して返す"""
    twins = [t for t in dict.fromkeys(twin(e) for e in elements) if t]
    if not twins:
        return s, value
    inside = value > 0
    c = (s.v[inside].min(0) + s.v[inside].max(0)) / 2
    r = np.linalg.norm(s.v[inside] - c, axis=1).max()
    t = Surface(twins, c * [-1, 1, 1], r + max(0.006, 6 * s.limit), s.limit, None, shell)
    if len(t.v) < 4:
        return s, value
    v, n = t.v * [-1, 1, 1], t.n * [-1, 1, 1]
    # 場所と面の向きの両方が近い点の値を写す
    d, i = cKDTree(np.concatenate([s.v, s.n * 0.004], 1)).query(np.concatenate([v, n * 0.004], 1), k=4)
    w = 1 / (d + 2e-4) ** 2
    x = (value[i] * w).sum(1) / w.sum(1)
    if (x > 0).any() and not (x > 0).all():
        x = drop_bits(t, soften(t, x, s.limit * 1.5))
    x = np.where(v[:, 0] < 0.0015, x, np.minimum(x, -1e-3))
    m = type("Both", (), {})()
    m.v, m.n, m.limit = np.concatenate([s.v, v]), np.concatenate([s.n, n]), s.limit
    return m, np.concatenate([value, x])


def drop_bits(s, value, least=0.06):
    """離れた小さなかけら（いちばん大きいかたまりの6%より小さいもの）を外す"""
    mask = value > 0
    if not mask.any():
        return value
    sel = mask[s.e[:, 0]] & mask[s.e[:, 1]]
    g = sp.coo_matrix((np.ones(sel.sum()), (s.e[sel, 0], s.e[sel, 1])), shape=(len(s.v),) * 2)
    _, lab = sp.csgraph.connected_components(g, directed=False)
    count = np.bincount(lab[mask], minlength=lab.max() + 1)
    return np.where(mask & (count[lab] < count.max() * least), np.minimum(-value, -1e-3), value)


def paint_all(s, value, pid, extra):
    os.makedirs(os.path.join(RAW, "paint"), exist_ok=True)
    np.savez_compressed(os.path.join(RAW, "paint", pid + ".npz"), v=s.v.astype(np.float32), f=s.f.astype(np.int32), x=value.astype(np.float32), **extra)


def save(s, value, pid, rule):
    face = rule.get("face", "pin")
    n = PINS[pid].get("n")
    inside = value > 0
    if isinstance(face, str):
        face = None
        if n is not None and inside.any():
            # 薄い骨の裏と混ざらないよう、範囲の面がおおむね1つの向きなら、その向きを使う
            m = s.n[inside].mean(0)
            if np.linalg.norm(m) > 0.55:
                face = m / np.linalg.norm(m)
    elif face is not None:
        face = np.array(face, float) / np.linalg.norm(face)
    mirror = bool(not PINS[pid].get("one") and pid not in LEFT_ONLY and s.v[inside][:, 0].max() < 0.0015)
    g = grid_of(*(both_sides(s, value, rule["elements"], rule.get("shell", False)) if mirror else (s, value)), face, rule.get("thick", 0), rule.get("flat"))
    os.makedirs(os.path.join(RAW, "fields"), exist_ok=True)
    c = (s.v[inside].min(0) + s.v[inside].max(0)) / 2
    if pid in LEFT_ONLY:  # 左右がちょうど鏡うつしの形（大脳）の、左だけの部位
        g["lo"] = np.array([-(g["lo"][0] + g["h"] * (g["dims"][0] - 1)), *g["lo"][1:]])
        g["data"] = g["data"][::-1].copy()
        c = c * [-1, 1, 1]
        face = None if face is None else face * [-1, 1, 1]
    r = np.linalg.norm(s.v[inside] * ([-1, 1, 1] if pid in LEFT_ONLY else [1, 1, 1]) - c, axis=1).max()
    np.savez_compressed(os.path.join(RAW, "fields", pid + ".npz"), c=c, r=r, face=np.zeros(3) if face is None else face,
                        mirror=mirror, **g)
    paint_all(s, value, pid, dict(at=pin_points(pid), r=PINS[pid]["r"]))
    area = np.linalg.norm(np.cross(s.v[s.f[:, 1]] - s.v[s.f[:, 0]], s.v[s.f[:, 2]] - s.v[s.f[:, 0]]), axis=1) / 2
    a = area[(value[s.f] > 0).all(1)].sum() * 1e6
    disk = np.pi * (PINS[pid]["r"] * 1000) ** 2
    return f"{pid}: {a:.0f}mm²（丸の印は約 {disk * len(PINS[pid]['at']):.0f}）r={r * 1000:.0f}mm face={'有' if face is not None else '無'}"


def soften(s, value, amount):
    """縁のぎざぎざをならす"""
    if not amount:
        return value
    limit = max(amount * 4, 0.004)
    return s.border(s.smooth(np.clip(value, -limit, limit), amount))


def unit(v):
    v = np.array(v, float)
    return v / np.linalg.norm(v)


def eye_center():
    v, _ = merge([e for e in elements_of("sclera")])
    return (v.min(0) + v.max(0)) / 2


def gap_auto(s, pid, gap, plus, more=None):
    """ピンのまわりで相手にいちばん近い所の距離を基準にする"""
    d = cKDTree(pin_points(pid)).query(s.v)[0]
    near = gap[d < max(PINS[pid]["r"], 0.004)]
    base = np.percentile(near, 15) if len(near) else gap.min()
    if more is not None:
        return base + more
    return base + (0.0042 if plus else 0.0018) * max(1, min(2.4, PINS[pid]["r"] / 0.008))


def where(s, spec, pid, factor=0.5, cache=None):
    """spec を満たす点"""
    cache = {} if cache is None else cache
    if spec == "pin":
        d = cKDTree(pin_points(pid)).query(s.v)[0]
        m = d < PINS[pid]["r"] * factor
        n = PINS[pid].get("n")
        if n is not None:
            m &= s.n @ np.array(n, float) > -0.2
        return m
    if isinstance(spec, str) and spec.startswith("label:"):
        names, lab, deep = cache["labels"]
        want = spec[6:]
        return (lab >= 0) & deep if want == "*" else (np.array([n == want for n in names])[lab] & (lab >= 0) & deep)
    if isinstance(spec, tuple):
        if isinstance(spec[0], str):  # ほかの部位のピンの中心から
            spec = (pin_points(spec[0]).mean(0), spec[1])
        return np.linalg.norm(s.v - np.array(spec[0]), axis=1) < spec[1]
    m = np.ones(len(s.v), bool)
    for nx, w in spec.get("cut", []):
        m &= (s.v - np.array(w)) @ unit(nx) > 0
    if "face" in spec:
        c = s.n @ unit(spec["face"])
        m &= c > spec.get("cos", 0.7)
        if "max" in spec:
            m &= c < spec["max"]
    if "label" in spec:  # 脳の回の札（brain.py）。near_label: (回の名前, m) その回から m の中
        names, lab, deep = cache["labels"]
        m &= np.isin(lab, [names.index(n) for n in spec["label"]]) & deep
        if "near_label" in spec:
            n, r = spec["near_label"]
            m &= cKDTree(s.v[(lab == names.index(n)) & deep]).query(s.v)[0] < r
    for key, far in (("near", False), ("far", True)):
        if key in spec:
            k = tuple(spec[key])
            if k not in cache:
                cache[k] = near_distance(s.v, k)
            limit = spec["beyond" if far else "gap"]
            if isinstance(limit, str):
                more = float(limit.split(":")[1]) if ":" in limit else None
                limit = gap_auto(s, pid, cache[k], limit.endswith("+"), more)
            m &= cache[k] > limit if far else cache[k] < limit
    if pid and pid in PINS:
        d = cKDTree(pin_points(pid)).query(s.v)[0]
        if "within" in spec:
            m &= d < spec["within"]
        if "beyond_pin" in spec:
            m &= d > spec["beyond_pin"]
    for key in ("along", "off"):
        if key in spec:  # 折れ線からの距離
            q = np.array([pin_points(pid).mean(0) if x == "pin" else x for x in spec[key]], float)
            q = s.v[cKDTree(s.v).query(q)[1]]  # 面から浮いた点は面の上へ寄せる
            d = np.full(len(s.v), np.inf)
            for a, b in zip(q, q[1:]):
                w = np.clip((s.v - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
                d = np.minimum(d, np.linalg.norm(s.v - a - w[:, None] * (b - a), axis=1))
            m &= d < spec["r"] if key == "along" else d > spec["r"]
    if "part_t" in spec:  # 骨ごとに、長い軸の向き（toward の側が 1）に沿った 0〜1 の間（中手骨の底・頭など）
        lo, hi = spec["part_t"]
        key = ("axis", tuple(spec["toward"]))
        if key not in cache:
            cache[key] = along_bones(s, cache["hosts"], spec["toward"])
        t = cache[key]
        m &= (t > lo) & (t < hi)
    if "beyond_of" in spec:
        other, r = spec["beyond_of"]
        m &= np.linalg.norm(s.v - (np.array(other) if isinstance(other, tuple) else pin_points(other).mean(0)), axis=1) > r
    for key in ("hole", "hole_out"):
        if key in spec:
            c = spec[key]
            c = pin_points(pid).mean(0) if c == "pin" else eye_center() if c == "eye" else np.array(c)
            q = c - s.v
            l = np.linalg.norm(q, axis=1)
            cos = (s.n * q).sum(1) / np.maximum(l, 1e-9)
            m &= (l < spec["r"]) & (cos > spec["cos"]) if key == "hole" else (l > spec["r"]) | (cos < spec["cos"])
    for key in ("band", "band_out"):
        if key in spec:
            p = pin_points(pid)
            axis = np.linalg.svd(p - p.mean(0))[2][2]
            t = np.abs((s.v - p.mean(0)) @ axis)
            near = np.linalg.norm(s.v - p.mean(0), axis=1) < np.linalg.norm(p - p.mean(0), axis=1).max() + 0.02
            m &= (t < spec[key]) & near if key == "band" else (t > spec[key]) | ~near
    return m


def along_bones(s, elements, toward):
    """点ごとに、のっている骨の長い軸のどこか（0〜1。toward の側が 1）"""
    best, t = np.full(len(s.v), np.inf), np.zeros(len(s.v))
    for e in elements:
        v, f = load(e)
        v = np.concatenate([v, v[f].mean(1)])
        axis = np.linalg.svd(v - v.mean(0), full_matrices=False)[2][0]
        axis = axis * (1 if axis @ np.array(toward, float) > 0 else -1)
        x = v @ axis
        d = cKDTree(v).query(s.v)[0]
        on = d < best
        t[on] = ((s.v[on] @ axis) - x.min()) / (x.max() - x.min())
        best = np.minimum(best, d)
    return t


def straight(rule, pid):
    """面で切るだけの規則（slab など）・ピンの輪からの幅だけの規則（band）なら、境は平らな面なので、点から境までの距離の式を返す。
    面の上の点から求めた境は、点の並びのぶんだけぎざぎざになる。当てはまらなければ None"""
    if rule.get("kind") != "none" or "in" not in rule:
        return None
    if len(rule["in"]) == 1 and "band" in rule["in"][0] and set(rule["in"][0]) <= {"band", "cut"}:
        spec, p = rule["in"][0], pin_points(pid)
        c = p.mean(0)
        axis = np.linalg.svd(p - c)[2][2]
        far = np.linalg.norm(p - c, axis=1).max() + 0.02
        return lambda v: np.min([spec["band"] + 0.0004 - np.abs((v - c) @ axis), far - np.linalg.norm(v - c, axis=1),
                                 *[(v - np.array(w)) @ unit(n) + 0.0004 for n, w in spec.get("cut", [])]], axis=0)
    if not all(isinstance(spec, dict) and set(spec) == {"cut"} for spec in [*rule["in"], *rule["out"]]):
        return None
    # 「中」の面のどれにも、向かい合う「外」の面（1つの面だけの条件）があるときだけ
    outs = [spec["cut"][0] for spec in rule["out"] if len(spec["cut"]) == 1]
    for spec in rule["in"]:
        for n, w in spec["cut"]:
            if not any(unit(n) @ unit(m) < -0.999 and abs((np.array(w, float) - np.array(q, float)) @ unit(n)) < 0.003 for m, q in outs):
                return None
    return lambda v: np.max([np.min([(v - np.array(w)) @ unit(n) for n, w in spec["cut"]], axis=0) for spec in rule["in"]], axis=0) + 0.0003


def hosts(names, side="right"):
    return [e for t in names for e in ([t] if t in META["parts"] else elements_of(t, side))]


def run_auto(pid):
    rule = RULES.get(pid, {})
    pts = pin_points(pid)
    # also: つながっていないかたまりのうち、ピンのほかに残す所の点（左右の口蓋突起と水平板など）
    seen = np.concatenate([pts, np.array(rule["also"], float)]) if rule.get("also") else pts
    r = PINS[pid]["r"]
    size = rule.get("size", r)  # 範囲の半径の見込み
    side = rule.get("side", "all" if PINS[pid].get("one") else "right")
    es = hosts(rule["on"], side) if rule.get("on") else elements_of(pid, side)
    center = pts.mean(0)
    spread = np.linalg.norm(pts - center, axis=1).max()
    if "in" in rule:
        v, _ = merge(es)
        far = np.linalg.norm(v - center, axis=1).max()
        reach = min(spread + size * 6 + 0.02, far + 0.001)
        if rule.get("wrap") and size >= 0.03:
            reach = far + 0.001
    else:
        reach = spread + size * rule.get("reach", 2.6) + 0.004
    s = Surface(es, center, reach, max(min(size / 9, 0.004), 0.00035), size * rule.get("scale", 0.45), rule.get("shell", False))
    d = cKDTree(pts).query(s.v)[0]
    n = PINS[pid].get("n")
    seeds = np.full(len(s.v), -1)
    kind = rule.get("kind")
    if "in" in rule:
        cache = {"hosts": es}
        m = np.zeros(len(s.v), bool)
        for spec in rule["in"]:
            m |= where(s, spec, pid, rule.get("seed", 0.8), cache)
        if not rule.get("parts_all"):
            m = s.part_of(m, seen)
        out = np.zeros(len(s.v), bool)
        for spec in rule["out"]:
            out |= where(s, spec, pid, 1, cache)
        seeds[out] = 0
        seeds[m & ~out] = 1
    else:
        facing = np.ones(len(s.v), bool)
        if n is not None and not rule.get("wrap"):
            facing = s.n @ np.array(n) > rule.get("facing", -0.2)
        m = s.part_of((d < max(size * rule.get("seed", 0.5), d.min() + size * 0.25)) & facing, pts)
        seeds[m] = 1
        seeds[d > size * rule.get("out", 1.75)] = 0
        if not kind:
            kind = "down" if m.any() and s.curve[m].mean() > 0 else "up"
    if not (seeds == 1).any() or not (seeds == 0).any():
        raise ValueError(f"種が無い（中 {(seeds == 1).sum()}・外 {(seeds == 0).sum()}）")
    flat = straight(dict(rule, kind=kind), pid)
    score = flat(s.v) if flat is not None else s.walk(seeds, kind or "none", rule.get("beta", 14))[:, 1] - rule.get("level", 0.5)
    if not rule.get("parts_all"):
        mask = s.part_of(score > 0, seen)
        score = np.where(mask, score, np.minimum(score, -1e-3))
    if rule.get("fill"):
        score = np.where(s.holes(score > 0), 1e-3, score)
    # 平らな境は、頼まれたとき（soft）だけ角をならす
    if "soft" in rule:
        flat = None
    value = soften(s, s.border(score), size * rule.get("soft", 0.1)) if flat is None else score
    return [save(s, value, pid, dict(face=None if rule.get("wrap") else rule.get("face", "pin"), thick=rule.get("thick", 0), elements=es, shell=rule.get("shell", False), flat=flat)) + f" {kind}"]


def run_group(name):
    g = GROUPS[name]
    ids = list(g["seeds"])
    shell = g.get("shell", False)
    host = hosts(g["on"], g.get("side", "right"))
    v, _ = merge(host)
    center = (v.min(0) + v.max(0)) / 2
    reach = np.linalg.norm(v - center, axis=1).max() + 0.001
    limit = g.get("limit", max(reach / 45, 0.0006))
    s = Surface(host, center, reach, limit, g.get("scale", reach * 0.08), shell)
    seeds = np.full(len(s.v), -1)
    cache = {}
    if g.get("labels"):
        import brain
        cache["labels"] = brain.labels(s.v)
    for k, pid in enumerate(ids):
        for spec in g["seeds"][pid]:
            m = where(s, spec, pid, g.get("seed", 0.6), cache)
            if not m.any():
                print(f"  ! {name}/{pid}: 種の無い指定 {str(spec)[:80]}")
            seeds[m & (seeds < 0)] = k
    x = s.walk(seeds, g.get("kind", "none"), g.get("beta", 14))
    out = []
    for k, pid in enumerate(ids):
        if pid.startswith("_"):
            continue
        rest = np.delete(x, k, axis=1).max(1)
        score = x[:, k] - rest
        if g.get("one", True):
            mask = s.part_of(score > 0, pin_points(pid))
            score = np.where(mask, score, np.minimum(score, -1e-3))
        for nx, w in g.get("clip", {}).get(pid, []):  # 面の表側だけに残す（奥の面へのはみ出しを切る）
            score = np.where((s.v - np.array(w)) @ unit(nx) > 0, score, np.minimum(score, -1e-3))
        value = soften(s, s.border(score), g.get("soft", limit * 1.2))
        # 分け合う器官は1周ぐるりと塗るのが基本。薄い板の骨・面の名前だけは、表の向きを使う
        flat = name in ("scapula-back", "kidney-faces", "heart", "liver", "right-lung")
        out.append(save(s, value, pid, dict(face="pin" if flat else None, thick=g.get("thick", 0), elements=host, shell=shell)) + f" 組 {name}")
    return out


def job(item):
    kind, key = item
    t = time.time()
    try:
        out = (run_group if kind == "group" else run_auto)(key)
        return out[:-1] + [out[-1] + f" {time.time() - t:.1f}s"]
    except Exception as e:  # 1つの失敗で止めない
        return [f"✗ {key}: {type(e).__name__} {e}"]


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--only")
    a.add_argument("--jobs", type=int, default=4)
    o = a.parse_args()
    grouped = {i for g in GROUPS.values() for i in g["seeds"]}
    auto = [p for p in PINS if p not in grouped and (p in RULES or p in AUTO)]
    lost = [i for i in [*RULES, *AUTO, *grouped] if i not in PINS and not i.startswith("_")]
    if lost:
        sys.exit(f"ピンに無い ID: {lost}")
    if not o.only:
        for d in ("fields", "paint"):
            for f in os.listdir(os.path.join(RAW, d)) if os.path.isdir(os.path.join(RAW, d)) else []:
                os.remove(os.path.join(RAW, d, f))
    items = [("group", g) for g in GROUPS] + [("auto", p) for p in auto]
    if o.only:
        want = set(o.only.split(","))
        items = [i for i in items if i[1] in want or (i[0] == "group" and want & set(GROUPS[i[1]]["seeds"]))]
    t = time.time()
    with ProcessPoolExecutor(o.jobs) as ex:
        # 時間のかかる組から始める。終わった順に書く
        for done in as_completed([ex.submit(job, i) for i in sorted(items, key=lambda i: (i[1] not in ("gyri", "liver", "heart"), i[0] != "group"))]):
            print("\n".join(done.result()), flush=True)
    print(f"{len(items)}件 {time.time() - t:.0f}秒")


if __name__ == "__main__":
    main()
