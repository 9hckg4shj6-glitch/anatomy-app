# 模型とピンの欠け 段階3 その5: 鼡径部・関節・腎傍脂肪体・第3大臼歯・爪の形を作る（docs/模型とピンの欠け.md）。
# 元の形は scripts/more-shapes/export.mjs が data-raw/more-shapes/input.json に書く（m）。
# 使い方: python3 scripts/more-shapes/more_shapes.py [--check] [範囲 ...]（範囲は teeth nail shoulder elbow knee inguinal renal。
#   省くと全部。範囲ごとの形を data-raw/more-shapes/<範囲>.npz に覚え、最後に全部の範囲の形をまとめて書き出す）
# 出力（2つ。素材のライセンスを分ける）:
# - data-raw/more-shapes/made.json: BodyParts3D の形だけから作った部品（第3大臼歯・爪・烏口肩峰靱帯・肘頭皮下包・関節軟骨・大腿四頭筋腱）。
#   scripts/made/index.mjs が BodyParts3D の部品として読む（CC BY 4.0 のまま BodyParts3D の GLB に入る）。
# - data-raw/more-shapes/parts.json と parts.bin: Z-Anatomy の形を使って作った部品（鼡径部・腎傍脂肪体）。
#   scripts/more-shapes/index.mjs が Z-Anatomy の部品として読む（CC BY-SA 4.0 として Z-Anatomy の GLB に入る）。
import json
import os
import sys
import time

import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "perineum"))
import perineum as pr  # noqa: E402  ボクセル・距離・面の道具を共通に使う
from perineum import (close, dilate, edt, ellipsoid, erode, field, join, keep_big, largest, mesh_field, open_, signed, tube,  # noqa: E402,F401
                      unit)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "more-shapes")
CHECK = "--check" in sys.argv
SIDES = {-1: "right", 1: "left"}  # 本人の右が -x


def log(*a):
    print(*a, flush=True)


def set_h(h):
    """ボクセルの大きさ（mm）を変える（perineum・kidney の道具はモジュールの H を使う）"""
    pr.H = h
    pr.kidney.H = h


def _solid(self, meshes):
    """perineum の Grid.solid と同じ。ただし枠にかかる三角形だけを使う（枠の外の三角形は光線の交わりにも面の点にも効かないので結果は同じ。
    粗い形の大きな三角形を細かく分ける手間を省く）"""
    lo = self.lo - 1.0
    hi = self.lo + np.array(self.shape) * pr.H + 1.0
    cropped = []
    for mesh in meshes:
        P, F = pr.load(mesh)
        T = P[F]
        keep = ((T.max(1) >= lo) & (T.min(1) <= hi)).all(1)
        if keep.any():
            cropped.append({"positions": (P / 1000.0).ravel().tolist(), "indices": F[keep].ravel().tolist()})
    return _orig_solid(self, cropped)


_orig_solid = pr.Grid.solid
pr.Grid.solid = _solid


def meshes_of(data, region, group, name=None):
    out = []
    for m in data[region][group]:
        if name is None or name(m["name"]):
            out.append(m)
    return out


def pts(m):
    return np.array(m["positions"], float).reshape(-1, 3) * 1000.0


def loadm(m):
    P, F = pr.load(m)
    return P, F


def merged(ms):
    Ps, Fs, n = [], [], 0
    for m in ms:
        P, F = loadm(m)
        Ps.append(P)
        Fs.append(F + n)
        n += len(P)
    return (np.concatenate(Ps), np.concatenate(Fs)) if Ps else (np.zeros((0, 3)), np.zeros((0, 3), np.int64))


def pin(data, name, i=None):
    at = np.array(data["pins"][name], float) * 1000.0
    return at.mean(0) if i is None else at[i]


def side_of(name):
    n = name.lower()
    return -1 if ("right" in n) else 1 if ("left" in n) else 0


def grid_for(meshes, pad, h):
    """部品の範囲を pad（mm）広げたボクセルの枠"""
    P = np.concatenate([pts(m) for m in meshes])
    set_h(h)
    return pr.Grid(P.min(0) - pad, P.max(0) + pad)


def voxel_set(g, groups):
    """{名前: [部品]} → {名前: ボクセル}"""
    return {k: g.solid(v) if v else np.zeros(g.shape, bool) for k, v in groups.items()}


def save_region(region, made=None, za=None, info=None):
    """範囲の形を覚える。made・za は {部品名: (点 mm, 三角形)}"""
    blob = {}
    for kind, parts in (("made", made or {}), ("za", za or {})):
        for name, (V, F) in parts.items():
            blob[f"{kind}|{name}|V"] = np.asarray(V, np.float32)
            blob[f"{kind}|{name}|F"] = np.asarray(F, np.int64)
    np.savez_compressed(os.path.join(DIR, f"{region}.npz"), **blob)
    for kind, parts in (("made", made or {}), ("za", za or {})):
        for name, (V, F) in parts.items():
            log(f"  [{kind}] {name}: {len(V)} 点 {len(F)} 三角形")


def param_surface(f, grid_lo, step, to_world, iterations=6):
    """引数の空間（s, u, r。mm）のボクセル f > 0 の面を作り、to_world で写す。返り値 (点 mm, 三角形)"""
    if not (f > 0).any():
        return np.zeros((0, 3)), np.zeros((0, 3), np.int64)
    sub = np.pad(f, 1, constant_values=-1.0)
    v, faces = pr.surface_nets(sub, 0.0)
    v = pr.taubin(v, faces, iterations=iterations)
    q = np.asarray(grid_lo) + (v - 1 + 0.5) * np.asarray(step)
    return to_world(q), faces


# ================================================================ 第3大臼歯

M3_SCALE = 0.92  # 第3大臼歯は第2大臼歯より少し小さい（倍率）
M3_GAP = 0.3  # 第2大臼歯とのすき間（mm）


