# からだの旅の「実際の形」（docs/普段使い.md「からだの旅の実際の形」）の道すじと速さを作る。
#
# - 道（区間）は、アプリの3Dの部品（BodyParts3D・Z-Anatomy）の血管・消化管・神経の中心線。
#   区間の ID は src/journeys.ts の所の at と同じ（所はその区間の終わりにある）。to は次の区間。
# - 血液の速さ: 動脈は openBF の ADAN56 を numpy に移して計算した1拍の流速（scripts/journey/adan56.py → data-raw/journey/adan56.json）、
#   心臓の中と肺動脈は動きの図鑑の心周期（public/motions/cardiac-cycle.json）の弁の流れ、静脈は文献の目安の一定の速さ、
#   毛細血管は通り抜けるのにかかる時間の目安。
# - 食べ物: 区間ごとに、とどまる時間の目安（体の中の時間）。
# - 痛みの信号: 区間ごとの伝わる速さ（神経線維の種類の伝導速度）とシナプスの遅れ。
#   脳幹から大脳の中は HCP1065 の線維束の平均の道（Yeh 2022、CC BY-SA 4.0。data-raw/journey/hcp1065）をアプリの脳に合わせて置く。
#
# 元データ: node scripts/journey/export.mjs → data-raw/journey/app.json、python3 scripts/journey/adan56.py → data-raw/journey/adan56.json
# 使い方: python3 scripts/journey/build.py [blood|food|pain|light|reflex] → public/journeys/<旅>.json
import gzip
import json
import math
import os
import struct
import sys

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "scripts", "motions"))
import paths as P  # noqa: E402  中心線の作り方は動きの図鑑と同じ

app = json.load(open(os.path.join(ROOT, "data-raw", "journey", "app.json")))
E = {k: np.array(v).reshape(-1, 3) for k, v in app["elements"].items()}
P.app = app
P.E = E
OUT = os.path.join(ROOT, "public", "journeys")
R, L = -1, 1
STEP = 0.003


def r4(v):
    return [round(float(x), 4) for x in v]


def arclen(line):
    return float(np.linalg.norm(np.diff(line, axis=0), axis=1).sum()) if len(line) > 1 else 0.0


def points(term, side=0):
    return P.points(term, side)


VOXEL = 0.0025


def trace(p, start_near=None, end_near=None):
    """部品の頂点 p の中心線。P.centerline と同じ作り方（2.5mm の箱でならし、近い点のグラフの最短の道を管の中心へ寄せる）に、
    ①点がまばらな部品でもつながるよう結ぶ距離を点の間隔に合わせる、②初め・終わりの近くを指定できる（枝の多い血管で、
    太い血管につながる端から枝の先へ、のように）を足したもの。start_near・end_near が無ければ一番遠い2点を結ぶ"""
    p = np.asarray(p, float)
    keys = np.floor(p / VOXEL).astype(int)
    _, inv = np.unique(keys, axis=0, return_inverse=True)
    inv = inv.ravel()
    q = np.zeros((inv.max() + 1, 3))
    np.add.at(q, inv, p)
    q /= np.bincount(inv)[:, None]
    if len(q) < 2:
        return np.concatenate([q, q])
    tree = cKDTree(q)
    nn = tree.query(q, k=2)[0][:, 1]
    radius = max(VOXEL * 2.6, float(np.median(nn)) * 2.2)
    pairs = np.array(list(tree.query_pairs(radius)))
    if not len(pairs):
        pairs = np.array([[0, int(np.argmax(np.linalg.norm(q - q[0], axis=1)))]])
    d = np.linalg.norm(q[pairs[:, 0]] - q[pairs[:, 1]], axis=1)
    rows, cols = list(pairs[:, 0]), list(pairs[:, 1])
    g = coo_matrix((d, (rows, cols)), shape=(len(q), len(q)))
    n_comp, labels = connected_components(g, directed=False)
    if n_comp > 1:
        # まとまりどうしを一番近い点で結ぶ（大きいまとまりから順に、すでに結んだものへ）
        order = np.argsort(-np.bincount(labels))
        joined = list(np.where(labels == order[0])[0])
        extra = []
        for c in order[1:]:
            pc = np.where(labels == c)[0]
            tj = cKDTree(q[joined])
            dist, idx = tj.query(q[pc])
            k = int(np.argmin(dist))
            extra.append((joined[idx[k]], pc[k], dist[k]))
            joined.extend(pc)
        e = np.array(extra)
        rows += list(e[:, 0].astype(int))
        cols += list(e[:, 1].astype(int))
        d = np.concatenate([d, e[:, 2]])
        g = coo_matrix((d, (rows, cols)), shape=(len(q), len(q)))
    g = g + g.T
    if start_near is not None and end_near is not None:
        a = int(tree.query(start_near)[1])
        b = int(tree.query(end_near)[1])
    elif end_near is not None:
        b = int(tree.query(end_near)[1])
        dist = dijkstra(g, indices=b)
        a = int(np.argmax(np.where(np.isfinite(dist), dist, -1)))
    elif start_near is not None:
        a = int(tree.query(start_near)[1])
        dist = dijkstra(g, indices=a)
        b = int(np.argmax(np.where(np.isfinite(dist), dist, -1)))
    else:
        dist = dijkstra(g, indices=0)
        a = int(np.argmax(np.where(np.isfinite(dist), dist, -1)))
        dist = dijkstra(g, indices=a)
        b = int(np.argmax(np.where(np.isfinite(dist), dist, -1)))
    dist, pred = dijkstra(g, indices=a, return_predecessors=True)
    path = [b]
    while path[-1] != a and path[-1] >= 0:
        path.append(pred[path[-1]])
    line = q[path[::-1]]
    if len(line) < 2:
        return np.concatenate([line, line])
    line = P.resample(P.smooth(line, 5), STEP)
    for _ in range(2):
        tangent = np.gradient(line, axis=0) if len(line) > 1 else np.zeros_like(line)
        tangent /= np.linalg.norm(tangent, axis=1, keepdims=True) + 1e-12
        tree_p = cKDTree(p)
        centers = line.copy()
        for i in range(len(line)):
            near = tree_p.query_ball_point(line[i], 0.02)
            if not near:
                continue
            rel = p[near] - line[i]
            slab = np.abs(rel @ tangent[i]) < 0.002
            if slab.sum() >= 3:
                centers[i] = p[near][slab].mean(0)
        # 初めと終わりは指定した所から動かさない
        centers[0], centers[-1] = line[0], line[-1]
        line = P.resample(P.smooth(centers, 5), STEP)
    return line


def centerline(p, start_near=None, end_near=None):
    return trace(p, start_near, end_near)


def orient(line, toward_start=None, toward_end=None):
    """line の向きを、初めが toward_start に近い（または終わりが toward_end に近い）向きに"""
    if toward_start is not None:
        if np.linalg.norm(line[-1] - toward_start) < np.linalg.norm(line[0] - toward_start):
            return line[::-1]
    elif toward_end is not None:
        if np.linalg.norm(line[0] - toward_end) < np.linalg.norm(line[-1] - toward_end):
            return line[::-1]
    return line


def chain(lines, start=None):
    """中心線を順につなぐ（P.route と同じ切り方）。返すのは切ったあとの線の並び（つなぐと道になる）"""
    out = []
    for k, c in enumerate(lines):
        if not out:
            if start is not None:
                c = orient(c, toward_start=start)
            elif k + 1 < len(lines):
                nxt = lines[k + 1]
                if np.linalg.norm(nxt - c[0], axis=1).min() < np.linalg.norm(nxt - c[-1], axis=1).min():
                    c = c[::-1]
            out.append(c)
            continue
        last = out[-1]
        best = None
        for e, flip in ((c[0], False), (c[-1], True)):
            d = np.linalg.norm(last - e, axis=1)
            i = max(int(np.argmin(d)), 1)
            if best is None or d[i] < best[0]:
                best = (d[i], i, flip)
        _, i, flip = best
        out[-1] = last[: i + 1]
        out.append(c[::-1] if flip else c)
    return out


def slices(p, step=0.006, axis=1):
    """縦に走る管（食道・気管）の中心線: 高さ（axis）で輪切りにして、輪ごとの頂点の真ん中を上から下へ。
    点のまばらな管は、一番遠い2点の道が管の面を回ってしまうので"""
    p = np.asarray(p, float)
    lo, hi = p[:, axis].min(), p[:, axis].max()
    edges = np.arange(hi, lo - step, -step)
    out = []
    for a, b in zip(edges[:-1], edges[1:]):
        ring = p[(p[:, axis] <= a) & (p[:, axis] > b)]
        if len(ring) >= 3:
            out.append(ring.mean(0))
    line = np.array(out)
    return P.resample(P.smooth(line, 3), STEP) if len(line) > 2 else line


def follow(meshes, start=None, end=None):
    """部品（点の並び）を順にたどる中心線。部品ごとに、前の部品とのつなぎ目（初めは start）から次の部品とのつなぎ目（最後は end）まで。
    start が無ければ、次の部品とのつなぎ目から一番遠い所から。end が無ければ、一番遠い所まで"""
    out = []
    a = start
    for k, pts in enumerate(meshes):
        pts = np.asarray(pts, float)
        if k + 1 < len(meshes):
            d, _ = cKDTree(np.asarray(meshes[k + 1], float)).query(pts)
            b = pts[int(np.argmin(d))]
        else:
            b = end
        out.append(centerline(pts, start_near=a, end_near=b))
        a = out[-1][-1]
    return out


