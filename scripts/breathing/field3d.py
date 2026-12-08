# 呼吸の立体の模型（全体像）の動きの形を、部品の頂点ごとに求める（docs/動きの図鑑.md「呼吸の模型を全体像に」）。
#
#   node scripts/breathing/export3d.mjs      （→ data-raw/breathing/parts3d.json）
#   python3 scripts/breathing/field3d.py     （→ data-raw/breathing/morph3d.json）
#   node scripts/breathing/glb3d.mjs         （→ public/motions/breathing-3d.glb）
#
# 形は2つ（模型は重みを掛けて足すだけ）:
#  1. 安静呼吸の吸い終わりの実測の動き（4DMRI moving meshes の自由呼吸 47 回の平均。断面の模型〈scripts/breathing/field.py〉と同じ考え方を立体に）
#     - 胸腔の中（肺・気道・心臓・大血管・食道）の上下: (x, z) の列ごとに、肺尖から肺の底までの高さの割合で実測の肺の場を読む
#       （被験者の列でいちばん下がる高さを、アプリの肺の底に合わせる。被験者とアプリの体の形の違いを合わせる）
#     - 腹の臓器（肝臓・胃・脾臓・腎臓）: 肺の底の下がりを受け、下へ行くほど減る
#     - 胸壁（肋骨・肋軟骨・胸骨・肋間筋・鎖骨）: 実測の胸郭の場をそのまま
#     - 胸腔の中の横・前後: 胸壁の動きを、胸の真ん中の軸からの距離の割合で広げる（肺は胸壁に接してふくらむ）
#     - 横隔膜: ドームの上は中の動き、肋骨に付く縁は胸壁の動き（高さで移す）。脊柱は動かない
#  2. 深呼吸で足す胸郭の広がり（深呼吸の吸い終わりで 1。4DMRI は自由呼吸だけなので目安）
#     - 肋骨ごとに、肋骨頭と肋骨結節を通る軸（肋椎関節・肋横突関節）のまわりに回す。上の肋骨は軸が横向きに近いので前が上がり
#       胸骨を前へ押す（ポンプの柄）、下の肋骨は軸が前後向きに近いので横が上がって外へ開く（バケツの柄）。軸の向きは形から求める
#     - 回す角は、胸骨の体が前へ 0.8cm 出るように決める（胸囲の差 約 3〜5cm の目安）
#     - 胸骨は第2〜第7肋骨の前の端の平均で動き、肋軟骨は肋骨の前の端と胸骨の間をつなぐ。中の臓器は 1. と同じ割合で横・前へ
import json
import os

import numpy as np
from scipy import ndimage as ndi
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/breathing")
STERNUM_FORWARD = 0.008  # 深呼吸で胸骨の体が前へ出る大きさ（m、目安）