def teeth(data):
    """第3大臼歯: 第2大臼歯の形を M3_SCALE 倍にして、第1大臼歯から第2大臼歯への向き（歯列にそって奥へ）に、第2大臼歯に触れない所まで送る。
    高さは、かむ面（下の歯はいちばん上・上の歯はいちばん下）の第1→第2大臼歯の上がり方を続ける（スピーの彎曲）"""
    T = data["teeth"]
    made = {}
    bones = {"upper": merged(T["maxilla"]), "lower": merged(T["mandible"])}
    for side, sname in SIDES.items():
        for jaw in ("upper", "lower"):
            key = f"{sname} {jaw}"
            P1, _ = merged(meshes_of(data, "teeth", "molar1", lambda n: n.lower().startswith(key)))
            P2, F2 = merged(meshes_of(data, "teeth", "molar2", lambda n: n.lower().startswith(key)))
            occl = (lambda P: P[:, 1].max()) if jaw == "lower" else (lambda P: P[:, 1].min())
            c1, c2 = P1.mean(0), P2.mean(0)
            hor = c2 - c1
            hor[1] = 0
            run = np.linalg.norm(hor)
            hor /= run
            rise = (occl(P2) - occl(P1)) / run  # かむ面の上がり（1mm 奥へ進むごとの mm）
            d = unit(hor + np.array([0, rise, 0]))
            Q = (P2 - c2) * M3_SCALE + c2
            tree = cKDTree(P2)
            t = 4.0
            while tree.query(Q + d * t)[0].min() < M3_GAP:
                t += 0.1
            V = Q + d * t
            # 骨の中に入る割合（歯冠が骨に埋もれすぎていないか）
            BP, BF = bones[jaw]
            set_h(0.4)
            g = pr.Grid(V.min(0) - 3, V.max(0) + 3)
            bone = g.solid([{"positions": (BP / 1000).ravel().tolist(), "indices": BF.ravel().tolist()}])
            inside = bone[tuple(g.index(V).T)].mean()
            inside2 = bone[tuple(g.index(P2).T)].mean() if False else None
            log(f"  第3大臼歯（{sname} {jaw}）: 向き {d.round(2)}・送り {t:.1f}mm・中心 {V.mean(0).round(1)}・骨の中の点 {inside:.0%}")
            name = f"{sname.capitalize()} {jaw} third secondary molar tooth"
            made[name] = (V, F2)
    save_region("teeth", made=made)


# ================================================================ 爪

FINGERS = ["thumb", "index finger", "middle finger", "ring finger", "little finger"]
DETAIL = "index finger"  # 爪の各部（爪甲・爪床・爪母・爪半月・爪上皮・爪郭）を作る代表の指（右手）
PLATE_T = 0.6  # 爪甲の厚さ（mm）
BED_T = 1.5  # 爪床の厚さ（mm。爪甲の下から骨の側へ）
MATRIX_T = 1.7  # 爪母の厚さ（mm）
LIFT = 1.9  # 骨の背側の面から爪甲の下の面まで（mm）


def finger_frame(data, side, f):
    """末節骨の軸 a（先へ）・背側 n・横 b と、軸にそった長さの範囲。背側は解剖学的正位の向き（手の甲は後ろ、母指の爪は外側）を
    末節骨の先の平たい向き（主軸のいちばん短い向き）で補う（30° より離れたら姿勢の向きを使う）"""
    sname = SIDES[side]
    D, DF = merged(meshes_of(data, "nail", "distal", lambda n: n.lower() == f"distal phalanx of {sname} {f}"))
    prev = meshes_of(data, "nail", "middle", lambda n: n.lower() == f"middle phalanx of {sname} {f}") or \
        meshes_of(data, "nail", "proximal", lambda n: n.lower() == f"proximal phalanx of {sname} {f}")
    M, _ = merged(prev)
    c = D.mean(0)
    a = np.linalg.svd(D - c)[2][0]
    if a @ (c - M.mean(0)) < 0:
        a = -a
    ref = np.array([side * 1.0, 0, -0.3]) if f == "thumb" else np.array([0, 0, -1.0])
    ref = unit(ref - a * (ref @ a))
    S = (D - c) @ a
    tuft = D[S > S.min() + 0.55 * (S.max() - S.min())]
    mn = np.linalg.svd(tuft - tuft.mean(0))[2][2]
    mn = unit(mn - a * (mn @ a))
    if mn @ ref < 0:
        mn = -mn
    n = mn if mn @ ref > np.cos(np.radians(30)) else ref
    b = np.cross(a, n)
    return D, DF, c, a, n, b


