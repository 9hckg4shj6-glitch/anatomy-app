# 心臓の拍動の「動きの場」を計算する（docs/拍動する心臓.md）。
# 形はアプリの心臓（BodyParts3D。scripts/ecg/heart.py と同じ 0.5mm のボクセル）で、これを拡張末期の形とみなし、
# 3つの動きを 2mm の格子の上のずれ（mm）として求める。
#   V 心室の収縮（拡張末期 → 収縮末期）・A 心房の収縮・T 左心室のねじれ
# 考え方:
# - 左心室の心筋は体積が変わらない（ほぼ水なので縮まない）。長軸に縮み、内腔が細くなった分だけ壁が厚くなる:
#     r'^2 = (s ri)^2 + (r^2 - ri^2) / λ   （ri 内腔の半径・λ 長軸の縮み・s 内腔の半径の縮み）
#   s は、内腔の容積の比が心周期の計算（ModularCirc の 141 → 53 mL）と合うように決める。
# - 心尖はほとんど動かず、心底（弁の並ぶ面）が心尖の方へ下がる。心房の屋根と静脈の入口は動かないので、心房は引き伸ばされて血液をためる。
# - 右心室は自由壁が中隔へ寄る（ふいご）のと、三尖弁の輪が心尖へ下がるのとの足し合わせ。
# - 決めた所のあいだは、つながりを保つ調和関数（ラプラス方程式）で埋める。
# 使い方: python3 -E scripts/heartbeat/field.py  → data-raw/heartbeat/field.npz（数十秒）
import json
import os
import sys
import time

import numpy as np
import scipy.sparse as sp
from scipy import ndimage as ndi
from scipy.sparse.linalg import cg
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "scripts", "heart"))  # heart.py はこちら（scripts/ecg にも同じ名前がある）
OUT = os.path.join(ROOT, "data-raw", "heartbeat")
STEP = 2.0  # 場の格子（mm）
PADDING = 16.0  # 心臓のまわりの余白（mm。ここで動きが 0 になる）

# 動きの大きさ（健康な成人の実測の範囲から。docs/拍動する心臓.md「動きの大きさ」）
MAPSE = 13.0  # 僧帽弁の輪が下がる量（mm）
TAPSE = 20.0  # 三尖弁の輪の外側が下がる量（mm）
TWIST_APEX = 10.0  # 心尖のねじれ（度。心尖から見て反時計回り）
TWIST_BASE = -4.0  # 心底のねじれ（度。時計回り）
RV_THICKEN = 0.35  # 右心室の自由壁の厚くなり


