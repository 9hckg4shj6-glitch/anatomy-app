# 拍動する心臓の形を作る（docs/拍動する心臓.md）。scripts/heartbeat/field.py の動きの場を、形の点ごとに持たせる。
# 使い方（順に）:
#   node scripts/heartbeat/vessels.mjs
#   python3 -E scripts/heartbeat/field.py
#   python3 -E scripts/heartbeat/build.py      → data-raw/heartbeat/raw.bin・raw.json
#   node scripts/heartbeat/glb.mjs             → public/models/heartbeat.<ハッシュ>.glb と src/motion-models/heartbeat-file.ts
# 形は BodyParts3D だけから（CC BY 4.0）。興奮の時刻・刺激伝導系・冠状動脈・脂肪は scripts/ecg/ と同じ手順。
import importlib.util
import json
import os
import pickle
import sys
import time

import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree, Delaunay

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import field as FD  # noqa: E402
import valves as VL  # noqa: E402
ROOT, OUT = FD.ROOT, FD.OUT


def load_ecg():
    """scripts/ecg/heart.py（scripts/heart/heart.py と同じ名前なので、場所を指定して読む）"""
    import heart  # noqa: F401  scripts/heart/heart.py を先に
    spec = importlib.util.spec_from_file_location("ecg_heart", os.path.join(ROOT, "scripts", "ecg", "heart.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


unit = VL.unit
T0 = time.time()
say = lambda *a: print(f"[{time.time() - T0:5.1f}s]", *a)


class Motion:
    """動きの場を点で読む"""

    def __init__(self):
        f = np.load(os.path.join(OUT, "field.npz"))
        self.lo, self.step, self.u = f["lo"], float(f["step"]), [f[k] for k in "VAT"]
        self.report = json.loads(str(f["report"]))
        self.axis, self.base, self.L = f["axis"], f["base"], float(f["L"])

    def __call__(self, P):
        q = ((P - self.lo) / self.step).T
        return [np.stack([ndi.map_coordinates(u[..., k], q, order=1, mode="nearest") for k in range(3)], -1).astype(np.float32) for u in self.u]


def solid_surface(E, grid, solid, walls, level=0.56, smooth=0.7):
    """solid（ボクセル）の面（mm）。walls があれば元の形の面へ寄せて、ボクセルの段を消す"""
    f = ndi.gaussian_filter(solid.astype(np.float32), smooth) - level
    v, faces = E.surface_nets(np.pad(f, 2, constant_values=-1), 0.0)
    P = grid.lo + (E.taubin(v, faces, iterations=10) - 2 + 0.5) * E.H
    if walls is not None:
        P, _ = E.kidney.snap(P, *walls, reach=E.HT.SNAP)
    return P, faces


def slice_exact(P, F, plane, keep):
    """面で切る。三角形の辺が面と交わる点をきっちり求めるので、縁がボクセルの段にならない。keep は残す側（-1 裏・+1 表）。
    返り値: 点・三角形・縁の線分（点の番号の組）"""
    p0, n = plane
    s = ((P - p0) @ n) * keep
    s = np.where(np.abs(s) < 0.02, 0.02, s)
    inside = s > 0
    count = inside[F].sum(1)
    tri = F[(count == 1) | (count == 2)]
    c = inside[tri].sum(1)
    # ひとつだけ反対側にある点を先頭に回す（向きは変えない）
    odd = np.where(c == 1, inside[tri].argmax(1), (~inside[tri]).argmax(1))
    a, b, d = (tri[np.arange(len(tri)), (odd + k) % 3] for k in range(3))
    key = np.sort(np.concatenate([np.stack([a, b], 1), np.stack([a, d], 1)]), 1)
    edges, at = np.unique(key, axis=0, return_inverse=True)
    at = at.ravel()
    t = s[edges[:, 0]] / (s[edges[:, 0]] - s[edges[:, 1]])
    new = P[edges[:, 0]] + (P[edges[:, 1]] - P[edges[:, 0]]) * t[:, None]
    ab, ad = len(P) + at[: len(tri)], len(P) + at[len(tri):]
    one = c == 1
    faces = np.vstack([F[count == 3], np.stack([a, ab, ad], 1)[one], np.stack([ab, b, d], 1)[~one], np.stack([ab, d, ad], 1)[~one]])
    Q = np.vstack([P, new])
    used = np.unique(faces)
    remap = -np.ones(len(Q), np.int64)
    remap[used] = np.arange(len(used))
    return Q[used], remap[faces], remap[np.stack([ab, ad], 1)]


def cap(P, rim, plane, step=1.15):
    """切り口をふさぐ平らな面。縁は rim の線分そのもの、中は step mm おきの点（動きの場をなめらかに持たせるため）"""
    p0, n = plane
    e1 = unit(np.cross(n, [0.3, 0.2, 0.9]))
    e2 = np.cross(n, e1)
    ids = np.unique(rim)
    uv = np.stack([(P[ids] - p0) @ e1, (P[ids] - p0) @ e2], 1)
    seg = np.searchsorted(ids, rim)
    A, B = uv[seg[:, 0]], uv[seg[:, 1]]

    def within(q):
        """q が縁の内側か（右へのばした半直線が縁と奇数回交わる）"""
        out = np.zeros(len(q), bool)
        for i in range(0, len(q), 2000):
            x, y = q[i: i + 2000, :1], q[i: i + 2000, 1:]
            hit = (A[:, 1] > y) != (B[:, 1] > y)
            with np.errstate(divide="ignore", invalid="ignore"):
                cross = A[:, 0] + (y - A[:, 1]) / (B[:, 1] - A[:, 1]) * (B[:, 0] - A[:, 0])
            out[i: i + 2000] = (hit & (x < cross)).sum(1) % 2 == 1
        return out
    lo, hi = uv.min(0), uv.max(0)
    ys = np.arange(lo[1], hi[1], step * 0.866)
    grid2 = np.vstack([np.stack([np.arange(lo[0] + (j % 2) * step / 2, hi[0], step), np.full(len(np.arange(lo[0] + (j % 2) * step / 2, hi[0], step)), y)], 1) for j, y in enumerate(ys)])
    grid2 = grid2[cKDTree(uv).query(grid2)[0] > step * 0.55]
    grid2 = grid2[within(grid2)]
    Q = np.vstack([uv, grid2])
    F = Delaunay(Q).simplices
    F = F[within(Q[F].mean(1))]
    x, y = Q[F[:, 1]] - Q[F[:, 0]], Q[F[:, 2]] - Q[F[:, 0]]
    area = x[:, 0] * y[:, 1] - x[:, 1] * y[:, 0]
    F = F[np.abs(area) > 1e-6]
    area = area[np.abs(area) > 1e-6]
    F = np.where((area > 0)[:, None], F, F[:, ::-1])
    return p0 + Q[:, :1] * e1 + Q[:, 1:] * e2, F


def centerline(P, start, direction, length, step=3.0, reach=16.0):
    """管の形の点 P の中心線を、start から direction の向きへ length mm たどる"""
    c, d = np.asarray(start, float), unit(np.asarray(direction, float))
    out = []
    done = 0.0
    while done < length:
        near = P[(np.abs((P - c) @ d) < step * 0.8) & (np.linalg.norm(P - c, axis=1) < reach)]
        if len(near) < 4:
            break
        # 断面の点のかたよりを避けて、角度ごとの平均の平均
        m = (near.min(0) + near.max(0)) / 2 * 0.5 + near.mean(0) * 0.5
        c = c + ((m - c) - ((m - c) @ d) * d) * 0.8
        if out:
            nd = unit(c - out[-1])
            d = unit(0.6 * d + 0.4 * nd) if nd @ d > 0 else d
        out.append(c.copy())
        c = c + d * step
        done += step
    out = np.array(out)
    for _ in range(3):
        out[1:-1] = (out[:-2] + 2 * out[1:-1] + out[2:]) / 4
    return out


def spline(points, n):
    """点を通るなめらかな線（Catmull-Rom）を同じ間で n 点に"""
    P = np.asarray(points, float)
    Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    fine = []
    for i in range(1, len(Q) - 2):
        for t in np.linspace(0, 1, 24, endpoint=False):
            a, b, c, d = Q[i - 1: i + 3]
            fine.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    fine = np.array(fine + [P[-1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
    return np.stack([np.interp(np.linspace(0, s[-1], n), s, fine[:, k]) for k in range(3)], -1)


def main():
    S = FD.Shape()
    HT = S.HT
    E = load_ecg()
    CX, CD = E.CX, E.CD
    data, geo, c = S.data, S.geo, S.cache
    grid = HT.Grid(c["lo"], c["hi"])
    labels = S.labels
    cav = {f"cav{k}": v for k, v in S.cav.items()}
    motion = Motion()
    for key in ("papRVant", "papRVpost", "papRVsep", "papLVant", "papLVpost"):
        m = grid.voxelize(*HT.load(data[key]))
        labels[m & (labels == 0)] = E.PAP
    myo = labels > 0
    base_lv, apex_lv, ax_lv, L_lv = geo["LV"]
    base_rv, apex_rv, ax_rv, L_rv = geo["RV"]
    say("ボクセル", myo.shape)

    # ---- 興奮の時刻（正常だけ）。scripts/ecg/heart.py と同じ手順。時間がかかるので覚えておく
    cache = os.path.join(OUT, "timing.pkl")
    if os.path.exists(cache):
        cond, timing, apos, at, vpos, vt = pickle.load(open(cache, "rb"))
    else:
        SD = grid.dist(myo) - grid.dist(~myo)
        cond = CD.rebuild(grid, labels, cav, geo, data, c["cond"], SD, E.PAP)
        atria = E.Coarse(grid, labels, list(E.ATRIAL))
        san = cond["san"][0][0]
        at = atria.times(san, np.zeros(len(san)))
        vent = E.Coarse(grid, labels, list(E.VENT))
        timing = E.conduction_timing(cond, None)
        k = cond["rbb_free"]
        rp, _, rt = timing["rbb"]
        src = [(p[8:], t[8:]) if i == 0 else (p, t) for i, (p, _, t) in enumerate(timing["lbb"])] + [(rp[k:], rt[k:])] + [(p, t) for p, _, t, _ in timing["purkinje"]]
        dLV, dRV = grid.dist(cav["cavLV"]), grid.dist(cav["cavRV"])
        node = np.array([grid.index(p) for p in vent.pos])
        dl, dr = dLV[tuple(node.T)], dRV[tuple(node.T)]
        tl, tr = (vent.pos - base_lv) @ ax_lv / L_lv, (vent.pos - base_rv) @ ax_rv / L_rv
        rich = np.isin(vent.labels_at, (HT.TRAB_LV, HT.TRAB_RV, HT.MODERATOR, E.PAP))
        endo = (((dl <= E.ENDO) & (tl > 0.2)) | ((dr <= E.ENDO) & (tr > 0.2)) | rich) & (vent.labels_at != HT.CONUS_L)
        speed = vent.speed_of_labels()
        speed[endo] = np.maximum(speed[endo], E.V_ENDO)
        vent.use(speed)
        vt = vent.times(np.vstack([p for p, _ in src]), np.concatenate([t for _, t in src]))
        apos, vpos = atria.pos, vent.pos
        pickle.dump((cond, timing, apos, at, vpos, vt), open(cache, "wb"))
    ok = np.isfinite(at)
    a_tree, a_val = cKDTree(apos[ok]), at[ok]
    ok = np.isfinite(vt)
    v_tree, v_val = cKDTree(vpos[ok]), vt[ok]
    a_ms, v_lo, v_hi = float(np.percentile(a_val, 97)), float(v_val.min()), float(np.percentile(v_val, 97))
    say(f"興奮の時刻: 心房 {a_ms:.0f} ms・心室 {v_hi - v_lo:.0f} ms")

    # ---- 切る面: 左心室の心尖・（大動脈弁と僧帽弁の中ほど）・三尖弁の中心
    rings = HT.rings(data, geo)
    ring_c = {k: v[0][:-1].mean(0) for k, v in rings.items()}
    ring_c["mitral"], ring_c["tricuspid"] = S.orifice("LA", "LV")[1], S.orifice("RA", "RV")[1]
    mid = (np.vstack([HT.load(v)[0] for v in data["vessels"] if "aortic valve" in v["name"].lower()]).mean(0) + base_lv) / 2
    normal = unit(np.cross(mid - apex_lv, base_rv - apex_lv))
    normal = normal if normal[1] > 0 else -normal
    p0 = apex_lv.copy()
    plane = (p0, normal)
    say("切る面の法線", normal.round(3), {k: round(float((p - p0) @ normal), 1) for k, p in ring_c.items()})

    # ---- 点ごとの値
    R = E.REGION
    idx = np.argwhere(myo)
    lab_i = labels[tuple(idx.T)]
    near_myo = cKDTree(grid.lo + (idx[::2] + 0.5) * HT.H)
    lab_i = lab_i[::2]
    dLV, dRV = grid.dist(cav["cavLV"])[tuple(idx[::2].T)], grid.dist(cav["cavRV"])[tuple(idx[::2].T)]
    reg_i = np.full(len(lab_i), R["LV"], np.uint8)
    reg_i[np.isin(lab_i, (HT.RA, HT.PECTINATE, HT.CRISTA))] = R["RA"]
    reg_i[lab_i == HT.LA] = R["LA"]
    reg_i[np.isin(lab_i, (HT.IAS, HT.FOSSA))] = R["IAS"]
    reg_i[np.isin(lab_i, (HT.RV, HT.CONUS_L, HT.TRAB_RV, HT.MODERATOR))] = R["RV"]
    reg_i[lab_i == HT.IVS] = R["IVS"]
    pap = lab_i == E.PAP
    reg_i[pap] = np.where(dLV[pap] < dRV[pap], R["LV"], R["RV"])
    region_of = lambda P: reg_i[near_myo.query(P)[1]]
    # 心房の筋か心室の筋か（0〜255。まわり 60 ボクセルの割合でならし、興奮の色の境をなめらかな線にする）
    atrial_i = np.isin(reg_i, (R["RA"], R["LA"], R["IAS"])).astype(np.float32)
    atrial_of = lambda P: np.round(atrial_i[near_myo.query(P, k=60)[1]].mean(1) * 255)
    meshes = {}

    def add(name, P, F, region=None, k1=None, k2=None, opened=None, time_=None):
        P = np.asarray(P, np.float64)
        reg = region_of(P) if region is None else np.full(len(P), region, np.uint8) if np.isscalar(region) else region
        V, A, T = motion(P)
        t = np.zeros(len(P), np.float32)
        atr = np.isin(reg, (R["RA"], R["LA"], R["IAS"]))
        if time_ is not None:
            t[:] = time_
        else:
            if atr.any():
                t[atr] = np.clip(a_val[a_tree.query(P[atr])[1]] / a_ms, 0, 1)
            if (~atr).any():
                t[~atr] = np.clip((v_val[v_tree.query(P[~atr])[1]] - v_lo) / (v_hi - v_lo), 0, 1)
        z = lambda v: np.zeros(len(P), np.uint8) if v is None else np.full(len(P), v, np.uint8) if np.isscalar(v) else np.asarray(v, np.uint8)
        meshes[name] = dict(position=P.astype(np.float32), index=np.asarray(F, np.uint32), region=reg.astype(np.uint8), sd=((P - p0) @ normal).astype(np.float32),
                            time=t, V=V, A=A, T=T, k1=z(k1), k2=z(k2), open=np.zeros((len(P), 3), np.float32) if opened is None else opened.astype(np.float32))
        say(f"{name}: {len(P)} 点 {len(F)} 三角形")

    walls = HT.merge(*[HT.load(data[k]) for k in ("wallLV", "wallRV", "wallRA", "wallLA")])
    # 面を取るのは時間がかかるので覚えておく（切るのはそのあと）
    store = os.path.join(OUT, "surface.pkl")
    if os.path.exists(store):
        kept = pickle.load(open(store, "rb"))
        P, F, Pg, Fg = (kept[k] for k in ("P", "F", "Pg", "Fg"))
        whole = np.unpackbits(kept["whole"])[: myo.size].reshape(myo.shape).astype(bool)
    else:
        P, F = solid_surface(E, grid, myo, walls)
        whole = ndi.binary_closing(myo | cav["cavLV"] | cav["cavRV"] | cav["cavRA"] | cav["cavLA"], structure=E.kidney.ball(2.0))
        Pg, Fg = solid_surface(E, grid, whole, None, smooth=1.5)
        pickle.dump(dict(P=P, F=F, Pg=Pg, Fg=Fg, whole=np.packbits(whole)), open(store, "wb"))
    P, F, rim = slice_exact(P, F, plane, -1)
    Pcap, Fcap = cap(P, rim, plane)
    Pg, Fg, _ = slice_exact(Pg, Fg, plane, 1)

    # ---- 冠状動脈・静脈・脂肪
    vjson = json.load(open(os.path.join(ROOT, "data-raw", "ecg", "vessels.json")))
    ao_pts = np.vstack([HT.load(data["aorta"])[0]] + [HT.load(v)[0] for v in data["vessels"] if "cusp of aortic valve" in v["name"].lower()])
    Pk, Fk, art, along, _, _ = CX.coronaries(vjson, ao_pts, HT.load)
    veins = CX.join(CX.veins(vjson, HT.load) + [(*HT.load(data["coronarySinus"]), CX.VESSEL["cs"])])
    groove = cKDTree(np.vstack([Pk, veins[0]]))
    outside = grid.dist(~whole)

    def fat(Q, everywhere):
        d, _ = groove.query(Q)
        outer = np.ones(len(Q), bool) if everywhere else grid.sample(outside, Q) < 1.6
        return np.round(np.clip((7.0 - d) / 4.5, 0, 1) * outer * 255)
    add("myo", P, F, k1=fat(P, False), k2=atrial_of(P))
    add("cut", Pcap, Fcap, k2=atrial_of(Pcap))
    add("ghost", Pg, Fg, k1=fat(Pg, True), k2=atrial_of(Pg))
    add("coronary", Pk, Fk, k1=art)
    add("cardiac-veins", veins[0], veins[1], k1=veins[2])

    # ---- 弁
    tips = {k: HT.load(data[k])[0] for k in ("papRVant", "papRVpost", "papRVsep", "papLVant", "papLVpost")}

    def heads(keys, ring_center, n=5):
        """乳頭筋の先（弁の輪にいちばん近い所）の点"""
        out = []
        for k in keys:
            Q = tips[k]
            d = np.linalg.norm(Q - ring_center, axis=1)
            top = Q[d <= np.quantile(d, 0.12)]
            rng = np.random.default_rng(7)
            out.append(top[rng.choice(len(top), n)])
        return np.vstack(out)
    info = {}
    for name, keys, side, paps, reg in (("mitral", ("mitralA", "mitralP"), "LV", ("papLVant", "papLVpost"), R["LV"]),
                                        ("tricuspid", ("tricA", "tricP", "tricS"), "RV", ("papRVant", "papRVpost", "papRVsep"), R["RV"])):
        loop, cc, nrm = S.orifice("LA" if side == "LV" else "RA", side)
        # 輪の向きをそろえる（nrm のまわりの右ねじ）
        if np.sum(np.cross(loop - cc, np.roll(loop, -1, 0) - cc) @ nrm) < 0:
            loop = loop[::-1]
        # 尖の境: 輪の点から見て、その向きにいちばん近い尖（元の形の尖の、輪に近い点）
        ptsl = [geo["leaflet_sheets"][k] for k in keys]
        ang_of = lambda Q, u=unit(loop[0] - cc): np.arctan2((Q - cc) @ np.cross(nrm, u), (Q - cc) @ u)
        la = ang_of(loop)
        score = []
        for Q in ptsl:
            h = (Q - cc) @ nrm
            Q = Q[h < np.quantile(h, 0.4)]
            d, _ = cKDTree(Q).query(loop)
            score.append(ndi.gaussian_filter1d(d, 4, mode="wrap"))
        lab = np.argmin(score, 0)
        # それぞれの尖はひと続きの弧に（とぎれは、いちばん長い弧だけ残して、となりに含める）
        for _ in range(3):
            runs = []
            i0 = next(i for i in range(96) if lab[i] != lab[i - 1])
            seq = [(i0 + j) % 96 for j in range(96)]
            start = 0
            for j in range(1, 97):
                if j == 96 or lab[seq[j]] != lab[seq[j - 1]]:
                    runs.append((lab[seq[start]], seq[start:j]))
                    start = j
            if len(runs) == len(keys):
                break
            short = min(range(len(runs)), key=lambda q: len(runs[q][1]))
            for i in runs[short][1]:
                lab[i] = runs[short - 1][0]
        shares = {k: int((lab == i).sum()) for i, k in enumerate(keys)}
        radius = np.linalg.norm(loop - cc, axis=1).mean()
        if name == "mitral":
            front = unit(loop[lab == 0].mean(0) - cc)
            shift = -front * 0.22 * radius  # 合わせ目は後尖の側へ
        else:
            shift = np.zeros(3)
        solid, closed, opened, cuts = VL.atrioventricular(loop, nrm, lab, shift, coapt=5.0 if name == "mitral" else 4.0)
        say(f"{name}: 輪の半径 {radius:.1f} mm・尖の割合 {shares}・交連 {len(cuts)}")
        add(f"{name}-leaflets", solid[0], solid[2], region=reg, opened=solid[1], k1=1 if name == "mitral" else 2)
        picks = [(i, 15) for i in range(2, 96, 6)] + [(i, 10) for i in range(5, 96, 12)]
        Pc, Oc, Fc = VL.chordae(heads(paps, cc), closed, opened, picks)
        add(f"{name}-chordae", Pc, Fc, region=reg, opened=Oc, k1=1 if name == "mitral" else 2)
        info[name] = dict(center=cc.tolist(), axis=nrm.tolist(), radius=float(radius))
    vess = {}
    for v in data["vessels"]:
        vess.setdefault(v["name"].lower(), []).append(HT.load(v))
    for name, word, tube_pts, reg in (("aortic", "aortic valve", HT.load(data["aorta"])[0], R["LV"]), ("pulmonary", "pulmonary valve", vess["pulmonary trunk"][0][0], R["RV"])):
        cusps = [HT.load(v)[0] for v in data["vessels"] if word in v["name"].lower()]
        allp = np.vstack(cusps)
        cc = allp.mean(0)
        axis = unit(tube_pts[np.linalg.norm(tube_pts - cc, axis=1) < 32].mean(0) - cc)
        u = unit(np.cross(axis, [0.3, 0.9, 0.1]))
        v = np.cross(axis, u)
        rel = allp - cc
        h = rel @ axis
        rr = np.linalg.norm(rel - np.outer(h, axis), axis=1)
        radius = float(np.quantile(rr, 0.9)) * 0.97
        ang = np.sort([np.mod(np.arctan2((q.mean(0) - cc) @ v, (q.mean(0) - cc) @ u), 2 * np.pi) for q in cusps])
        com = [(ang[k] + (ang[(k + 1) % 3] + (2 * np.pi if k == 2 else 0))) / 2 for k in range(3)]
        bottom = cc + axis * np.quantile(h, 0.08)
        parts = VL.semilunar(bottom, axis, radius, np.array(com), u, v)
        Ps, Os, Fs, o = [], [], [], 0
        for Pq, Oq, Fq in parts:
            Ps.append(Pq); Os.append(Oq); Fs.append(Fq + o); o += len(Pq)
        add(f"{name}-cusps", np.vstack(Ps), np.vstack(Fs), region=reg, opened=np.vstack(Os), k1=3 if name == "aortic" else 4)
        info[name] = dict(center=(bottom + axis * radius * 0.6).tolist(), axis=axis.tolist(), radius=radius)
        say(f"{name}: 半径 {radius:.1f} mm")

    # ---- 大血管（大動脈弓・枝・左右の肺動脈まで。心臓の側は口を開ける）
    big = {}
    for v in json.load(open(os.path.join(OUT, "vessels.json"))):
        big.setdefault(v["key"], []).append(HT.load(v))
    surf = np.argwhere(whole & ~ndi.binary_erosion(whole))
    heart_tree = cKDTree(grid.lo + (surf[::3] + 0.5) * HT.H)
    stumps, _, vinfo = CX.vessel_stumps(data, heart_tree, HT.load, plane)
    K = {"svc": 1, "ivc": 2, "pv": 4, "aorta": 5, "pt": 6}
    parts = [q for q in stumps if q[2] in (K["ivc"], K["pv"])]
    # 上大静脈は長く残す
    Psvc, Fsvc = vess["superior vena cava"][0]
    c_svc = Psvc[Psvc[:, 1] < np.quantile(Psvc[:, 1], 0.2)].mean(0)
    parts.append((*CX.clip_plane(Psvc, Fsvc, c_svc + np.array([0, 2.0, 0]), np.array([0, -1.0, 0])), K["svc"]))
    asc = HT.load(data["aorta"])
    c_ao, ax_ao = np.array(info["aortic"]["center"]), np.array(info["aortic"]["axis"])
    parts.append((*CX.clip_plane(*asc, c_ao - ax_ao * 7.0, -ax_ao), K["aorta"]))
    parts += [(*big[k][0], K["aorta"]) for k in ("arch", "bct", "lcca", "lsa")]
    # 枝は 28mm ほどで切る
    top = big["arch"][0][0][:, 1].max() + 24
    parts = [((*CX.clip_plane(P_, F_, np.array([0, top, 0]), np.array([0, 1.0, 0])), k_) if P_[:, 1].max() > top else (P_, F_, k_)) for P_, F_, k_ in parts]
    desc = min(big["desc"], key=lambda q: np.ptp(q[0][:, 1]))
    low = 1200.0
    parts.append((*CX.clip_plane(*desc, np.array([0, low, 0]), np.array([0, -1.0, 0])), K["aorta"]))
    c_pt, ax_pt = np.array(info["pulmonary"]["center"]), np.array(info["pulmonary"]["axis"])
    parts.append((*CX.clip_plane(*vess["pulmonary trunk"][0], c_pt - ax_pt * 7.0, -ax_pt), K["pt"]))
    for k, lim in (("rpa", -1), ("lpa", 1)):
        P_, F_ = big[k][0]
        x = 34.0 if lim < 0 else 74.0
        parts.append((*CX.clip_plane(P_, F_, np.array([lim * x, 0, 0]), np.array([lim, 0, 0])), K["pt"]))
    Pv, Fv, kv = CX.join([q for q in parts if len(q[1])])
    reg_v = np.where(np.isin(kv, (K["svc"], K["ivc"])), R["RA"], np.where(kv == K["pv"], R["LA"], np.where(kv == K["aorta"], R["LV"], R["RV"])))
    add("vessels", Pv, Fv, region=reg_v.astype(np.uint8), k1=kv)
    for name in ("mitral", "tricuspid"):
        lp = S.orifice("LA" if name == "mitral" else "RA", "LV" if name == "mitral" else "RV")[0]
        lp = np.vstack([lp, lp[:1]])
        P_, F_ = HT.tube(lp, np.full(len(lp), 1.2), sides=8, cap=False)
        add(f"{name}-ring", P_ * 1000.0, F_, region=R["LV"] if name == "mitral" else R["RV"])

    # ---- 刺激伝導系（枝ごとの時刻 ms・道の上の割合）
    BR = {"san": 1, "avn": 2, "his": 3, "rbb": 4, "lbb": 5, "purkinje-r": 6, "purkinje-l": 7, "internodal": 8, "bachmann": 9}
    tubes = []

    def tube(path, radius, t, branch, sides=10):
        path = np.asarray(path)
        Pt, Ft = HT.tube(path, radius, sides=sides)
        Pt = Pt * 1000.0
        _, j = cKDTree(path).query(Pt)
        tubes.append((Pt, Ft, np.asarray(t, np.float32)[j], np.full(len(Pt), branch, np.uint8), (j / max(1, len(path) - 1)).astype(np.float32)))
    san_p, san_r = cond["san"][0]
    avn_p, avn_r = cond["avn"][0]
    tube(san_p, san_r * 1.3, np.zeros(len(san_p)), BR["san"], 14)
    tube(avn_p, avn_r * 1.3, np.zeros(len(avn_p)), BR["avn"], 14)
    hp, hr, ht = timing["his"]
    tube(hp, hr * 1.3, ht, BR["his"], 12)
    rp, rr, rt = timing["rbb"]
    tube(rp, rr * 1.3, rt, BR["rbb"], 12)
    for path, r, t in timing["lbb"]:
        tube(path, r * 1.25, t, BR["lbb"], 12)
    for path, r, t, side in timing["purkinje"]:
        below = ((path - p0) @ normal) < 1.0
        for run in np.split(np.arange(len(path)), np.nonzero(np.diff(below.astype(np.int8)))[0] + 1):
            if below[run[0]] and len(run) >= 4:
                tube(path[run], np.asarray(r)[run] * 1.4, np.asarray(t)[run], BR["purkinje-l" if side == "L" else "purkinje-r"], 6)
    # 心房の中の伝わり方: 洞房結節から房室結節へ・左心房へ（心房の壁の上の最短の道。特別な線維の束ではなく、伝わる向きの目安）
    from scipy.sparse.csgraph import dijkstra
    import scipy.sparse as sp
    pairs = cKDTree(apos[::1]).query_pairs(1.9, output_type="ndarray")
    ln = np.linalg.norm(apos[pairs[:, 0]] - apos[pairs[:, 1]], axis=1)
    G = sp.coo_matrix((ln, (pairs[:, 0], pairs[:, 1])), shape=(len(apos),) * 2).tocsr()
    s0 = int(np.argmin(np.linalg.norm(apos - san_p.mean(0), axis=1)))
    dist, pred = dijkstra(G, directed=False, indices=s0, return_predecessors=True)
    c_la = grid.coords(cav["cavLA"])[0].mean(0)
    la_far = apos[(np.linalg.norm(apos - (c_la + np.array([22, 14, 8.0])), axis=1)).argsort()[:1]][0]
    for goal, key in ((avn_p.mean(0), "internodal"), (la_far, "bachmann")):
        j = int(np.argmin(np.where(np.isfinite(dist), np.linalg.norm(apos - goal, axis=1), 1e9)))
        path = [j]
        while path[-1] != s0 and pred[path[-1]] >= 0:
            path.append(pred[path[-1]])
        path = CD.smooth_path(apos[path[::-1]], 14)
        tube(path, np.full(len(path), 0.7), np.zeros(len(path)), BR[key], 8)
        info[key] = path[:: max(1, len(path) // 30)].tolist()
    Pc = np.vstack([t[0] for t in tubes])
    o, Fc = 0, []
    for t in tubes:
        Fc.append(t[1] + o)
        o += len(t[0])
    add("conduction", Pc, np.vstack(Fc))
    meshes["conduction"].update(branch=np.concatenate([t[3] for t in tubes]), ms=np.concatenate([t[2] for t in tubes]), along=np.concatenate([t[4] for t in tubes]))

    # ---- 血液: 部屋の中の置き場と、弁・血管の道（mm）
    rng = np.random.default_rng(20261231)
    slots = {}
    for k in ("RA", "RV", "LA", "LV"):
        D = grid.dist(myo)
        m = cav[f"cav{k}"] & (D > 2.6)
        Q, _ = grid.coords(m)
        sd = (Q - p0) @ normal
        Q = Q[(sd < 7) & (sd > -30)]
        slots[k.lower()] = Q[rng.choice(len(Q), 260, replace=False)]
    cen = {k: grid.coords(cav[f"cav{k}"])[0].mean(0) for k in ("RA", "RV", "LA", "LV")}
    vc = {k: np.array(info[k]["center"]) for k in ("mitral", "tricuspid", "aortic", "pulmonary")}
    va = {k: np.array(info[k]["axis"]) for k in vc}
    paths = {}
    svc = centerline(Psvc, Psvc[Psvc[:, 1] > np.quantile(Psvc[:, 1], 0.93)].mean(0), [0, -1, 0], 34)
    paths["svc"] = np.vstack([svc, spline([svc[-1], (svc[-1] + cen["RA"]) / 2, cen["RA"]], 6)[1:]])
    Pivc = [q for q in stumps if q[2] == K["ivc"]][0][0]
    civ = Pivc.mean(0)
    paths["ivc"] = spline([civ - np.array([0, 9.0, 0]), civ, (civ + cen["RA"]) / 2, cen["RA"]], 14)
    paths["tv"] = spline([cen["RA"] * 0.6 + vc["tricuspid"] * 0.4, vc["tricuspid"], vc["tricuspid"] + va["tricuspid"] * 24], 14)
    Ppt = vess["pulmonary trunk"][0][0]
    ptl = centerline(Ppt, vc["pulmonary"] + va["pulmonary"] * 5, va["pulmonary"], 26)
    paths["pt"] = spline([cen["RV"] + ax_rv * 6, cen["RV"] * 0.45 + vc["pulmonary"] * 0.55 - va["pulmonary"] * 4, vc["pulmonary"] - va["pulmonary"] * 8, vc["pulmonary"], *ptl[1::2]], 34)
    fork = ptl[-1]
    for k, sgn in (("rpa", -1), ("lpa", 1)):
        # 左右の肺動脈はほぼ真横へ走るので、左右の位置ごとの断面の真ん中をつなぐ
        Q = big[k][0][0]
        Q = Q[(Q[:, 0] * sgn < (34 if sgn < 0 else 74)) & ((Q[:, 0] - fork[0]) * sgn > 3)]
        edges = np.arange((Q[:, 0] * sgn).min(), (Q[:, 0] * sgn).max(), 6.0)
        rows = [Q[np.abs(Q[:, 0] * sgn - e - 3) < 4] for e in edges]
        ln_ = np.array([(q.min(0) + q.max(0)) / 2 for q in rows if len(q) > 5])
        for _ in range(3):
            ln_[1:-1] = (ln_[:-2] + 2 * ln_[1:-1] + ln_[2:]) / 4
        paths[k] = spline([fork, *ln_[1:]], 24)
    pv_c = []
    for name, lst in vess.items():
        if not name.endswith("pulmonary vein"):
            continue
        Q = min((q[0] for q in lst), key=lambda q: np.linalg.norm(q - cen["LA"], axis=1).min())
        d = np.linalg.norm(Q - cen["LA"], axis=1)
        nearp, farp = Q[d < np.quantile(d, 0.2)].mean(0), Q[(d > d.min() + 13) & (d < d.min() + 19)].mean(0)
        pv_c.append((name, farp, nearp))
    short = {"left superior": "lspv", "left inferior": "lipv", "right superior": "rspv", "right inferior": "ripv"}
    for name, farp, nearp in pv_c:
        paths[short[name.replace(" pulmonary vein", "")]] = spline([farp, nearp, (nearp + cen["LA"]) / 2, cen["LA"]], 14)
    paths["mv"] = spline([cen["LA"] * 0.6 + vc["mitral"] * 0.4, vc["mitral"], vc["mitral"] + va["mitral"] * 24], 14)
    asc_l = centerline(asc[0], vc["aortic"] + va["aortic"] * 6, va["aortic"], 40)
    arch_p = np.vstack([big["arch"][0][0], desc[0]])
    arch_l = centerline(arch_p, asc_l[-1], asc_l[-1] - asc_l[-2], 150, reach=17)
    say("上行大動脈の終わり", asc_l[-1].round(), "弓の終わり", arch_l[-1].round() if len(arch_l) else None, len(arch_l))
    paths["aorta"] = spline([cen["LV"] + motion.axis * 2, cen["LV"] * 0.4 + vc["aortic"] * 0.6 - va["aortic"] * 3, vc["aortic"] - va["aortic"] * 8, vc["aortic"], *asc_l[1::3]], 36)
    if len(arch_l) > 8:
        paths["desc"] = spline([asc_l[-1], *arch_l[1::3]], 44)
    for k in ("bct", "lcca", "lsa"):
        Q = big[k][0][0]
        lowp = Q[Q[:, 1] < Q[:, 1].min() + 5].mean(0)
        ln_ = centerline(Q, lowp, [0, 1, 0], top - lowp[1], reach=10)
        j = int(np.argmin(np.linalg.norm(arch_l - lowp, axis=1))) if len(arch_l) else 0
        paths[k] = spline([asc_l[-1], *(arch_l[1:j:3] if j > 3 else []), *ln_[::2]], 30)
    # 動く量も点ごとに（道の点は形と一緒に動く）
    flow = {k: dict(p=q.round(2).tolist(), V=motion(q)[0].round(2).tolist(), A=motion(q)[1].round(2).tolist()) for k, q in {**paths, **{f"slot:{k}": v for k, v in slots.items()}}.items()}

    # ---- 札の場所
    def spot(key):
        X, _ = grid.coords(cav[key])
        d = -((X - p0) @ normal)
        m = X[(d > 2) & (d < 14)].mean(0)
        return m - normal * ((m - p0) @ normal) + normal
    half = lambda p: p[int(len(p) * 0.55)]
    tags = {"ra": spot("cavRA"), "la": spot("cavLA"), "rv": spot("cavRV"), "lv": spot("cavLV"), **vc,
            "san": san_p.mean(0), "avn": avn_p.mean(0), "his": hp[len(hp) // 2], "rbb": half(rp), "lbb": timing["lbb"][2][0][int(len(timing["lbb"][2][0]) * 0.45)],
            "purkinje": max((p for p, _, _, s in timing["purkinje"] if s == "L" and (p[-1] - p0) @ normal < 1), key=lambda p: (p[-1] - base_lv) @ ax_lv)[-1],
            "svc": svc[2], "ivc": civ, "pt": ptl[len(ptl) // 2], "aorta": asc_l[len(asc_l) // 2], "pv": np.mean([f for n, f, _ in pv_c if n.startswith("left")], 0),
            "apex": apex_lv, "bachmann": np.array(info["bachmann"])[len(info["bachmann"]) // 2]}
    blob = bytearray()
    header = {"plane": {"point": p0.tolist(), "normal": normal.tolist()}, "region": R, "branch": BR, "atriaMs": a_ms, "ventMs": [v_lo, v_hi], "hisMs": float(ht[-1]),
              "tags": {k: np.asarray(v).tolist() for k, v in tags.items()}, "valves": {k: info[k] for k in vc}, "volume": motion.report["volume"], "flow": flow, "report": motion.report,
              "axis": motion.axis.tolist(), "meshes": {}}

    def put(a):
        a = np.ascontiguousarray(a)
        while len(blob) % 4:
            blob.append(0)
        off = len(blob)
        blob.extend(a.tobytes())
        return {"offset": off, "dtype": str(a.dtype), "shape": list(a.shape)}
    for name, m in meshes.items():
        header["meshes"][name] = {k: put(v) for k, v in m.items()}
    open(os.path.join(OUT, "raw.bin"), "wb").write(blob)
    json.dump(header, open(os.path.join(OUT, "raw.json"), "w"))
    say("書いた", f"{len(blob) / 1e6:.1f} MB", {k: len(v) for k, v in paths.items()})


if __name__ == "__main__":
    main()