def smoothstep(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def peak_fields():
    d = json.load(open(os.path.join(ROOT, "public/motions/breathing.json")))
    g = d["grid"]
    shape = g["shape"]
    k = int(np.argmax(d["volume"]))
    out = {}
    for name in ("lung", "chest"):
        modes = [np.array(m, float).reshape(*shape, 3) * 1e-5 for m in d["fields"][name]["modes"]]
        w = d["fields"][name]["weights"][k]
        out[name] = modes[0] * w[0] + modes[1] * w[1]
    origin = np.array(g["origin"])
    step = g["step"]

    def sample(field, pts):
        idx = ((np.asarray(pts, float).reshape(-1, 3) - origin) / step).T
        return np.stack([map_coordinates(field[..., c], idx, order=1, mode="nearest") for c in range(3)], -1)

    return out, sample


def main():
    fields, sample = peak_fields()
    parts = json.load(open(os.path.join(RAW, "parts3d.json")))
    for p in parts:
        p["P"] = np.array(p["points"], float).reshape(-1, 3)
    of = lambda pred: [p for p in parts if pred(p["group"])]
    stack = lambda ps: np.concatenate([p["P"] for p in ps]) if ps else np.zeros((0, 3))
    lungs = of(lambda g: g.startswith("lung"))
    L = stack(lungs)
    APEX = float(L[:, 1].max())

    # ---------------------------------------------------------------- 列ごとの肺尖・肺の底（アプリ）と、被験者のいちばん下がる高さ
    G = 0.005
    x0, z0 = L[:, 0].min() - 0.03, L[:, 2].min() - 0.03
    nx = int((L[:, 0].max() + 0.03 - x0) / G) + 1
    nz = int((L[:, 2].max() + 0.03 - z0) / G) + 1
    apex = np.full((nx, nz), np.nan)
    base = np.full((nx, nz), np.nan)
    ix = ((L[:, 0] - x0) / G).astype(int)
    iz = ((L[:, 2] - z0) / G).astype(int)
    for i, k, y in zip(ix, iz, L[:, 1]):
        apex[i, k] = y if np.isnan(apex[i, k]) else max(apex[i, k], y)
        base[i, k] = y if np.isnan(base[i, k]) else min(base[i, k], y)
    # 点がまばらなので、まわり 1cm の最小・最大で埋め、肺の無い所（縦隔・外）はいちばん近い列から
    filled = ~np.isnan(base)
    base = np.where(filled, base, np.inf)
    base = ndi.minimum_filter(base, size=3)
    apex = np.where(filled, apex, -np.inf)
    apex = ndi.maximum_filter(apex, size=3)
    have = np.isfinite(base)
    _, (ri, ci) = ndi.distance_transform_edt(~have, return_indices=True)
    base = base[ri, ci]
    apex = apex[ri, ci]
    base = ndi.gaussian_filter(base, 2.5)
    apex = np.maximum(ndi.gaussian_filter(apex, 2.5), APEX - 0.04)
    gx = x0 + np.arange(nx) * G
    gz = z0 + np.arange(nz) * G
    ys = np.arange(0.98, 1.42, 0.0025)
    base_m = np.zeros((nx, nz))
    base_dy = np.zeros((nx, nz))
    for i in range(nx):
        pts = np.stack(np.meshgrid(np.full(1, gx[i]), ys, gz, indexing="ij"), -1).reshape(-1, 3)  # (ys × gz)
        dy = sample(fields["lung"], pts)[:, 1].reshape(len(ys), nz)
        ok = (ys[:, None] < APEX) & (ys[:, None] > base[i][None, :] - 0.08)
        j = np.argmin(np.where(ok, dy, np.inf), axis=0)
        base_m[i] = ys[j]
    base_m = ndi.gaussian_filter(base_m, 3)
    for i in range(nx):
        base_dy[i] = sample(fields["lung"], np.stack([np.full(nz, gx[i]), base_m[i], gz], -1))[:, 1]
    base_dy = ndi.gaussian_filter(base_dy, 1.5)

    def column(maps, P):
        return map_coordinates(maps, [(P[:, 0] - x0) / G, (P[:, 2] - z0) / G], order=1, mode="nearest")

    def inner_dy(P):
        """胸腔の中と腹の臓器の上下の動き（m）"""
        bs, ap, bm, bd = (column(m, P) for m in (base, apex, base_m, base_dy))
        s = (P[:, 1] - bs) / np.maximum(ap - bs, 0.02)
        y_m = bm + np.clip(s, 0, 1) * (APEX - bm)
        above = sample(fields["lung"], np.stack([P[:, 0], y_m, P[:, 2]], -1))[:, 1]
        depth = np.clip(bs - P[:, 1], 0, None)
        below = bd * (1 - 0.42 * smoothstep(0.0, 0.22, depth))
        blend = smoothstep(-0.006, 0.006, P[:, 1] - bs)
        dy = blend * above + (1 - blend) * below
        return dy * (1 - smoothstep(APEX - 0.03, APEX + 0.01, P[:, 1]))

    # ---------------------------------------------------------------- 胸壁: 安静は実測の胸郭の場、深呼吸は肋骨を軸のまわりに回す
    wall_groups = lambda g: g.startswith("rib") or g in ("cartilage", "sternum", "intercostal", "clavicle")
    quiet = {}
    deep = {}
    for p in of(wall_groups):
        quiet[p["id"]] = sample(fields["chest"], p["P"])
    ribs = of(lambda g: g.startswith("rib"))
    rib_axes = {}
    for p in ribs:
        P = p["P"]
        n = int(p["group"][3:])
        side = np.sign(P[:, 0].mean())
        # 肋骨頭: いちばん内側（|x| が小さい）の点のまわり。肋骨結節: 肋骨頭から外へ 2〜3.5cm の所でいちばん後ろの点
        head_i = np.argsort(np.abs(P[:, 0]))[:12]
        head = P[head_i].mean(0)
        dist = np.linalg.norm(P - head, axis=1)
        ring = (dist > 0.02) & (dist < 0.035)
        tubercle = P[ring][np.argsort(P[ring][:, 2])[:12]].mean(0) if ring.any() else P[np.argmin(P[:, 2])]
        axis = tubercle - head
        axis[1] = 0  # 軸は水平とみなす（肋骨頚はほぼ水平）
        axis /= np.linalg.norm(axis)
        # 前・外の端（肋骨頭からいちばん遠い所）が上がる向きに回す
        far = P[np.argmax(dist)]
        omega = axis.copy()
        if np.cross(omega, far - head)[1] < 0:
            omega = -omega
        rib_axes[p["id"]] = (n, head, omega, far, side)
    # 角は全部の肋骨で同じ θ（第11・第12肋骨は胸骨に付かないので半分）。胸骨の前への動きで θ を決める
    def rib_disp(p, theta):
        n, head, omega, _, _ = rib_axes[p["id"]]
        t = theta * (0.5 if n >= 11 else 1.0) * (0.6 if n == 1 else 1.0)
        return t * np.cross(omega, p["P"] - head)
    ends = [(p, rib_axes[p["id"]]) for p in ribs if 2 <= rib_axes[p["id"]][0] <= 7]
    def sternum_move(theta):
        tips = []
        for p, (n, head, omega, far, _) in ends:
            tips.append(theta * np.cross(omega, far - head))
        return np.mean(tips, axis=0)
    unit = sternum_move(1.0)
    theta = STERNUM_FORWARD / unit[2]
    print("肋骨を回す角（度）", round(float(np.degrees(theta)), 2), "胸骨の動き（mm）", np.round(sternum_move(theta) * 1000, 1))
    for p in ribs:
        deep[p["id"]] = rib_disp(p, theta)
        n, head, omega, far, side = rib_axes[p["id"]]
        print(f" 第{n}肋骨 {'左' if side > 0 else '右'} 軸 {np.round(omega, 2)} 前の端の動き（mm）", np.round(theta * np.cross(omega, far - head) * 1000 * (0.5 if n >= 11 else 1), 1))
    sternum_d = sternum_move(theta)
    for p in of(lambda g: g == "sternum"):
        deep[p["id"]] = np.repeat(sternum_d[None, :], len(p["P"]), 0)
    # 肋軟骨: 肋骨の前の端と胸骨の間を、距離の割合でつなぐ
    R = np.concatenate([p["P"] for p in ribs])
    Rd = np.concatenate([deep[p["id"]] for p in ribs])
    rib_tree = cKDTree(R)
    S = stack(of(lambda g: g == "sternum"))
    st_tree = cKDTree(S)
    for p in of(lambda g: g == "cartilage"):
        dr, ir = rib_tree.query(p["P"])
        ds, _ = st_tree.query(p["P"])
        w = ds / np.maximum(dr + ds, 1e-6)  # 肋骨に近いほど 1
        deep[p["id"]] = w[:, None] * Rd[ir] + (1 - w[:, None]) * sternum_d[None, :]
    # 肋間筋・鎖骨: まわりの肋骨・肋軟骨・胸骨の動きの重みつき平均
    W = np.concatenate([R, stack(of(lambda g: g in ("cartilage", "sternum")))])
    Wd = np.concatenate([Rd] + [deep[p["id"]] for p in of(lambda g: g in ("cartilage", "sternum"))])
    wall_tree = cKDTree(W)
    for p in of(lambda g: g in ("intercostal", "clavicle")):
        d, i = wall_tree.query(p["P"], k=8)
        w = 1 / np.maximum(d, 1e-4) ** 2
        deep[p["id"]] = (Wd[i] * w[..., None]).sum(1) / w.sum(1)[:, None] * (0.5 if p["group"] == "clavicle" else 1)

    # ---------------------------------------------------------------- 中: 胸壁の横・前後の動きを、真ん中の軸からの距離の割合で広げる
    Wq = np.concatenate([quiet[p["id"]] for p in of(lambda g: g.startswith("rib") or g in ("cartilage", "sternum"))])
    Wpos = np.concatenate([p["P"] for p in of(lambda g: g.startswith("rib") or g in ("cartilage", "sternum"))])
    Wdeep = np.concatenate([deep[p["id"]] for p in of(lambda g: g.startswith("rib") or g in ("cartilage", "sternum"))])
    near_tree = cKDTree(Wpos)
    zc = float(L[:, 2].mean())

    def follow_wall(P):
        d, i = near_tree.query(P, k=6)
        w = 1 / np.maximum(d, 1e-4) ** 2
        w /= w.sum(1, keepdims=True)
        q = (Wpos[i] * w[..., None]).sum(1)
        rho_p = np.hypot(P[:, 0], P[:, 2] - zc)
        rho_q = np.maximum(np.hypot(q[:, 0], q[:, 2] - zc), 0.03)
        f = np.clip(rho_p / rho_q, 0, 1) ** 1.2
        hq = (Wq[i] * w[..., None]).sum(1)
        hd = (Wdeep[i] * w[..., None]).sum(1)
        hq[:, 1] = 0
        hd[:, 1] = 0
        return f[:, None] * hq, f[:, None] * hd

    V = stack(of(lambda g: g == "vertebra"))
    vert_tree = cKDTree(V)
    inner = lambda g: g.startswith("lung") or g in ("airway", "heart", "artery", "vein", "esophagus", "liver", "stomach", "spleen", "kidney")
    for p in of(inner):
        P = p["P"]
        hq, hd = follow_wall(P)
        q = hq.copy()
        q[:, 1] = inner_dy(P)
        # 脊柱のすぐ前（胸大動脈・食道・下大静脈の後ろ）はゆっくり止まる
        if p["group"] in ("artery", "esophagus", "vein"):
            dv, _ = vert_tree.query(P)
            hold = 1 - smoothstep(0.004, 0.03, dv)
            q *= (1 - hold)[:, None]
            hd *= (1 - hold)[:, None]
        quiet[p["id"]] = q
        deep[p["id"]] = hd
    # 横隔膜: ドームの上は中の動き、低い所（肋骨・腰椎に付く縁）は胸壁の動き
    for p in of(lambda g: g == "diaphragm"):
        P = p["P"]
        hq, hd = follow_wall(P)
        q_in = hq.copy()
        q_in[:, 1] = inner_dy(P)
        q_wall = sample(fields["chest"], P)
        d, i = wall_tree.query(P, k=6)
        w = 1 / np.maximum(d, 1e-4) ** 2
        d_wall = (Wd[i] * w[..., None]).sum(1) / w.sum(1)[:, None]
        # 胸壁の近く（肋骨の内側に付く所）は胸壁、離れるほど中
        b = smoothstep(0.012, 0.05, d[:, 0])
        quiet[p["id"]] = b[:, None] * q_in + (1 - b[:, None]) * q_wall
        deep[p["id"]] = b[:, None] * hd + (1 - b[:, None]) * d_wall
    for p in of(lambda g: g == "vertebra"):
        quiet[p["id"]] = np.zeros_like(p["P"])
        deep[p["id"]] = np.zeros_like(p["P"])

    out = {p["id"]: {"quiet": np.round(quiet[p["id"]] * 1e5).astype(int).ravel().tolist(), "deep": np.round(deep[p["id"]] * 1e5).astype(int).ravel().tolist()} for p in parts}
    with open(os.path.join(RAW, "morph3d.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    # 確かめる値
    def report(group, fn):
        ps = of(lambda g: g == group)
        P = stack(ps)
        Q = np.concatenate([quiet[p["id"]] for p in ps])
        D = np.concatenate([deep[p["id"]] for p in ps])
        return fn(P, Q, D)
    print("横隔膜のいちばん下がる（mm）", round(report("diaphragm", lambda P, Q, D: Q[:, 1].min()) * 1000, 1))
    print("肝臓の上の所の下がり（mm）", round(report("liver", lambda P, Q, D: np.median(Q[P[:, 1] > np.percentile(P[:, 1], 80), 1])) * 1000, 1))
    print("心臓の下がり（mm）", round(report("heart", lambda P, Q, D: np.median(Q[:, 1])) * 1000, 1))
    for n in (2, 5, 8):
        print(f"第{n}肋骨 安静の動き（mm）", round(report(f"rib{n}", lambda P, Q, D: np.abs(Q).max()) * 1000, 2), "深呼吸の胸郭（mm）", round(report(f"rib{n}", lambda P, Q, D: np.linalg.norm(D, axis=1).max()) * 1000, 1))
    print("肺の外の面の深呼吸の横（mm）", round(float(np.concatenate([deep[p["id"]][:, 0] * np.sign(p["P"][:, 0]) for p in lungs]).max()) * 1000, 1))


if __name__ == "__main__":
    main()
