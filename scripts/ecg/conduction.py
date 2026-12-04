# 心電図モニターの心臓の刺激伝導系（脚とプルキンエ線維）を解剖の形に引き直す（docs/心電図の心臓.md「刺激伝導系」）。
# scripts/ecg/heart.py が使う。洞房結節・房室結節・房室束は scripts/heart/heart.py の道すじのまま（位置は確かめた）。
#
# - 左脚: 房室束の終わり（大動脈弁の右冠尖と無冠尖の間の真下）から、左心室の中隔の心内膜の下へ帯のように出て、すぐに扇のように広がる。
#   前枝は前（前外側）乳頭筋の付け根へ、後枝は後（後内側）乳頭筋の付け根へ、中隔枝は中隔の中ほどへ。そのあいだに細い線維を扇状に。
# - 右脚: 1本のひも。中隔の右の面の心筋の中を下り、中隔縁柱の付け根から中隔縁柱の中を前乳頭筋の付け根へ（なめらかにつなぐ）。
# - プルキンエ線維: 心内膜の下の網。心底の 2 割と動脈円錐を除いた心室の内面に、心尖ほど細かく（5〜12mm おき）節を置き、
#   脚の先から近い順に、内面に沿った最短の道でつなぐ（木）。網になるように、となりの節どうしも一部つなぐ。乳頭筋の上は細かく。
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import heart as HT  # scripts/heart/heart.py（scripts/ecg/heart.py が sys.path に入れる）

RNG = np.random.default_rng(20261205)
unit = HT.unit


def smooth_path(path, iterations=12, keep_ends=True):
    """道（点の並び）をならす（両はしは動かさない）"""
    p = np.asarray(path, dtype=np.float64).copy()
    for _ in range(iterations):
        q = p.copy()
        q[1:-1] = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
        if not keep_ends:
            q[0], q[-1] = p[0], p[-1]
        p = q
    return p


def resample(path, step=0.5):
    """道を step mm おきの点に"""
    path = np.asarray(path, dtype=np.float64)
    seg = np.linalg.norm(np.diff(path, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(seg)])
    if s[-1] < step:
        return path[[0, -1]]
    t = np.linspace(0, s[-1], max(2, int(round(s[-1] / step)) + 1))
    return np.stack([np.interp(t, s, path[:, k]) for k in range(3)], -1)


def until_near(path, goal, reach):
    """道を、goal にいちばん近づいた所（reach mm 以内に入ったらそこ）で切る"""
    d = np.linalg.norm(path - goal, axis=1)
    inside = np.nonzero(d <= reach)[0]
    end = inside[0] if len(inside) else int(np.argmin(d))
    return path[: end + 1]


class Surface:
    """心室の内面（心内膜のすぐ下の心筋のボクセル、1mm おき）の上の最短の道"""

    def __init__(self, P, tpos):
        self.P = P
        self.t = tpos
        self.tree = cKDTree(P)
        pairs = self.tree.query_pairs(1.75, output_type="ndarray")
        w = np.linalg.norm(P[pairs[:, 0]] - P[pairs[:, 1]], axis=1)
        n = len(P)
        self.graph = sp.coo_matrix((np.concatenate([w, w]), (np.concatenate([pairs[:, 0], pairs[:, 1]]), np.concatenate([pairs[:, 1], pairs[:, 0]]))), shape=(n, n)).tocsr()

    def nearest(self, p):
        return int(self.tree.query(p)[1])

    def path(self, a, b, limit):
        """点の番号 a から b への内面の上の最短の道（点の並び、mm）。届かなければ None"""
        dist, pred = dijkstra(self.graph, indices=a, return_predecessors=True, limit=limit)
        if not np.isfinite(dist[b]):
            return None
        chain = [b]
        while chain[-1] != a:
            chain.append(pred[chain[-1]])
        return self.P[chain[::-1]]