def nail_parts(data, side, f, detail):
    """1本の指の爪。引数の空間（s: 末節骨の底からの軸の向きの長さ、u: 爪甲の下の面にそった横の長さ、r: 爪甲の下の面からの厚さの向き。mm）で
    各部を決め、指の座標へ写す。返り値 {部品の種類: (点, 三角形)}"""
    D, DF, c, a, n, b = finger_frame(data, side, f)
    S, Hh, Wd = (D - c) @ a, (D - c) @ n, (D - c) @ b
    s0, s1 = S.min(), S.max()
    L = s1 - s0
    tuft = S > s0 + 0.6 * L
    W = 1.25 * (Wd[tuft].max() - Wd[tuft].min()) + 2.0  # 爪の幅（骨の先の幅より広い）
    R = 0.7 * W  # 横の彎曲の半径
    w0 = W / 2
    # 骨の背側の高さ（正中 ±2mm）を、爪の見える所（0.35〜0.9）で直線に当てる
    mid = np.abs(Wd - np.median(Wd)) < 2.0
    ss = np.linspace(s0 + 0.35 * L, s0 + 0.9 * L, 8)
    hb = [Hh[mid & (np.abs(S - s) < 1.0)].max() for s in ss]
    k, h0 = np.polyfit(ss, hb, 1)
    xm = np.median(Wd[tuft])  # 爪の中心の横の位置
    sr = s0 + 0.12 * L  # 爪根の始まり
    sf = s0 + 0.42 * L  # 後爪郭の縁（爪甲の見え始め）
    ll = 0.13 * L  # 爪半月の長さ
    sh = s1 + 0.8  # 爪床の先（爪下皮）
    se = s1 + 2.6  # 自由縁

    def z(s):
        """爪甲の下の面の正中の高さ（先へ少し下がる）"""
        return k * s + h0 + LIFT - 0.004 * (s - (sf + se) / 2) ** 2

    def to_world(q):
        s, u, r = q[:, 0], q[:, 1], q[:, 2]
        th = u / R
        rad = R + r
        cen = c[None] + a[None] * s[:, None] + b[None] * xm + n[None] * (z(s) - R)[:, None]
        return cen + rad[:, None] * (np.cos(th)[:, None] * n[None] + np.sin(th)[:, None] * b[None])

    step = np.array([0.1, 0.1, 0.05])
    lo = np.array([sr - 2.0, -w0 - 2.5, -2.2])
    hi = np.array([se + 0.6, w0 + 2.5, 2.2])
    shape = tuple(np.ceil((hi - lo) / step).astype(int))
    s = (lo[0] + (np.arange(shape[0]) + 0.5) * step[0])[:, None, None]
    u = (lo[1] + (np.arange(shape[1]) + 0.5) * step[1])[None, :, None]
    r = (lo[2] + (np.arange(shape[2]) + 0.5) * step[2])[None, None, :]
    au = np.abs(u)
    # 爪甲の半分の幅: 根もとの角は丸く、先は自由縁で丸く切る
    w = w0 * np.sqrt(np.clip(1 - (np.clip(sr + 2.5 - s, 0, None) / 2.5) ** 2, 0, 1))
    send = se - 1.2 * (au / w0) ** 2
    plate = (s >= sr) & (s <= send) & (au <= w) & (r >= 0) & (r <= PLATE_T)
    out = {"plate": plate}
    if detail:
        # 骨（引数の空間の点を指の座標へ写して、骨の中かを見る）
        set_h(0.25)
        g = pr.Grid(D.min(0) - 1, D.max(0) + 1)
        bone = dilate(g.solid([{"positions": (D / 1000).ravel().tolist(), "indices": DF.ravel().tolist()}]), 0.3)
        Q = np.stack(np.broadcast_arrays(s, u, r), -1).reshape(-1, 3)
        Wp = to_world(Q)
        idx = g.index(Wp)
        inb = ((Wp >= g.lo) & (Wp <= g.lo + np.array(g.shape) * pr.H)).all(1)
        in_bone = np.zeros(len(Q), bool)
        in_bone[inb] = bone[tuple(idx[inb].T)]
        in_bone = in_bone.reshape(shape)
        under = (r >= -BED_T) & (r <= -0.08)
        out["bed"] = (s >= sf + ll) & (s <= sh) & (au <= w) & under & ~in_bone
        out["matrix"] = (s >= sr - 0.5) & (s <= sf + ll) & (au <= w + 0.3) & (r >= -MATRIX_T) & (r <= -0.08) & ~in_bone
        lw = 0.8 * w0
        lun_end = sf + ll * np.sqrt(np.clip(1 - (au / lw) ** 2, 0, 1))
        out["lunula"] = (s >= sf - 0.3) & (s <= lun_end) & (au <= lw) & (r >= PLATE_T - 0.04) & (r <= PLATE_T + 0.08)
        ep_end = sf + 1.0 - 0.5 * (au / w0) ** 2
        out["eponychium"] = (s >= sf - 0.2) & (s <= ep_end) & (au <= 0.96 * w) & (r >= PLATE_T) & (r <= PLATE_T + 0.14)
        # 爪郭: 根もと（後爪郭。爪根の上をおおい、縁は sf）と両わき（側爪郭。爪甲の縁にかぶさり、先へ低くなる）の U 字のひだ
        # 後爪郭の上の面: 根もとの側はなだらかに下がり（指の背の皮膚へ続く）、縁（sf）で丸く落ちる
        rise = np.clip((s - (sr - 2.5)) / 3.0, 0, 1)
        top_p = PLATE_T + 0.05 + 1.1 * np.sqrt(np.clip((sf - s) / 0.6, 0, 1)) * (3 * rise ** 2 - 2 * rise ** 3)
        side_w = w0 + 1.6 - 0.8 * (1 - rise)
        prox = (s >= sr - 2.5) & (s <= sf) & (au <= side_w) & (r <= top_p) & ((r >= PLATE_T + 0.05) | ((au > w + 0.05) & (r >= -1.0)))
        hl = 1.0 - 0.75 * np.clip((s - sf) / (sh - sf), 0, 1)  # 側爪郭の高さ
        x = (au - (w - 0.6)) / 2.2
        top_l = PLATE_T + 0.05 + hl * np.sqrt(np.clip(1 - (2 * x - 1) ** 2, 0, 1))
        lat = (s >= sf - 0.5) & (s <= sh) & (x >= 0) & (x <= 1) & (r >= -0.9) & (r <= top_l) & ~((au <= w) & (r <= PLATE_T + 0.05))
        out["fold"] = prox | lat
    res = {}
    for kind, m in out.items():
        fld = ndi.gaussian_filter(np.where(m, 1.0, -1.0), 0.8 if kind in ("plate", "fold", "bed", "matrix") else 0.6)
        V, F = param_surface(fld, lo, step, to_world)
        res[kind] = keep_big(V, F, 20)
    log(f"  爪（{SIDES[side]} {f}）: 末節骨 {L:.1f}mm・爪の幅 {W:.1f}mm・背側 {n.round(2)}" + ("・各部" if detail else ""))
    return res


NAIL_NAMES = {"plate": "nail plate", "bed": "nail bed", "matrix": "nail matrix", "lunula": "lunula", "eponychium": "eponychium",
              "fold": "nail fold"}


def nails(data):
    """爪: 右手の5本の指の爪甲と、示指の爪の各部"""
    made = {}
    for f in FINGERS:
        res = nail_parts(data, -1, f, f == DETAIL)
        for kind, VF in res.items():
            made[f"{NAIL_NAMES[kind]} of right {f}"] = VF
    save_region("nail", made=made)


# ================================================================ 共通: ピンの区域・凸包の板

PINS_JSON = os.path.join(ROOT, "content", "pins.json")


def region_points(P, name, side):
    """ピンの区域（球と切る面。content/pins.json は右の骨の上）の中の点。左は x を裏返す"""
    rg = json.load(open(PINS_JSON))[name]["region"]
    c = np.array(rg["c"]) * 1000.0
    flip = np.array([side * -1.0, 1, 1])  # side=-1（右）はそのまま
    c = c * flip
    m = np.linalg.norm(P - c, axis=1) < rg["r"] * 1000.0
    for cu in rg.get("cut", []):
        m &= (P @ (np.array(cu[:3]) * flip) + cu[3] * 1000.0) >= 0
    return P[m]


def pin_at(data, name, side):
    return pin(data, name) * np.array([side * -1.0, 1, 1])


def hull_mask(g, P):
    """点 P（mm）の凸包の中のボクセル"""
    from scipy.spatial import Delaunay

    tri = Delaunay(P)
    lo = g.index(P.min(0) - 1)
    hi = g.index(P.max(0) + 1) + 1
    m = np.zeros(g.shape, bool)
    ax = [g.axis(k)[lo[k]:hi[k]] for k in range(3)]
    X, Y, Z = np.meshgrid(*ax, indexing="ij")
    inside = tri.find_simplex(np.stack([X.ravel(), Y.ravel(), Z.ravel()], 1)) >= 0
    m[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]] = inside.reshape(X.shape)
    return m


def plane_slab(g, P, half):
    """点 P に当てはめた平面から half（mm）以内のボクセルと、その法線"""
    c = P.mean(0)
    nrm = np.linalg.svd(P - c)[2][2]
    X, Y, Z = g.coords()
    dist = (X - c[0]) * nrm[0] + (Y - c[1]) * nrm[1] + (Z - c[2]) * nrm[2]
    return np.abs(dist) <= half, nrm


def border_line(K, axis_from, axis_to, toward, n=12, lo=0.3, hi=1.0, band=1.2):
    """形 K の点を axis_from→axis_to の軸の向きに n に切り、それぞれで toward の向きにいちばん出た縁の点（縁から band 以内の点の真ん中）"""
    ax = unit(axis_to - axis_from)
    t = (K - axis_from) @ ax
    L = np.linalg.norm(axis_to - axis_from)
    tw = unit(toward - ax * (toward @ ax))
    out = []
    for q in np.linspace(lo, hi, n):
        sl = K[np.abs(t - q * L) < L / n]
        if not len(sl):
            continue
        dv = sl @ tw
        e = sl[dv >= dv.max() - band]
        out.append(np.median(e, 0))
    return np.array(out)


