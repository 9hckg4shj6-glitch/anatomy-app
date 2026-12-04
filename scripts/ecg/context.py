# 心電図モニターの心臓のまわりの目印（docs/心電図の心臓.md「位置の目印」）。scripts/ecg/heart.py が使う。
# どれも BodyParts3D の形（CC BY 4.0）から作る。単位は mm（体の向きのまま。x 本人の左・y 上・z 前）。
#
# - 大血管の根もと: 上大静脈・下大静脈（右心房へ）、肺静脈（左心房へ）、上行大動脈（大動脈弁から）、肺動脈幹（肺動脈弁から）を、
#   心臓から少しの所で軸に直角に切る（図譜の「切った血管」と同じ見せ方。長く出すと、上前から見る心臓の手前をふさぐので）。
#   冠状静脈洞・心臓の静脈（大・中・小心臓静脈）・大動脈弁と肺動脈弁の半月弁はそのまま。
# - 冠状動脈: 右冠状動脈・左冠状動脈の主幹・前下行枝（前室間枝）・回旋枝（中隔枝は心筋の中なので入れない）。
#   点ごとに、入口（大動脈の根もと）から血管に沿った道のり（mm）を持つ（心筋梗塞で詰まった所から先を塗る）。
# - 線維輪と線維三角: 4つの弁の付け根の輪（scripts/heart/heart.py の rings と同じ求め方）と、僧帽弁・三尖弁・大動脈弁の輪が
#   寄り合う所の右線維三角（中心線維体。房室束がここを貫く）・左線維三角。心房と心室の間で電気を通さない板。
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import heart as HT

unit = HT.unit

VESSEL = {"svc": 1, "ivc": 2, "cs": 3, "pv": 4, "aorta": 5, "pt": 6, "aortic-cusp": 7, "pulmonary-cusp": 8, "vein": 9}
RING = {"av": 1, "semilunar": 2, "trigone": 3}
ARTERY = {"rca": 1, "lm": 2, "lad": 3, "cx": 4}


def clip_plane(P, F, p0, n):
    """三角形の形のうち (P - p0)・n <= 0 の側（面で切る。切り口はふさがない）"""
    s = (P - p0) @ n
    inside = s <= 0
    keep = inside[F].all(1)
    cross = inside[F].any(1) & ~keep
    newP = [P]
    newF = [F[keep]]
    base = len(P)
    extra = []

    def cut(a, b):
        t = s[a] / (s[a] - s[b])
        extra.append(P[a] + (P[b] - P[a]) * t)
        return base + len(extra) - 1

    tris = []
    for f in F[cross]:
        ins = [v for v in f if inside[v]]
        if len(ins) == 1:
            i = list(f).index(ins[0])
            a, b, c = f[i], f[(i + 1) % 3], f[(i + 2) % 3]
            tris.append([a, cut(a, b), cut(a, c)])
        else:
            i = [k for k in range(3) if not inside[f[k]]][0]
            c, a, b = f[i], f[(i + 1) % 3], f[(i + 2) % 3]
            ab, ac = cut(b, c), cut(a, c)
            tris.append([a, b, ab])
            tris.append([a, ab, ac])
    if extra:
        newP.append(np.array(extra))
    if tris:
        newF.append(np.array(tris, dtype=np.int64))
    P2 = np.vstack(newP)
    F2 = np.vstack(newF)
    used = np.unique(F2)
    remap = -np.ones(len(P2), dtype=np.int64)
    remap[used] = np.arange(len(used))
    return P2[used], remap[F2]


def stump(P, F, origin, axis, length):
    """血管を origin から axis の向きへ length mm の所で、軸に直角に切った根もと"""
    return clip_plane(P, F, origin + axis * length, axis)


def join(parts):
    Ps, Fs, ks, o = [], [], [], 0
    for P, F, k in parts:
        if not len(F):
            continue
        Ps.append(P)
        Fs.append(F + o)
        ks.append(np.full(len(P), k, np.uint8) if np.isscalar(k) else np.asarray(k))
        o += len(P)
    return np.vstack(Ps), np.vstack(Fs), np.concatenate(ks)


