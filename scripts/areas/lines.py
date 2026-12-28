#!/usr/bin/env python3
"""線のピン（脳溝・稜・縁・縫合・溝）を、点の並びではなく1本の帯にする。

ピンの点を順につなぐ道を、アプリの3Dの形の面の上で探す。稜（up）は出っぱりの頂を、溝（down）はへこみの底を、縫合（seam）は2つの骨の境を
通るほど安い道とし、点と点の間を最短路（ダイクストラ）で結ぶ。道はなめらかにして折れ線（data-raw/areas/lines/<ID>.npz）に書き、
pack.py が content/areas.json に入れる。アプリは折れ線からの距離で帯を塗る（src/areas.ts・src/viewer.ts）。

使い方: python3 scripts/areas/lines.py [--only ID,ID…] [--jobs 4]
"""
import argparse, hashlib, os, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import dijkstra, minimum_spanning_tree
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import areas as A
from rules import LINES

OUT = os.path.join(A.RAW, "lines")


def shell_of(elements):
    """外がわを包む面（A.hull）と、その点からもとの面までの距離。脳の溝・心臓の溝で何度も使うので、1度作ったら置いておく"""
    file = os.path.join(A.RAW, "hulls", hashlib.sha1(" ".join(sorted(elements)).encode()).hexdigest()[:12] + ".npz")
    if not os.path.exists(file) or os.path.getmtime(file) < os.path.getmtime(os.path.join(A.RAW, "mesh.bin")):
        v, f = A.hull(elements, 0.0014, 3)
        w, g = A.merge(elements)
        w, g = A.refine(w, g, 0.002, lambda p, l: np.ones(len(p), bool))
        os.makedirs(os.path.dirname(file), exist_ok=True)
        np.savez(file, v=v, f=f, deep=cKDTree(np.concatenate([w, w[g].mean(1)])).query(v)[0])
    g = np.load(file)
    return g["v"], g["f"], g["deep"]


class Strip(A.Surface):
    """点の並びのまわりだけを細かくした面"""

    def __init__(self, elements, links, reach, limit, scale, shell):
        v, f = shell_of(elements)[:2] if shell == "hull" else A.outer(elements) if shell else A.merge(elements)
        a, b = links[:, 0], links[:, 1]

        def near(p, l):
            out = np.full(len(p), np.inf)
            for s, e in zip(a, b):
                d = e - s
                t = np.clip(((p - s) @ d) / max(d @ d, 1e-12), 0, 1)
                out = np.minimum(out, np.linalg.norm(p - (s + t[:, None] * d), axis=1))
            return out < reach + l
        keep = near(v[f].mean(1), 0.012)
        v, f = A.compact(v, f[keep])
        size = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum() / 2
        limit = max(limit, (size / 42000 * 1.6) ** 0.5)
        self.limit = limit
        v, f = A.refine(v, f, limit, near)
        self.v, self.f = A.compact(v, f[near(v[f].mean(1), limit)])
        self.n = A.normals(self.v, self.f)
        self.e = A.edges_of(self.f)
        # 部品の切れ目（骨と骨・回と回の間）を渡れるようにする
        if shell != "hull":
            self.e = np.unique(np.concatenate([self.e, self.bridges(max(limit * 1.8, 0.0055), -1.1) if shell else self.bridges(max(limit * 1.8, 0.0026))]), axis=0)
        self.l = np.maximum(np.linalg.norm(self.v[self.e[:, 0]] - self.v[self.e[:, 1]], axis=1), 1e-6)
        self.scale = scale
        self.curve = self.curvature(scale)


def join(points, rule):
    """点のつなぎ方（番号の組）。近い点どうしの木にし、離れすぎた組（左右の器官など）は切る"""
    n = len(points)
    if rule.get("pairs"):
        return list(rule["pairs"])
    if rule.get("order") or rule.get("points"):
        pairs = [(i, i + 1) for i in range(n - 1)]
    else:
        d = np.linalg.norm(points[:, None] - points[None], axis=2)
        t = minimum_spanning_tree(d).tocoo()
        pairs = list(zip(t.row.tolist(), t.col.tolist()))
    if rule.get("loop") and (rule.get("order") or rule.get("points")):
        pairs.append((n - 1, 0))
    elif rule.get("loop"):
        deg = np.bincount(np.array(pairs).ravel(), minlength=n)
        ends = np.flatnonzero(deg == 1)
        if len(ends) == 2:
            pairs.append((int(ends[0]), int(ends[1])))
    cut = rule.get("cut", 0.06)
    return [(i, j) for i, j in pairs if np.linalg.norm(points[i] - points[j]) < cut]


