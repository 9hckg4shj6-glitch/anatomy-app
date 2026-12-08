# 呼吸の断面の模型（src/motion-models/breathing.ts）の「ずらしの場」を、4DMRI の実測の動きから作る
# （docs/動きの図鑑.md「呼吸の模型を実測の動きに」）。
#
#   python3 scripts/motions/breathing.py     （→ public/motions/breathing.json。4DMRI の肺の場・胸郭の場）
#   python3 scripts/breathing/section.py     （→ data-raw/breathing/label-*.npy。断面の区分）
#   python3 scripts/breathing/field.py       （→ src/motion-models/breathing-section.json の "field"）
#
# 元の動き: 4DMRI moving meshes（Duetschler ほか, Zenodo 2022, doi:10.5281/zenodo.7052607, CC BY 4.0）の MRI1 の自由呼吸 47 回の平均。
# 吸い終わり（肺の容積がいちばん大きい位相）の変位を、断面の格子（0.5cm）に移す。模型は吸気の大きさ T（容積の割合）を掛けて使う。
#
# 被験者とアプリの体は形が違う（MRI の肺の箱をアプリの肺の箱に合わせても、肺の底は断面の横隔膜より 2〜5cm 下にずれる）。そのまま
# 読むと、いちばん大きく下がる所が肝臓の中に来てしまう。そこで場を3つに分けて、実測の「分かれ方」を保ったまま断面の形に当てはめる:
#  - 胸腔の中（肺・心臓・縦隔・横隔膜）の上下: 列ごとに、肺尖から肺の底までの高さの割合で実測の肺の場を読む（被験者の肺の底の所
#    〈列でいちばん下がる高さ〉を断面の肺の底に合わせる）。後ろの肺底ほど大きく下がる・肺尖は動かない・心臓は腱中心と一緒に少し、が残る
#  - 横隔膜より下（腹の臓器）: 横隔膜の下がりをそのまま受け、下へ行くほど少し減る（肝臓は横隔膜とほぼ同じ、腎臓のあたりで約 6 割）
#  - 胸壁（肋骨・肋間筋・皮膚・背中）: 実測の胸郭の場をそのまま読む（横へ約 1mm・前へ約 3〜4mm・上へ約 0.5mm）
#  - 胸腔の中の横（前頭断）・前後（矢状断）は、胸壁の動きが真ん中で 0 になるよう割合で広げる（肺は胸壁に接してふくらむ）
#  - 2つの境（壁側胸膜のあたり）は 1.5cm（腹は 3.1cm）の帯でなめらかに移す。肺は胸壁の内側をすべる。脊柱（椎体）は動かない
#  - 腹の前の壁: 下がった内臓に押されて前へ（4DMRI には腹壁が無いので目安。横隔膜の下がり 1.5cm に対して約 0.5cm）
import json
import os

import numpy as np
from scipy import ndimage as ndi
from scipy.ndimage import map_coordinates

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/breathing")
PX = 0.0004
OY = 1.20
OZ = 0.085
SAG_X = -0.065
FRAMES = {
    "coronal": {"h0": -0.175, "h1": 0.175, "y0": 0.995, "y1": 1.405, "h_origin": 0.0},
    "sagittal": {"h0": -0.012, "h1": 0.245, "y0": 0.995, "y1": 1.405, "h_origin": OZ},
}
NAMES = ["soft", "muscle", "lung", "gut", "kidney", "spleen", "liver", "stomach", "esophagus", "intercostal", "diaphragm", "pericardium", "myocardium",
         "blood", "artery", "vein", "bronchus", "cartilage", "disc", "bone", "marrow", "tendon", "fissure", "air", "lumen", "pleural-space", "skin", "outside"]