# ================================================================ 烏口肩峰靱帯

CA_T = 1.1  # 烏口肩峰靱帯の厚さの半分（mm）


def shoulder(data):
    """烏口肩峰靱帯: 烏口突起（水平部）の外側縁にそった点の列から、肩峰の先（前の端）の内側の縁へ張る三角形の板。
    点の列と肩峰の先の点の凸包を、それらに当てはめた平面から CA_T の厚さに切り、骨・肩峰下包・棘上筋・上腕骨と重ねない"""
    made = {}
    for side, sname in SIDES.items():
        pick = lambda n: sname in n.lower()  # noqa: E731
        S, SF = merged(meshes_of(data, "shoulder", "scapula", pick))
        A = region_points(S, "acromion", side)
        K = region_points(S, "coracoid-process", side)
        tip = A[A[:, 2].argmax()]  # 肩峰の前の端
        kb = K[(K[:, 0] * side).argmin()]  # 烏口突起の根もと（内側の端）
        kt = K[(K[:, 0] * side).argmax()]  # 烏口突起の先（外側の端）
        base = border_line(K, kb, kt, tip - K.mean(0), n=10, lo=0.3, hi=0.97)
        # 肩峰の先の、烏口突起を向いた縁（先から 9mm 以内）
        near = A[np.linalg.norm(A - tip, axis=1) < 9.0]
        apex = border_line(near, tip + (near.mean(0) - tip) * 2, tip, K.mean(0) - tip, n=5, lo=0.0, hi=1.0, band=1.0)
        ctrl = np.concatenate([base, apex])
        set_h(0.4)
        g = pr.Grid(ctrl.min(0) - 6, ctrl.max(0) + 6)
        slab, nrm = plane_slab(g, ctrl, CA_T)
        m = dilate(hull_mask(g, ctrl), 1.5) & slab
        # 棘上筋の腱はアーチのすぐ下を通り、この模型では板と少し重なる。引くと穴になるので引かない（筋の中に隠れるだけ）
        others = [ms for k in ("scapula", "humerus", "bursa") for ms in meshes_of(data, "shoulder", k, pick)]
        m &= ~dilate(g.solid(others), 0.25)
        m = largest(m)
        log(f"  烏口肩峰靱帯（{sname}）: 肩峰の先 {tip.round(1)}・烏口突起 {kb.round(1)}→{kt.round(1)}・面の法線 {nrm.round(2)}・{m.sum() * pr.H ** 3:.0f} mm³")
        made[f"{sname} coracoacromial ligament"] = keep_big(*mesh_field(field(m, 0.7), g))
    save_region("shoulder", made=made)


# ================================================================ 肘頭皮下包

OB_R = (12.0, 10.0)  # 肘頭皮下包の半径（尺骨の軸の向き・横、mm）
OB_T = 3.0  # 肘頭皮下包の真ん中の厚さ（mm）


def elbow(data):
    """肘頭皮下包: 肘頭の後ろの面と、そこに付く上腕三頭筋の腱の後ろの面の上に載る、平たいレンズ形の袋。
    真ん中は肘頭のいちばん後ろの点から尺骨の軸にそって 3mm 遠位。BodyParts3D の皮膚は肘で骨から 20mm 以上離れているので、皮膚には合わせない"""
    made = {}
    for side, sname in SIDES.items():
        pick = lambda n: sname in n.lower()  # noqa: E731
        U, UF = merged(meshes_of(data, "elbow", "ulna", pick))
        O = region_points(U, "olecranon", side)
        p0 = O[O[:, 2].argmin()]
        ax = np.linalg.svd(U - U.mean(0))[2][0]
        if ax[1] > 0:
            ax = -ax  # 遠位へ
        back = unit(np.array([0, 0, -1.0]) - ax * (-ax[2]))  # 後ろ（尺骨の軸に垂直）
        lat = np.cross(ax, back)
        c = p0 + ax * 3.0
        set_h(0.3)
        g = pr.Grid(c - 20, c + 20)
        base = g.solid([m for k in ("ulna", "triceps", "anconeus", "humerus") for m in meshes_of(data, "elbow", k, pick)])
        d = edt(~base)
        X, Y, Z = g.coords()
        q = np.stack([X - c[0], Y - c[1], Z - c[2]], -1)
        rho = np.sqrt(((q @ ax) / OB_R[0]) ** 2 + ((q @ lat) / OB_R[1]) ** 2)
        tmax = OB_T * np.sqrt(np.clip(1 - rho ** 2, 0, 1))
        m = (rho < 1) & (q @ back > -6.0) & (d >= 0.2) & (d <= 0.2 + tmax)
        m = largest(m)
        log(f"  肘頭皮下包（{sname}）: 真ん中 {c.round(1)}・尺骨の軸 {ax.round(2)}・{m.sum() * pr.H ** 3:.0f} mm³")
        made[f"{sname} subcutaneous olecranon bursa"] = keep_big(*mesh_field(field(m, 0.8), g))
    save_region("elbow", made=made)


# ================================================================ 関節軟骨（膝）・大腿四頭筋腱

AC_IN = 1.5  # 関節軟骨を骨の面から内へ入れる厚さ（mm。この模型は大腿骨と脛骨・膝蓋骨のすき間が 0.4〜0.5mm しかない）
AC_OUT = 2.0  # 骨の面から外への厚さの上限（mm）。相手の骨までのすき間の AC_SHARE まで
AC_SHARE = 0.45
AC_MIN = 0.25  # 外への厚さの下限（mm。骨の面とちらつかないように）
NOTCH = 9.0  # 大腿骨の顆間窩の幅の半分（mm）
QT_W = (15.0, 12.0)  # 大腿四頭筋腱の幅の半分（膝蓋骨底・上の端、mm）
QT_T = (4.0, 3.0)  # 厚さの半分（mm）
QT_LEN = 55.0  # 膝蓋骨底から上の長さ（mm）
QT_COVER = 1.0  # 膝蓋骨の前をおおう腱の線維の厚さ（mm）


def normals_of(mask, sigma=1.5):
    """ボクセルの形の外向きの法線（ぼかした符号つき距離の勾配の逆）"""
    f = ndi.gaussian_filter(signed(mask), sigma)
    gx, gy, gz = np.gradient(-f)
    n = np.stack([gx, gy, gz], -1)
    return n / (np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9)