def icosphere(level=2):
    t = (1 + 5 ** 0.5) / 2
    V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
    F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
         [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
    V = [np.array(v, float) / np.linalg.norm(v) for v in V]
    for _ in range(level):
        mid = {}
        F2 = []
        for a, b, c in F:
            ids = []
            for u, w in ((a, b), (b, c), (c, a)):
                key = (min(u, w), max(u, w))
                if key not in mid:
                    V.append(unit(V[u] + V[w]))
                    mid[key] = len(V) - 1
                ids.append(mid[key])
            ab, bc, ca = ids
            F2 += [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
        F = F2
    return np.array(V), np.array(F, dtype=np.int64)


def ellipsoid(center, axes_mm, directions):
    """center のまわりの楕円体（axes_mm は3つの半径、directions は3つの向き）"""
    V, F = icosphere(2)
    D = np.asarray(directions, float)
    P = center + (V * np.asarray(axes_mm)) @ D
    return P, F


# ---------------------------------------------------------------- 大血管の根もと

def vessel_stumps(data, heart_tree, load, plane):
    """大血管の根もとと冠状静脈洞・半月弁。返り値 (点, 三角形, 種類), 札の場所 {名前: mm}"""
    parts = []
    spots = {}
    p0, n = plane
    vess = [(v["name"].lower(), load(v)) for v in data["vessels"]]
    heart_center = heart_tree.data.mean(0)

    def entry_axis(P):
        """血管が心臓に入る所（軸の上の点）と、心臓から離れる向きの軸"""
        d, _ = heart_tree.query(P)
        touch = P[d <= d.min() + 2.5].mean(0)  # 管の壁の上（心臓に近い側）
        # 管の向き: 心臓に近い 60mm の点の広がりのいちばん長い向き（下大静脈は口が広く平たいので、近くだけでは向きが決まらない）
        near = P[np.linalg.norm(P - touch, axis=1) < 60.0]
        c = near.mean(0)
        w, v = np.linalg.eigh(np.cov((near - c).T))
        axis = v[:, -1]
        # 心臓の真ん中から離れる向きに
        if (c - heart_center) @ axis < 0:
            axis = -axis
        origin = c + ((touch - c) @ axis) * axis
        return origin, axis

    for name, key, length in (("superior vena cava", "svc", 20.0), ("inferior vena cava", "ivc", 10.0)):
        pieces = [pf for nm, pf in vess if nm == name]
        # 下大静脈は2つに分かれている。心臓に近い方
        P, F = min(pieces, key=lambda pf: heart_tree.query(pf[0])[0].min())
        origin, axis = entry_axis(P)
        # 心臓の側は壁の所で切って口を開ける（閉じた端が部屋の中に玉のように突き出ないように）
        Pc, Fc = stump(P, F, origin - axis * 1.0, axis, length + 1.0)
        Pc, Fc = clip_plane(Pc, Fc, origin - axis * 1.0, -axis)
        parts.append((Pc, Fc, VESSEL[key]))
        # 札: 上大静脈は右心房に入る所のすぐ上（洞房結節のそば）、下大静脈は右心房への口（上前から見ると根もとは心臓の裏に隠れるので）
        spots[key] = origin + axis * 3.0 if key == "svc" else origin
    pv_spots = []
    for nm, (P, F) in vess:
        if not nm.endswith("pulmonary vein"):
            continue
        d, _ = heart_tree.query(P)
        if d.min() > 6.0:
            continue  # 肺の中の枝（心臓から離れた所）
        origin, axis = entry_axis(P)
        Pc, Fc = stump(P, F, origin - axis * 1.0, axis, 15.0)
        Pc, Fc = clip_plane(Pc, Fc, origin - axis * 1.0, -axis) if len(Fc) else (Pc, Fc)
        if len(Fc):
            parts.append((Pc, Fc, VESSEL["pv"]))
            pv_spots.append((nm, origin + axis * 9.0))
    # 札は左の肺静脈（上前から見て左心房の外に見える方）
    left = [p for nm, p in pv_spots if nm.startswith("left")]
    spots["pv"] = np.mean(left, axis=0) if left else np.mean([p for _, p in pv_spots], axis=0)
    # 上行大動脈・肺動脈幹: 弁の中心から軸に沿って
    aortic = np.vstack([load(v)[0] for v in data["vessels"] if "cusp of aortic valve" in v["name"].lower()])
    pulmo = np.vstack([load(v)[0] for v in data["vessels"] if "cusp of pulmonary valve" in v["name"].lower()])
    Pa, Fa = load(data["aorta"])
    c_ao = aortic.mean(0)
    ax_ao = unit(Pa[np.linalg.norm(Pa - c_ao, axis=1) < 40.0].mean(0) - c_ao)
    Pc, Fc = stump(Pa, Fa, c_ao - ax_ao * 20.0, ax_ao, 20.0 + 30.0)
    Pc, Fc = clip_plane(Pc, Fc, c_ao - ax_ao * 6.0, -ax_ao)
    parts.append((Pc, Fc, VESSEL["aorta"]))
    spots["aorta"] = c_ao + ax_ao * 24.0
    Pt, Ft = [pf for nm, pf in vess if nm == "pulmonary trunk"][0]
    c_pt = pulmo.mean(0)
    ax_pt = unit(Pt[np.linalg.norm(Pt - c_pt, axis=1) < 35.0].mean(0) - c_pt)
    Pc, Fc = stump(Pt, Ft, c_pt - ax_pt * 20.0, ax_pt, 20.0 + 26.0)
    Pc, Fc = clip_plane(Pc, Fc, c_pt - ax_pt * 6.0, -ax_pt)
    parts.append((Pc, Fc, VESSEL["pt"]))
    spots["pt"] = c_pt + ax_pt * 20.0
    # BodyParts3D の半月弁の「尖」は弁洞までふくらんだ袋の形なので、大動脈・肺動脈の根もと（弁洞）として同じ色にする
    for nm, (P, F) in vess:
        if "cusp of aortic valve" in nm:
            parts.append((P, F, VESSEL["aorta"]))
        elif "cusp of pulmonary valve" in nm:
            parts.append((P, F, VESSEL["pt"]))
    Pcs, Fcs = load(data["coronarySinus"])
    parts.append((Pcs, Fcs, VESSEL["cs"]))
    return parts, spots, {"aortic_center": c_ao, "aortic_axis": ax_ao, "pulmonary_center": c_pt}


def cs_ostium(data, load, cav_ra_dist):
    """冠状静脈洞の口（右心房の内腔にいちばん近い所）"""
    cs, _ = load(data["coronarySinus"])
    d = cav_ra_dist(cs)
    return cs[d <= np.quantile(d, 0.05)].mean(0)


# ---------------------------------------------------------------- 冠状動脈

def coronaries(vessels, aorta_pts, load):
    """冠状動脈（点, 三角形, 枝, 入口からの道のり mm）と、詰まる所の例 {名前: (枝, 道のり mm, 場所)}"""
    Ps, Fs, ks, trunks, o = [], [], [], [], 0
    for c in vessels["coronary"]:
        P, F = load(c)
        Ps.append(P)
        Fs.append(F + o)
        ks.append(np.full(len(P), c["artery"], np.uint8))
        trunks.append(np.full(len(P), c["name"].lower().startswith("trunk of"), bool))
        o += len(P)
    P, F, k, trunk = np.vstack(Ps), np.vstack(Fs), np.concatenate(ks), np.concatenate(trunks)
    # 道のり: 形の辺と、部品どうしの 1.5mm 以内のすき間をつないだ網の上の最短の道。入口は大動脈にいちばん近い点
    e = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    tree = cKDTree(P)
    bridge = tree.query_pairs(1.5, output_type="ndarray")
    e = np.vstack([e, bridge])
    w = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1)
    n = len(P)
    G = sp.coo_matrix((np.concatenate([w, w]), (np.concatenate([e[:, 0], e[:, 1]]), np.concatenate([e[:, 1], e[:, 0]]))), shape=(n, n)).tocsr()
    da, _ = cKDTree(aorta_pts).query(P)
    starts = []
    for art in (ARTERY["rca"], ARTERY["lm"]):
        idx = np.nonzero(k == art)[0]
        starts.append(int(idx[np.argmin(da[idx])]))
    dist = dijkstra(G, indices=starts, min_only=True)
    far = ~np.isfinite(dist)
    if far.any():
        # つながらなかった部品は、いちばん近いつながった点の道のり＋離れた分
        ok = np.nonzero(~far)[0]
        dd, jj = cKDTree(P[ok]).query(P[far])
        dist[far] = dist[ok][jj] + dd
    # 管のまわりの差（太さの分）をならす: 2mm 以内の点の平均
    groups = tree.query_ball_point(P, 2.0)
    along = np.array([dist[g].mean() for g in groups])
    print(f"  冠状動脈: {len(P)} 点, 道のりの最大 右 {along[k == 1].max():.0f} mm・左 {along[k >= 2].max():.0f} mm")

    def spot(art, mm, trunk_only=True):
        """その枝の、入口から mm の所（本幹の上。いくつかに分かれたら大きい方のまとまり）"""
        sel = (k == art) & (np.abs(along - mm) < 2.0) & (trunk if trunk_only else True)
        if not sel.any():
            sel = (k == art) & (np.abs(along - mm) < 2.0)
        Q = P[sel]
        pairs = cKDTree(Q).query_pairs(4.0, output_type="ndarray")
        G = sp.coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(len(Q), len(Q)))
        from scipy.sparse.csgraph import connected_components
        _, comp = connected_components(G, directed=False)
        return Q[comp == np.argmax(np.bincount(comp))].mean(0)

    # 詰まる所の例: 前壁中隔の梗塞＝前下行枝の近位（第1対角枝の手前あたり、前下行枝の初めから 12mm）。
    # 下壁の梗塞＝右冠状動脈の中ほど（右縁枝の先、後下行枝の手前。右冠状動脈の道のりの 45%）
    lad0 = along[k == ARTERY["lad"]].min()
    rca_len = along[(k == ARTERY["rca"]) & trunk].max()  # 右冠状動脈の本幹（後下行枝の出る所まで）の長さ
    lad_len = along[(k == ARTERY["lad"]) & trunk].max() - lad0
    print(f"    右冠状動脈の本幹 {rca_len:.0f} mm・前下行枝の本幹 {lad_len:.0f} mm・左の主幹 {lad0:.0f} mm")
    occl = {
        "anterior": (ARTERY["lad"], float(lad0 + 12.0), spot(ARTERY["lad"], lad0 + 12.0)),
        "inferior": (ARTERY["rca"], float(rca_len * 0.45), spot(ARTERY["rca"], rca_len * 0.45)),
    }
    names = {"rca": spot(ARTERY["rca"], rca_len * 0.2), "lad": spot(ARTERY["lad"], lad0 + lad_len * 0.4), "cx": spot(ARTERY["cx"], along[k == ARTERY["cx"]].min() + 25.0, False)}
    return P, F, k, along.astype(np.float32), occl, names