def chains(pairs):
    """つながりを、枝分かれと端で切った道（番号の列）に分ける"""
    near = {}
    for i, j in pairs:
        near.setdefault(i, []).append(j)
        near.setdefault(j, []).append(i)
    left = {frozenset(p) for p in pairs}
    out = []
    starts = [i for i in near if len(near[i]) != 2] + list(near)
    for s in starts:
        for k in near[s]:
            if frozenset((s, k)) not in left:
                continue
            path = [s]
            a, b = s, k
            while frozenset((a, b)) in left:
                left.remove(frozenset((a, b)))
                path.append(b)
                if len(near[b]) != 2:
                    break
                a, b = b, next(x for x in near[b] if x != a)
            out.append(path)
    return out


def simplify(p, tol):
    """折れ線の点を減らす（Douglas–Peucker）"""
    if len(p) < 3:
        return p
    a, b = p[0], p[-1]
    d = b - a
    q = p - a
    t = np.clip((q @ d) / max(d @ d, 1e-15), 0, 1)
    h = np.linalg.norm(q - t[:, None] * d, axis=1)
    k = h.argmax()
    if h[k] < tol:
        return np.stack([a, b])
    return np.concatenate([simplify(p[:k + 1], tol)[:-1], simplify(p[k:], tol)])


def resample(p, step):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    n = max(int(round(s[-1] / step)), 1)
    t = np.linspace(0, s[-1], n + 1)
    return np.stack([np.interp(t, s, p[:, k]) for k in range(3)], 1)


def smooth(p, rounds, closed=False):
    p = p.copy()
    for _ in range(rounds):
        if closed:
            m = (np.roll(p[:-1], 1, 0) + np.roll(p[:-1], -1, 0)) / 2
            p[:-1] = (p[:-1] + m) / 2
            p[-1] = p[0]
        else:
            p[1:-1] = (p[1:-1] * 2 + p[:-2] + p[2:]) / 4
    return p


def ring(elements, center, axis, reach, w):
    """孔のふちを1周する輪。向き axis から見た孔のふち（角度ごとに中心からいちばん近い骨）のすぐ外を、見えている面にのせてたどる"""
    v, f = A.merge(elements)
    c, a = np.array(center, float), A.unit(axis)
    keep = np.linalg.norm(v[f].mean(1) - c, axis=1) < reach * 2 + 0.012
    v, f = A.compact(v, f[keep])
    v, f = A.refine(v, f, 0.0007, lambda m, l: np.linalg.norm(m - c, axis=1) < reach * 2 + 0.004 + l)
    u = A.unit(np.cross((0, 1, 0), a))
    t = np.cross(a, u)
    q = np.concatenate([v, v[f].mean(1)]) - c
    d, r, ang = q @ a, np.hypot(q @ u, q @ t), np.arctan2(q @ t, q @ u)
    n = 36  # 左右4つずつの孔（36点×4＋閉じる点）でも、線の点の上限160に収まる
    step = 2 * np.pi / n
    ease = lambda x, k: x if not k else ease((np.roll(x, 1) + 2 * x + np.roll(x, -1)) / 4, k - 1)
    near = np.abs(d) < 0.006
    rim = np.full(n, np.nan)
    for i in range(n):
        k = near & (np.abs((ang - i * step + np.pi) % (2 * np.pi) - np.pi) < step * 0.75) & (r < reach)
        if k.any():
            rim[i] = r[k].min()
    rim = np.where(np.isnan(rim), np.nanmedian(rim), rim)
    rim = ease(np.maximum(rim, 0.0012), 4) + w
    th = np.arange(n) * step
    x, y = rim * np.cos(th), rim * np.sin(th)
    # 見えている面（axis の側）の高さ。まわりより飛び出した所は、となりに合わせる
    tree = cKDTree(np.stack([q @ u, q @ t], 1))
    high = np.array([max((d[j] for j in tree.query_ball_point(p, 0.0012) if abs(d[j]) < 0.012), default=np.nan) for p in np.stack([x, y], 1)])
    high = np.where(np.isnan(high), np.nanmedian(high), high)
    for _ in range(3):
        high = np.median(np.stack([np.roll(high, k) for k in (-2, -1, 0, 1, 2)]), axis=0)
    high = ease(high, 5)
    line = c + x[:, None] * u + y[:, None] * t + high[:, None] * a
    # 面から浮いた・もぐった所は、いちばん近い面へ寄せる
    skin = cKDTree(q + c)
    for _ in range(2):
        line = skin.data[skin.query(line)[1]]
        for _ in range(2):
            line = (np.roll(line, 1, 0) + 2 * line + np.roll(line, -1, 0)) / 4
    return np.concatenate([line, line[:1]])