def knee(data):
    """関節軟骨（膝関節）と大腿四頭筋腱（左右）。
    - 関節軟骨: 大腿骨（顆の下と後ろの面・膝蓋面）・脛骨（上関節面。顆間の帯は除く）・膝蓋骨（後ろの関節面。尖のまわりは除く）の面の、
      内へ AC_IN・外へ相手の骨までのすき間の AC_SHARE（AC_MIN〜AC_OUT）の層。顆間窩（左右の向きに骨にはさまれた面・法線の向きに骨のある面）は除く。
    - 大腿四頭筋腱: 大腿直筋の前後の真ん中の線にそって、膝蓋骨底から QT_LEN 上までの平たい帯（幅は下で広い）と、膝蓋骨の前の面をおおう薄い層（上 2/3）"""
    made = {}
    for side, sname in SIDES.items():
        pick = lambda n: sname in n.lower()  # noqa: E731
        Fm, Tm, Pm = (meshes_of(data, "knee", k, pick) for k in ("femur", "tibia", "patella"))
        PP = np.concatenate([pts(m) for m in Pm])
        set_h(0.4)
        allp = np.concatenate([pts(m) for m in Fm + Tm + Pm])
        lo = np.array([allp[:, 0].min() - 4, PP[:, 1].min() - 30, allp[:, 2].min() - 4])
        hi = np.array([allp[:, 0].max() + 4, PP[:, 1].max() + 70, allp[:, 2].max() + 18])
        g = pr.Grid(lo, hi)
        F, T, P = g.solid(Fm), g.solid(Tm), g.solid(Pm)
        men = g.solid(meshes_of(data, "knee", "meniscus", pick))
        X, Y, Z = g.coords()
        yf = Y[F].min()  # 大腿骨の下の端
        yt = Y[T].max()  # 脛骨の上の端
        em = pin_at(data, "intercondylar-eminence", side)
        art = {}
        for key, B, others in (("femur", F, T | P), ("tibia", T, F), ("patella", P, F)):
            surf = B & ~erode(B, 1.5)
            n = normals_of(B)
            nx, ny, nz = n[..., 0], n[..., 1], n[..., 2]
            if key == "femur":
                pat_top = Y[P].max() + 6
                down = (ny < -0.3) & (Y < yf + 25)
                back = (nz < -0.3) & (Y < yf + 40)
                front = (nz > 0.3) & (Y < pat_top) & (Z > np.percentile(Z[F & (Y < yf + 30)], 60))
                a = surf & (down | back | front) & (np.abs(nx) < 0.8)
                # 顆間窩: 脛骨の顆間隆起の左右 NOTCH 以内で、顆の前後の真ん中より後ろ（前の膝蓋面は残す）。顆の内側の壁（左右を向く面）も除く
                zmid = Z[F & (Y < yf + 30)].mean()
                notch = (np.abs(X - em[0]) < NOTCH) & (Z < zmid) & (Y < yf + 35)
                walls = (np.abs(X - em[0]) < NOTCH + 4) & (np.abs(nx) > 0.5) & (Z < zmid)
                a &= ~notch & ~walls
            elif key == "tibia":
                a = surf & (ny > 0.5) & (Y > yt - 12) & (np.abs(X - em[0]) > 7.0)
            else:
                yp0, yp1 = Y[P].min(), Y[P].max()
                a = surf & (nz < -0.4) & (Y > yp0 + 0.25 * (yp1 - yp0))
            a = close(a, 1.2)
            lab, nl = ndi.label(a)
            if nl:
                size = np.bincount(lab.ravel())
                a = (size[lab] >= 200 / pr.H ** 3) & a  # 200 mm³ より小さなかけらは除く
            gap = edt(~others)
            out = np.clip(AC_SHARE * gap, AC_MIN, AC_OUT)
            dout, din = edt(~B), edt(B)
            near = edt(~a) <= 2.0
            # 骨の中の層は、相手の骨の形が重なる所（この模型では膝蓋骨が大腿骨に少しめり込む）でも残す（引くと穴があく）
            m = near & (((~B) & (dout <= out) & ~others) | (B & (din <= AC_IN))) & ~men
            # 相手の骨がほとんど接する所で層があく小さな穴は、閉じてふさぐ（層の厚さの外へは出さない）
            m = close(m, 2.5) & (((~B) & (dout <= AC_OUT) & ~others) | (B & (din <= AC_IN))) & ~men
            # 脛骨は顆間の帯で内側と外側の2つに分かれるので、大きな2つを残す。膝蓋骨は1つ
            art[key] = largest(m) if key == "patella" else m
            log(f"  関節軟骨（{sname} {key}）: {m.sum() * pr.H ** 3:.0f} mm³")
        cart = art["femur"] | art["tibia"] | art["patella"]
        # 大腿四頭筋腱
        RF = g.solid(meshes_of(data, "knee", "rf", pick))
        base = pin_at(data, "base-of-patella", side)
        ys = np.arange(base[1] - 1, base[1] + QT_LEN, 2.0)
        cl = []
        for y in ys:
            q = np.argwhere(RF[:, int((y - g.lo[1]) / pr.H), :]) if g.lo[1] <= y < g.lo[1] + g.shape[1] * pr.H else np.zeros((0, 2))
            if len(q) > 20:
                cl.append([g.axis(0)[q[:, 0]].mean(), y, g.axis(2)[q[:, 1]].mean()])
        cl = np.array(cl)
        # 下の端は膝蓋骨底（前後の真ん中より少し前）へ寄せる
        pb = PP[PP[:, 1] > PP[:, 1].max() - 3]
        bottom = np.array([pb[:, 0].mean(), PP[:, 1].max() - 1.0, np.percentile(pb[:, 2], 60)])
        k = np.clip((cl[:, 1] - bottom[1]) / 20.0, 0, 1)[:, None]
        cl = bottom * (1 - k) + cl * k
        cl = pr.smooth_curve(cl, 2, 3)
        t = np.linspace(0, 1, len(cl))
        rw = QT_W[0] + (QT_W[1] - QT_W[0]) * t
        rt = QT_T[0] + (QT_T[1] - QT_T[0]) * t
        rt[-3:] *= np.array([0.8, 0.6, 0.4])  # 上の端は筋へ入って細る
        V, Fc = tube(cl, rw, rt, sides=28, up=np.array([1.0, 0, 0]))
        qt = pr.mesh_mask(g, V, Fc)
        # 膝蓋骨の前の面をおおう線維（上 2/3）
        yp0, yp1 = Y[P].min(), Y[P].max()
        pn = normals_of(P)
        dP = edt(~P)
        front = (dP > 0) & (dP <= QT_COVER) & (Y > yp0 + (yp1 - yp0) / 3)
        idx = ndi.distance_transform_edt(~P, return_distances=False, return_indices=True)
        front &= pn[idx[0], idx[1], idx[2]][..., 2] > 0.35
        qt = (qt & ~P & ~F & ~cart) | front
        qt = largest(close(qt, 0.8))
        log(f"  大腿四頭筋腱（{sname}）: 膝蓋骨底 {bottom.round(1)}・上の端 {cl[-1].round(1)}・{qt.sum() * pr.H ** 3:.0f} mm³")
        if CHECK:
            check_img(g, [(F | T | P, (215, 205, 175)), (men, (98, 193, 201)), (cart, (120, 160, 240)), (qt, (240, 240, 240)), (RF, (200, 90, 80))],
                      f"knee-{sname}", [(0, X[P].mean()), (0, em[0] - 18 * side), (0, em[0] + 18 * side), (2, Z[P].mean()), (1, yt + 1)])
        made[f"articular cartilage of {sname} femur"] = keep_big(*mesh_field(field(art["femur"], 0.6), g, iterations=6), 100)
        made[f"articular cartilage of {sname} tibia"] = keep_big(*mesh_field(field(art["tibia"], 0.6), g, iterations=6), 100)
        made[f"articular cartilage of {sname} patella"] = keep_big(*mesh_field(field(art["patella"], 0.6), g, iterations=6), 100)
        made[f"{sname} quadriceps tendon"] = keep_big(*mesh_field(field(qt, 0.8), g))
    save_region("knee", made=made)