def endocardial_points(grid, labels, inside, d_own, d_other, tpos, t_min, exclude):
    """心内膜のすぐ下の心筋の点（1mm おきに間引く）"""
    mask = inside & (d_own <= 1.0) & (d_own <= d_other) & ~exclude
    P, idx = grid.coords(mask)
    keep = tpos(P) >= t_min
    P = P[keep]
    # 1mm の升ごとに1点
    key = np.floor((P - P.min(0)) / 1.0).astype(np.int64)
    _, first = np.unique(key, axis=0, return_index=True)
    return P[np.sort(first)]


def sample_nodes(P, spacing, rng):
    """P の中から、点ごとの間隔 spacing（mm）以上離れた点を選ぶ（ダーツ投げ）"""
    order = rng.permutation(len(P))
    chosen = []
    tree_pts = []
    for i in order:
        p = P[i]
        if tree_pts:
            d = np.linalg.norm(np.asarray(tree_pts) - p, axis=1)
            if (d < np.minimum(spacing[i], np.asarray([spacing[j] for j in chosen]))).any():
                continue
        chosen.append(i)
        tree_pts.append(p)
    return np.array(chosen)


def rebuild(grid, labels, cav, geo, data, cond, SD, PAP):
    """左脚・右脚・プルキンエ線維を引き直した cond（{部品: [(道, 半径)]}。洞房結節・房室結節・房室束はそのまま）"""
    L_ = HT
    myo = labels > 0
    # 血の入る所（肉柱・乳頭筋を除いた内腔）
    cLV = cav["cavLV"] & ~myo
    cRV = cav["cavRV"] & ~myo
    dLV = grid.dist(cLV)
    dRV = grid.dist(cRV)
    base_lv, apex_lv, ax_lv, len_lv = geo["LV"]
    base_rv, apex_rv, ax_rv, len_rv = geo["RV"]
    t_lv = lambda P: (np.atleast_2d(P) - base_lv) @ ax_lv / len_lv
    t_rv = lambda P: (np.atleast_2d(P) - base_rv) @ ax_rv / len_rv
    his_p, _ = cond["his"][0]
    H = his_p[-1]
    out = {k: cond[k] for k in ("san", "avn", "his")}

    inLV = lambda p: (cLV | (labels == L_.IVS) | (labels == L_.LV) | (labels == L_.TRAB_LV) | (labels == PAP))[tuple(grid.index(p))]
    inRV = lambda p: (cRV | (labels == L_.IVS) | (labels == L_.RV) | (labels == L_.MODERATOR) | (labels == L_.TRAB_RV) | (labels == PAP))[tuple(grid.index(p))]
    # Walker は内腔の面からの距離の場で這う（内腔の中が＋、外が−）。左右で別の場にする（中隔の中では反対側の内腔の方が近いことがあるので）
    SD_L = grid.dist(~cLV) - dLV
    SD_R = grid.dist(~cRV) - dRV
    wLV = L_.Walker(grid, SD_L.astype(np.float32), inLV)
    wRV = L_.Walker(grid, SD_R.astype(np.float32), inRV)

    # ---------------------------------------------------------------- 乳頭筋の付け根（壁に付く所の、心尖寄りの半分）
    ventricular_wall = np.isin(labels, (L_.LV, L_.TRAB_LV, L_.IVS))
    d_wall = grid.dist(ventricular_wall)

    def pm_root(key):
        P, _ = L_.load(data[key])
        d = grid.sample(d_wall, P)
        t = t_lv(P)
        near = P[(d < 1.5) & (t > 0.4)]
        if len(near) < 5:
            near = P[t >= np.quantile(t, 0.8)]
        return near.mean(0)

    goal_ant = pm_root("papLVant")
    goal_post = pm_root("papLVpost")
    # 中隔の中ほど（左心室の側の内面）
    S, _ = grid.coords((labels == L_.IVS) & (dLV <= 1.0))
    tS = t_lv(S)
    mid = S[(tS > 0.55) & (tS < 0.68)]
    goal_sep = mid[np.argmin(np.linalg.norm(mid - mid.mean(0), axis=1))]

    # ---------------------------------------------------------------- 左脚
    # 左心室の内面（心底まで）の上の最短の道で引く（壁を這う道は、中隔を真下へ下りてしまい扇に広がらないので）
    full = Surface(endocardial_points(grid, labels, myo, dLV, dRV, t_lv, -0.2, ~np.isin(labels, (L_.LV, L_.IVS, L_.TRAB_LV, PAP))), None)
    settle_l = lambda path: np.array([wLV.settle(q, -0.6) for q in path])

    def surface_path(a, b, r0, r1, cut=None):
        """内面の上の a → b の道（ならして心内膜の 0.6mm 下へ）。cut mm で切る"""
        path = full.path(full.nearest(a), full.nearest(b), limit=4.0 * np.linalg.norm(a - b) + 20.0)
        if path is None:
            return None
        path = np.vstack([a, path])
        path = resample(smooth_path(resample(path, 0.5), 16))
        if cut is not None:
            seg = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
            path = path[seg <= cut]
        path = resample(smooth_path(settle_l(path), 6))
        return path, np.linspace(r0, r1, len(path))

    lbb = []
    # 幹: 房室束の終わりから中隔の左の面を 6mm（ここから扇に分かれる）
    trunk, _ = surface_path(H, goal_sep, 1.0, 0.9, cut=6.0)
    lbb.append((trunk, np.linspace(1.0, 0.9, len(trunk))))
    fork = trunk[-1]
    main = {}
    for name, goal, r0, r1 in (("ant", goal_ant, 0.75, 0.42), ("post", goal_post, 0.85, 0.45), ("sep", goal_sep, 0.6, 0.38)):
        main[name] = surface_path(fork, goal, r0, r1)
        lbb.append(main[name])
    # 扇の細い線維: 幹の終わりのあたりから、前枝・中隔枝・後枝のあいだの心室の中ほどへ
    for fasc_a, fasc_b in (("ant", "sep"), ("sep", "post")):
        for s_ in np.linspace(0.2, 0.8, 4):
            pa, pb = main[fasc_a][0], main[fasc_b][0]
            ka = pa[min(len(pa) - 1, int(len(pa) * RNG.uniform(0.55, 0.8)))]
            kb = pb[min(len(pb) - 1, int(len(pb) * RNG.uniform(0.55, 0.8)))]
            goal = full.P[full.nearest(ka + (kb - ka) * s_)]
            start = trunk[int(RNG.integers(len(trunk) // 2, len(trunk)))]
            got = surface_path(start, goal, 0.36, 0.24)
            if got is not None and len(got[0]) > 8:
                lbb.append(got)
    out["lbb"] = lbb

    # ---------------------------------------------------------------- 右脚
    start_mb, root_mb, bez = geo["moderator"]
    p0 = H
    rbb = wRV.walk(p0, start_mb - p0, np.linalg.norm(start_mb - p0) * 1.5, target=-1.2, wiggle=0.0, bend=lambda p, d: 0.35 * unit(start_mb - p))
    rbb = until_near(np.vstack([p0, rbb]), start_mb, 2.5)
    # 中隔縁柱の中（bez は中隔の付け根 → 前乳頭筋の付け根）。つなぎ目は bez の初めの数 mm を飛ばしてなめらかに
    j = int(np.argmin(np.linalg.norm(bez - rbb[-1], axis=1)))
    rbb = np.vstack([rbb, bez[min(len(bez) - 1, j + 3):]])
    rbb = resample(smooth_path(resample(rbb, 0.5), 30))
    out["rbb"] = [(rbb, np.linspace(0.8, 0.6, len(rbb)))]
    # 右脚は中隔縁柱に入るまで心筋に触れない（絶縁されている）。触れ始める点の番号
    k_mb = int(np.argmin(np.linalg.norm(rbb - start_mb, axis=1)))
    out["rbb_free"] = k_mb

    # ---------------------------------------------------------------- プルキンエ線維（網）
    exclude = (labels == L_.CONUS_L) | ~np.isin(labels, (L_.LV, L_.RV, L_.IVS, L_.TRAB_LV, L_.TRAB_RV, L_.MODERATOR, PAP))
    PL = endocardial_points(grid, labels, myo, dLV, dRV, t_lv, 0.18, exclude)
    PR = endocardial_points(grid, labels, myo, dRV, dLV, t_rv, 0.16, exclude)
    pv = None
    for v in data["vessels"]:
        if "pulmonary valve" in v["name"].lower():
            q = L_.load(v)[0]
            pv = q if pv is None else np.vstack([pv, q])
    PR = PR[np.linalg.norm(PR - pv.mean(0), axis=1) > 30.0]  # 右心室の流出路（漏斗部）には網が少ない
    pap_mask = labels == PAP
    d_pap = grid.dist(pap_mask)
    purk = []
    stats = {}
    for side, P, tpos, roots in (
        ("L", PL, t_lv, [p for p, _ in lbb[1:]]),
        ("R", PR, t_rv, [rbb[k_mb:]]),
    ):
        surf = Surface(P, tpos(P))
        on_pap = grid.sample(d_pap, P) < 1.0
        t = np.clip((tpos(P) - 0.2) / 0.8, 0, 1)
        spacing = 12.0 - 6.5 * t
        spacing[on_pap] = 6.5
        nodes = sample_nodes(P, spacing, RNG)
        # 根: 脚の道の上の点（3mm おき）を内面の点に寄せる
        root_pts = np.vstack([r[::6] for r in roots])
        root_idx = np.unique([surf.nearest(p) for p in root_pts])
        connected = list(root_idx)
        todo = [int(i) for i in nodes if i not in set(root_idx)]
        edges = []
        tree_nb = {}
        while todo:
            C = P[connected]
            ct = cKDTree(C)
            dd, jj = ct.query(P[todo])
            k = int(np.argmin(dd))
            child = todo.pop(k)
            parent = connected[jj[k]]
            edges.append((parent, child))
            tree_nb.setdefault(child, set()).add(parent)
            tree_nb.setdefault(parent, set()).add(child)
            connected.append(child)
        # 網にする: となりの節どうしを一部つなぐ
        node_set = [int(i) for i in nodes]
        nt = cKDTree(P[node_set])
        loops = 0
        for a in node_set:
            if RNG.random() > 0.55:
                continue
            dd, jj = nt.query(P[a], k=4)
            for d_, j_ in zip(dd[1:], jj[1:]):
                b = node_set[j_]
                if b in tree_nb.get(a, ()) or d_ > 1.7 * spacing[a]:
                    continue
                edges.append((a, b))
                tree_nb.setdefault(a, set()).add(b)
                tree_nb.setdefault(b, set()).add(a)
                loops += 1
                break
        n_ok = 0
        for a, b in edges:
            path = surf.path(a, b, limit=3.0 * np.linalg.norm(P[a] - P[b]) + 8.0)
            if path is None or len(path) < 3:
                continue
            path = resample(smooth_path(path, 6), 0.5)
            walker = wLV if side == "L" else wRV
            path = np.array([walker.settle(p, -0.3) for p in path])
            path = resample(smooth_path(path, 3), 0.5)
            purk.append((path, np.full(len(path), 0.24)))
            n_ok += 1
        stats[side] = {"節": len(nodes), "道": n_ok, "網の輪": loops}
    out["purkinje"] = purk
    out["goals"] = {"ant": goal_ant, "post": goal_post, "sep": goal_sep, "fork": fork}
    print("  刺激伝導系を引き直した:", {k: len(v) for k, v in out.items() if isinstance(v, list)}, stats)
    return out