def trace(pid, side=1):
    """線の点。side = -1 なら左の骨の上でたどり、右へ折り返して返す（左右の骨は形が少し違うので、右の線を写すだけだと途切れる）"""
    rule = LINES[pid]
    pin = A.PINS[pid]
    flip = np.array([side, 1, 1])
    if rule.get("rings"):
        es = A.elements_of(pid, "all")
        return [ring(es, np.array(c) * flip, np.array(a) * flip, r, rule["w"]) * flip for c, a, r in rule["rings"]], 0, rule["w"]
    pts = np.array(rule["points"], float) if rule.get("points") else A.pin_points(pid)
    if rule.get("add"):
        pts = np.concatenate([pts, np.array(rule["add"], float)])
    for other in rule.get("to", []):
        # 端の目印（ブレグマ・ラムダなど）まで伸ばす
        pts = np.concatenate([pts, A.pin_points(other)[:1]])
    pts = pts * flip
    r = pin["r"]
    w = rule.get("w", max(0.0018, min(0.0045, r * 0.5)))
    kind = rule.get("kind", "none")
    pairs = join(pts, rule)
    gap = max(np.linalg.norm(pts[i] - pts[j]) for i, j in pairs)
    links = np.array([[pts[i], pts[j]] for i, j in pairs])
    es = A.hosts(rule["on"], "all") if rule.get("on") else A.elements_of(pid, rule.get("side", "all"))
    s = Strip(es, links, rule.get("reach", 0.008 + gap * 0.28), max(0.0005, min(0.0012, w * 0.35)), rule.get("scale", w * 1.4), rule.get("shell", False))
    # 稜・溝をたどるほど安い道
    c = s.curve / max(np.percentile(np.abs(s.curve), 90), 1e-6)
    good = np.zeros(len(s.v))
    if kind in ("up", "down"):
        good = np.clip(c if kind == "down" else -c, -1.5, 1.5)
    if kind == "cleft":
        # 脳溝: 溝をまたいで張った外がわの面が、もとの面から離れている所＝溝の口
        v, _, deep = shell_of(es)
        deep = deep[cKDTree(v).query(s.v)[1]]
        good = np.clip(s.smooth(deep, 0.0015) / 0.0013, 0, 2) - 0.5
    if "seam" in rule:
        a, b = (A.near_distance(s.v, t if isinstance(t, list) else [t]) for t in rule["seam"])
        good = 1.5 - np.clip(np.maximum(a, b) / 0.0015, 0, 3)
    facing = rule.get("face")
    if facing is not None:
        # 決めた側の面だけを通る（頭蓋の内面・肋骨の下面など）
        good = good - 4 * np.clip(0.1 - s.n @ (A.unit(facing) * flip), 0, 1)
    # 頭蓋の外の面だけ（away）・内の面だけ（toward）を通る。縫合は板の切り口の中へ潜りやすいので
    outer = np.ones(len(s.v), bool)
    if "away" in rule or "toward" in rule:
        out_of = s.v - np.array(rule.get("away", rule.get("toward")), float) * flip
        turn = (s.n * out_of).sum(1) / np.maximum(np.linalg.norm(out_of, axis=1), 1e-9) * (1 if "away" in rule else -1)
        good = good - 4 * np.clip(0.35 - turn, 0, 1)
        outer = turn > 0.5
    pull = rule.get("pull", 1.1)
    cost = s.l * np.exp(-pull * (good[s.e[:, 0]] + good[s.e[:, 1]]) / 2)
    n = len(s.v)
    graph = sp.csr_matrix((np.r_[cost, cost], (np.r_[s.e[:, 0], s.e[:, 1]], np.r_[s.e[:, 1], s.e[:, 0]])), shape=(n, n))
    # ピンの点を、近くの稜の頂・溝の底へ寄せる
    at = []
    for p in pts:
        d = np.linalg.norm(s.v - p, axis=1)
        k = d < max(r * rule.get("snap", 0.7), d.min() + 1e-6)
        score = np.where(k, good - 1.6 * d / r, -np.inf)
        at.append(int(score.argmax()))
    out, lost = [], 0
    normals = s.smooth(s.n, max(w, 0.002))
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
    # 面へ戻すときに使う点（away・toward のときは、決めた側の面の点だけ）
    skin, normals = s.v[outer], (normals if outer.all() else s.n)[outer]
    tree = cKDTree(skin)
    for chain in chains(pairs):
        line = []
        for i, j in zip(chain, chain[1:]):
            d, prev = dijkstra(graph, indices=at[i], return_predecessors=True)
            if not np.isfinite(d[at[j]]):
                lost += 1
                step = [s.v[at[i]], s.v[at[j]]]
            else:
                k, back = at[j], [at[j]]
                while k != at[i]:
                    k = prev[k]
                    back.append(k)
                step = list(s.v[back[::-1]])
            line += step if not line else step[1:]
        line = np.array(line)
        closed = chain[0] == chain[-1]
        line = resample(line, 0.001)
        line = smooth(line, rule.get("rounds", 14), closed)
        # ならして沈んだ分を面へ戻し、面から少し浮かせる（薄い板の裏側に帯が出ないように）
        d, k = tree.query(line, k=4)
        q = 1 / (d + 1e-4)
        normal = (normals[k] * q[..., None]).sum(1)
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
        base = (skin[k] * q[..., None]).sum(1) / q.sum(1)[:, None]
        lift = ((base - line) * normal).sum(1)
        line = smooth(line + (lift + w * rule.get("lift", 0.5))[:, None] * normal, 8, closed)
        out.append(simplify(line, max(0.00025, w * 0.12)))
    return [line * flip for line in out], lost, w