# ================================================================ 鼡径部（深鼡径輪・鼡径三角・大腿輪・裂孔靱帯）

TRI_T = (0.2, 1.6)  # 鼡径三角の板: 横筋筋膜の後ろ（腹の中の側）の面から（mm）
RING_TUBE = 0.9  # 輪の太さの半径（mm）
DEEP_R = 5.0  # 深鼡径輪の輪の半径（mm）
LAC_T = 0.8  # 裂孔靱帯の厚さの半分（mm）
LAC_LIG = 8.0  # 裂孔靱帯が付く鼡径靱帯の内側の端からの長さ（mm）


def torus(c, nrm, R, r, seg=48, sides=12):
    """中心 c・法線 nrm・半径 R の輪（太さの半径 r）。返り値 (点 mm, 三角形)"""
    nrm = unit(nrm)
    e1 = unit(np.cross(nrm, [1.0, 0, 0] if abs(nrm[0]) < 0.9 else [0, 1.0, 0]))
    e2 = np.cross(nrm, e1)
    V = []
    for i in range(seg):
        t = 2 * np.pi * i / seg
        d = np.cos(t) * e1 + np.sin(t) * e2
        for j in range(sides):
            s = 2 * np.pi * j / sides
            V.append(c + (R + r * np.cos(s)) * d + r * np.sin(s) * nrm)
    F = []
    for i in range(seg):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            c2, d2 = ((i + 1) % seg) * sides + j, ((i + 1) % seg) * sides + (j + 1) % sides
            F += [(a, c2, b), (b, c2, d2)]
    return np.array(V), np.array(F, np.int64)


