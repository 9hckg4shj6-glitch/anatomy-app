# 心電図モニターの「本物の形の心臓」を作る（docs/心電図の見せ方.md「模型」）。
# 元は scripts/heart/heart.py と同じ BodyParts3D の心臓（0.5mm のボクセルにした心筋・肉柱・乳頭筋・刺激伝導系の道すじ）。
# BodyParts3D の形だけから作るので CC BY 4.0。
#
# 使い方: python3 -E scripts/ecg/heart.py [--check]
#   1回目は scripts/heart/heart.py と同じ手順で心筋を分け、刺激伝導系の道すじを引く（数分）。結果は data-raw/ecg/heart-cache.pkl に残す。
#   出力: data-raw/ecg/heart-raw.npz（形と点ごとの値。scripts/ecg/heart.mjs が軽くして public/ecg/heart.bin にする）
#   --check は四腔断面の切り口と興奮の時刻の絵を data-raw/ecg/heart-check-*.png に書く。
#
# 考え方:
# - 四腔断面: 左心室の心尖・僧帽弁の口の中心・三尖弁の口の中心を通る面で切り、後ろ半分を残す（心エコーの心尖部四腔像・教科書の図と同じ切り口）。
#   切り口は面の上へそろえる（心筋の厚さがそのまま見える）。
# - 興奮の時刻: 1mm の格子の上で、心筋の中を伝わる時間の最短路（26 近傍のダイクストラ）。
#   心房は洞房結節から（心筋 1.0 m/s、分界稜 1.6 m/s）。心室は刺激伝導系（房室束・脚 2 m/s、プルキンエ線維 3 m/s）の道すじの上の
#   時刻から心筋へ（0.5 m/s）。脚ブロックはその脚と、その先のプルキンエ線維を使わない。WPW 症候群は右の側壁の房室弁輪（B 型）の
#   副伝導路から早く始まる。期外収縮は左心室の側壁の心尖寄り、補充調律は心室中隔の中ほどの1か所から、心筋だけを伝わる。
# - 点ごとに、時刻を 0〜1（その場合の最後の興奮を 1）にして持つ。画面では記録の P 波・QRS 波の長さをかけて使う。
# - 縮み: 心室は長軸に向かって細くなり、心底が心尖の方へ下がる。心房は中心へ縮む。動かす量（mm）を点ごとに持つ。
import json
import os
import pickle
import sys

import numpy as np
import scipy.sparse as sp
from scipy import ndimage as ndi
from scipy.sparse.csgraph import dijkstra, connected_components
from scipy.spatial import cKDTree

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, "..", "heart"))
import heart as HT  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402
import kidney  # noqa: E402
sys.path.insert(0, HERE)
import conduction as CD  # noqa: E402
import context as CX  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ROOT, "data-raw", "ecg")
CACHE = os.path.join(OUT, "heart-cache.pkl")
CHECK = "--check" in sys.argv
H = HT.H

PAP = 14  # 乳頭筋（BodyParts3D の乳頭筋の形）
VENT = (HT.LV, HT.RV, HT.IVS, HT.CONUS_L, HT.TRAB_LV, HT.TRAB_RV, HT.MODERATOR, PAP)
ATRIAL = (HT.RA, HT.LA, HT.IAS, HT.FOSSA, HT.PECTINATE, HT.CRISTA)


def unit(v):
    return HT.unit(v)


# ---------------------------------------------------------------- 元の形（scripts/heart/heart.py と同じ手順）

def build_cache():
    data = json.load(open(os.path.join(ROOT, "data-raw", "heart", "input.json")))
    allP = np.vstack([HT.load(data[k])[0] for k in ("wallLV", "wallRV", "wallRA", "wallLA")])
    grid = HT.Grid(allP.min(0) - HT.PAD, allP.max(0) + HT.PAD)
    seg = HT.segment_walls(grid, data)
    geo = HT.interior(grid, data, seg)
    # heart.py の main と同じ順で乱数を使う（道すじが公開している形と同じになるように）。label_surface・split_chordae は乱数を使わない
    geo["leaflet_sheets"] = {}
    for key, *_ in HT.LEAFLETS:
        P, F = HT.load(data[key])
        Fl, _ = HT.split_chordae(P, F)
        geo["leaflet_sheets"][key] = P[np.unique(Fl)]
    cond = HT.conduction(grid, data, seg, geo)
    cache = {
        "lo": grid.lo, "hi": allP.max(0) + HT.PAD, "labels": seg["labels"],
        "cav": {k: np.packbits(v) for k, v in seg["cav"].items()}, "shape": grid.shape,
        "geo": geo, "cond": cond, "pv_center": seg["pv_center"],
    }
    pickle.dump(cache, open(CACHE, "wb"))
    return cache


def load_cache():
    if os.path.exists(CACHE):
        return pickle.load(open(CACHE, "rb"))
    os.makedirs(OUT, exist_ok=True)
    return build_cache()


# ---------------------------------------------------------------- 興奮の時刻（1mm の格子のダイクストラ）