IX = {n: i for i, n in enumerate(NAMES)}
STEP = 0.005  # 格子の間隔（m）
DS = 3  # 区分を 1.2mm の画素に間引いて扱う
BAND = 0.015  # 胸腔の中と胸壁の境の帯（m）


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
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
        out[name] = modes[0] * w[0] + modes[1] * w[1]  # m
    origin = np.array(g["origin"])
    step = g["step"]

    def sample(field, pts):
        """pts: (N, 3) のアプリの体の座標（m）→ (N, 3) の変位（m）"""
        idx = ((pts - origin) / step).T
        return np.stack([map_coordinates(field[..., c], idx, order=1, mode="nearest") for c in range(3)], -1)

    return out, sample, k, d["volume"][k]


def main():
    fields, sample, k, vmax = peak_fields()
    path = os.path.join(ROOT, "src/motion-models/breathing-section.json")
    data = json.load(open(path))
    report = {}
    for plane in ("coronal", "sagittal"):
        data[plane]["field"], report[plane] = build(plane, fields, sample)
    data["fieldSource"] = (f"4DMRI moving meshes（Duetschler ほか, Zenodo 2022, doi:10.5281/zenodo.7052607, CC BY 4.0）の MRI1 の自由呼吸 47 回の平均。"
                           f"吸い終わり（位相 {k}/24・+{vmax:.0f} mL）の変位。scripts/breathing/field.py")
    with open(path, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(path, os.path.getsize(path), "bytes")
    print(json.dumps(report, ensure_ascii=False, indent=1))


def build(plane, fields, sample):
    F = FRAMES[plane]
    label = np.load(os.path.join(RAW, f"label-{plane}.npy"))[::DS, ::DS]
    H, W = label.shape
    px = PX * DS
    hh = F["h0"] + (np.arange(W) + 0.5) * px  # 面の上の横（前頭断は体の x、矢状断は体の z）
    yy = F["y1"] - (np.arange(H) + 0.5) * px

    def body(h, y):
        h = np.asarray(h, float)
        y = np.asarray(y, float)
        if plane == "coronal":
            return np.stack([h, y, np.full_like(h, OZ)], -1)
        return np.stack([np.full_like(h, SAG_X), y, h], -1)

    def in_plane(v):
        """体の変位 → 面の上の (横, 上)"""
        return (v[..., 0] if plane == "coronal" else v[..., 2]), v[..., 1]

    lung = np.isin(label, [IX["lung"], IX["fissure"]])
    cavity = lung | np.isin(label, [IX["pleural-space"], IX["diaphragm"], IX["tendon"]])

    # ---------------------------------------------------------------- 列ごとの肺尖と肺の底（断面）と、被験者の肺の底（いちばん下がる高さ）
    apex_s = np.full(W, np.nan)
    base_s = np.full(W, np.nan)
    for c in range(W):
        rows = np.nonzero(lung[:, c])[0]
        if len(rows) > 3:
            apex_s[c] = yy[rows.min()]
            base_s[c] = yy[rows.max()]
    has = np.isfinite(base_s)
    cols = np.arange(W)
    # 肺の無い列（縦隔・胸壁の外）は、となりの肺の列から
    for arr in (apex_s, base_s):
        arr[~has] = np.interp(cols[~has], cols[has], arr[has])
    apex_s = ndi.gaussian_filter1d(apex_s, 6)
    base_s = ndi.gaussian_filter1d(base_s, 6)
    APEX = float(np.nanmax(apex_s))
    # 肺尖は列ごとの上の端でなく、胸腔のいちばん上にそろえる（縦隔の上の気管のまわりも肺尖と同じく動かない）
    apex_s = np.maximum(apex_s, APEX - 0.04)

    ys = np.arange(0.98, 1.42, 0.0025)
    base_m = np.zeros(W)
    for c in range(W):
        _, dy = in_plane(sample(fields["lung"], body(np.full_like(ys, hh[c]), ys)))
        # 胸腔の高さ（下は断面の肺の底の 8cm 下まで）の中で、いちばん下がる所
        ok = (ys < APEX) & (ys > base_s[c] - 0.08)
        i = np.argmin(np.where(ok, dy, np.inf))
        base_m[c] = ys[i]
    base_m = ndi.gaussian_filter1d(base_m, 8)

    # ---------------------------------------------------------------- 胸腔の中の上下（列ごとに高さの割合で実測を読む）
    Hh, Yy = np.meshgrid(hh, yy)
    s = (Yy - base_s[None, :]) / (apex_s[None, :] - base_s[None, :])  # 0: 肺の底、1: 肺尖
    y_m = base_m[None, :] + np.clip(s, 0, 1) * (APEX - base_m[None, :])
    _, dy_lung = in_plane(sample(fields["lung"], body(Hh.ravel(), y_m.ravel())).reshape(H, W, 3))
    # 肺の底より下（横隔膜・腹の臓器）: 肺の底の下がりを受け、下へ行くほど減る
    depth = np.clip(base_s[None, :] - Yy, 0, None)
    at_base = in_plane(sample(fields["lung"], body(hh, base_m)))[1]
    at_base = ndi.gaussian_filter1d(at_base, 3)
    below = at_base[None, :] * (1 - 0.42 * smoothstep(0.0, 0.22, depth))
    blend = smoothstep(-0.006, 0.006, Yy - base_s[None, :])  # 1: 肺、0: 底より下
    dy_in = blend * dy_lung + (1 - blend) * below
    # 肺尖より上（首のつけ根・気管）は動かない
    dy_in *= 1 - smoothstep(APEX - 0.03, APEX + 0.01, Yy)
    dy_in = ndi.gaussian_filter(dy_in, 3)

    # ---------------------------------------------------------------- 胸壁（実測の胸郭の場をそのまま）
    wall = sample(fields["chest"], body(Hh.ravel(), Yy.ravel())).reshape(H, W, 3)
    dh_wall, dy_wall = in_plane(wall)
    dh_wall = ndi.gaussian_filter(dh_wall, 4)
    dy_wall = ndi.gaussian_filter(dy_wall, 4)

    # ---------------------------------------------------------------- 胸腔（と、その下へ続く腹腔）の左右・前後の端
    lo = np.full(H, np.nan)
    hi = np.full(H, np.nan)
    for r in range(H):
        cc = np.nonzero(cavity[r])[0]
        if len(cc):
            lo[r], hi[r] = hh[cc.min()], hh[cc.max()]
    rows = np.arange(H)
    ok = np.isfinite(lo)
    lo[~ok] = np.interp(rows[~ok], rows[ok], lo[ok])
    hi[~ok] = np.interp(rows[~ok], rows[ok], hi[ok])
    # 下（腹）へは急に狭くならない（1.2mm の画素で 0.04mm まで）
    for r in range(1, H):
        lo[r] = min(lo[r], lo[r - 1] + 0.00004 * DS)
        hi[r] = max(hi[r], hi[r - 1] - 0.00004 * DS)
    lo = ndi.gaussian_filter1d(lo, 10)
    hi = ndi.gaussian_filter1d(hi, 10)

    if plane == "coronal":
        # 真ん中（x = 0）から胸壁まで、胸壁の横の動きを割合で広げる
        R = np.where(Hh < 0, -lo[:, None], hi[:, None])
        R = np.maximum(R, 0.04)
        r = np.clip(np.abs(Hh) / R, 0, 1)
        wl = np.array([np.interp(lo[i], hh, dh_wall[i]) for i in range(H)])
        wr = np.array([np.interp(hi[i], hh, dh_wall[i]) for i in range(H)])
        dh_in = np.where(Hh < 0, wl[:, None], wr[:, None]) * r ** 1.2
        dist = np.minimum(Hh - lo[:, None], hi[:, None] - Hh)
    else:
        # 後ろの端（脊柱のそば）は動かず、前の端は胸の前の壁と同じだけ前へ
        span = np.maximum(hi - lo, 0.04)
        r = np.clip((Hh - lo[:, None]) / span[:, None], 0, 1)
        wf = np.array([np.interp(hi[i], hh, dh_wall[i]) for i in range(H)])
        wb = np.array([np.interp(lo[i], hh, dh_wall[i]) for i in range(H)])
        dh_in = wb[:, None] * (1 - r) + wf[:, None] * r
        dist = np.minimum(Hh - lo[:, None], hi[:, None] - Hh)
    # 境の帯は胸で 1.5cm、腹（肺の底より下）で 3.1cm（腹膜の上で内臓がすべる。斜めの境で狭いままだと深呼吸で縦につぶれた）
    band = BAND + 0.016 * smoothstep(1.17, 1.08, Yy)
    w_in = smoothstep(-0.001, band, dist)

    # 中が壁に沿ってすべる: 境の近くでは、胸壁との差の動きを壁の向き（接線）にそろえる。壁が斜めの所でまっすぐ下へずらすと、
    # 帯の中で縦につぶれ、深呼吸で折れ返った
    ins = ndi.gaussian_filter(((Hh > lo[:, None]) & (Hh < hi[:, None])).astype(float), 12)
    gy_, gx_ = np.gradient(ins)
    gy_ = -gy_  # 行は下向きなので、上を + に
    gl = np.hypot(gx_, gy_) + 1e-9
    nx, ny = gx_ / gl, gy_ / gl
    rel_h = dh_in - dh_wall
    rel_y = dy_in - dy_wall
    normal = rel_h * nx + rel_y * ny
    slide = 1 - smoothstep(band, 2.5 * band, dist)
    rel_h -= slide * normal * nx
    rel_y -= slide * normal * ny
    dh = dh_wall + w_in * rel_h
    dy = dy_wall + w_in * rel_y

    # 腹の前の壁と腹の臓器の前の所（矢状断）: 下がった内臓に押されて前へ（目安）
    if plane == "sagittal":
        belly = -0.24 * float(np.min(at_base)) * smoothstep(1.14, 1.06, Yy) * smoothstep(0.35, 1.0, r) * w_in
        belly += -0.24 * float(np.min(at_base)) * smoothstep(1.14, 1.06, Yy) * (1 - w_in) * (Hh > hi[:, None] - 0.01)
        dh = dh + ndi.gaussian_filter(belly, 4)

    # ---------------------------------------------------------------- 深呼吸で足す胸郭の広がり（2つめの形。深呼吸の吸い終わりで 1）
    # 安静呼吸は主に横隔膜で、胸壁はほとんど動かない（実測で横へ約 1mm）。深く吸うと外肋間筋・斜角筋・胸鎖乳突筋が肋骨と胸骨を引き上げ、
    # 胸郭が横（下の肋骨ほど大きい＝バケツの柄）・前（胸骨の高さ＝ポンプの柄）へ広がる。大きさは胸囲の差（深く吐く〜深く吸う 約 3〜5cm）の目安から:
    # 横へ 0.5cm・前へ 0.8cm・上へ 0.6cm。4DMRI は自由呼吸だけなので、この形は実測ではない
    yc = (Yy - OY) * 100
    rise = (0.3 + 0.55 * smoothstep(-18, -4, yc) * smoothstep(19, 8, yc)) / 0.85
    if plane == "coronal":
        lateral = (0.3 + 0.8 * smoothstep(17, 2, yc) * smoothstep(-24, -8, yc)) / 1.1
        rh = np.sign(Hh) * 0.005 * lateral * r ** 1.2
        ry = 0.006 * rise * (1 - w_in) * smoothstep(0.03, 0.13, np.abs(Hh))
    else:
        forward = (0.35 + 0.85 * smoothstep(-12, 2, yc) * smoothstep(19, 9, yc)) / 1.2
        rh = 0.008 * forward * r ** 1.2
        ry = 0.006 * rise * (1 - w_in) * r
    rh = ndi.gaussian_filter(rh, 3)
    ry = ndi.gaussian_filter(ry, 3)

    # 脊柱（椎体・椎間板）は動かない
    if plane == "coronal":
        # 脊柱の前の所（食道・大動脈・横隔膜の脚）は、心臓の下から 7.5cm かけてゆっくり止まる（短い間で止めると縦に押しつぶされて折れ返った）
        hold = (1 - smoothstep(0.024, 0.05, np.abs(Hh))) * smoothstep(1.20, 1.125, Yy)
        dh *= 1 - hold
        dy *= 1 - hold
        rh *= 1 - hold
        ry *= 1 - hold

    # ---------------------------------------------------------------- 格子へ（0.5cm・0.1mm の整数）
    gh = np.arange(F["h0"], F["h1"] + 1e-9, STEP)
    gy = np.arange(F["y0"], F["y1"] + 1e-9, STEP)
    ci = (gh - F["h0"]) / px - 0.5
    ri = (F["y1"] - gy) / px - 0.5
    RI, CI = np.meshgrid(ri, ci, indexing="ij")
    gdh = map_coordinates(dh, [RI, CI], order=1, mode="nearest")
    gdy = map_coordinates(dy, [RI, CI], order=1, mode="nearest")
    grh = map_coordinates(rh, [RI, CI], order=1, mode="nearest")
    gry = map_coordinates(ry, [RI, CI], order=1, mode="nearest")
    field = {
        "h0": round((F["h0"] - F["h_origin"]) * 100, 3), "y0": round((F["y0"] - OY) * 100, 3), "step": STEP * 100,
        "nh": len(gh), "ny": len(gy),
        # 行（y）ごとに横（h）の順。0.1mm の整数
        "dh": np.round(gdh * 1e4).astype(int).ravel().tolist(),
        "dy": np.round(gdy * 1e4).astype(int).ravel().tolist(),
        # 深呼吸で足す胸郭の広がり
        "rh": np.round(grh * 1e4).astype(int).ravel().tolist(),
        "ry": np.round(gry * 1e4).astype(int).ravel().tolist(),
    }
    # 確かめる値（mm）
    def at(h, y):
        c = int((h - F["h0"]) / px)
        rr = int((F["y1"] - y) / px)
        return [round(float(dh[rr, c]) * 1000, 1), round(float(dy[rr, c]) * 1000, 1)]
    rep = {"肺尖の高さ": round(APEX, 3), "いちばん下がる（mm）": round(float(dy.min()) * 1000, 1)}
    if plane == "coronal":
        for name, x in (("右のドーム", -0.075), ("左のドーム", 0.075), ("真ん中", 0.0)):
            c = int((x - F["h0"]) / px)
            rep[name] = {"肺の底の高さ": round(float(base_s[c]), 3), "下がり（mm）": round(float(at_base[c]) * 1000, 1)}
        rep["右の胸壁（肋骨のあたり, y=1.17）"] = at(-0.150, 1.17)
        rep["左の胸壁（y=1.17）"] = at(0.150, 1.17)
        rep["肺尖（-0.05, 1.36）"] = at(-0.05, 1.36)
        rep["椎体（0, 1.08）"] = at(0.0, 1.08)
        rep["肝臓（-0.08, 1.10）"] = at(-0.08, 1.10)
    else:
        for name, z in (("後ろの肺底", 0.03), ("真ん中", 0.09), ("前の肺底", 0.15)):
            c = int((z - F["h0"]) / px)
            rep[name] = {"肺の底の高さ": round(float(base_s[c]), 3), "下がり（mm）": round(float(at_base[c]) * 1000, 1)}
        rep["胸の前の壁（z=hi, y=1.22）"] = at(float(np.interp(1.22, yy[::-1], hi[::-1])) + 0.01, 1.22)
        rep["腹の前の壁（y=1.03）"] = at(float(np.interp(1.03, yy[::-1], hi[::-1])) + 0.012, 1.03)
        rep["背中（z=lo-1cm, y=1.2）"] = at(float(np.interp(1.2, yy[::-1], lo[::-1])) - 0.01, 1.2)
    np.save(os.path.join(RAW, f"field-{plane}.npy"), np.stack([dh, dy]))
    return field, rep


if __name__ == "__main__":
    main()