def run(pid):
    rule, pin = LINES[pid], A.PINS[pid]
    out, lost, w = trace(pid)
    mirror = bool(not pin.get("one") and not rule.get("mid") and max(p[:, 0].max() for p in out) < 0.004)
    left = []
    if mirror and rule.get("side") != "right":  # 大脳（side: right）は左右がちょうど鏡うつしなので、右の線だけでよい
        left, miss, _ = trace(pid, -1)
        # 左でうまくたどれないときは、右の線を折り返して使う
        if miss > lost + rule.get("miss", 0) or abs(length(left) - length(out)) > 0.25 * length(out) + 0.004:
            left = []
    os.makedirs(OUT, exist_ok=True)
    points = np.concatenate(out)
    n = len(points)
    start = np.cumsum([0] + [len(p) for p in out + left])
    # 面から浮かせた分だけ、帯の太さを足す
    width = w * (1 + rule.get("lift", 0.5) ** 2) ** 0.5
    centre = (points.min(0) + points.max(0)) / 2
    every = np.concatenate(out + left)
    # right: 右の線の点の数（続きは左の線。右へ折り返してある。左の線が無ければ 0）
    np.savez_compressed(os.path.join(OUT, pid + ".npz"), p=every, start=start, w=width, c=centre, r=np.linalg.norm(every - centre, axis=1).max() + width,
                        mirror=mirror, right=n if left else 0)
    return f"{pid}: {len(out)}本 {n}点 {length(out) * 1000:.0f}mm 幅±{w * 1000:.1f}{' 左 %.0fmm' % (length(left) * 1000) if left else ' ※左は折り返し' if mirror else ''}{f'  ! つながらない {lost}' if lost else ''}"


def length(lines):
    return sum(np.linalg.norm(np.diff(p, axis=0), axis=1).sum() for p in lines)


def job(pid):
    t = time.time()
    try:
        return f"{run(pid)} {time.time() - t:.1f}s"
    except Exception as e:
        return f"✗ {pid}: {type(e).__name__} {e}"


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--only")
    a.add_argument("--jobs", type=int, default=4)
    o = a.parse_args()
    lost = [i for i in LINES if i not in A.PINS]
    if lost:
        sys.exit(f"ピンに無い ID: {lost}")
    ids = [i for i in LINES if not o.only or i in o.only.split(",")]
    if not o.only and os.path.isdir(OUT):
        for f in os.listdir(OUT):
            os.remove(os.path.join(OUT, f))
    t = time.time()
    for es in {tuple(A.hosts(r["on"], "all") if r.get("on") else A.elements_of(i, r.get("side", "all"))) for i, r in LINES.items() if i in ids and r.get("shell") == "hull"}:
        shell_of(list(es))
    print(f"外がわの面 {time.time() - t:.0f}秒", flush=True)
    with ProcessPoolExecutor(o.jobs) as ex:
        for line in ex.map(job, ids):
            print(line, flush=True)
    print(f"{len(ids)}件 {time.time() - t:.0f}秒")


if __name__ == "__main__":
    main()