V_MYO = 0.5  # 心室筋（mm/ms = m/s）
V_ATRIUM = 1.0  # 心房筋
V_CRISTA = 1.6  # 分界稜（右心房の中を速く伝わる）
V_BUNDLE = 2.5  # 房室束・脚
V_PURKINJE = 3.5  # プルキンエ線維
# 心内膜のすぐ下の層（プルキンエ線維の網の代わり。道すじの 110 本だけでは網が粗いので、心室の内面の下 ENDO mm を速くする。
# 心底の 20%・動脈円錐は網が少ないので除く）。脚ブロックではその側の網に興奮が入らないので、その側は心筋の速さのまま
V_ENDO = 1.8
V_ENDO_ECTOPIC = 1.0  # 期外収縮・補充調律（刺激伝導系の外から始まるので網には遅れて少し入る）
ENDO = 2.0
WPW_LEAD = 40.0  # WPW 症候群: 副伝導路からの興奮が、刺激伝導系からより何 ms 早く始まるか


class Coarse:
    """1mm の格子（0.5mm の格子の 2×2×2 をまとめる）の上の、心筋の中を伝わる時間の最短路"""

    def __init__(self, grid, labels, domain_labels):
        self.grid = grid
        s = tuple(d // 2 * 2 for d in labels.shape)
        L = labels[: s[0], : s[1], : s[2]]
        blocks = L.reshape(s[0] // 2, 2, s[1] // 2, 2, s[2] // 2, 2).transpose(0, 2, 4, 1, 3, 5).reshape(s[0] // 2, s[1] // 2, s[2] // 2, 8)
        inside = np.isin(blocks, domain_labels)
        mask = inside.sum(-1) >= 2
        # 壁と壁の細いすき間（右心房と左心房の壁は別の形）は閉じてつなぐ
        mask = ndi.binary_closing(mask, structure=np.ones((3, 3, 3), bool)) | mask
        # ブロックのいちばん多いラベル（速さを決める）
        lab = np.zeros(mask.shape, np.uint8)
        best = np.zeros(mask.shape, np.int8)
        for v in domain_labels:
            cnt = (blocks == v).sum(-1).astype(np.int8)
            better = cnt > best
            lab[better] = v
            best[better] = cnt[better]
        lab[mask & (lab == 0)] = domain_labels[0]
        self.mask, self.lab = mask, lab
        idx = np.argwhere(mask)
        self.idx = idx
        self.pos = grid.lo + (idx * 2 + 1.0) * H  # 2×2×2 の真ん中（mm）
        number = -np.ones(mask.shape, np.int64)
        number[tuple(idx.T)] = np.arange(len(idx))
        self.number = number
        shape = np.array(mask.shape)
        rows, cols, lengths = [], [], []
        for d in np.argwhere(np.ones((3, 3, 3))) - 1:
            if tuple(d) <= (0, 0, 0):
                continue  # 半分の向きだけ（対称にする）
            q = idx + d
            ok = np.all((q >= 0) & (q < shape), axis=1)
            j = np.full(len(idx), -1)
            j[ok] = number[tuple(q[ok].T)]
            ok &= j >= 0
            rows.append(np.nonzero(ok)[0])
            cols.append(j[ok])
            lengths.append(np.full(ok.sum(), np.linalg.norm(d) * 2 * H))
        self.pairs = (np.concatenate(rows), np.concatenate(cols), np.concatenate(lengths))
        self.labels_at = lab[tuple(idx.T)]
        self.tree = cKDTree(self.pos)
        self.use(self.speed_of_labels())
        k, comp = connected_components(self.graph, directed=False)
        print(f"  格子 {len(idx)} 点, つながり {k}（大きい順 {sorted(np.bincount(comp))[::-1][:3]}）")

    def speed_of_labels(self):
        speed = np.full(256, V_MYO)
        for v in ATRIAL:
            speed[v] = V_ATRIUM
        speed[HT.CRISTA] = V_CRISTA
        return speed[self.labels_at]

    def use(self, speed):
        """点ごとの伝わる速さ（mm/ms）で辺の重さ（ms）を決める"""
        r, c, length = self.pairs
        w = length / ((speed[r] + speed[c]) / 2)
        n = len(self.idx)
        self.graph = sp.coo_matrix((np.concatenate([w, w]), (np.concatenate([r, c]), np.concatenate([c, r]))), shape=(n, n)).tocsr()

    def times(self, points, t0):
        """points（mm）を時刻 t0（ms）に興奮させたときの、心筋の各点の興奮の時刻（ms）"""
        _, near = self.tree.query(np.asarray(points), k=1)
        # 同じ点に何度も来たら早い方
        start = {}
        for j, t in zip(near, np.asarray(t0, dtype=np.float64)):
            start[j] = min(start.get(j, np.inf), t)
        # ダイクストラは始点の時刻を持てないので、仮の点を1つ足して、そこから時刻の分だけ離れた辺で始点へつなぐ
        nodes = np.array(list(start.keys()))
        offs = np.array([start[j] for j in nodes])
        base = offs.min()
        n = self.graph.shape[0]
        extra = sp.coo_matrix((offs - base + 1e-6, (np.full(len(nodes), n), nodes)), shape=(n + 1, n + 1))
        g = sp.bmat([[self.graph, None], [None, sp.csr_matrix((1, 1))]]).tocsr()
        g = (g + extra.tocsr()).tocsr()
        dist = dijkstra(g, directed=True, indices=n)
        return dist[:n] + base

    def sample(self, field, P):
        """各点 P（mm）のいちばん近い格子の点の値"""
        _, near = self.tree.query(P, k=1)
        return field[near]


def path_times(paths, starts, speed):
    """道ごとの点の時刻（ms）。paths: [道]、starts: 道の始めの時刻"""
    out = []
    for path, t0 in zip(paths, starts):
        seg = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
        out.append(t0 + seg / speed)
    return out


def conduction_timing(cond, cav_side):
    """刺激伝導系の道すじの時刻（ms、房室束の初めが 0）。返り値 {部品: [(道, 半径, 時刻, 枝の番号)]}、枝の番号は src/ecg-heart.ts の BRANCH"""
    his_path, his_r = cond["his"][0]
    his_t = path_times([his_path], [0.0], V_BUNDLE)[0]
    t_end = his_t[-1]
    rbb_path, rbb_r = cond["rbb"][0]
    rbb_t = path_times([rbb_path], [t_end], V_BUNDLE)[0]
    # 左脚: 幹（初めの道）は房室束の終わりから、前枝・後枝・中隔枝・扇の線維は、それまでに時刻の決まった道のいちばん近い点から
    lbb = []
    for path, r in cond["lbb"]:
        if not lbb:
            t0 = t_end
        else:
            pts = np.vstack([p for p, _, _ in lbb])
            ts = np.concatenate([t for _, _, t in lbb])
            t0 = ts[int(np.argmin(np.linalg.norm(pts - path[0], axis=1)))]
        lbb.append((path, r, path_times([path], [t0], V_BUNDLE)[0]))
    timed = [(rbb_path, rbb_t, "R"), *[(p, t, "L") for p, _, t in lbb]]
    purk = []
    for path, r in cond["purkinje"]:
        pts = np.vstack([p for p, _, _ in timed])
        ts = np.concatenate([t for _, t, _ in timed])
        sides = np.concatenate([[s] * len(p) for p, _, s in timed])
        j = int(np.argmin(np.linalg.norm(pts - path[0], axis=1)))
        t = path_times([path], [ts[j]], V_PURKINJE)[0]
        side = sides[j]
        timed.append((path, t, side))
        purk.append((path, r, t, side))
    return {"his": (his_path, his_r, his_t), "rbb": (rbb_path, rbb_r, rbb_t), "lbb": lbb, "purkinje": purk}


# ---------------------------------------------------------------- 形

def cut_surface(grid, solid, keep, walls, plane, level=0.56, smooth=0.7):
    """solid（ボクセル）のうち plane=(点, 法線) の keep の側（-1 は法線の裏＝下、+1 は表）の面（mm）。切り口は面の上へそろえる"""
    p0, n = plane
    f = ndi.gaussian_filter(solid.astype(np.float32), smooth) - level
    s = ((grid.axes[0][:, None, None] - p0[0]) * n[0] + (grid.axes[1][None, :, None] - p0[1]) * n[1] + (grid.axes[2][None, None, :] - p0[2]) * n[2]).astype(np.float32)
    g = np.minimum(f, (s * keep) / H * 0.35)
    del s
    v, faces = surface_nets(np.pad(g, 2, constant_values=-1), 0.0)
    v = taubin(v, faces, iterations=10)
    mm = grid.lo + (v - 2 + 0.5) * H
    inside = ((mm - p0) @ n) * keep
    if walls is not None:
        snapped, _ = kidney.snap(mm, *walls, reach=HT.SNAP)
        far = inside > 1.0 * H
        mm[far] = snapped[far]
    sd = (mm - p0) @ n
    flat = sd * keep < 0.3 * H
    mm[flat] -= np.outer(sd[flat], n)
    return mm, faces


def clip_faces(P, F, plane, keep, margin=0.0):
    """三角形のうち、重心が plane の keep の側（margin mm まで越えてよい）にあるもの"""
    p0, n = plane
    sd = ((P[F].mean(1) - p0) @ n) * keep
    return _compact(P, F[sd >= -margin])


def _compact(P, F):
    used = np.unique(F)
    remap = -np.ones(len(P), dtype=np.int64)
    remap[used] = np.arange(len(used))
    return P[used], remap[F]


REGION = {"RA": 0, "LA": 1, "RV": 2, "LV": 3, "IVS": 4, "IAS": 5}


def main():
    c = load_cache()
    data = json.load(open(os.path.join(ROOT, "data-raw", "heart", "input.json")))
    grid = HT.Grid(c["lo"], c["hi"])
    assert tuple(grid.shape) == tuple(c["shape"])
    labels = c["labels"].copy()
    nvox = int(np.prod(grid.shape))
    cav = {k: np.unpackbits(v)[:nvox].reshape(grid.shape).astype(bool) for k, v in c["cav"].items()}
    geo, cond = c["geo"], c["cond"]
    base_lv, apex_lv, ax_lv, L_lv = geo["LV"]
    base_rv, apex_rv, ax_rv, L_rv = geo["RV"]
    # 乳頭筋（心室の筋として興奮する）
    for key in ("papRVant", "papRVpost", "papRVsep", "papLVant", "papLVpost"):
        m = grid.voxelize(*HT.load(data[key]))
        labels[m & (labels == 0)] = PAP
    myo = labels > 0
    # 左脚・右脚・プルキンエ線維を解剖の形に引き直す（scripts/ecg/conduction.py）
    SD = grid.dist(myo) - grid.dist(~myo)
    cond = CD.rebuild(grid, labels, cav, geo, data, cond, SD, PAP)

    # 四腔断面
    normal = unit(np.cross(base_lv - apex_lv, base_rv - apex_lv))
    if normal[1] < 0:
        normal = -normal  # 上（と前）へ向ける。残すのは下の半分、見るのは上前から
    p0 = apex_lv.copy()
    plane = (p0, normal)
    print("四腔断面の法線（上前へ）", normal.round(3))
    walls = HT.merge(*[HT.load(data[k]) for k in ("wallLV", "wallRV", "wallRA", "wallLA")])

    # 興奮の時刻
    print("心房の興奮の時刻")
    atria = Coarse(grid, labels, list(ATRIAL))
    san_path, _ = cond["san"][0]
    t_atria = atria.times(san_path, np.zeros(len(san_path)))
    t_atria[~np.isfinite(t_atria)] = np.nan
    print(f"  洞房結節から心房の最後まで {np.nanmax(t_atria):.0f} ms")
    print("心室の興奮の時刻")
    vent = Coarse(grid, labels, list(VENT))
    dLV = grid.dist(cav["cavLV"])
    dRV = grid.dist(cav["cavRV"])
    timing = conduction_timing(cond, None)
    # プルキンエ線維の左右（つながる脚から）
    purk = timing["purkinje"]
    # 左脚は中隔の左の面を初めから（中隔は左から右へ興奮する）。幹の初めの 4mm は中隔の上の縁なので除く
    lbb_pts = [(p[8:], t[8:]) if i == 0 else (p, t) for i, (p, _, t) in enumerate(timing["lbb"])]
    rbb_p, _, rbb_t = timing["rbb"]
    k = cond["rbb_free"]  # 右脚は中隔縁柱に入るまで心筋に触れない（絶縁されている）
    sources = {
        "L": [(p, t) for p, t in lbb_pts] + [(p, t) for p, _, t, side in purk if side == "L"],
        "R": [(rbb_p[k:], rbb_t[k:])] + [(p, t) for p, _, t, side in purk if side == "R"],
    }

    # 心内膜の下の層（左右）
    node = np.array([grid.index(p) for p in vent.pos])
    dl, dr = dLV[tuple(node.T)], dRV[tuple(node.T)]
    tl_all = (vent.pos - base_lv) @ ax_lv / L_lv
    tr_all = (vent.pos - base_rv) @ ax_rv / L_rv
    rich = np.isin(vent.labels_at, (HT.TRAB_LV, HT.TRAB_RV, HT.MODERATOR, PAP))
    endo_l = ((dl <= ENDO) & (tl_all > 0.2) | rich & (dl < dr)) & (vent.labels_at != HT.CONUS_L)
    endo_r = ((dr <= ENDO) & (tr_all > 0.2) | rich & (dr <= dl)) & (vent.labels_at != HT.CONUS_L)
    print(f"  心内膜の下の速い層: 左 {endo_l.sum()} 点, 右 {endo_r.sum()} 点")
    base_speed = vent.speed_of_labels()

    def layer(left, right):
        speed = base_speed.copy()
        speed[endo_l] = np.maximum(speed[endo_l], left)
        speed[endo_r] = np.maximum(speed[endo_r], right)
        vent.use(speed)

    def run(groups, extra=None, delay=0.0):
        pts = [p for g in groups for p, _ in sources[g]]
        ts = [t + delay for g in groups for _, t in sources[g]]
        if extra is not None:
            pts.append(extra[0])
            ts.append(extra[1])
        return vent.times(np.vstack(pts), np.concatenate(ts))

    # 副伝導路（B 型）: 三尖弁輪の右の側壁（いちばん右）の心室の側
    tric = np.vstack([geo["leaflet_sheets"][k] for k in ("tricA", "tricP", "tricS")])
    kent_ring = tric[np.argmin(tric[:, 0])]
    kent_v = vent.pos[np.argmin(np.linalg.norm(vent.pos - kent_ring, axis=1))]
    # 期外収縮: 左心室の側壁の心尖寄り（切り口の近く）。補充調律: 心室中隔の中ほど（切り口の近く）
    sv = (vent.pos - p0) @ normal
    tl = (vent.pos - base_lv) @ ax_lv / L_lv
    lab_v = vent.lab[tuple(vent.idx.T)]
    cand = (lab_v == HT.LV) & (sv < 0) & (sv > -6) & (tl > 0.55) & (tl < 0.75)
    ectopic = vent.pos[cand][np.argmax(vent.pos[cand][:, 0])]
    cand = (lab_v == HT.IVS) & (sv < 0) & (sv > -6) & (tl > 0.4) & (tl < 0.55)
    escape = vent.pos[cand][len(vent.pos[cand]) // 2]
    maps = {}
    layer(V_ENDO, V_ENDO)
    maps["normal"] = run(("L", "R"))
    maps["wpw"] = run(("L", "R"), extra=(kent_v[None], np.array([0.0])), delay=WPW_LEAD)
    layer(V_ENDO, V_MYO)
    maps["rbbb"] = run(("L",))
    layer(V_MYO, V_ENDO)
    maps["lbbb"] = run(("R",))
    layer(V_ENDO_ECTOPIC, V_ENDO_ECTOPIC)
    maps["ectopic"] = vent.times(ectopic[None], np.zeros(1))
    maps["escape"] = vent.times(escape[None], np.zeros(1))
    spans = {}
    for key, t in maps.items():
        t = t.copy()
        t[~np.isfinite(t)] = np.nan
        lo, hi = np.nanmin(t), np.nanmax(t)
        spans[key] = (lo, hi)
        print(f"  {key}: {hi - lo:.0f} ms（95% {np.nanpercentile(t, 95) - lo:.0f} ms・中央 {np.nanpercentile(t, 50) - lo:.0f} ms）")
        maps[key] = t

    # ---------------------------------------------------------------- 点ごとの値
    myo_idx = np.argwhere(myo)
    myo_lab = labels[tuple(myo_idx.T)]
    myo_tree = cKDTree(grid.lo + (myo_idx + 0.5) * H)
    R = REGION

    def region_of(P):
        _, j = myo_tree.query(P)
        lab, idx = myo_lab[j], myo_idx[j]
        reg = np.full(len(P), R["LV"], dtype=np.uint8)
        reg[np.isin(lab, (HT.RA, HT.PECTINATE, HT.CRISTA))] = R["RA"]
        reg[lab == HT.LA] = R["LA"]
        reg[np.isin(lab, (HT.IAS, HT.FOSSA))] = R["IAS"]
        reg[np.isin(lab, (HT.RV, HT.CONUS_L, HT.TRAB_RV, HT.MODERATOR))] = R["RV"]
        reg[lab == HT.IVS] = R["IVS"]
        pap = lab == PAP
        reg[pap] = np.where(dLV[tuple(idx[pap].T)] < dRV[tuple(idx[pap].T)], R["LV"], R["RV"])
        return reg

    def scaled(t, q=97):
        lo = np.nanmin(t)
        hi = np.nanpercentile(t, q)
        return np.clip(np.nan_to_num((t - lo) / (hi - lo), nan=1.0), 0, 1).astype(np.float32)

    a_norm = scaled(t_atria)
    v_norm = {k: scaled(t) for k, t in maps.items()}
    MAP_ORDER = ["normal", "rbbb", "lbbb", "wpw", "ectopic", "escape"]
    ventricular = lambda reg: np.isin(reg, (R["RV"], R["LV"], R["IVS"]))
    atrial_atria = cKDTree(atria.pos)
    c_ra = grid.coords(cav["cavRA"])[0].mean(0)
    c_la = grid.coords(cav["cavLA"])[0].mean(0)
    # 内腔のうち、切り口のすぐ下の真ん中（札を置く所）
    sd_depth = None

    def contraction(P, reg):
        """縮みきったときに動く量（mm）: 心室（dv）・心房（da）"""
        dv = np.zeros_like(P)
        da = np.zeros_like(P)
        for (base, apex, ax, L), sel, k in ((geo["LV"], np.isin(reg, (R["LV"], R["IVS"], R["LA"], R["IAS"])), 0.15), (geo["RV"], np.isin(reg, (R["RV"], R["RA"])), 0.12)):
            rel = P[sel] - base
            along = rel @ ax
            t = along / L
            radial = rel - np.outer(along, ax)
            v = ventricular(reg[sel])
            w = np.where(v, 1.0 - np.clip(t, 0, 1), np.exp(-np.maximum(0, -along) / 18.0))
            d = np.outer(w * 0.16 * L, ax)
            d[v] -= k * radial[v] * np.clip(0.5 + t[v], 0.5, 1.0)[:, None]
            dv[sel] = d
        for c, sel in ((c_ra, reg == R["RA"]), (c_la, reg == R["LA"]), ((c_ra + c_la) / 2, reg == R["IAS"])):
            da[sel] = -0.12 * (P[sel] - c)
        return dv.astype(np.float32), da.astype(np.float32)

    p_l = lambda P: (P - base_lv) @ ax_lv / L_lv
    depth_of = lambda P: -((P - p0) @ normal)

    def attributes(P, reg=None):
        reg = region_of(P) if reg is None else reg
        out = {"region": reg.astype(np.uint8), "sd": ((P - p0) @ normal).astype(np.float32)}
        at = np.zeros(len(P), np.float32)
        a_sel = ~ventricular(reg)
        _, j = atrial_atria.query(P[a_sel])
        at[a_sel] = a_norm[j]
        out["atria"] = at
        vm = np.zeros((len(P), len(MAP_ORDER)), np.float32)
        v_sel = ventricular(reg)
        _, j = vent.tree.query(P[v_sel])
        for i, key in enumerate(MAP_ORDER):
            vm[v_sel, i] = v_norm[key][j]
        out["vmaps"] = vm
        tl = p_l(P)
        flags = np.zeros(len(P), np.uint8)
        anterior = ((reg == R["IVS"]) & (tl > 0.45)) | ((reg == R["LV"]) & (tl > 0.72))
        flags[anterior] |= 1
        out["flags"] = flags
        out["dv"], out["da"] = contraction(P, reg)
        return out

    # ---------------------------------------------------------------- 形
    print("形")
    meshes = {}
    P, F = cut_surface(grid, myo, -1, walls, plane)
    print(f"  切った心筋（下の半分）: {len(P)} 点 {len(F)} 三角形")
    meshes["myo"] = (P, F, attributes(P))
    # 下壁: 心室の壁のうち、切り口からいちばん深い所の近く（横隔膜に面した壁）。心尖は前壁中隔の側
    reg = meshes["myo"][2]["region"]
    dep = depth_of(P)
    v_sel = ventricular(reg)
    deep = np.percentile(dep[v_sel], 99)
    inferior = v_sel & (dep > 0.55 * deep) & (p_l(P) < 0.8)
    meshes["myo"][2]["flags"][inferior] |= 2
    # 上の半分は外の輪郭だけ（内腔を埋める）。切り口の面は除く
    whole = ndi.binary_closing(myo | cav["cavLV"] | cav["cavRV"] | cav["cavRA"] | cav["cavLA"], structure=kidney.ball(2.0))
    Pg, Fg = cut_surface(grid, whole, 1, None, plane, smooth=1.5)
    sdg = (Pg - p0) @ normal
    Pg, Fg = _compact(Pg, Fg[~np.all(np.abs(sdg[Fg]) < 0.05, axis=1)])
    print(f"  上の半分（透かす輪郭）: {len(Pg)} 点 {len(Fg)} 三角形")
    meshes["ghost"] = (Pg, Fg, attributes(Pg))
    # 房室弁の尖と腱索（切り口より下の所。少し越えてもよい）
    for side, keys, reg_value in (("mitral", ("mitralA", "mitralP"), R["LV"]), ("tricuspid", ("tricA", "tricP", "tricS"), R["RV"])):
        leaf, chord = [], []
        for key in keys:
            Pv, Fv = HT.load(data[key])
            Fl, Fc = HT.split_chordae(Pv, Fv)
            leaf.append(_compact(Pv, Fl))
            chord.append(_compact(Pv, Fc))
        for name, parts in ((f"{side}-leaflets", leaf), (f"{side}-chordae", chord)):
            Pm, Fm = HT.join([(p_ / 1000.0, f_) for p_, f_ in parts])
            Pm, Fm = clip_faces(Pm * 1000.0, Fm, plane, -1, margin=1.5)
            if name.endswith("chordae"):
                # 腱索は帯の形なので、幅を 3 割にしてひもらしく（実物は直径 1mm ほどの細いひも）
                Pm = CX.thin_ribbons(Pm, Fm)
            meshes[name] = (Pm, Fm, attributes(Pm, np.full(len(Pm), reg_value, np.uint8)))
            print(f"  {name}: {len(Pm)} 点 {len(Fm)} 三角形")

    # 刺激伝導系（切らない。枝ごとに、房室束の初めからの時刻 ms）
    BR = {"san": 1, "avn": 2, "his": 3, "rbb": 4, "lbb": 5, "purkinje-r": 6, "purkinje-l": 7, "kent": 8}
    tubes = []

    def add_tube(path, radius, t, branch, sides=10):
        Pt, Ft = HT.tube(path, radius, sides=sides)
        Pt = Pt * 1000.0
        # 管の点の時刻・道の上の割合: いちばん近い道の点のもの
        _, j = cKDTree(path).query(Pt)
        tubes.append((Pt, Ft, np.asarray(t, np.float32)[j], np.full(len(Pt), branch, np.uint8), (j / max(1, len(path) - 1)).astype(np.float32)))

    san_p, san_r = cond["san"][0]
    add_tube(san_p, san_r * 1.3, np.zeros(len(san_p)), BR["san"], 14)
    avn_p, avn_r = cond["avn"][0]
    add_tube(avn_p, avn_r * 1.3, np.zeros(len(avn_p)), BR["avn"], 14)
    his_p, his_r, his_t = timing["his"]
    add_tube(his_p, his_r * 1.25, his_t, BR["his"], 12)
    rbb_p, rbb_r, rbb_t = timing["rbb"]
    add_tube(rbb_p, rbb_r * 1.25, rbb_t, BR["rbb"], 12)
    for path, r, t in timing["lbb"]:
        add_tube(path, r * 1.25, t, BR["lbb"], 12)
    # プルキンエ線維は、切り取った上の半分の壁にある所は描かない（宙に浮いて見え、切り口をふさぐので。興奮の時刻には使っている）
    n_purk = 0
    for path, r, t, side in timing["purkinje"]:
        below = ((path - p0) @ normal) < 1.5
        runs = np.split(np.arange(len(path)), np.nonzero(np.diff(below.astype(np.int8)))[0] + 1)
        for run in runs:
            if below[run[0]] and len(run) >= 4:
                add_tube(path[run], np.asarray(r)[run] * 1.4, np.asarray(t)[run], BR["purkinje-l" if side == "L" else "purkinje-r"], 6)
                n_purk += 1
    print(f"  プルキンエ線維: 描く道 {n_purk} 本（全部で {len(timing['purkinje'])} 本）")
    # 副伝導路（WPW 症候群だけで出す）: 心房の側から弁輪を越えて心室の側へ
    kent_ring, kent_v = kent_ring, kent_v
    out_dir = unit(kent_ring - (base_rv + base_lv) / 2)
    kent_path = np.array([kent_ring - ax_rv * 6 + out_dir * 2, kent_ring + out_dir * 3, kent_v + out_dir * 1.5])
    kent_path = np.array([kent_path[0] + (kent_path[1] - kent_path[0]) * s_ for s_ in np.linspace(0, 1, 6)] + [kent_path[1] + (kent_path[2] - kent_path[1]) * s_ for s_ in np.linspace(0, 1, 6)[1:]])
    add_tube(kent_path, np.full(len(kent_path), 1.0), np.linspace(-6, 0, len(kent_path)), BR["kent"], 10)
    Pc = np.vstack([t[0] for t in tubes])
    Fc, o = [], 0
    for t in tubes:
        Fc.append(t[1] + o)
        o += len(t[0])
    Fc = np.vstack(Fc)
    cond_attr = attributes(Pc)
    cond_attr["branch"] = np.concatenate([t[3] for t in tubes])
    cond_attr["ms"] = np.concatenate([t[2] for t in tubes])
    cond_attr["along"] = np.concatenate([t[4] for t in tubes])
    meshes["conduction"] = (Pc, Fc, cond_attr)
    print(f"  刺激伝導系: {len(Pc)} 点 {len(Fc)} 三角形")

    # ---------------------------------------------------------------- まわりの目印（scripts/ecg/context.py）
    surf_idx = np.argwhere(whole & ~ndi.binary_erosion(whole))
    heart_tree = cKDTree(grid.lo + (surf_idx[::3] + 0.5) * H)
    vparts, vspots, vinfo = CX.vessel_stumps(data, heart_tree, HT.load, plane)
    vjson = json.load(open(os.path.join(OUT, "vessels.json")))
    vparts += CX.veins(vjson, HT.load)
    Pv, Fv, kv = CX.join(vparts)
    V = CX.VESSEL
    reg_v = region_of(Pv)
    reg_v[np.isin(kv, (V["svc"], V["ivc"]))] = R["RA"]
    reg_v[kv == V["pv"]] = R["LA"]
    reg_v[np.isin(kv, (V["aorta"], V["aortic-cusp"]))] = R["LV"]
    reg_v[np.isin(kv, (V["pt"], V["pulmonary-cusp"]))] = R["RV"]

    def context_attr(P, reg, k1, k2=None):
        out = attributes(P, reg)
        # 心臓から離れた所は縮みにつられて動かない（血管の根もとは心臓の表面の動きを少しずつ受ける）
        d, _ = heart_tree.query(P)
        fall = np.exp(-np.maximum(0, d - 1.0) / 10.0).astype(np.float32)[:, None]
        out["dv"] = out["dv"] * fall
        out["da"] = out["da"] * fall
        out["k1"] = np.asarray(k1, np.uint8)
        out["k2"] = np.zeros(len(P), np.uint8) if k2 is None else np.asarray(k2, np.uint8)
        return out

    meshes["vessels"] = (Pv, Fv, context_attr(Pv, reg_v, kv))
    print(f"  大血管の根もと・静脈: {len(Pv)} 点 {len(Fv)} 三角形")
    aorta_pts = np.vstack([HT.load(data["aorta"])[0]] + [HT.load(v)[0] for v in data["vessels"] if "cusp of aortic valve" in v["name"].lower()])
    Pk, Fk, art, along, occl, cnames = CX.coronaries(vjson, aorta_pts, HT.load)
    meshes["coronary"] = (Pk, Fk, context_attr(Pk, region_of(Pk), art, np.clip(np.round(along), 0, 255)))
    rparts, rspots, rinfo = CX.skeleton(data, geo, cond["his"][0][0], HT.load)
    # 線維輪（管）と線維三角（房室束が貫くので半ば透かして描く）は別の部品に
    for name, sel in (("rings", lambda k: k != CX.RING["trigone"]), ("trigones", lambda k: k == CX.RING["trigone"])):
        Pr, Fr, kr = CX.join([p_ for p_ in rparts if sel(p_[2])])
        meshes[name] = (Pr, Fr, context_attr(Pr, region_of(Pr), kr))
        print(f"  {name}: {len(Pr)} 点 {len(Fr)} 三角形")
    # 心外膜の脂肪: 心臓の外の面のうち、冠状動脈・心臓の静脈の通る溝（房室間溝・室間溝）のまわりを黄色く
    vein_pts = Pv[np.isin(kv, (V["cs"], V["vein"]))]
    groove = cKDTree(np.vstack([Pk, vein_pts]))
    outside = grid.dist(~whole)
    for name in ("myo", "ghost"):
        Pm, _, attr = meshes[name]
        d, _ = groove.query(Pm)
        outer = grid.sample(outside, Pm) < 1.6 if name == "myo" else np.ones(len(Pm), bool)
        fat = np.clip((7.0 - d) / 4.5, 0, 1) * outer
        attr["k1"] = np.round(fat * 255).astype(np.uint8)
        attr["k2"] = np.zeros(len(Pm), np.uint8)
    for name in [k for k in meshes if k.endswith("leaflets") or k.endswith("chordae") or k == "conduction"]:
        attr = meshes[name][2]
        attr["k1"] = np.zeros(len(meshes[name][0]), np.uint8)
        attr["k2"] = np.zeros(len(meshes[name][0]), np.uint8)
    dRA_field = grid.dist(cav["cavRA"])
    cs_mouth = CX.cs_ostium(data, HT.load, lambda P: grid.sample(dRA_field, P))

    # ---------------------------------------------------------------- 札の場所（mm）
    def cavity_spot(key, depth=(2.0, 14.0)):
        X, _ = grid.coords(cav[key])
        d = depth_of(X)
        X = X[(d > depth[0]) & (d < depth[1])]
        m = X.mean(0)
        return m + normal * (depth_of(m[None])[0] + 1.0)  # 切り口の面の上へ
    tags = {
        "ra": cavity_spot("cavRA"), "la": cavity_spot("cavLA"), "rv": cavity_spot("cavRV"), "lv": cavity_spot("cavLV"),
        "san": san_p.mean(0), "avn": avn_p.mean(0), "his": his_p[len(his_p) // 2], "rbb": rbb_p[int(len(rbb_p) * 0.55)],
        # 左脚: 扇に広がった後枝の中ほど（幹は 6mm と短く、房室束の札と重なるので）
        "lbb": timing["lbb"][2][0][int(len(timing["lbb"][2][0]) * 0.45)],
        "purkinje": max((p for p, _, _, side in timing["purkinje"] if side == "L"), key=lambda p: p_l(p[-1:])[0])[-1],
        "kent": kent_path[len(kent_path) // 2], "ectopic": ectopic, "escape": escape,
        "svc": vspots["svc"], "ivc": vspots["ivc"], "aorta": vspots["aorta"], "pt": vspots["pt"], "pv": vspots["pv"], "cs": cs_mouth,
        "ring": rspots["ring"], "cfb": rspots["cfb"], "rca": cnames["rca"], "lad": cnames["lad"], "cx": cnames["cx"],
        "occl-anterior": occl["anterior"][2], "occl-inferior": occl["inferior"][2],
    }

    # ---------------------------------------------------------------- 書き出し
    blob = bytearray()
    header = {"plane": {"point": p0.tolist(), "normal": normal.tolist()}, "maps": MAP_ORDER, "region": REGION, "branch": BR,
              "spans": {k: float(v[1] - v[0]) for k, v in spans.items()}, "atria_ms": float(np.nanpercentile(t_atria, 97)),
              "his_ms": float(timing["his"][2][-1]),
              "norm": {k: [float(np.nanmin(t)), float(np.nanpercentile(t, 97))] for k, t in maps.items()}, "wpw_lead": WPW_LEAD,
              "flutter": {"center": base_rv.tolist(), "axis": ax_rv.tolist()}, "tags": {k: np.asarray(v).tolist() for k, v in tags.items()},
              "vessel": CX.VESSEL, "ring": CX.RING, "artery": CX.ARTERY,
              "occlusion": {k: {"artery": int(a), "mm": float(mm)} for k, (a, mm, _) in occl.items()}, "meshes": {}}

    def put(array):
        array = np.ascontiguousarray(array)
        while len(blob) % 4:
            blob.append(0)
        off = len(blob)
        blob.extend(array.tobytes())
        return {"offset": off, "dtype": str(array.dtype), "shape": list(array.shape)}

    for name, (Pm, Fm, attr) in meshes.items():
        entry = {"position": put(Pm.astype(np.float32)), "index": put(np.asarray(Fm, np.uint32))}
        for k, v in attr.items():
            entry[k] = put(v)
        header["meshes"][name] = entry
    open(os.path.join(OUT, "heart-raw.bin"), "wb").write(blob)
    json.dump(header, open(os.path.join(OUT, "heart-raw.json"), "w"), indent=1)
    print("書いた", os.path.join(OUT, "heart-raw.bin"), f"{len(blob) / 1e6:.1f} MB")
    if CHECK:
        check_images(grid, labels, plane, vent, atria, maps, t_atria)


def check_images(grid, labels, plane, vent, atria, maps, t_atria):
    """四腔断面の切り口のすぐ下（1mm）の、部屋の区分と興奮の時刻の絵"""
    from PIL import Image

    p0, n = plane
    up = unit(np.array([0, 1.0, 0]) - n * n[1])
    right = np.cross(-n, up)
    size, step = 360, 0.4
    u = (np.arange(size) - size / 2) * step
    U, V = np.meshgrid(u, -u)
    center = p0 + up * 45 - right * 5
    X = center + U[..., None] * right + V[..., None] * up - n * 1.0
    idx = np.clip(np.floor((X - grid.lo) / H).astype(int), 0, np.array(grid.shape) - 1)
    lab = labels[idx[..., 0], idx[..., 1], idx[..., 2]]
    img = np.full(lab.shape + (3,), 245, np.uint8)
    for v, c in HT.COLORS.items():
        img[lab == v] = c
    img[lab == PAP] = (200, 120, 40)
    Image.fromarray(img).resize((size * 2, size * 2), Image.NEAREST).save(os.path.join(OUT, "heart-check-regions.png"))
    flat = X.reshape(-1, 3)
    inside = (lab > 0).ravel()
    for key, t in list(maps.items()) + [("atria", t_atria)]:
        coarse = atria if key == "atria" else vent
        _, j = coarse.tree.query(flat[inside])
        tt = t[j]
        lo, hi = np.nanmin(tt), np.nanpercentile(t, 97)
        f = np.clip((tt - lo) / (hi - lo), 0, 1)
        im = np.full((size * size, 3), 245, np.uint8)
        # 早い＝黄、遅い＝紫（8段の帯）
        band = np.floor(f * 8) / 8
        im[inside] = np.stack([255 - band * 150, 220 - band * 200, 60 + band * 160], -1).astype(np.uint8)
        Image.fromarray(im.reshape(size, size, 3)).resize((size * 2, size * 2), Image.NEAREST).save(os.path.join(OUT, f"heart-check-{key}.png"))


if __name__ == "__main__":
    main()