def veins(vessels, load):
    parts = [(load(v)[0], load(v)[1], VESSEL["vein"]) for v in vessels["veins"]]
    return parts


# ---------------------------------------------------------------- 線維輪と線維三角

def skeleton(data, geo, his_path, load):
    """線維輪の管と線維三角（点, 三角形, 種類）。札の場所"""
    rings = HT.rings(data, geo)
    parts = []
    for key, (loop, r) in rings.items():
        P, F = HT.tube(loop, np.full(len(loop), r * 0.85), sides=10, cap=False)
        parts.append((P * 1000.0, F, RING["av"] if key in ("mitral", "tricuspid") else RING["semilunar"]))
    mitral, tricuspid, aortic = rings["mitral"][0], rings["tricuspid"][0], rings["aortic"][0]
    tm, tt = cKDTree(mitral), cKDTree(tricuspid)
    # 右線維三角（中心線維体）: 大動脈弁の輪の点のうち、僧帽弁と三尖弁の輪の両方にいちばん近い所
    dm, _ = tm.query(aortic)
    dt, _ = tt.query(aortic)
    a = aortic[np.argmin(np.maximum(dm, dt))]
    _, jm = tm.query(a)
    _, jt = tt.query(a)
    right = (a + mitral[jm] + tricuspid[jt]) / 3
    # 左線維三角: 大動脈弁の輪の点のうち、僧帽弁の輪に近く、右線維三角から離れた所（大動脈弁と僧帽弁の境の左の端）
    far_from_right = np.linalg.norm(aortic - right, axis=1)
    cand = (dm < np.quantile(dm, 0.35)) & (far_from_right > 12.0)
    left = aortic[cand][np.argmin(dm[cand])] if cand.any() else aortic[np.argmax(far_from_right)]
    left = (left + mitral[tm.query(left)[1]]) / 2
    his_dir = unit(his_path[-1] - his_path[0])
    d2 = unit(np.cross(his_dir, [0, 1.0, 0]))
    d3 = np.cross(his_dir, d2)
    # 房室束が貫く所: 道の上で右線維三角にいちばん近い点。三角はそこへ少し寄せる
    jh = int(np.argmin(np.linalg.norm(his_path - right, axis=1)))
    gap = float(np.linalg.norm(his_path[jh] - right))
    right = right + (his_path[jh] - right) * 0.75
    P, F = ellipsoid(right, (4.2, 3.0, 2.2), (his_dir, d2, d3))
    parts.append((P, F, RING["trigone"]))
    P, F = ellipsoid(left, (2.6, 2.0, 1.6), (unit(left - right), d2, d3))
    parts.append((P, F, RING["trigone"]))
    print(f"  線維輪: 右線維三角と房室束の道の距離 {gap:.1f} mm")
    spots = {"ring": tricuspid[np.argmin(tricuspid[:, 0])], "cfb": right}
    return parts, spots, {"right_trigone": right, "his_gap": gap}


def thin_ribbons(P, F, keep=0.3, radius=2.2):
    """帯のような形（BodyParts3D の腱索）を、まわりの点の広がりのいちばん長い向きの線へ寄せて細いひもにする（長さは変えない）"""
    tree = cKDTree(P)
    out = P.copy()
    for i, group in enumerate(tree.query_ball_point(P, radius)):
        if len(group) < 4:
            continue
        Q = P[group]
        c = Q.mean(0)
        w, v = np.linalg.eigh(np.cov((Q - c).T))
        a = v[:, -1]
        rel = P[i] - c
        along = (rel @ a) * a
        out[i] = c + along + (rel - along) * keep
    return out