def trim_to(line, point):
    """line を point に一番近い所で切る（そこまで）"""
    i = int(np.argmin(np.linalg.norm(line - point, axis=1)))
    return line[: max(i, 1) + 1]


def nearest_index(line, point):
    return int(np.argmin(np.linalg.norm(line - point, axis=1)))


def wiggle(a, b, waves=6, amp=0.004, normal=(0.0, 0.0, 1.0)):
    """毛細血管の道: a から b へ少し波打つ線"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    n = max(8, int(np.linalg.norm(b - a) / STEP))
    t = np.linspace(0, 1, n)[:, None]
    perp = np.cross(b - a, normal)
    if np.linalg.norm(perp) < 1e-9:
        perp = np.cross(b - a, [1.0, 0, 0])
    perp = perp / (np.linalg.norm(perp) + 1e-12)
    return a + (b - a) * t + perp * (np.sin(t * np.pi * waves) * amp * np.sin(t * np.pi))


class Segment:
    def __init__(self, sid, pieces, to, name, term=None, kind="artery", speed=None, radius=None):
        """pieces: [(点の並び, 速さの指定)]。速さの指定は区間の中で変わる（大動脈の場所ごとの流速など）"""
        self.id = sid
        self.to = to
        self.name = name
        self.term = term
        self.kind = kind
        self.radius = radius
        line = []
        marks = []
        for k, (pts, spd) in enumerate(pieces):
            pts = np.asarray(pts, float).reshape(-1, 3)
            if line:
                # つなぎ目の同じ点は重ねない
                if np.linalg.norm(line[-1] - pts[0]) < 1e-6:
                    pts = pts[1:]
            s0 = arclen(np.array(line)) if len(line) > 1 else 0.0
            line.extend(list(pts))
            s1 = arclen(np.array(line)) if len(line) > 1 else 0.0
            marks.append([round(s0, 4), round(s1, 4), spd if spd is not None else speed])
        self.line = np.array(line)
        if len(self.line) == 1:
            self.line = np.concatenate([self.line, self.line])
        if len(self.line) > 2:
            self.line = P.resample(self.line, STEP)
        total = arclen(self.line)
        # 取り直しで長さが少し変わるので、区切りを伸び縮みさせる
        raw = marks[-1][1] if marks and marks[-1][1] > 0 else 1.0
        self.speeds = [[round(m[0] * total / raw, 4), round(m[1] * total / raw, 4), m[2]] for m in marks] if total > 0 else [[0, 0, marks[0][2] if marks else speed]]

    def json(self):
        # あとで線の端を付け足したり切ったりしたので、速さの区切りを今の長さに合わせて伸び縮みさせる
        total = arclen(self.line)
        raw = self.speeds[-1][1] if self.speeds and self.speeds[-1][1] > 0 else 0
        speeds = [[round(a * total / raw, 4), round(b * total / raw, 4), sp] for a, b, sp in self.speeds] if raw > 0 else [[0, round(total, 4), self.speeds[-1][2]]]
        out = {
            "p": [int(round(float(x) * 10000)) for x in self.line.reshape(-1)],
            "to": self.to, "name": self.name, "kind": self.kind, "speed": speeds,
        }
        if self.term:
            out["term"] = self.term
        if self.radius:
            out["r"] = round(self.radius, 4)
        return out


def bridge(segments):
    """前の区間が1つだけの区間は、前の区間の終わりから始める（部品の境のすき間を埋める）"""
    preds = {}
    for seg_ in segments.values():
        for t in seg_.to:
            preds.setdefault(t, []).append(seg_.id)
    for t, ps in preds.items():
        if len(ps) != 1 or t not in segments:
            continue
        a, b = segments[ps[0]].line[-1], segments[t].line
        gap = np.linalg.norm(a - b[0])
        if gap > 0.0005:
            segments[t].line = np.concatenate([[a], b])
            # 足した分だけ速さの区切りをずらす
            segments[t].speeds = [[0.0, round(s1 + gap, 4) if k == 0 else round(s1 + gap, 4), sp] if k == 0 else [round(s0 + gap, 4), round(s1 + gap, 4), sp]
                                  for k, (s0, s1, sp) in enumerate(segments[t].speeds)]


def check(segments, tol=0.006):
    """区間のつなぎ目が離れていないか"""
    bad = 0
    for s in segments.values():
        for t in s.to:
            if t not in segments:
                print("  !! 区間が無い", s.id, "→", t)
                bad += 1
                continue
            d = np.linalg.norm(s.line[-1] - segments[t].line[0])
            if d > tol:
                print(f"  !! つなぎ目が離れている {s.id} → {t}: {d * 1000:.1f} mm")
                bad += 1
    for s in segments.values():
        print(f"  {s.id:18s} {s.name:28s} {arclen(s.line) * 100:6.1f} cm  → {', '.join(s.to)}")
    return bad


def wave(label, scale=1.0):
    return {"wave": label, "scale": scale} if scale != 1.0 else {"wave": label}


def const(v):
    return {"v": v}


def pulse(flow, peak):
    return {"flow": flow, "peak": peak}


def transit(seconds):
    return {"time": seconds}


# ---------------------------------------------------------------- 血液の1滴

def heart_points():
    lv, rv, ivs = P.centroid("HT_lv"), P.centroid("HT_rv"), P.centroid("HT_ivs")
    la, ra = P.centroid("HT_la"), P.centroid("HT_ra")
    lv_cav = 0.6 * lv + 0.4 * ivs
    rv_cav = 0.6 * rv + 0.4 * ivs
    mitral, _, _ = P.ring("HT_ring_mitral", lv_cav)
    tric, _, _ = P.ring("HT_ring_tricuspid", rv_cav)
    aortic, aortic_n, _ = P.ring("HT_ring_aortic", P.centroid("FJ3413"))
    pulm, pulm_n, _ = P.ring("HT_ring_pulmonary", P.centroid("FJ2966"))
    conus = P.centroid("HT_conus")
    return dict(lv=lv_cav, rv=rv_cav, la=la, ra=ra, mitral=mitral, tric=tric, aortic=aortic, pulm=pulm, conus=conus,
                lv_out=aortic - aortic_n * 0.012, rv_out=pulm - pulm_n * 0.012)


def blood():
    H = heart_points()
    adan = json.load(open(os.path.join(ROOT, "data-raw", "journey", "adan56.json")))
    seg = {}

    def add(s):
        seg[s.id] = s
        return s

    cl = lambda term, side=0, start=None, end=None: centerline(points(term, side), start, end)  # noqa: E731

    # ---- 大静脈と心臓の中
    svc = orient(cl("superior-vena-cava"), toward_end=H["ra"])
    svc = np.concatenate([trim_to(svc, H["ra"]), [H["ra"]]])
    ivc = orient(centerline(np.concatenate([E["FJ3441"], E["FJ3659"]])), toward_end=H["ra"])
    ivc = np.concatenate([trim_to(ivc, H["ra"]), [H["ra"]]])
    VEIN_BIG = const(0.15)
    add(Segment("ra", [([H["ra"], H["ra"]], None)], ["tv"], "右心房", "right-atrium", "chamber", const(0)))
    add(Segment("tv", [([H["ra"], H["tric"]], pulse("ti", 0.5))], ["rv"], "三尖弁", "tricuspid-valve", "valve"))
    add(Segment("rv", [([H["tric"], H["rv"]], pulse("ti", 0.5))], ["pv"], "右心室", "right-ventricle", "chamber"))
    pt = orient(cl("pulmonary-trunk"), toward_start=H["pulm"])
    pt = pt[: int(np.argmax(np.linalg.norm(pt - H["pulm"], axis=1))) + 1]
    add(Segment("pv", [([H["rv"], H["conus"], H["rv_out"], H["pulm"]], pulse("po", 0.8))], ["pt"], "肺動脈弁", "pulmonary-valve", "valve"))
    add(Segment("pt", [(np.concatenate([[H["pulm"]], pt]), pulse("po", 0.7))], ["rpa", "lpa"], "肺動脈幹", "pulmonary-trunk"))
    # 肺: 肺動脈 → 区域動脈 → 肺胞の毛細血管 → 肺静脈 → 左心房
    lungs = {
        "r": (R, "right-pulmonary-artery", "lateral-basal-segmental-artery", "superior-basal-vein", "inferior-pulmonary-vein", "右"),
        "l": (L, "left-pulmonary-artery", "anterior-segmental-artery", "anterior-vein-of-lung", "superior-pulmonary-vein", "左"),
    }
    for key, (side, pa, segart, segvein, pv, ja) in lungs.items():
        a1, a2 = follow([points(pa), points(segart, side)], start=pt[-1])
        add(Segment(f"{key}pa", [(np.concatenate([[pt[-1]], a1]), pulse("po", 0.6)), (a2, pulse("po", 0.4))], [f"{key}-lung-c"],
                    f"{ja}肺動脈 → 区域動脈", f"{'right' if key == 'r' else 'left'}-pulmonary-artery"))
        vein = np.concatenate(follow([points(segvein, side), points(pv, side)], end=H["la"]) + [[H["la"]]])
        add(Segment(f"{key}-lung-c", [(wiggle(seg[f"{key}pa"].line[-1], vein[0], 7, 0.004), transit(0.75))], [f"{key}pv"],
                    f"{ja}肺の毛細血管（肺胞のまわり）", "capillary", "capillary"))
        add(Segment(f"{key}pv", [(vein, const(0.25))], ["la"], f"{ja}の肺静脈", "pulmonary-veins", "vein"))
    seg["pt"].to = ["rpa", "lpa"]
    add(Segment("la", [([H["la"], H["la"]], None)], ["mv"], "左心房", "left-atrium", "chamber", const(0)))
    add(Segment("mv", [([H["la"], H["mitral"]], pulse("mi", 0.8))], ["lv"], "僧帽弁", "mitral-valve", "valve"))
    add(Segment("lv", [([H["mitral"], H["lv"]], pulse("mi", 0.8))], ["av"], "左心室", "left-ventricle", "chamber"))

    # ---- 大動脈（上行大動脈 → 弓 → 胸大動脈 → 腹大動脈）と枝の出る所
    # 大動脈は、部品ごとに初めと終わりを決めて中心線を取る（弓の部品は枝の付け根も含むので、一番遠い2点では枝に入ってしまう）
    asc_p, arch_p, th_p, ab_p = points("ascending-aorta"), points("aortic-arch"), points("thoracic-aorta"), points("abdominal-aorta")
    th_top = th_p[np.argmax(th_p[:, 1])]
    ab_bottom = ab_p[np.argmin(ab_p[:, 1])]
    asc = centerline(asc_p, start_near=H["aortic"], end_near=arch_p[np.argmin(cKDTree(asc_p).query(arch_p)[0])])
    arch = centerline(arch_p, start_near=asc[-1], end_near=th_top)
    thor = centerline(th_p, start_near=arch[-1], end_near=th_p[np.argmin(th_p[:, 1])])
    abd = centerline(ab_p, start_near=thor[-1], end_near=ab_bottom)
    aorta_parts = chain([asc, arch, thor, abd], start=H["aortic"])
    A = np.concatenate([[H["lv"], H["lv_out"], H["aortic"]], *aorta_parts])
    A = P.resample(A, STEP)
    hiatus = aorta_parts[3][0]
    arch_end = aorta_parts[2][0]

    def branch_start(term, side=0, lo=None):
        # 大動脈に一番近い頂点から、一番遠い枝の先まで
        pts = points(term, side)
        root = pts[np.argmin(cKDTree(A).query(pts)[0])]
        c = centerline(pts, start_near=root)
        i = nearest_index(A, c[0])
        return c, i

    bct, i_bct = branch_start("brachiocephalic-trunk")
    lcca_line, i_lcca = branch_start("common-carotid-artery", L)
    lsa_line, i_lsa = branch_start("subclavian-artery", L)
    sma_line, i_sma = branch_start("superior-mesenteric-artery")
    rra_line, i_rra = branch_start("renal-artery", R)
    lra_line, i_lra = branch_start("renal-artery", L)
    i_hiatus = nearest_index(A, hiatus)
    i_arch_end = nearest_index(A, arch_end)
    i_renal = min(i_rra, i_lra)
    print("大動脈の枝の位置（大動脈弁からの cm）", {k: round(arclen(A[: i + 1]) * 100, 1) for k, i in
          dict(bct=i_bct, lcca=i_lcca, lsa=i_lsa, arch_end=i_arch_end, hiatus=i_hiatus, sma=i_sma, rra=i_rra, lra=i_lra).items()})
    assert i_bct < i_lcca < i_lsa < i_hiatus < i_sma <= i_renal

    def piece(i0, i1, label):
        return (A[i0: i1 + 1], wave(label))

    add(Segment("av", [(A[: nearest_index(A, H["aortic"]) + 1], pulse("ao", 1.2))], ["aorta"], "大動脈弁", "aortic-valve", "valve"))
    i_av = nearest_index(A, H["aortic"])
    add(Segment("aorta", [piece(i_av, i_bct, "aortic_arch_I")], ["bct", "lcca", "lsa", "desc"], "上行大動脈 → 大動脈弓", "ascending-aorta"))
    # 胸大動脈は ADAN56 の I〜VI を長さで分ける
    th = np.linspace(i_arch_end, i_hiatus, 7).round().astype(int)
    desc_pieces = [piece(i_lcca, i_lsa, "aortic_arch_III"), piece(i_lsa, i_arch_end, "aortic_arch_IV")]
    desc_pieces = [piece(i_bct, i_lcca, "aortic_arch_II")] + desc_pieces
    desc_pieces += [piece(th[k], th[k + 1], f"thoracic_aorta_{['I', 'II', 'III', 'IV', 'V', 'VI'][k]}") for k in range(6)]
    add(Segment("desc", desc_pieces, ["aorta-1"], "大動脈弓 → 胸大動脈", "thoracic-aorta"))
    add(Segment("aorta-1", [piece(i_hiatus, i_sma, "abdominal_aorta_I")], ["gut-a", "aorta-2"], "腹大動脈（上腸間膜動脈の出る所まで）", "abdominal-aorta"))
    add(Segment("aorta-2", [piece(i_sma, i_renal, "abdominal_aorta_II")], ["r-renal-a", "l-renal-a", "aorta-3"], "腹大動脈（腎動脈の出る所まで）", "abdominal-aorta"))
    i4 = (i_renal + len(A) - 1) // 2
    add(Segment("aorta-3", [piece(i_renal, i4, "abdominal_aorta_IV"), piece(i4, len(A) - 1, "abdominal_aorta_V")], ["r-leg-a", "l-leg-a"],
                "腹大動脈（分かれ目まで）", "abdominal-aorta"))

    # ---- 枝（動脈 → 毛細血管 → 静脈）。部品ごとに、前の部品とのつなぎ目から次の部品とのつなぎ目まで
    ivc_line = ivc

    def onto(line, pts):
        """太い静脈 line の、部品 pts に一番近い所"""
        d, idx = cKDTree(line).query(pts)
        return line[idx[np.argmin(d)]]

    # 頭（左総頚動脈 → 内頚動脈 → 中大脳動脈 → 脳の毛細血管 → 上矢状静脈洞 → 右の横静脈洞 → S状静脈洞 → 右の内頚静脈 → 右腕頭静脈 → 上大静脈）
    # 中大脳動脈は、水平部（M1）から外側溝を通って頭頂の方へ上る枝の1本（BodyParts3D の部品）
    lcca_p, ica_p = points("common-carotid-artery", L), points("internal-carotid-artery", L)
    cca, ica, m1, m2 = follow([lcca_p, ica_p, E["FJ1692M"], E["FJ1694M"]], start=A[i_lcca])
    add(Segment("lcca", [(A[i_bct: i_lcca + 1], wave("aortic_arch_II")), (cca, wave("common_carotid_L"))], ["head-a"], "左総頚動脈", "common-carotid-artery"))
    add(Segment("head-a", [(np.concatenate([cca[-1:], ica]), wave("internal_carotid_L")), (np.concatenate([m1, m2]), wave("internal_carotid_L", 3.0))], ["head-c"],
                "内頚動脈 → 中大脳動脈", "internal-carotid-artery"))
    bcv_r = points("brachiocephalic-vein", R)
    head_v = np.concatenate(follow([points("superior-sagittal-sinus"), points("transverse-sinus", R), points("sigmoid-sinus", R),
                                    points("internal-jugular-vein", R), bcv_r], start=m2[-1], end=onto(svc, bcv_r)))
    head_v = np.concatenate([head_v, [onto(svc, bcv_r)]])
    add(Segment("head-c", [(wiggle(m2[-1], head_v[0], 6, 0.004), transit(1.5))], ["head-v"], "大脳の毛細血管", "capillary", "capillary"))
    add(Segment("head-v", [(head_v, const(0.2))], ["svc"],
                "上矢状静脈洞 → 右の横静脈洞・S状静脈洞 → 内頚静脈 → 腕頭静脈", "superior-sagittal-sinus", "vein"))

    # 腕（右は腕頭動脈 → 右鎖骨下動脈、左は大動脈弓から左鎖骨下動脈）
    r_bct, r_sub, r_ax, r_br, r_rad = follow([points("brachiocephalic-trunk"), points("subclavian-artery", R), points("axillary-artery", R),
                                              points("brachial-artery", R), points("radial-artery", R)], start=A[i_bct])
    add(Segment("bct", [(np.concatenate([[A[i_bct]], r_bct]), wave("brachiocephalic_trunk"))], ["r-arm-a"], "腕頭動脈", "brachiocephalic-trunk"))
    add(Segment("r-arm-a", [(r_sub, wave("subclavian_R_II")), (r_ax, wave("axillary_R")), (r_br, wave("brachial_R")), (r_rad, wave("radial_R"))],
                ["r-arm-c"], "右鎖骨下動脈 → 腋窩動脈 → 上腕動脈 → 橈骨動脈", "subclavian-artery"))
    l_sub, l_ax, l_br, l_rad = follow([points("subclavian-artery", L), points("axillary-artery", L), points("brachial-artery", L), points("radial-artery", L)], start=A[i_lsa])
    add(Segment("lsa", [(A[i_bct: i_lsa + 1], wave("aortic_arch_II")), (l_sub, wave("subclavian_L_II"))], ["l-arm-a"], "左鎖骨下動脈", "subclavian-artery"))
    add(Segment("l-arm-a", [(l_ax, wave("axillary_L")), (l_br, wave("brachial_L")), (l_rad, wave("radial_L"))], ["l-arm-c"], "腋窩動脈 → 上腕動脈 → 橈骨動脈", "axillary-artery"))
    for key, side, ja in (("r", R, "右"), ("l", L, "左")):
        bcv = points("brachiocephalic-vein", side)
        v = np.concatenate(follow([points("radial-veins", side), points("brachial-veins", side), points("axillary-vein", side),
                                   points("subclavian-vein", side), bcv], end=onto(svc, bcv)) + [[onto(svc, bcv)]])
        add(Segment(f"{key}-arm-c", [(wiggle(seg[f"{key}-arm-a"].line[-1], v[0], 6, 0.004), transit(1.5))], [f"{key}-arm-v"], f"{ja}手の毛細血管", "capillary", "capillary"))
        add(Segment(f"{key}-arm-v", [(v, const(0.1))], ["svc"], "橈骨静脈 → 上腕静脈 → 腋窩静脈 → 鎖骨下静脈 → 腕頭静脈", "brachial-veins", "vein"))
    # 上大静脈は、腕頭静脈が合わさる所から
    j0 = min(nearest_index(svc, seg[k].line[-1]) for k in ("r-arm-v", "l-arm-v", "head-v"))
    for k in ("r-arm-v", "l-arm-v", "head-v"):
        seg[k].line = np.concatenate([seg[k].line[:-1], [svc[j0]]])
    add(Segment("svc", [(svc[j0:], VEIN_BIG)], ["ra"], "上大静脈", "superior-vena-cava", "vein"))

    # 腸と肝臓（上腸間膜動脈 → 小腸の毛細血管 → 上腸間膜静脈 → 門脈 → 肝臓の類洞 → 肝静脈 → 下大静脈）
    sma = np.concatenate([[A[i_sma]], sma_line])
    add(Segment("gut-a", [(sma, wave("superior_mesenteric"))], ["gut-c"], "上腸間膜動脈", "superior-mesenteric-artery"))
    portal = np.concatenate(follow([points("superior-mesenteric-vein"), points("hepatic-portal-vein")]))
    add(Segment("gut-c", [(wiggle(sma[-1], portal[0], 7, 0.005), transit(1.5))], ["portal"], "小腸の壁の毛細血管", "capillary", "capillary"))
    add(Segment("portal", [(portal, const(0.15))], ["liver-c"], "上腸間膜静脈 → 門脈", "hepatic-portal-vein", "vein"))
    # 右肝静脈: 枝の先から下大静脈に入る所まで
    hv_pts = E["FJ2416"]
    hv = centerline(hv_pts, end_near=hv_pts[np.argmin(cKDTree(ivc_line).query(hv_pts)[0])])
    hv = np.concatenate([hv, [onto(ivc_line, hv[-1:])]])
    add(Segment("liver-c", [(wiggle(portal[-1], hv[0], 8, 0.006), transit(5.0))], ["hv"], "肝臓の類洞", "liver", "capillary"))
    add(Segment("hv", [(hv, const(0.2))], ["ivc-1"], "肝静脈", "hepatic-veins", "vein"))

    # 腎臓
    for key, side, ja, line, i_from, label in (("r", R, "右", rra_line, i_rra, "renal_R"), ("l", L, "左", lra_line, i_lra, "renal_L")):
        a = np.concatenate([[A[i_from]], line])
        add(Segment(f"{key}-renal-a", [(a, wave(label))], [f"{key}-kidney-c"], f"{ja}腎動脈", "renal-artery"))
        rv_pts = points("renal-vein", side)
        v = centerline(rv_pts, end_near=rv_pts[np.argmin(cKDTree(ivc_line).query(rv_pts)[0])])
        v = np.concatenate([v, [onto(ivc_line, v[-1:])]])
        add(Segment(f"{key}-kidney-c", [(wiggle(a[-1], v[0], 6, 0.004), transit(2.0))], [f"{key}-renal-v"], f"{ja}の腎臓の毛細血管（糸球体）", "kidney", "capillary"))
        add(Segment(f"{key}-renal-v", [(v, const(0.2))], ["ivc-2"], f"{ja}腎静脈", "renal-vein", "vein"))
    # 脚
    for key, side, ja, lab in (("r", R, "右", "R"), ("l", L, "左", "L")):
        cia, eia, fem, pop, pta = follow([points("common-iliac-artery", side), points("external-iliac-artery", side), points("femoral-artery", side),
                                          points("popliteal-artery", side), points("posterior-tibial-artery", side)], start=A[-1])
        cia = np.concatenate([[A[-1]], cia])
        h = len(fem) // 2
        add(Segment(f"{key}-leg-a", [(cia, wave(f"common_iliac_{lab}")), (eia, wave(f"external_iliac_{lab}")), (fem[: h + 1], wave(f"femoral_{lab}_I")),
                                    (fem[h:], wave(f"femoral_{lab}_II")), (pop, wave(f"popliteal_{lab}_I")), (pta, wave(f"posterior_tibial_{lab}"))],
                    [f"{key}-leg-c"], f"{ja}総腸骨動脈 → 外腸骨動脈 → 大腿動脈 → 膝窩動脈 → 後脛骨動脈", "common-iliac-artery"))
        civ = points("common-iliac-vein", side)
        v = np.concatenate(follow([points("posterior-tibial-veins", side), points("popliteal-vein", side), points("femoral-vein", side),
                                   points("external-iliac-vein", side), civ], end=onto(ivc_line, civ)) + [[onto(ivc_line, civ)]])
        add(Segment(f"{key}-leg-c", [(wiggle(pta[-1], v[0], 6, 0.004), transit(1.5))], [f"{key}-leg-v"], f"{ja}足の毛細血管", "capillary", "capillary"))
        add(Segment(f"{key}-leg-v", [(v, const(0.1))], ["ivc-3"], "後脛骨静脈 → 膝窩静脈 → 大腿静脈 → 外腸骨静脈 → 総腸骨静脈", "femoral-vein", "vein"))
    # 下大静脈（脚の静脈が合わさる所 → 腎静脈 → 肝静脈 → 右心房）
    j_leg = min(nearest_index(ivc_line, seg["r-leg-v"].line[-1]), nearest_index(ivc_line, seg["l-leg-v"].line[-1]))
    j_ren = min(nearest_index(ivc_line, seg["r-renal-v"].line[-1]), nearest_index(ivc_line, seg["l-renal-v"].line[-1]))
    j_hv = nearest_index(ivc_line, seg["hv"].line[-1])
    assert j_leg < j_ren < j_hv, (j_leg, j_ren, j_hv)
    for k, j in (("r-leg-v", j_leg), ("l-leg-v", j_leg), ("r-renal-v", j_ren), ("l-renal-v", j_ren), ("hv", j_hv)):
        seg[k].line = np.concatenate([seg[k].line[:-1], [ivc_line[j]]])
    add(Segment("ivc-3", [(ivc_line[j_leg: j_ren + 1], VEIN_BIG)], ["ivc-2"], "下大静脈", "inferior-vena-cava", "vein"))
    add(Segment("ivc-2", [(ivc_line[j_ren: j_hv + 1], VEIN_BIG)], ["ivc-1"], "下大静脈", "inferior-vena-cava", "vein"))
    add(Segment("ivc-1", [(ivc_line[j_hv:], VEIN_BIG)], ["ra"], "下大静脈", "inferior-vena-cava", "vein"))

    bridge(seg)
    bad = check(seg)
    # 速さ: ADAN56 の流速（1拍 100 点、m/s）
    used = sorted({sp["wave"] for s in seg.values() for _, _, sp in s.speeds if sp and "wave" in sp})
    waves = {v["label"]: v["u"] for v in adan["vessels"] if v["label"] in used}
    missing = [u for u in used if u not in waves]
    assert not missing, missing
    return seg, {"waves": waves, "period": adan["period"]}, bad


# ---------------------------------------------------------------- 食べ物

def food_time(seconds):
    """体の中でとどまる時間（秒）と、画面で見せる秒数（長くとどまる所ほど長く。ただし早送り）"""
    show = min(7.0, max(1.6, 1.0 + 1.2 * math.log10(max(seconds, 1.0))))
    return {"time": seconds, "show": round(show, 2)}


def intestine_path(groups, start, end):
    """小腸の道（近似）。BodyParts3D の小腸は空腸 23・回腸 31 の部品に分かれて詰まっていて、部品の並び（管の本当のつながり）はわからない。
    そこで部品ごとの中心線を、今の端に一番近い端を持つ部品へ順に（空腸を全部通ってから回腸へ）つなぐ。最後は盲腸に一番近い部品（回腸の終わり）。
    groups: [[点の並び…]（空腸）, [点の並び…]（回腸）]。返すのは、つないだ道の並び（グループごと）"""
    out = []
    here = np.asarray(start, float)
    last_piece = None
    lines_all = [[centerline(p_) for p_ in g] for g in groups]
    # 回腸の終わり: 盲腸に一番近い端を持つ部品
    ile = lines_all[-1]
    last_piece = int(np.argmin([min(np.linalg.norm(c[0] - end), np.linalg.norm(c[-1] - end)) for c in ile]))
    for gi, lines in enumerate(lines_all):
        left = set(range(len(lines)))
        if gi == len(lines_all) - 1:
            left.discard(last_piece)
        path = []
        while left:
            k = min(left, key=lambda i: min(np.linalg.norm(lines[i][0] - here), np.linalg.norm(lines[i][-1] - here)))
            c = lines[k]
            if np.linalg.norm(c[-1] - here) < np.linalg.norm(c[0] - here):
                c = c[::-1]
            path.append(c)
            here = c[-1]
            left.discard(k)
        if gi == len(lines_all) - 1:
            c = lines[last_piece]
            if np.linalg.norm(c[0] - end) < np.linalg.norm(c[-1] - end):
                c = c[::-1]
            path.append(c)
            here = c[-1]
        out.append(np.concatenate(path))
    return out


def food():
    seg = {}

    def add(s_):
        seg[s_.id] = s_
        return s_

    oral = points("oral-cavity")
    oro, laryngo, naso = E["ZA_Oropharynx"], E["ZA_Laryngopharynx"], E["ZA_Nasopharynx"]
    eso_parts = [E["FJ2563"], E["FJ2563-thoracic"], E["FJ2563-abdominal"]]
    stomach, duod = E["FJ2564"], E["FJ2573"]
    lips = oral[np.argmax(oral[:, 2] - 0.3 * np.abs(oral[:, 0]))]
    mouth = centerline(oral, start_near=lips, end_near=oral[np.argmin(cKDTree(oro).query(oral)[0])])
    add(Segment("mouth", [(mouth, food_time(20))], ["pharynx"], "口腔（かんで、だ液と混ぜる）", "oral-cavity", "gut"))
    # 咽頭は口峡から喉頭蓋の高さまで。そこで食道・喉頭・鼻腔に分かれる
    fork_y = laryngo[:, 1].max() - 0.004
    oro_low = oro[oro[:, 1] > fork_y - 0.01]
    ph = centerline(oro_low, start_near=mouth[-1], end_near=np.array([0, fork_y, oro_low[:, 2].mean()]))
    add(Segment("pharynx", [(np.concatenate([mouth[-1:], ph]), food_time(0.6))], ["esophagus", "trachea", "nasal"], "咽頭（飲み込む反射）", "pharynx", "gut"))
    fork = ph[-1]
    # 喉頭咽頭（後ろ半分）→ 食道は、輪切りの真ん中をつなぐ（食道の部品は点がまばらなので）
    cardia = stomach[np.argmin(cKDTree(eso_parts[2]).query(stomach)[0])]
    lp = slices(laryngo[laryngo[:, 2] < np.median(laryngo[:, 2])])
    es = slices(np.concatenate(eso_parts[:2]))
    ab = centerline(eso_parts[2], start_near=es[-1], end_near=cardia)
    eso = [lp, es, ab, [cardia]]
    add(Segment("esophagus", [(np.concatenate([[fork], *eso]), food_time(8))], ["stomach"], "咽頭の下部 → 食道（ぜん動で運ぶ）", "esophagus", "gut"))
    # まちがい: 喉頭 → 気管 → 右主気管支（誤嚥）。鼻腔へ（鼻咽頭 → 鼻腔）
    larynx = points("larynx")
    tr = slices(np.concatenate([larynx[larynx[:, 1] < fork[1]], points("trachea")]))
    trachea = [tr, centerline(points("main-bronchus", R), start_near=tr[-1])]
    add(Segment("trachea", [(np.concatenate([[fork], *trachea]), food_time(1.5))], [], "喉頭 → 気管 → 右の主気管支（誤嚥）", "trachea", "air"))
    nasal = follow([naso, E["NS_right_nasal_cavity_proper"]], start=fork, end=E["NS_right_nasal_cavity_proper"][np.argmax(E["NS_right_nasal_cavity_proper"][:, 2])])
    add(Segment("nasal", [(np.concatenate([[fork], *nasal]), food_time(1))], [], "咽頭鼻部 → 鼻腔", "nasal-cavity", "air"))
    # 胃: 噴門 → 胃底・胃体 → 幽門
    pylorus = stomach[np.argmin(cKDTree(duod).query(stomach)[0])]
    st = centerline(stomach, start_near=cardia, end_near=pylorus)
    add(Segment("stomach", [(np.concatenate([[cardia], st]), food_time(3 * 3600))], ["duodenum"], "胃（胃液と混ぜて、少しずつ十二指腸へ）", "stomach", "gut"))
    small_pts = np.concatenate([E[e] for e in app["terms"]["jejunum"] + app["terms"]["ileum"]])
    cecum = E["FJ2599"]
    duod_end = duod[np.argmin(cKDTree(small_pts).query(duod)[0])]
    du = centerline(duod, start_near=st[-1], end_near=duod_end)
    bile_pts = E["FJ3079-bile"]
    papilla_i = nearest_index(du, bile_pts[np.argmin(cKDTree(du).query(bile_pts)[0])])
    papilla_i = min(max(papilla_i, 3), len(du) - 4)
    papilla = du[papilla_i]
    add(Segment("duodenum", [(np.concatenate([st[-1:], du[: papilla_i + 1]]), food_time(5 * 60))], ["duodenum-2", "bile", "pancreatic-duct"], "十二指腸（胆汁と膵液が加わる）", "duodenum", "gut"))
    add(Segment("duodenum-2", [(du[papilla_i:], food_time(10 * 60))], ["jejunum"], "十二指腸 → 十二指腸空腸曲", "duodenum", "gut"))
    bile = follow([bile_pts, E["FJ3080"], points("gallbladder")], start=papilla)
    add(Segment("bile", [(np.concatenate([[papilla], *bile]), food_time(10))], [], "総胆管 → 胆嚢管 → 胆嚢", "bile-duct", "duct"))
    pd = centerline(E["FJ1896"], start_near=papilla)
    add(Segment("pancreatic-duct", [(np.concatenate([[papilla], pd]), food_time(10))], [], "膵管 → 膵臓", "pancreatic-duct", "duct"))
    jl, il = intestine_path([[E[e] for e in app["terms"]["jejunum"]], [E[e] for e in app["terms"]["ileum"]]], du[-1], cecum.mean(0))
    add(Segment("jejunum", [(np.concatenate([du[-1:], jl]), food_time(1.5 * 3600))], ["ileum"], "空腸（消化と吸収）", "jejunum", "gut"))
    add(Segment("ileum", [(np.concatenate([jl[-1:], il]), food_time(2.5 * 3600))], ["cecum"], "回腸（吸収。最後は回盲弁）", "ileum", "gut"))
    asc = points("ascending-colon")
    ce = centerline(cecum, start_near=il[-1], end_near=cecum[np.argmin(cecum[:, 1])])
    add(Segment("cecum", [(np.concatenate([il[-1:], ce]), food_time(2 * 3600))], ["ascending", "appendix"], "回盲弁 → 盲腸", "cecum", "gut"))
    app_pts = E["FJ2565"]
    ap = centerline(app_pts, start_near=ce[-1])
    add(Segment("appendix", [(np.concatenate([ce[-1:], ap]), food_time(60))], [], "虫垂", "appendix", "gut"))
    colon = follow([asc, points("transverse-colon"), points("descending-colon"), points("sigmoid-colon"), points("rectum")], start=ce[-1])
    names = [("ascending", "上行結腸（水を吸収する）", "ascending-colon", 6), ("transverse", "横行結腸", "transverse-colon", 8),
             ("descending", "下行結腸", "descending-colon", 8), ("sigmoid", "S状結腸", "sigmoid-colon", 8), ("rectum", "直腸（便がたまると便意）", "rectum", 6)]
    prev = ce[-1:]
    nexts = ["transverse", "descending", "sigmoid", "rectum", "anal"]
    for (sid, name, term, hours), line, nx in zip(names, colon, nexts):
        add(Segment(sid, [(np.concatenate([prev, line]), food_time(hours * 3600))], [nx], name, term, "gut"))
        prev = line[-1:]
    sph = points("external-anal-sphincter")
    anus = np.array([sph[:, 0].mean(), sph[:, 1].min() - 0.008, sph[:, 2].mean()])
    add(Segment("anal", [(np.concatenate([prev, [sph.mean(0)], [anus]]), food_time(10))], [], "肛門管 → 肛門", "anus", "gut"))
    bridge(seg)
    bad = check(seg)
    return seg, {}, bad


# ---------------------------------------------------------------- 痛みの信号

HCP = os.path.join(ROOT, "data-raw", "journey", "hcp1065")


def read_trk(path):
    """TrackVis の .trk（HCP1065 の線維束の平均の道）を読む。点は MNI 空間（mm）"""
    b = gzip.open(path).read()
    ns = struct.unpack_from("<h", b, 36)[0]
    npr = struct.unpack_from("<h", b, 238)[0]
    v2r = np.array(struct.unpack_from("<16f", b, 440)).reshape(4, 4)
    off = 1000
    lines = []
    while off < len(b):
        m = struct.unpack_from("<i", b, off)[0]
        off += 4
        a = np.frombuffer(b, "<f4", m * (3 + ns), off).reshape(m, 3 + ns)[:, :3].astype(float)
        off += 4 * m * (3 + ns) + 4 * npr
        lines.append(a @ v2r[:3, :3].T + v2r[:3, 3])
    return lines


def mni_to_app():
    """MNI 空間（x 右・y 前・z 上、mm）→ アプリの体の座標（x 本人の左・y 上・z 前、m）。
    ICBM152 の頭の中（HCP1065 の ICBM152_adult.ISO の範囲: 左右 -73〜74.5、前後 -108.5〜75.5、上 84.5）を、アプリの大脳の範囲に合わせる。
    左右と前後はそれぞれの幅で、上下はその平均の倍率で、上の端をそろえる（下は撮った範囲で切れているので使わない）"""
    brain = np.concatenate([points("cerebrum"), points("cerebellum")])
    lo, hi = brain.min(0), brain.max(0)
    sx = (hi[0] - lo[0]) / 147.5
    sz = (hi[2] - lo[2]) / 184.0
    sy = (sx + sz) / 2
    cx = (hi[0] + lo[0]) / 2
    cz = (hi[2] + lo[2]) / 2

    def f(p):
        p = np.asarray(p, float)
        return np.stack([cx - sx * (p[..., 0] - 0.75), hi[1] + sy * (p[..., 2] - 84.5), cz + sz * (p[..., 1] + 16.5)], -1)
    return f


def tract_mean(lines, keep, n=80):
    """線維束の流線のうち keep に合うものを、下（脳幹）から上へそろえ、長さで n 点に取り直して点ごとに平均する"""
    picked = []
    for line in lines:
        if line[0][1] > line[-1][1]:
            line = line[::-1]
        if keep(line):
            picked.append(P.resample(line, max(arclen(line) / (n - 1), 1e-6))[:n] if False else resample_n(line, n))
    if not picked:
        raise ValueError("流線が無い")
    return np.mean(picked, 0), len(picked)


def resample_n(line, n):
    seg_ = np.linalg.norm(np.diff(line, axis=0), axis=1)
    s_ = np.concatenate([[0], np.cumsum(seg_)])
    t = np.linspace(0, s_[-1], n)
    return np.stack([np.interp(t, s_, line[:, k]) for k in range(3)], 1)


def pain():
    seg = {}

    def add(s_):
        seg[s_.id] = s_
        return s_

    to_app = mni_to_app()
    # 指先: 右の人差し指の末節骨（右の末節骨のうち、母指の次に外側）の先
    tip_bone = E["FJ3193"]
    tip = tip_bone[np.argmin(tip_bone[:, 1])] + np.array([0, -0.002, 0.004])
    # 指先 → 正中神経 → 腕神経叢（外側・内側神経束 → 中神経幹）→ C7 の根
    nerve = np.concatenate([E[e] for e in app["terms"]["median-nerve"] if e.endswith("r")] + [E[e] for e in app["terms"]["brachial-plexus"] if e.endswith("r")])
    trunk = E["ZA_Middle_trunk_of_brachial_plexusr"]
    trunk_medial = trunk[np.argmax(trunk[:, 0])]
    roots = E["ZA_Roots_of_brachial_plexusr"]
    gang = E["ZA_Spinal_ganglionr"]
    # C7 の根: 中神経幹の内側の端から根の部品をたどり、脊髄神経節に一番近い所まで
    root_pts = roots[np.abs(roots[:, 1] - trunk_medial[1]) < 0.02]
    g_near = gang[np.argmin(cKDTree(root_pts).query(gang)[0])]
    arm = centerline(nerve, start_near=tip, end_near=trunk_medial)
    root_line = centerline(np.concatenate([root_pts, trunk]), start_near=trunk_medial, end_near=g_near)
    median = np.concatenate([[tip], arm, root_line])
    # 速い痛みは Aδ線維（約 15 m/s）、触った感じは Aβ線維（約 50 m/s）。by は目当て（src/journeys.ts の pain の missions）ごとの速さ
    fiber = {"v": 15, "by": {"touch": 50}}
    add(Segment("skin", [([tip + np.array([0, -0.004, 0.003]), tip], fiber)], ["median"], "指先の受容器（自由神経終末）", "skin", "nerve"))
    add(Segment("median", [(median, fiber)], ["posterior-root"], "固有掌側指神経 → 正中神経 → 腕神経叢 → 第7頚神経", "median-nerve", "nerve"))
    # 後根: 脊髄神経節 → 後根 → 脊髄の後外側溝（後角の先）
    cord = E["ZA_White_matter_of_spinal_cord"]
    level = g_near[1]
    horn = E["ZA_Posterior_horn_of_spinal_cord"]
    horn_r = horn[(horn[:, 0] < -0.0005) & (np.abs(horn[:, 1] - level) < 0.004)]
    horn_tip = horn_r[np.argmin(horn_r[:, 0] * 1 + 0 * horn_r[:, 2])] if len(horn_r) else None
    proot = E["ZA_Posterior_root_of_spinal_nerver"]
    proot_l = proot[np.abs(proot[:, 1] - level) < 0.01]
    gl = gang[np.abs(gang[:, 1] - level) < 0.008]
    pr = centerline(np.concatenate([gl, proot_l]), start_near=g_near, end_near=horn_tip)
    add(Segment("posterior-root", [(np.concatenate([median[-1:], pr, [horn_tip]]), fiber)], ["horn", "dc", "reflex"], "脊髄神経節 → 後根", "posterior-root", "nerve"))
    entry = horn_tip
    horn_c = horn_r.mean(0)
    # シナプス（後角で次のニューロンへ。約 1 ミリ秒）
    add(Segment("horn", [([entry, horn_c], {"time": 0.0015})], ["stt"], "後角（シナプスで次のニューロンへ）", "posterior-horn", "synapse"))
    # 外側脊髄視床路（反対の左側）を上る。前白交連で交叉する
    stt_pts = E["ZA_Lateral_spinothalamic_tract"]
    stt_l = stt_pts[stt_pts[:, 0] > 0.0005]
    canal = cord[np.abs(cord[:, 1] - level) < 0.003].mean(0)
    cross = canal + np.array([0, 0.001, 0.0])
    stt_line = centerline(stt_l[stt_l[:, 1] > level - 0.01], start_near=stt_l[np.argmin(np.abs(stt_l[:, 1] - level) + np.abs(stt_l[:, 0] - stt_l[:, 0].max()))], end_near=stt_l[np.argmax(stt_l[:, 1])])
    # 脳幹から上は HCP1065 の内側毛帯（左）の平均の道。外側脊髄視床路は脳幹では内側毛帯の外側を並んで上るので、外へずらす（推定）
    ml_lines = [to_app(l) for l in read_trk(os.path.join(HCP, "projection", "ML_L.trk.gz"))]
    pcg = points("postcentral-gyrus", L)
    pcg_tree = cKDTree(pcg)
    thal = points("thalamus", L)
    ml_mean, n_ml = tract_mean(ml_lines, lambda l: l[0][1] < 1.505 and pcg_tree.query(l[-1])[0] < 0.006 and l[-1][1] > 1.585, 120)
    print(f"  内側毛帯（HCP1065）: 中心後回の上の方に着く流線 {n_ml} 本の平均。下端 {r4(ml_mean[0])}・上端 {r4(ml_mean[-1])}")
    i_thal = int(np.argmin(cKDTree(thal).query(ml_mean)[0] + np.abs(ml_mean[:, 1] - thal.mean(0)[1])))
    pons_y = points("pons")[:, 1].mean()
    i_pons = int(np.argmin(np.abs(ml_mean[:, 1] - pons_y)))
    i_med = int(np.argmin(np.abs(ml_mean[:, 1] - (points("medulla-oblongata")[:, 1].mean() + 0.004))))
    lateral = np.zeros_like(ml_mean)
    w = np.clip((ml_mean[i_thal][1] - ml_mean[:, 1]) / max(ml_mean[i_thal][1] - ml_mean[0][1], 1e-6), 0, 1)
    lateral[:, 0] = 0.004 * w
    stt_brain = ml_mean + lateral
    stt_full = np.concatenate([[horn_c, cross], stt_line, stt_brain[: i_med + 1]])
    # 外側脊髄視床路の Aδ の2次ニューロンは約 10〜20 m/s
    add(Segment("stt", [(stt_full, {"v": 15})], ["stt-thal", "stt-cb"], "前白交連で交叉 → 外側脊髄視床路（左）", "lateral-spinothalamic-tract", "tract"))
    add(Segment("stt-thal", [(stt_brain[i_med: i_thal + 1], {"v": 15})], ["thalamus"], "外側脊髄視床路（脳幹）→ 視床", "lateral-spinothalamic-tract", "tract"))
    # 後索（右の楔状束）→ 楔状束核（延髄）→ 毛帯交叉 → 内側毛帯（左）
    cun = E["ZA_Cuneate_fasciculus"]
    cun_r = cun[cun[:, 0] < -0.0003]
    dc_line = centerline(cun_r[cun_r[:, 1] > level - 0.01], start_near=cun_r[np.argmin(np.abs(cun_r[:, 1] - level))], end_near=cun_r[np.argmax(cun_r[:, 1])])
    med = points("medulla-oblongata")
    nucleus = np.array([-0.004, dc_line[-1][1] + 0.006, med[:, 2].min() + 0.006])
    # Aβ線維（触った感じ）は約 50 m/s
    add(Segment("dc", [(np.concatenate([[entry], dc_line]), {"v": 50})], ["nucleus"], "後索（右の楔状束）", "cuneate-fasciculus", "tract"))
    add(Segment("nucleus", [(np.concatenate([dc_line[-1:], [nucleus]]), {"time": 0.001})], ["ml"], "楔状束核（延髄。シナプス）", "medulla-oblongata", "synapse"))
    ml_start = np.concatenate([[nucleus, np.array([0.0, nucleus[1] + 0.003, nucleus[2] + 0.008])], ml_mean[: i_med + 1]])
    add(Segment("ml", [(ml_start, {"v": 40})], ["ml-thal", "ml-cb"], "内弓状線維 → 毛帯交叉 → 内側毛帯（左）", "medulla-oblongata", "tract"))
    add(Segment("ml-thal", [(ml_mean[i_med: i_thal + 1], {"v": 40})], ["thalamus"], "内側毛帯（橋・中脳）→ 視床", "thalamus", "tract"))
    # 視床（後外側腹側核。シナプス）→ 内包の後脚 → 中心後回
    vpl = ml_mean[i_thal]
    add(Segment("thalamus", [([vpl, vpl + np.array([0.001, 0.002, -0.001])], {"time": 0.001})], ["cortex", "motor"], "視床（後外側腹側核。シナプス）", "thalamus", "synapse"))
    cortex = ml_mean[i_thal:]
    add(Segment("cortex", [(np.concatenate([[vpl + np.array([0.001, 0.002, -0.001])], cortex]), {"v": 20})], [], "視床皮質路（内包の後脚）→ 中心後回", "postcentral-gyrus", "tract"))
    # まちがい: 中心前回へ（HCP1065 の上視床放線の、中心前回に着く流線の平均）
    trs = [to_app(l) for l in read_trk(os.path.join(HCP, "projection", "TR_S_L.trk.gz"))]
    pre = points("precentral-gyrus", L)
    pre_tree = cKDTree(pre)
    trs_mean, n_tr = tract_mean(trs, lambda l: pre_tree.query(l[-1])[0] < 0.006 and l[-1][1] > 1.585 and cKDTree(thal).query(l[0])[0] < 0.01, 80)
    print(f"  上視床放線（HCP1065）: 中心前回に着く流線 {n_tr} 本の平均")
    add(Segment("motor", [(np.concatenate([[vpl + np.array([0.001, 0.002, -0.001])], trs_mean]), {"v": 20})], [], "視床 → 中心前回", "precentral-gyrus", "tract"))
    # まちがい: 小脳へ（HCP1065 の下小脳脚の平均。延髄から小脳へ）
    icp = [to_app(l) for l in read_trk(os.path.join(HCP, "cerebellum", "ICP_L.trk.gz"))]
    cb = points("cerebellum")
    cb_tree = cKDTree(cb)
    icp_mean, n_icp = tract_mean(icp, lambda l: True, 60)
    if cb_tree.query(icp_mean[0])[0] < cb_tree.query(icp_mean[-1])[0]:
        icp_mean = icp_mean[::-1]
    print(f"  下小脳脚（HCP1065）: 流線 {n_icp} 本の平均")
    j = nearest_index(icp_mean, stt_full[-1])
    for sid, start in (("stt-cb", stt_full[-1]), ("ml-cb", ml_start[-1])):
        add(Segment(sid, [(np.concatenate([[start], icp_mean[j:]]), {"v": 40})], ["cerebellum"], "下小脳脚 → 小脳", "cerebellum", "tract"))
    add(Segment("cerebellum", [([icp_mean[-1], icp_mean[-1] + np.array([0, -0.002, -0.004])], {"time": 0.001})], [], "小脳", "cerebellum", "tract"))
    # まちがい: 前角 → 前根 → 腕の筋（反射）
    ahorn = E["ZA_Anterior_horn_of_spinal_cord"]
    ah = ahorn[(ahorn[:, 0] < -0.0005) & (np.abs(ahorn[:, 1] - level) < 0.004)].mean(0)
    aroot = E["ZA_Anterior_root_of_spinal_nerver"]
    ar = aroot[np.abs(aroot[:, 1] - level) < 0.01]
    ar_line = centerline(ar, start_near=ah, end_near=g_near)
    back = median[::-1]
    k = nearest_index(back, g_near)
    forearm = int(len(back) * 0.6)
    add(Segment("reflex", [(np.concatenate([[entry, horn_c, ah], ar_line, back[k: forearm]]), {"v": 50})], [], "介在ニューロン → 前角 → 前根 → 筋（屈筋反射）", "anterior-horn", "nerve"))
    bridge(seg)
    bad = check(seg)
    return seg, {"slow": 200}, bad


# ---------------------------------------------------------------- 光の信号（視覚の経路）

def curve(pts, step=0.0008):
    """点を通るなめらかな線（Catmull-Rom）"""
    p = np.asarray(pts, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(p) - 2):
        n = max(2, int(np.linalg.norm(p[i + 1] - p[i]) / step))
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append(0.5 * (2 * p[i] + (p[i + 1] - p[i - 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t ** 2 + (3 * p[i] - p[i - 1] - 3 * p[i + 1] + p[i + 2]) * t ** 3))
    out.append(p[-2])
    return np.array(out)


def light():
    global STEP
    STEP = 0.001
    seg = {}

    def add(*a, **k):
        s_ = Segment(*a, **k)
        seg[s_.id] = s_

    eye = lambda t: points(t, R)
    pupil = eye("pupil").mean(0)
    cornea = eye("cornea")
    front = np.array([pupil[0], pupil[1], cornea[:, 2].max()])
    lens = eye("lens")
    lens_c = lens.mean(0)
    lens_back = np.array([lens_c[0], lens_c[1], lens[:, 2].min()])
    retina = eye("retina")
    disc = eye("optic-disc").mean(0)
    globe = eye("vitreous-body").mean(0)

    def ray(deg):
        """瞳孔から見て、鼻側へ deg 度の向き（負は耳側）に当たる網膜の点。右眼の鼻側は体の左（+x）"""
        a = np.radians(deg)
        d = np.array([np.sin(a), 0.0, -np.cos(a)])
        v = retina - lens_back
        u = v / np.linalg.norm(v, axis=1)[:, None]
        near = u @ d > np.cos(np.radians(6))
        return lens_back + d * float((v[near] @ d).max() - 0.0006)

    # 目の中の光は一瞬（約 0.1 ナノ秒）なので、見せる秒数を決めて進める
    flash = lambda show: {"time": 1e-10, "show": show}
    # 視野の右から来た光は鼻側の網膜に、左から来た光は耳側の網膜に当たる（瞳孔を通ってまっすぐ進む）
    for side, deg in (("right", 27), ("left", -27)):
        a = np.radians(deg)
        far = front + np.array([-np.sin(a), 0.0, np.cos(a)]) * 0.07
        add(f"air-{side}", [([far, front], flash(1.6))], ["cornea"], f"{'右' if side == 'right' else '左'}の視野から来た光", None, "light")
    add("cornea", [([front, front + np.array([0, 0, -0.0008])], flash(0.5))], ["pupil"], "角膜", "cornea", "light")
    add("pupil", [([front + np.array([0, 0, -0.0008]), pupil], flash(0.8))], ["lens"], "前眼房 → 瞳孔", "pupil", "light")
    add("lens", [([pupil, lens_back], flash(0.9))], ["retina-n", "retina-t"], "水晶体", "lens", "light")
    center = np.array([globe[0], globe[1], globe[2]])
    for k, deg, name in (("n", 27, "硝子体 → 鼻側の網膜"), ("t", -27, "硝子体 → 耳側の網膜")):
        hit = ray(deg)
        # 視細胞 → 双極細胞 → 神経節細胞（数十ミリ秒かかる）。線は網膜の表面にそって視神経円板へ
        add(f"retina-{k}", [([lens_back, hit], flash(1.4))], [f"layer-{k}"], name, "retina", "light")
        u0, u1 = hit - center, disc - center
        r0, r1 = np.linalg.norm(u0), np.linalg.norm(u1)
        w = np.arccos(np.clip(u0 @ u1 / (r0 * r1), -1, 1))
        arc = [center + (np.sin((1 - t) * w) * u0 / r0 + np.sin(t * w) * u1 / r1) / np.sin(w) * (r0 + (r1 - r0) * t) for t in np.linspace(0, 1, 24)]
        add(f"layer-{k}", [(arc[:3], {"time": 0.035, "show": 1.5}), (arc[2:], {"v": 1.5})], ["nerve"], "視細胞 → 双極細胞 → 神経節細胞の軸索", "retina", "nerve")
    chiasm = np.concatenate([E[e] for e in app["terms"]["optic-chiasm"]])
    mid = np.array([0.5 * (chiasm[:, 0].min() + chiasm[:, 0].max()), chiasm[:, 1].mean(), chiasm[:, 2].mean()])
    nerve_pts = eye("optic-nerve")
    nerve_end = nerve_pts[np.argmin(np.linalg.norm(nerve_pts - mid, axis=1))]
    nerve = centerline(nerve_pts, start_near=disc, end_near=nerve_end)
    # 視神経の線維は約 10 m/s（細い線維が多い）
    slow = {"v": 10}
    before = mid + np.array([-0.0035, 0, 0.0025])
    add("nerve", [(np.concatenate([[disc], nerve]), slow)], ["chiasm"], "視神経", "optic-nerve", "nerve")
    add("chiasm", [([nerve[-1], before], slow)], ["tract-l", "tract-r"], "視交叉", "optic-chiasm", "nerve")
    for k, side, ja in (("l", L, "左"), ("r", R, "右")):
        tract_pts = points("optic-tract", side)
        lgn = points("lateral-geniculate-body", side).mean(0)
        tract_start = tract_pts[np.argmin(np.linalg.norm(tract_pts - mid, axis=1))]
        tract = centerline(tract_pts, start_near=tract_start, end_near=lgn)
        enter = [before, mid] if k == "l" else [before]
        add(f"tract-{k}", [(np.concatenate([enter, tract]), slow)], [f"lgn-{k}", f"sc-{k}"], f"{'視交叉で反対側へ → ' if k == 'l' else '交叉せずに → '}{ja}の視索", "optic-tract", "nerve")
        sc = points("superior-colliculus", side).mean(0)
        add(f"sc-{k}", [(curve([tract[-1], (tract[-1] + sc) / 2 + np.array([side * 0.001, 0.001, -0.002]), sc]), slow)], [], f"上丘腕 → {ja}の上丘", "superior-colliculus", "nerve")
        add(f"lgn-{k}", [([tract[-1], lgn], {"time": 0.002})], [f"radiation-{k}"], f"{ja}の外側膝状体（シナプス）", "lateral-geniculate-body", "synapse")
        # 視放線は3Dの部品が無いので、外側膝状体から側脳室の外側を回って鳥距溝へ、大脳の白質の中を通る線を推定で置く
        cal = np.array([side * 0.0085, 1.5500, 0.0140])
        rad = curve([lgn, [side * 0.0300, 1.5425, 0.0720], [side * 0.0365, 1.5455, 0.0560], [side * 0.0340, 1.5485, 0.0370], [side * 0.0220, 1.5500, 0.0210], cal])
        add(f"radiation-{k}", [(rad, {"v": 10})], [f"cortex-{k}"], f"{ja}の視放線（推定の道）", "optic-radiation", "tract")
        add(f"cortex-{k}", [([cal, [side * 0.0045, 1.5505, 0.0110]], {"time": 0.002})], [], f"{ja}の一次視覚野（鳥距溝のまわり）", "primary-visual-cortex", "tract")
        occ = points("occipital-lobe", side)
        print(f"  視放線（{ja}）: 後半の線から後頭葉の面まで {np.linalg.norm(occ[:, None] - rad[None, -40::8], axis=2).min(0).round(4)}")
    bad = check(seg)
    return seg, {"slow": 200}, bad


# ---------------------------------------------------------------- 膝蓋腱反射

def reflex():
    seg = {}

    def add(*a, **k):
        s_ = Segment(*a, **k)
        seg[s_.id] = s_

    lig = points("patellar-ligament", R)
    lig_c = lig[np.abs(lig[:, 1] - lig[:, 1].mean()) < 0.006].mean(0)
    skin = np.array([lig_c[0], lig_c[1], lig[:, 2].max() + 0.012])
    pat = points("patella", R)
    rf = points("rectus-femoris", R)

    def belly(y):
        return rf[np.abs(rf[:, 1] - y) < 0.012].mean(0)

    top = np.array([pat[:, 0].mean(), pat[:, 1].max(), pat[:, 2].mean()])
    spindle = belly(0.640)
    stretch = curve([lig_c, pat.mean(0), top, belly(0.47), belly(0.55), spindle], 0.003)
    add("hammer", [([skin + np.array([0, 0, 0.05]), skin], {"time": 0.001, "show": 0.7}), ([skin, lig_c], {"time": 0.001, "show": 0.4})], ["stretch"], "ハンマーが膝蓋靱帯をたたく", "patellar-ligament", "touch")
    add("stretch", [(stretch, {"time": 0.003, "show": 1.6})], ["spindle"], "膝蓋靱帯 → 膝蓋骨 → 大腿四頭筋が引き伸ばされる", "quadriceps-femoris", "touch")
    add("spindle", [([spindle, spindle + np.array([0.001, 0.004, -0.001])], {"time": 0.002})], ["afferent"], "筋紡錘（らせんに巻くIa群線維の終末）", "muscle-spindle", "synapse")
    # 大腿神経: 右の本幹と枝。筋の中の点から一番近い枝へ入り、鼡径靱帯の下をくぐって腰神経叢へ
    fem = points("femoral-nerve", R)
    plexus = points("lumbar-plexus", R)
    start = fem[np.argmin(np.linalg.norm(fem - spindle, axis=1))]
    l4 = points("fourth-lumbar-vertebra")
    l5 = points("fifth-lumbar-vertebra")
    # 第4腰神経の椎間孔（第4・第5腰椎の間、右）
    y = 0.5 * (l4[:, 1].mean() + l5[:, 1].mean()) + 0.004
    foramen = np.array([-0.022, y, 0.058])
    end = fem[np.argmin(np.linalg.norm(fem - foramen, axis=1))]
    up = centerline(fem, start_near=start, end_near=end)
    pstart = plexus[np.argmin(np.linalg.norm(plexus - up[-1], axis=1))]
    pend = plexus[np.argmin(np.linalg.norm(plexus - foramen, axis=1))]
    inside = centerline(plexus, start_near=pstart, end_near=pend)
    print("  大腿神経の上の端", r4(up[-1]), "腰神経叢", r4(inside[0]), r4(inside[-1]), "椎間孔", r4(foramen), "筋の中の点", r4(spindle), "神経まで", round(float(np.linalg.norm(start - spindle)), 3))
    fast = {"v": 60}
    motor = {"v": 50}
    path_up = np.concatenate([[spindle + np.array([0.001, 0.004, -0.001])], up, inside, [foramen]])
    add("afferent", [(path_up, fast)], ["posterior-root"], "Ia群線維: 大腿神経 → 腰神経叢 → 第4腰神経", "femoral-nerve", "nerve")
    # 脊髄の第4腰髄節は、第12胸椎の高さのあたりにある。根は馬尾として脊柱管を上る
    t12 = points("twelfth-thoracic-vertebra")
    level = float(t12[:, 1].mean()) - 0.012
    phorn = E["ZA_Posterior_horn_of_spinal_cord"]
    ahorn = E["ZA_Anterior_horn_of_spinal_cord"]
    cut = lambda a: a[(a[:, 0] < -0.0008) & (np.abs(a[:, 1] - level) < 0.005)]
    ph, ah = cut(phorn), cut(ahorn)
    entry = ph[np.argmin(ph[:, 2] + 0.3 * ph[:, 0])]
    motor_cell = ah.mean(0)
    cauda = E["ZA_Cauda_equina"]

    def canal(y_, dx, dz):
        c = cauda[np.abs(cauda[:, 1] - y_) < 0.01]
        return c.mean(0) * np.array([1, 0, 1]) + np.array([dx, y_, dz])

    ys = np.linspace(foramen[1] + 0.02, level - 0.02, 5)
    back = curve([foramen, *[canal(v, -0.005, -0.002) for v in ys], entry + np.array([-0.002, -0.006, -0.001]), entry], 0.003)
    fore = curve([motor_cell, motor_cell + np.array([-0.003, -0.004, 0.003]), *[canal(v, -0.005, 0.002) for v in ys[::-1]], foramen], 0.003)
    add("posterior-root", [(back, fast)], ["horn", "inter", "up"], "脊髄神経節 → 後根（馬尾の中を上る）→ 第4腰髄節", "posterior-root", "nerve")
    add("horn", [([entry, 0.5 * (entry + motor_cell), motor_cell], {"time": 0.0008})], ["anterior-root"], "前角の運動ニューロン（シナプスは1つだけ）", "anterior-horn", "synapse")
    middle = 0.5 * (entry + motor_cell) + np.array([0.0012, 0, 0])
    add("inter", [([entry, middle, motor_cell + np.array([0.0008, -0.006, -0.0005])], {"time": 0.002})], [], "介在ニューロン → ハムストリングの運動ニューロンをおさえる", "anterior-horn", "synapse")
    gr = E["ZA_Gracile_fasciculus"]
    gr = gr[(gr[:, 0] < -0.0002) & (gr[:, 1] > level - 0.006)]
    gline = centerline(gr, start_near=gr[np.argmin(gr[:, 1])], end_near=gr[np.argmax(gr[:, 1])])
    add("up", [(np.concatenate([[entry], gline]), fast)], [], "後索（右の薄束）→ 延髄", "gracile-fasciculus", "tract")
    add("anterior-root", [(fore, motor)], ["efferent"], "前根（馬尾の中を下る）→ 第4腰神経", "anterior-root", "nerve")
    add("efferent", [(path_up[::-1], motor), ([spindle, spindle + np.array([0, -0.01, 0.002])], {"time": 0.001})], [], "α運動ニューロンの軸索: 腰神経叢 → 大腿神経 → 大腿四頭筋", "femoral-nerve", "nerve")
    bad = check(seg)
    return seg, {"slow": 200}, bad


def write(name, segments, extra):
    os.makedirs(OUT, exist_ok=True)
    data = {"segments": {k: s.json() for k, s in segments.items()}, **extra}
    path = os.path.join(OUT, f"{name}.json")
    with open(path, "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print("→", path, os.path.getsize(path) // 1024, "KB")


def main():
    which = sys.argv[1:] or ["blood", "food", "pain", "light", "reflex"]
    for name in which:
        print("====", name)
        segments, extra, bad = {"blood": blood, "food": food, "pain": pain, "light": light, "reflex": reflex}[name]()
        write(name, segments, extra)
        if bad:
            print(f"!! つなぎ目の問題 {bad} 件")


if __name__ == "__main__":
    main()