def inguinal(data):
    """鼡径部の4語（左右）。どれも Z-Anatomy の鼡径靱帯・横筋筋膜・腹直筋・精索と BodyParts3D の寛骨・血管から決める。
    - 鼡径三角: 横筋筋膜の後ろの面の上の、外側＝下腹壁動脈・内側＝腹直筋の外縁・下＝鼡径靱帯に囲まれた所の板（TRI_T）
    - 深鼡径輪: 精索の上の端（精管が精巣動静脈から離れる所。scripts/paths/vessels.mjs）にいちばん近い横筋筋膜の点を中心に、
      横筋筋膜に当てはめた面の上の輪
    - 裂孔靱帯: 鼡径靱帯の内側の端（LAC_LIG）の下の縁から、恥骨結節と恥骨櫛（ピン）へ後ろに折れ返る三角形の板
    - 大腿輪: 裂孔靱帯の外側の縁と大腿静脈の間・鼡径靱帯と恥骨櫛の間の、まわりからいちばん離れた点を中心にした輪（横に寝かせる）"""
    za = {}
    for side, sname in SIDES.items():
        pick = lambda n: sname in n.lower()  # noqa: E731
        lig = meshes_of(data, "inguinal", "ligament", pick)
        LP = np.concatenate([pts(m) for m in lig])
        lat = lambda X: side * X  # noqa: E731  外側ほど大きい
        set_h(0.4)
        g = pr.Grid(np.array([-140.0 if side < 0 else -2.0, 775, 85]), np.array([2.0 if side < 0 else 140.0, 885, 165]))
        X, Y, Z = g.coords()
        V = {k: g.solid(meshes_of(data, "inguinal", k, pick if k not in ("fascia",) else None))
             for k in ("hip", "ligament", "fascia", "rectus", "epigastric_a", "femoral_v", "iliac_v", "cord", "pectineus", "symphysis")}
        V["fascia"] &= (side * X > -1)
        # ---- 鼡径三角
        ys = g.axis(1)
        L = lat(X)
        lat_r = np.full(len(ys), np.nan)
        lat_e = np.full(len(ys), np.nan)
        for j in range(len(ys)):
            r = L[:, j, :][V["rectus"][:, j, :]]
            e = L[:, j, :][V["epigastric_a"][:, j, :]]
            if len(r):
                lat_r[j] = r.max()
            if len(e):
                lat_e[j] = e.mean()
        # 下腹壁動脈は外腸骨動脈から出る所（鼡径靱帯のすぐ上）より下には無いので、いちばん下の位置をそのまま下へ延ばす
        have = np.where(~np.isnan(lat_e))[0]
        lat_e[:have[0]] = lat_e[have[0]]
        lig_top = np.full(g.shape[0], np.nan)
        for i in range(g.shape[0]):
            q = Y[i][V["ligament"][i]]
            if len(q):
                lig_top[i] = q.max()
        # 横筋筋膜の後ろの面（列ごとのいちばん後ろの点）
        tf = V["fascia"]
        has = tf.any(2)
        zt = np.where(has, g.axis(2)[np.argmax(tf, axis=2)], np.nan)
        idx = ndi.distance_transform_edt(~has, return_distances=False, return_indices=True)
        zt = zt[idx[0], idx[1]]
        apex = np.nanmin(np.where(lat_e <= lat_r, ys, np.inf)[ys > 835])
        foot = ((L > lat_r[None, :, None]) & (L < lat_e[None, :, None]) & (Y > lig_top[:, None, None] + 0.4) & (Y < apex))
        tri = foot & (Z <= zt[:, :, None] - TRI_T[0]) & (Z >= zt[:, :, None] - TRI_T[1])
        tri &= ~dilate(V["epigastric_a"] | V["rectus"] | V["ligament"], 0.3)
        tri = largest(tri)
        # ---- 深鼡径輪: 精巣動脈が横筋筋膜を前から後ろ（腹の中）へ抜ける所（左の精索は精管が早く離れて低い所で終わるので、精索の端は使わない）
        TA = np.concatenate([pts(m) for m in meshes_of(data, "inguinal", "testicular_a", pick)])
        TA = TA[(TA[:, 1] > 805) & (TA[:, 1] < 880) & (TA[:, 2] > 95)]
        c0 = None
        for y in np.arange(810, 875, 1.0):
            band = TA[np.abs(TA[:, 1] - y) < 1.0]
            if not len(band):
                continue
            q = band.mean(0)
            i, j = g.index(q)[:2]
            if q[2] < zt[i, j]:
                c0 = np.array([q[0], q[1], zt[i, j]])
                break
        TFp = np.argwhere(tf)
        TFw = g.lo + (TFp + 0.5) * pr.H
        c0 = TFw[np.linalg.norm(TFw - c0, axis=1).argmin()]
        local = TFw[np.linalg.norm(TFw - c0, axis=1) < 10]
        nrm = np.linalg.svd(local - local.mean(0))[2][2]
        deep = torus(c0, nrm, DEEP_R, RING_TUBE)
        # ---- 裂孔靱帯
        lmin = lat(LP[:, 0]).min()
        medial = LP[lat(LP[:, 0]) < lmin + LAC_LIG]
        bottom = medial[medial[:, 1] < np.percentile(medial[:, 1], 35)]
        pec = np.array(data["pins"]["pecten-pubis"]) * 1000.0 * np.array([-side, 1, 1])
        tub = pin_at(data, "pubic-tubercle", side)
        ctrl = np.concatenate([bottom, pec[:2], tub[None]])
        slab, _ = plane_slab(g, ctrl, LAC_T)
        lac = dilate(hull_mask(g, ctrl), 0.8) & slab & ~dilate(V["hip"] | V["femoral_v"], 0.2) & ~V["ligament"]
        lac = largest(lac)
        # ---- 大腿輪
        obst = V["hip"] | V["ligament"] | V["femoral_v"] | V["iliac_v"] | lac | V["pectineus"] | V["symphysis"]
        dobst = edt(~obst)
        vein = np.argwhere(V["femoral_v"] | V["iliac_v"])
        vw = g.lo + (vein + 0.5) * pr.H
        yv = (bottom[:, 1].mean() + pec[:2, 1].mean()) / 2
        band = vw[np.abs(vw[:, 1] - yv) < 2]
        seed = np.array([0, yv, (bottom[:, 2].mean() + pec[:2, 2].mean()) / 2])
        seed[0] = band[lat(band[:, 0]).argmin(), 0] - side * 5.0  # 大腿静脈のいちばん内側の 5mm 内側
        near = (np.sqrt((X - seed[0]) ** 2 + (Y - seed[1]) ** 2 + (Z - seed[2]) ** 2) < 6) & (np.abs(Y - yv) < 2.5)
        k = np.argmax(np.where(near, dobst, -1))
        fc = np.array([X.flat[k], Y.flat[k], Z.flat[k]])
        fr = float(np.clip(dobst.flat[k] - RING_TUBE - 0.4, 2.5, 6.0))
        fa = band.mean(0) - vw[np.abs(vw[:, 1] - yv - 15) < 2].mean(0) if (np.abs(vw[:, 1] - yv - 15) < 2).any() else np.array([0, 1.0, 0])
        femoral = torus(fc, fa, fr, RING_TUBE)
        log(f"  鼡径部（{sname}）: 鼡径三角 {tri.sum() * pr.H ** 3:.0f} mm³（頂点の高さ {apex:.0f}）・深鼡径輪 {c0.round(1)} 法線 {nrm.round(2)}・"
            f"裂孔靱帯 {lac.sum() * pr.H ** 3:.0f} mm³・大腿輪 {fc.round(1)} 半径 {fr:.1f}mm")
        if CHECK:
            fm = pr.mesh_mask(g, *femoral) | pr.mesh_mask(g, *deep)
            check_img(g, [(V["hip"], (215, 205, 175)), (V["rectus"], (200, 110, 100)), (V["ligament"], (150, 150, 120)), (tf, (120, 120, 120)),
                          (V["epigastric_a"], (230, 40, 40)), (V["femoral_v"] | V["iliac_v"], (60, 90, 200)), (V["cord"], (120, 200, 160)),
                          (tri, (250, 200, 40)), (lac, (40, 200, 40)), (fm, (200, 40, 200))],
                      f"inguinal-{sname}", [(1, fc[1]), (1, 830), (2, c0[2]), (0, fc[0]), (0, c0[0])])
        za[f"{sname} inguinal triangle"] = keep_big(*mesh_field(field(tri, 0.7), g))
        za[f"{sname} lacunar ligament"] = keep_big(*mesh_field(field(lac, 0.7), g))
        za[f"{sname} deep inguinal ring"] = deep
        za[f"{sname} femoral ring"] = femoral
    save_region("inguinal", za=za)


# ================================================================ 腎傍脂肪体

PR_FRONT = 45.0  # 前へ進んで腎筋膜の袋に当たる距離の上限（mm）
PR_BACK = 30.0  # 後ろへ進んで後腹壁の筋に当たる距離の上限（mm）
PR_BELOW = 35.0  # 腎筋膜の袋の下の端より下へ伸ばす長さ（mm。下で厚い）
PR_GAP = (1.0, 0.5)  # 腎筋膜の袋・後腹壁とのすき間（mm）


def hits(mask, axis, sign, reach_vox):
    """各ボクセルから、軸 axis の向き sign へ reach_vox 以内に mask があるか"""
    hit = np.zeros(mask.shape, bool)
    n = mask.shape[axis]
    for k in range(1, min(reach_vox, n - 1) + 1):
        src = [slice(None)] * 3
        dst = [slice(None)] * 3
        if sign > 0:
            src[axis], dst[axis] = slice(k, n), slice(0, n - k)
        else:
            src[axis], dst[axis] = slice(0, n - k), slice(k, n)
        hit[tuple(dst)] |= mask[tuple(src)]
    return hit