def smooth01(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


class Shape:
    """心臓のボクセルと軸"""

    def __init__(self):
        import pickle
        import heart as HT
        self.HT = HT
        c = pickle.load(open(os.path.join(ROOT, "data-raw", "ecg", "heart-cache.pkl"), "rb"))
        self.cache = c
        self.lo, self.h = c["lo"], HT.H
        self.labels = c["labels"].copy()
        n = int(np.prod(c["shape"]))
        self.cav = {k[3:]: np.unpackbits(v)[:n].reshape(c["shape"]).astype(bool) for k, v in c["cav"].items()}
        self.geo = c["geo"]
        self.data = json.load(open(os.path.join(ROOT, "data-raw", "heart", "input.json")))

    def orifice(self, atrium, ventricle, n=96):
        """房室の口: 心房と心室の内腔が接する所のふち。返り値 (輪の n 点, 中心, 心室へ向かう向き)"""
        touch = ndi.binary_dilation(self.cav[atrium], iterations=2) & self.cav[ventricle]
        parts, _ = ndi.label(touch, np.ones((3, 3, 3)))
        Q = self.lo + (np.argwhere(parts == 1 + np.argmax(np.bincount(parts.ravel())[1:])) + 0.5) * self.h
        c = Q.mean(0)
        w = np.linalg.svd(Q - c, full_matrices=False)[2]
        axis = w[2] if w[2] @ self.geo[ventricle][2] > 0 else -w[2]
        u = w[0]
        v = np.cross(axis, u)
        rel = Q - c
        ang, r = np.arctan2(rel @ v, rel @ u), np.hypot(rel @ u, rel @ v)
        a = np.linspace(-np.pi, np.pi, 48, endpoint=False)
        R = np.array([np.quantile(r[np.abs((ang - x + np.pi) % (2 * np.pi) - np.pi) < 0.1], 0.97) for x in a])
        R = ndi.gaussian_filter1d(R, 1.2, mode="wrap")
        b = np.linspace(-np.pi, np.pi, n, endpoint=False)
        R = np.interp(b, np.r_[a, np.pi], np.r_[R, R[0]])
        return c + np.outer(R * np.cos(b), u) + np.outer(R * np.sin(b), v), c, axis

    def coarse(self):
        """2mm の格子（余白つき）。ラベルごと・内腔ごとに、ます目の中でいちばん多いもの"""
        k = int(round(STEP / self.h))
        pad = int(round(PADDING / STEP))
        shape = [d // k for d in self.labels.shape]

        def frac(mask):
            m = mask[: shape[0] * k, : shape[1] * k, : shape[2] * k].reshape(shape[0], k, shape[1], k, shape[2], k).mean((1, 3, 5))
            return np.pad(m, pad)
        lo = self.lo - pad * STEP + STEP / 2  # ます目の真ん中
        return frac, lo


def laplace(fixed, value):
    """fixed の所の値 value（…,3）を保って、ほかを調和関数で埋める"""
    shape = fixed.shape
    free = ~fixed
    number = -np.ones(shape, np.int64)
    number[free] = np.arange(free.sum())
    n = int(free.sum())
    rows, cols = [], []
    diag = np.zeros(n)
    rhs = np.zeros((n, 3))
    idx = np.argwhere(free)
    for axis in range(3):
        for sign in (-1, 1):
            q = idx.copy()
            q[:, axis] += sign
            ok = (q[:, axis] >= 0) & (q[:, axis] < shape[axis])
            i = np.nonzero(ok)[0]
            qt = tuple(q[ok].T)
            j = number[qt]
            diag[i] += 1
            inner = j >= 0
            rows.append(i[inner])
            cols.append(j[inner])
            np.add.at(rhs, i[~inner], value[qt][~inner])
    A = sp.csr_matrix((-np.ones(sum(map(len, rows))), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n)) + sp.diags(diag)
    M = sp.diags(1 / diag)
    out = value.copy()
    for k in range(3):
        x, info = cg(A, rhs[:, k], rtol=1e-5, maxiter=2000, M=M)
        assert info == 0
        out[..., k][free] = x
    return out


def jacobian(u):
    g = np.stack([np.stack(np.gradient(u[..., c], STEP), -1) for c in range(3)], -2)
    return np.linalg.det(g + np.eye(3))


def masked_blur(value, mask, sigma):
    w = ndi.gaussian_filter(mask.astype(float), sigma)
    return np.stack([ndi.gaussian_filter(value[..., k] * mask, sigma) / np.maximum(w, 1e-6) for k in range(3)], -1)


def main():
    t0 = time.time()
    S = Shape()
    HT = S.HT
    frac, lo = S.coarse()
    cyc = json.load(open(os.path.join(ROOT, "public", "motions", "cardiac-cycle.json")))["volume"]
    want_lv = min(cyc["lv"]) / max(cyc["lv"])
    # 右心室と左心室は1拍で同じ量を送り出す。右心室の比は、この心臓の左心室の1回拍出量から決める
    ml = {k: v.sum() * S.h ** 3 / 1000 for k, v in S.cav.items()}
    want_rv = 1 - ml["LV"] * (1 - want_lv) / ml["RV"]
    cav = {k: frac(v) for k, v in S.cav.items()}
    lab = lambda *ids: frac(np.isin(S.labels, ids))
    lv_myo = lab(HT.LV, HT.IVS, HT.TRAB_LV)
    rv_myo = lab(HT.RV, HT.CONUS_L, HT.TRAB_RV, HT.MODERATOR)
    at_myo = lab(HT.RA, HT.LA, HT.IAS, HT.FOSSA, HT.PECTINATE, HT.CRISTA)
    shape = lv_myo.shape
    X = lo + np.argwhere(np.ones(shape)).reshape(*shape, 3) * STEP
    LV = (lv_myo + cav["LV"]) > 0.5
    RVW = (rv_myo > 0.4) & ~LV
    RVC = (cav["RV"] > 0.5) & ~LV
    ATW = (at_myo > 0.4) & ~LV & ~RVW
    print("格子", shape, f"{time.time() - t0:.1f} 秒")

    # ---- 左心室の座標: 軸は僧帽弁の輪と大動脈弁のあいだから心尖へ（内腔の長軸）
    _, apex, _, _ = S.geo["LV"]
    ringL, base0, _ = S.orifice("LA", "LV")
    ringR, rb, _ = S.orifice("RA", "RV")
    cl = X[cav["LV"] > 0.5]
    axis = unit(apex - base0)
    for _ in range(4):  # 内腔の横断面の重心を通る直線に
        z = (cl - apex) @ -axis
        zs = np.arange(6, 60, 4.0)
        cs = np.array([cl[np.abs(z - a) < 3].mean(0) for a in zs])
        d = np.linalg.svd(cs - cs.mean(0))[2][0]
        d = d if d @ axis > 0 else -d
        axis, point = unit(d), cs.mean(0)
    base = point + axis * ((base0 - point) @ axis)
    # 心外膜の心尖まで
    zz = (X - base) @ axis
    L_endo = zz[cav["LV"] > 0.5].max()
    L = zz[LV].max()
    e1 = unit(np.cross(axis, [0, 1.0, 0]))
    e2 = np.cross(axis, e1)
    rad = (X - base) - zz[..., None] * axis
    r = np.linalg.norm(rad, axis=-1)
    th = np.arctan2(rad @ e2, rad @ e1)
    er = rad / np.maximum(r, 1e-6)[..., None]
    print(f"左心室 長軸 {L_endo:.0f}mm（内腔）・{L:.0f}mm（心外膜）")

    # 内腔の半径 ri(θ, z): 心内膜の点から（向き 24・高さ 3mm おき）、ならす
    NT, DZ = 24, 3.0
    zb = np.arange(-24, L + DZ, DZ)
    ri = np.full((len(zb), NT), np.nan)
    inside = cav["LV"] > 0.5
    zi, ti, rr = zz[inside], th[inside], r[inside]
    tb = ((ti + np.pi) / (2 * np.pi) * NT).astype(int) % NT
    for i, a in enumerate(zb):
        near = np.abs(zi - a) <= DZ
        for k in range(NT):
            sel = near & (np.abs((tb - k + NT // 2) % NT - NT // 2) <= 1)
            if sel.sum() >= 2:
                ri[i, k] = np.quantile(rr[sel], 0.95) + STEP / 2
    for i in range(len(zb)):  # 心尖より先は 0、すき間は同じ高さの平均
        row = ri[i]
        row[np.isnan(row)] = np.nanmean(row) if np.isfinite(row).any() else 0.0
    ri = ndi.gaussian_filter(ri, (1.0, 1.2), mode=("nearest", "wrap"))
    RI = ndi.map_coordinates(np.concatenate([ri, ri[:, :1]], 1), [(zz - zb[0]) / DZ, ((th + np.pi) / (2 * np.pi) * NT - 0.5) % NT], order=1, mode="nearest")
    RI = np.minimum(RI, 40)

    # 長軸の動き: 心尖 0 → 心底 1（心底より上は 1 のまま。心房・血管は後で調和関数で 0 へ）
    g = np.clip(1 - zz / L, 0, 1)
    lam = np.where(zz >= 0, 1 - MAPSE / L, 1.0)
    lam = ndi.gaussian_filter(lam, 1.5)
    # 内腔の半径の縮み: 弁の輪の所は弱く（繊維の輪）、中ほどから先は強い
    ring = smooth01((zz + 2) / 28)

    def lv_radial(k):
        s = 1 - k * (0.22 + 0.78 * ring)
        inner = r <= RI
        r2 = np.where(inner, r * s / 1.0, np.sqrt(np.maximum(0, (RI * s) ** 2 + (r ** 2 - RI ** 2) / lam)))
        return r2 - r

    def lv_field(k):
        return axis * (MAPSE * g)[..., None] + er * lv_radial(k)[..., None]

    lvc = cav["LV"] * (cav["LV"] > 0.5)
    a, b = 0.05, 0.75
    for _ in range(14):
        k = (a + b) / 2
        ratio = (jacobian(lv_field(k)) * lvc).sum() / lvc.sum()
        a, b = (k, b) if ratio > want_lv else (a, k)
    print(f"左心室: 内腔の半径の縮み k={k:.3f}・容積の比 {ratio:.3f}（めあて {want_lv:.3f}）")
    uLV = lv_field(k)

    # ---- 右心室の自由壁
    rax = S.geo["RV"][2]
    rvc_pts = X[RVC]
    # 三尖弁の輪からいちばん遠い内腔（右心室の心尖）まで
    Lr = ((rvc_pts - rb) @ rax).max()
    sept_mask = LV & (ndi.distance_transform_edt(~RVC) * STEP < 4.5)
    sept = X[sept_mask]
    st = cKDTree(sept)
    ct = cKDTree(rvc_pts)
    W = X[RVW]
    _, j = ct.query(W, k=6)
    inner = rvc_pts[j].mean(1)
    dist, js = st.query(inner, k=24)
    w = 1 / (dist + 4.0)
    near = (sept[js] * w[..., None]).sum(1) / w.sum(1)[:, None]
    sidx = np.argwhere(sept_mask)[js]
    carry = (uLV[sidx[..., 0], sidx[..., 1], sidx[..., 2]] * w[..., None]).sum(1) / w.sum(1)[:, None]
    zr = (W - rb) @ rax
    gr = np.clip(1 - zr / Lr, 0, 1)
    pv_c = np.asarray(S.cache["pv_center"], float)
    out_tract = 1 - 0.55 * smooth01(1 - np.linalg.norm(W - pv_c, axis=1) / 30)  # 流出路（動脈円錐）はあまり動かない
    long_dir = unit(0.65 * rax + 0.35 * axis)
    axial = lambda v: np.outer(v @ axis, axis)

    fixed_zero = np.zeros(shape, bool)
    for ax_ in range(3):
        fixed_zero |= np.isin(np.arange(shape[ax_]), (0, shape[ax_] - 1)).reshape([-1 if q == ax_ else 1 for q in range(3)])
    # 心房の屋根: 弁の輪から遠い心房の壁と、静脈の入口は動かない
    trees = {"L": base, "R": rb}
    d_plane = np.minimum(np.linalg.norm(X - trees["L"], axis=-1), np.linalg.norm(X - trees["R"], axis=-1))
    d_valve = ndi.distance_transform_edt(~(LV | RVW | RVC)) * STEP
    roof = ATW & (d_valve > 26)
    veins = np.zeros(shape, bool)
    vt = []
    for v in S.data["vessels"]:
        name = v["name"].lower()
        P = HT.load(v)[0]
        if "cusp" in name:
            continue
        if "pulmonary trunk" in name:
            P = P[P[:, 1] > np.quantile(P[:, 1], 0.75)]
        vt.append(P)
    aorta = HT.load(S.data["aorta"])[0]
    vt.append(aorta[aorta[:, 1] > np.quantile(aorta[:, 1], 0.8)])
    dv, _ = cKDTree(np.vstack(vt)).query(X.reshape(-1, 3))
    veins = (dv.reshape(shape) < 2.5) & ~LV & ~RVW & ~RVC
    fixed0 = fixed_zero | roof | veins

    rvw_sum = cav["RV"] * RVC

    def rv_solve(k):
        inward = -k * (inner - near)
        u = carry + inward * out_tract[:, None]
        # 長軸の動きは三尖弁の輪で最大（TAPSE）。中隔から受けた分のうち長軸の分は置きかえる
        u = u - axial(u) + axial(inward) * out_tract[:, None] + long_dir * (TAPSE * gr * out_tract)[:, None]
        u = u + RV_THICKEN * (W - inner)
        # 中隔とのつなぎ目・中隔の右の面の肉柱は、中隔と一緒に動く（自由壁の動きへ 16mm かけて移る）
        u = edge + (u - edge) * blend[:, None]
        val = np.zeros((*shape, 3))
        val[RVW] = u
        val = np.where(RVW[..., None], masked_blur(val, RVW, 1.6), 0)
        val[LV] = uLV[LV]
        full = laplace(LV | RVW | fixed0, val)
        return full, (jacobian(full) * rvw_sum).sum() / rvw_sum.sum()

    dl, jl = ndi.distance_transform_edt(~LV, return_indices=True)
    jl = jl[:, RVW]
    edge = uLV[jl[0], jl[1], jl[2]]
    blend = smooth01((dl[RVW] * STEP - 1) / 16)
    ks = (0.25, 0.6)
    fs = [rv_solve(k)[1] for k in ks]
    kr = ks[0] + (want_rv - fs[0]) * (ks[1] - ks[0]) / (fs[1] - fs[0])
    V, rr_ = rv_solve(float(np.clip(kr, 0.1, 0.8)))
    print(f"右心室: 自由壁の寄り k={kr:.3f}・容積の比 {rr_:.3f}（めあて {want_rv:.3f}）  {time.time() - t0:.1f} 秒")

    # ---- 心房の収縮: 心房の壁が部屋の中心へ寄る（静脈の入口・弁の輪の近くは動かない）
    A = np.zeros((*shape, 3))
    for key in ("RA", "LA"):
        c = X[cav[key] > 0.5].mean(0)
        dk = ndi.distance_transform_edt(cav[key] < 0.5) * STEP
        do = ndi.distance_transform_edt(cav["LA" if key == "RA" else "RA"] < 0.5) * STEP
        own = ATW & (dk <= do)
        free_ = smooth01(d_valve / 12) * smooth01(dv.reshape(shape) / 10)
        A[own] = (-(0.33 if key == "LA" else 0.30) * (X - c) * free_[..., None])[own]
    A = np.where(ATW[..., None], masked_blur(A, ATW, 1.3), 0)
    A = laplace(LV | RVW | RVC | ATW | fixed_zero | veins, A)

    # ---- 左心室のねじれ（収縮しきった形の上で回す）
    P1 = X + uLV
    zt = np.clip(1 - zz / L, 0, 1)  # 心尖 0・心底 1
    # 軸は心底から心尖へ。心尖から心底を見る向きに反時計回りを正に: 軸 -axis のまわりの右ねじ……心尖の側から見る人には +(-axis) が奥
    deg = TWIST_APEX + (TWIST_BASE - TWIST_APEX) * zt
    rel = P1 - base
    along = (rel @ axis)[..., None] * axis
    perp = rel - along
    ang = np.radians(deg)[..., None]
    # 見る人は心尖の側にいて、心底の方（-axis）を見る。その人の反時計回り = 見る人へ向かう向き（+axis）のまわりの右ねじ
    rot = perp * np.cos(ang) + np.cross(axis, perp) * np.sin(ang)
    T = np.zeros((*shape, 3))
    T[LV] = (rot - perp)[LV]
    T = laplace(LV | fixed0, T)

    # 細かいしわ（2mm の格子のつなぎ目の折れ返り）をならす。動かない外の端はそのまま
    def soften(u, sigma):
        return np.stack([ndi.gaussian_filter(u[..., q], sigma) for q in range(3)], -1)
    V, A, T = soften(V, 0.9), soften(A, 1.0), soften(T, 0.6)

    # ---- 確かめ
    JV = jacobian(V)
    heart = LV | RVW | RVC | ATW | (cav["LA"] > 0.5) | (cav["RA"] > 0.5)
    myo = ndi.binary_erosion(lv_myo > 0.9)
    report = {
        "lv_ratio": float((JV * lvc).sum() / lvc.sum()), "rv_ratio": float((JV * rvw_sum).sum() / rvw_sum.sum()),
        "myo_det": [float(q) for q in np.percentile(JV[myo], [5, 50, 95])],
        "min_det": {k: float(np.percentile(jacobian(u)[heart], 0.1)) for k, u in (("V", V), ("A", A), ("T", T), ("V+T", V + T), ("V+A", V + A), ("half", 0.5 * V + 0.5 * A))},
        "folded": {k: int((jacobian(u)[heart] <= 0).sum()) for k, u in (("V", V), ("A", A), ("V+T", V + T), ("V/4+A", 0.25 * V + A))},
        "la": {k: float((jacobian(u) * cav["LA"]).sum() / cav["LA"].sum()) for k, u in (("V", V), ("A", A))},
        "ra": {k: float((jacobian(u) * cav["RA"]).sum() / cav["RA"].sum()) for k, u in (("V", V), ("A", A))},
    }
    zones = {"lv_myo": lv_myo > 0.5, "lv_cav": cav["LV"] > 0.5, "rv_wall": RVW, "rv_cav": RVC, "atria": ATW | (cav["LA"] > 0.5) | (cav["RA"] > 0.5)}
    for name, u in (("V", V), ("A", A)):
        bad = jacobian(u) <= 0
        print(name, {k: int((bad & m).sum()) for k, m in zones.items()}, "折れた所の真ん中", {k: X[bad & m].mean(0).round().tolist() for k, m in zones.items() if (bad & m).any()})
    # 壁の厚さ（中ほどの高さ、自由壁と中隔）: 心外膜と心内膜の半径の差
    mid = (zz > 0.3 * L) & (zz < 0.6 * L)
    r1 = np.linalg.norm((X + V - base) - ((X + V - base) @ axis)[..., None] * axis, axis=-1)
    th_ = []
    for k_ in range(0, 24):
        sec = mid & (np.abs(((th + np.pi) / (2 * np.pi) * 24).astype(int) - k_) == 0)
        i_, o_ = sec & inside, sec & (lv_myo > 0.5)
        if i_.sum() < 8 or o_.sum() < 8:
            continue
        a0, a1 = np.quantile(r[i_], 0.95), np.quantile(r1[i_], 0.95)
        b0, b1 = np.quantile(r[o_], 0.95), np.quantile(r1[o_], 0.95)
        th_.append((b1 - a1) / (b0 - a0) - 1)
    report["thickening"] = float(np.median(th_))
    at = lambda u, p: ndi.map_coordinates(u, [[(p[q] - lo[q]) / STEP] for q in range(3)], order=1)[0]
    vec = lambda u, p: np.array([at(u[..., q], p) for q in range(3)])
    lat = ringR[np.argmax((ringR - rb) @ unit(rb - base0))]
    report["mapse"] = float(np.mean([vec(V, p) @ axis for p in ringL[::8]]))
    report["tapse"] = float(np.linalg.norm(vec(V, lat)))
    report["apex"] = float(np.linalg.norm(vec(V, apex)))
    report["max"] = {k: float(np.linalg.norm(u, axis=-1)[heart].max()) for k, u in (("V", V), ("A", A), ("T", T))}
    # 内腔の容積（mL）の表: V（0〜1 の5段）× A（0・0.5・1）。画面はこの表と心周期の容積の曲線から、時刻ごとの V・A を決める
    table = {}
    for k in ("LV", "RV", "LA", "RA"):
        w = cav[k] * (cav[k] > 0.5)
        table[k.lower()] = [[round(float((jacobian(V * a + A * b) * w).sum() / w.sum() * ml[k]), 2) for b in (0, 0.5, 1)] for a in (0, 0.25, 0.5, 0.75, 1)]
    report["volume"] = table
    print(json.dumps(report, ensure_ascii=False, indent=1))
    os.makedirs(OUT, exist_ok=True)
    np.savez_compressed(os.path.join(OUT, "field.npz"), lo=lo, step=STEP, V=V.astype(np.float32), A=A.astype(np.float32), T=T.astype(np.float32),
                        axis=axis, base=base, L=L, apex=apex, report=json.dumps(report))
    print(f"{time.time() - t0:.1f} 秒")


if __name__ == "__main__":
    main()