def renal(data):
    """腎傍脂肪体（左右）: 腎筋膜の袋（腎臓・脂肪被膜・腎筋膜・副腎を閉じたもの。下の端から PR_BELOW 下へ伸ばす）の後ろで、
    後腹壁の筋（腰方形筋・大腰筋・腹横筋・横隔膜）と横筋筋膜・肋骨の前の、何も無いすき間。前へ PR_FRONT 以内に袋、後ろへ PR_BACK 以内に壁があり、
    袋の外側の縁から 15mm より外へは出さない。上は腎臓の上の端まで"""
    za = {}
    set_h(1.0)
    for side, sname in SIDES.items():
        pick = lambda n: sname in n.lower()  # noqa: E731
        g = pr.Grid(np.array([-135.0 if side < 0 else -5.0, 830, 0]), np.array([5.0 if side < 0 else 135.0, 1130, 140]))
        X, Y, Z = g.coords()
        kid = g.solid(meshes_of(data, "renal", "kidney", pick))
        env = kid | g.solid(meshes_of(data, "renal", "fat", pick)) | g.solid(meshes_of(data, "renal", "fascia", pick)) | \
            g.solid(meshes_of(data, "renal", "adrenal", pick))
        env = ndi.binary_fill_holes(close(env, 4.0))
        wall = g.solid([m for k in ("ql", "psoas", "transversus", "rib12", "rib11") for m in meshes_of(data, "renal", k, pick)] +
                       meshes_of(data, "renal", "diaphragm") + meshes_of(data, "renal", "tfascia") + meshes_of(data, "renal", "vertebrae"))
        other = g.solid([m for k in ("ascending", "descending", "ureter") for m in meshes_of(data, "renal", k)] +
                        [m for k in ("liver", "spleen", "aorta", "ivc", "hip") for m in meshes_of(data, "renal", k)])
        # 袋を下へ伸ばす（下の端の高さの断面の形を PR_BELOW まで）
        ext = env | hits(env, 1, 1, int(PR_BELOW / pr.H))
        solid = env | wall | other
        free = ~dilate(env, PR_GAP[0]) & ~dilate(wall, PR_GAP[1]) & ~other
        front = hits(ext, 2, 1, int(PR_FRONT / pr.H))
        back = hits(wall, 2, -1, int(PR_BACK / pr.H))
        L = side * X
        lat_max = L[env].max()
        ytop = Y[kid].max()
        m = free & front & back & (L < lat_max + 15) & (Y < ytop)
        # 袋のすぐ後ろにつながる所だけ
        m = largest(open_(m, 1.5), seed=dilate(env, PR_GAP[0] + 2.0))
        m = close(m, 3.0) & free
        # 袋が後腹壁にじかに接してすき間の無い所は、後ろから見ると穴になる。そこは袋のすぐ後ろ 3mm の薄い層でふさぐ（壁の筋とは少し重なる）
        foot = m.any(axis=2)
        holes = ndi.binary_fill_holes(foot) & ~foot
        patch = holes[:, :, None] & ~env & hits(ext, 2, 1, int(3.0 / pr.H)) & ~other & (Y < ytop)
        m = close(m | patch, 2.0) & ~env & ~other
        log(f"  腎傍脂肪体（{sname}）: {m.sum() * pr.H ** 3 / 1000:.1f} mL・高さ {Y[m].min():.0f}〜{Y[m].max():.0f}・袋の下の端 {Y[env].min():.0f}")
        if CHECK:
            kc = np.array([X[kid].mean(), Y[kid].mean(), Z[kid].mean()])
            check_img(g, [(other, (200, 170, 120)), (wall, (180, 90, 90)), (env, (240, 220, 140)), (kid, (190, 120, 100)), (m, (255, 240, 60))],
                      f"renal-{sname}", [(1, kc[1]), (1, Y[env].min() - 15), (0, kc[0]), (2, Z[m].mean() if m.any() else kc[2])])
        za[f"{sname} pararenal fat body"] = keep_big(*mesh_field(field(m, 1.0), g))
    save_region("renal", za=za)


def check_img(g, layers, tag, cuts):
    """断面の画像（x: 矢状断・y: 横断・z: 前頭断）。layers は [(mask, 色)]（後ろほど上に塗る）"""
    for axis, mm in cuts:
        k = int((mm - g.lo[axis]) / pr.H)
        r, c = {0: (1, 2), 1: (2, 0), 2: (1, 0)}[axis]
        img = np.full((g.shape[r], g.shape[c], 3), 250, np.uint8)
        for m, col in layers:
            sl = np.take(m, k, axis=axis)
            sl = sl if [a for a in range(3) if a != axis] == [r, c] else sl.T
            img[sl] = col
        name = f"check-{tag}-{'xyz'[axis]}{mm:.0f}.png"
        _save(img[::-1] if axis != 0 else img[::-1, ::-1], name)  # 矢状断は前が左・前頭断は前から・横断は前が上


def _save(img, name, scale=2):
    import fitz

    img = np.repeat(np.repeat(img, scale, 0), scale, 1)
    fitz.Pixmap(fitz.csRGB, img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 0).save(os.path.join(DIR, name))


# ================================================================ 書き出し

REGIONS = ["teeth", "nail", "shoulder", "elbow", "knee", "inguinal", "renal"]
FUNCS = {"teeth": teeth, "nail": nails, "shoulder": shoulder, "elbow": elbow, "knee": knee, "inguinal": inguinal, "renal": renal}
MADE_ERROR = {"third secondary molar tooth": 0.00002, "nail": 0.00001, "lunula": 0.00001, "eponychium": 0.00001}


def made_error(name):
    for k, v in MADE_ERROR.items():
        if k in name:
            return v
    return 0.00005


def assemble():
    made, za = {}, {}
    for region in REGIONS:
        file = os.path.join(DIR, f"{region}.npz")
        if not os.path.exists(file):
            log(f"  {region}.npz がありません（まだ作っていない範囲）")
            continue
        z = np.load(file)
        for key in z.files:
            kind, name, what = key.split("|")
            (made if kind == "made" else za).setdefault(name, {})[what] = z[key]
    # BodyParts3D の部品（scripts/made/index.mjs が読む形）
    entries = []
    for name, d in made.items():
        slug = "XB_" + name.replace(" ", "_")
        entries.append({"id": slug, "name": name, "error": made_error(name),
                        "positions": [round(float(v), 7) for v in (d["V"] / 1000.0).ravel()], "indices": d["F"].ravel().tolist()})
    json.dump({"parts": entries}, open(os.path.join(DIR, "made.json"), "w"))
    log("書いた", os.path.join(DIR, "made.json"), len(entries), "部品")
    # Z-Anatomy の部品（scripts/za/bin-parts.mjs が読む形）
    blobs, ents, offset = [], [], 0
    for name, d in za.items():
        pos = (d["V"] / 1000.0).astype("<f4").ravel()
        idx = d["F"].astype("<u4").ravel()
        ents.append({"id": "ZX_" + name.replace(" ", "_"), "name": name, "error": 0.05, "positions": [offset, len(pos)],
                     "indices": [offset + pos.nbytes, len(idx)]})
        blobs.extend([pos.tobytes(), idx.tobytes()])
        offset += pos.nbytes + idx.nbytes
    with open(os.path.join(DIR, "parts.bin"), "wb") as fh:
        for b in blobs:
            fh.write(b)
    json.dump({"version": 1, "parts": ents}, open(os.path.join(DIR, "parts.json"), "w"), indent=1)
    log("書いた", os.path.join(DIR, "parts.json"), len(ents), "部品")


def main():
    if "--assemble" in sys.argv:  # 範囲ごとの形（npz）から書き出しだけをやり直す
        assemble()
        return
    data = json.load(open(os.path.join(DIR, "input.json")))
    which = [a for a in sys.argv[1:] if not a.startswith("--")] or [r for r in REGIONS if r in FUNCS]
    for region in which:
        t = time.time()
        log(f"== {region}")
        FUNCS[region](data)
        log(f"  （{time.time() - t:.0f} 秒）")
    assemble()


if __name__ == "__main__":
    main()
