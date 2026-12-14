# 膀胱の中のつくり（排尿筋・膀胱三角・尿管口・内尿道口・内尿道括約筋）と、膀胱の壁を斜めに貫く尿管の終わりの形を作る（模型とピンの欠け 段階4 その1）。
# 元の形は scripts/bladder/export.mjs が data-raw/bladder/input.json に書く（BodyParts3D の膀胱・尿管・尿道・前立腺、女性の尿道、
# HuBMAP の Human Reference Atlas〈HRA〉の男性の膀胱を BodyParts3D の膀胱に合わせたもの。m）。
# 使い方: python3 scripts/bladder/bladder.py [--check]（--check は確かめる断面の画像を data-raw/bladder/ に書く）
# 出力: data-raw/bladder/parts.json（部品ごとの形。m）。scripts/made/index.mjs が BodyParts3D の部品として読む（元はどれも CC BY 4.0）。
#
# 考え方（0.5mm のボクセルで決める。部品は互いに重ならない）:
# - 膀胱の壁: BodyParts3D の膀胱の外の面から WALL の厚さ。中（膀胱の内腔）はくりぬく。BodyParts3D の膀胱は尿がたまって少しふくらんだ形
#   （高さ約 40mm・幅約 68mm）なので、壁は尿をためたときの厚さにした。
# - 内尿道口: 尿道（男性の尿道の上の端。女性の尿道もほぼ同じ所から始まる）の上の端から、膀胱の内腔の底まで、半径 NECK_R の穴を開ける。
#   穴のまわりの、内腔に面した厚さ MUCOSA の輪が内尿道口。
# - 内尿道括約筋: 穴を囲む、軸から SPHINCTER_R までの壁（膀胱頚）で、内腔の底から SPHINCTER_UP より下。内面の層（TRIGONE_T）より深い所。
# - 尿管口: 膀胱の後ろの壁の内面で、正中から ORIFICE_X・内尿道口から ORIFICE_D の点（膀胱三角は1辺 約 3cm のほぼ正三角形。
#   HRA の男性の膀胱〈Visible Human〉を合わせると尿管口は約 44mm 離れて壁の高い所に来るが、膀胱の形が違って合わせのずれが 3mm あるので目安にとどめた）。
#   穴（半径 ORIFICE_R）のまわりの、内腔に面した厚さ MUCOSA の輪が尿管口。
# - 尿管の壁内部: BodyParts3D の尿管は膀胱の中まで入りこんでいる（右は内腔の中を 20mm、左は 8mm）。膀胱の外の面を横切る所から、
#   壁の真ん中を斜めに内側下へ進んで尿管口に出る管（半径 URETER_R）にし、内腔の中の部分は消す（尿管の部品を同じ名前の形で置きかえる）。
#   管は壁（排尿筋）の中に重ねる（壁から削るのは尿管口のまわり CARVE だけ）。
# - 膀胱三角: 左右の尿管口と内尿道口を結ぶ三角（三角の面から TRIGONE_D 以内）の、内腔に面した厚さ TRIGONE_T の層。
# - 排尿筋: 残りの壁。部品の名前は BodyParts3D の膀胱と同じ "Urinary bladder"（置きかえる）。
import json
import os
import sys

import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "perineum"))
import perineum as P  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "bladder")
CHECK = "--check" in sys.argv
H = P.H  # 0.5mm
BOX = ((-48.0, 768.0, 42.0), (48.0, 848.0, 140.0))
WALL = 3.5  # 膀胱の壁の厚さ（mm）
MUCOSA = 1.0  # 内尿道口・尿管口の輪の厚さ（内腔の面から、mm）
NECK_R = 1.6  # 内尿道口の穴の半径（mm）
SPHINCTER_R = 7.5  # 内尿道括約筋の広さ（穴の軸から、mm）
SPHINCTER_UP = 4.0  # 内尿道括約筋の上の端（内腔の底から、mm）
ORIFICE_R = 1.1  # 尿管口の穴の半径（mm）
ORIFICE_X = 15.0  # 尿管口の正中からの距離（mm）
ORIFICE_D = 28.0  # 尿管口から内尿道口までの距離（mm）
RING = 2.6  # 尿管口・内尿道口の輪の外の半径（mm）
URETER_R = 1.1  # 壁の中を通る尿管の半径（mm）
END = 0.7  # 尿管の管の先を内腔の面からこれだけ奥で終える（mm。尿管口の穴の奥に見える）
CARVE = 3.5  # 壁から尿管の管を削るのは尿管口からこの距離まで（mm。ほかは壁の中に重ねる。削ると壁の内の面が薄くなって切れ目ができる）
INTRAMURAL = 0.5  # 尿管が壁の中を通る深さ（外の面から壁の厚さの割合）
TRIGONE_T = 1.2  # 膀胱三角の層の厚さ（mm）
TRIGONE_D = 7.0  # 膀胱三角の面からの広さ（mm）
TRIGONE_MARGIN = 1.0  # 三角を尿管口・内尿道口の点より外へ広げる幅（mm）


def log(*a):
    print(*a, flush=True)


def mm(m):
    return np.array(m["positions"], float).reshape(-1, 3) * 1000.0, np.array(m["indices"], np.int64).reshape(-1, 3)


def centerline(V, step=1.0):
    """管の形の中心の線（y の高さごとの点の平均、上から下へ）。尿管は膀胱の近くでは斜めなので、点を道のりで並べ直す"""
    ys = np.arange(V[:, 1].min(), V[:, 1].max() + step, step)
    C = []
    for y in ys:
        s = V[np.abs(V[:, 1] - y) < step * 0.75]
        if len(s) >= 3:
            C.append(s.mean(0))
    return np.array(C[::-1])


def sample(f, g, pts):
    """場 f の点 pts（mm）での値（線形補間）"""
    q = (np.asarray(pts) - g.lo) / H - 0.5
    return ndi.map_coordinates(f, q.T, order=1, mode="nearest")


def settle(path, want, f, g, iterations=25):
    """道すじの点を、場 f の値が want になる所へ勾配にそって動かす（両端の点も）"""
    path = path.copy()
    e = np.eye(3) * H
    for _ in range(iterations):
        v = sample(f, g, path)
        grad = np.stack([(sample(f, g, path + e[k]) - sample(f, g, path - e[k])) / (2 * H) for k in range(3)], 1)
        gn = np.maximum(np.linalg.norm(grad, axis=1, keepdims=True), 1e-6)
        step = np.clip(want - v, -0.6, 0.6)[:, None]
        path = path + grad / gn * step / gn
    return path


def main():
    data = json.load(open(os.path.join(DIR, "input.json")))
    g = P.Grid(*BOX)
    X, Y, Z = g.coords()
    B = g.solid(data["bladder"])
    lumen = P.erode(B, WALL)
    lumen = P.largest(lumen)
    wall = B & ~lumen
    log(f"膀胱 {B.sum() * H ** 3:.0f} mm³、内腔 {lumen.sum() * H ** 3:.0f} mm³、壁 {wall.sum() * H ** 3:.0f} mm³")

    # 内腔の面（内腔に接する壁のボクセル）までの距離
    d_lumen = P.edt(~lumen)  # 内腔の外での内腔までの距離

    # ---- 内尿道口と内尿道括約筋
    Vu, _ = mm(data["urethra"][0])
    top = Vu[np.argsort(-Vu[:, 1])[:12]].mean(0)
    low = Vu[(Vu[:, 1] < top[1] - 3) & (Vu[:, 1] > top[1] - 7)].mean(0)
    axis = P.unit(top - low)
    # 内腔の底: 軸の上で内腔に入る所
    t = 0.0
    while True:
        q = g.index(top + axis * t)
        if lumen[tuple(q)]:
            break
        t += 0.25
        if t > 30:
            raise SystemExit("尿道の軸の上に膀胱の内腔がありません")
    mouth = top + axis * t
    log(f"尿道の上の端 {top.round(1)}、軸 {axis.round(2)}、内腔の底（内尿道口）{mouth.round(1)}（{t:.1f}mm 上）")
    R = np.stack([X, Y, Z], -1) - top
    along = R @ axis
    radial = np.linalg.norm(R - along[..., None] * axis, axis=-1)
    hole = (radial < NECK_R) & (along > -1.0) & (along < t + 1.0)
    neck_hole = hole & B
    lumen |= neck_hole
    wall &= ~neck_hole
    d_lumen = P.edt(~lumen)
    sphincter = wall & (radial < SPHINCTER_R) & (along < t + SPHINCTER_UP)
    iuo = sphincter & (d_lumen <= MUCOSA) & (radial < RING + NECK_R) & (along > t - 2.0)
    # 括約筋は壁の中。膀胱の内面の層（膀胱三角・排尿筋の面）には出さない
    sphincter &= ~iuo & ~((d_lumen <= TRIGONE_T) & (radial > NECK_R + 1.2))

    # ---- 尿管口: 膀胱の後ろの壁の内面で、正中から ORIFICE_X、内尿道口から ORIFICE_D の所
    face = wall & (d_lumen <= H * 1.01)
    fpts = g.lo + (np.argwhere(face) + 0.5) * H
    orifice = {}
    for side in (-1, 1):
        cand = fpts[(np.abs(fpts[:, 0] - side * ORIFICE_X) < 0.6) & (fpts[:, 2] < mouth[2] - 6)]
        j = np.argmin(np.abs(np.linalg.norm(cand - mouth, axis=1) - ORIFICE_D))
        orifice[side] = cand[j]
        log(f"尿管口 {'右左'[side > 0]}: {cand[j].round(1)}")
    log(f"尿管口の間 {np.linalg.norm(orifice[1] - orifice[-1]):.1f}mm、内尿道口まで 右 {np.linalg.norm(orifice[-1] - mouth):.1f}・左 {np.linalg.norm(orifice[1] - mouth):.1f}mm")

    # ---- 尿管の壁内部の管
    d_field = ndi.gaussian_filter(P.signed(B), 1.0)  # 外の面からの距離（中で正、mm）
    ureters = {}
    tunnels = np.zeros_like(B)
    for m in data["ureter"]:
        side = -1 if m["name"].lower().startswith("right") else 1
        Vt, Ft = mm(m)
        C = centerline(Vt[Vt[:, 1] > orifice[side][1] - 20])
        inside = B[tuple(g.index(C).T)] & ((C >= g.lo) & (C < g.lo + np.array(g.shape) * H)).all(1)
        k = int(np.argmax(inside))  # 上から来て初めて膀胱に入る所
        entry = C[k]
        log(f"尿管 {'右左'[side > 0]}: 膀胱の外の面を横切る所 {entry.round(1)}、中の点 {inside.sum()}")
        # 外の面の点から尿管口まで、壁の深さ INTRAMURAL の所を通る道すじ（尿管口の手前 15% で内腔の面へ下りる）。
        # 曲がった壁の上の線をならすと内側へ寄るので、ならすたびに外の面からの距離の場へ置き直す
        depth = WALL * INTRAMURAL
        n = 48
        S = np.linspace(0, 1, n + 1)
        want = np.where(S < 0.85, depth, depth + (WALL - END - depth) * (S - 0.85) / 0.15)
        path = entry[None] * (1 - S[:, None]) + orifice[side][None] * S[:, None]
        for _ in range(4):
            path = settle(path, want, d_field, g)
            path[1:-1] = P.smooth_curve(path, 2, 2)[1:-1]
        path = settle(path, want, d_field, g)
        path = np.concatenate([[C[max(k - 3, 0)]], path])  # 少し外（膀胱の外の尿管の中）から始めて、残す尿管と重ねる
        log(f"  壁の中の深さ {np.round(sample(d_field, g, path[1:])[[0, n // 4, n // 2, 3 * n // 4, n]], 2)}mm、長さ {np.linalg.norm(np.diff(path[1:], axis=0), axis=1).sum():.1f}mm")
        ureters[side] = (entry, path, Vt, Ft, k, C)
        tube_mask = P.mesh_mask(g, *P.tube(path, URETER_R, sides=16))
        tunnels |= tube_mask & (np.linalg.norm(np.stack([X, Y, Z], -1) - orifice[side], axis=-1) < CARVE)
    wall &= ~tunnels

    # 尿管口の輪
    uo = {}
    for side in (-1, 1):
        dd = np.linalg.norm(np.stack([X, Y, Z], -1) - orifice[side], axis=-1)
        uo[side] = wall & (d_lumen <= MUCOSA) & (dd < RING + ORIFICE_R) & ~iuo
    # ---- 膀胱三角
    A, Bp, Cp = orifice[-1], orifice[1], mouth
    nrm = P.unit(np.cross(Bp - A, Cp - A))
    cen = (A + Bp + Cp) / 3
    Q = np.stack([X, Y, Z], -1)
    dist_plane = (Q - cen) @ nrm
    # 三角の中か（面へ写した点の重心座標）。辺から外へ TRIGONE_MARGIN 広げる
    def bary_inside(Q):
        v0, v1 = Bp - A, Cp - A
        v2 = Q - A
        d00, d01, d11 = v0 @ v0, v0 @ v1, v1 @ v1
        d20, d21 = v2 @ v0, v2 @ v1
        den = d00 * d11 - d01 * d01
        v = (d11 * d20 - d01 * d21) / den
        w = (d00 * d21 - d01 * d20) / den
        u = 1 - v - w
        return u, v, w
    u, v, w = bary_inside(Q)
    h = 2 * np.linalg.norm(np.cross(Bp - A, Cp - A)) / np.array([np.linalg.norm(Cp - Bp), np.linalg.norm(Cp - A), np.linalg.norm(Bp - A)])
    marg = TRIGONE_MARGIN / h
    in_tri = (u > -marg[0]) & (v > -marg[1]) & (w > -marg[2])
    trigone = wall & (d_lumen <= TRIGONE_T) & in_tri & (np.abs(dist_plane) < TRIGONE_D) & ~iuo & ~uo[-1] & ~uo[1] & ~sphincter
    detrusor = wall & ~trigone & ~uo[-1] & ~uo[1] & ~iuo & ~sphincter
    for k, m in (("排尿筋", detrusor), ("膀胱三角", trigone), ("内尿道口", iuo), ("内尿道括約筋", sphincter), ("尿管口 右", uo[-1]), ("尿管口 左", uo[1])):
        log(f"  {k}: {m.sum() * H ** 3:.0f} mm³")

    if CHECK:
        Vp = data["prostate"]
        pros = g.solid(Vp)
        ure = g.solid(data["urethra"])
        uret = g.solid(data["ureter"])
        layers = [(pros, (150, 120, 200), 1.0), (ure, (240, 240, 60), 1.0), (uret & ~B, (230, 170, 40), 1.0), (detrusor, (200, 130, 120), 1.0),
                  (trigone, (240, 190, 200), 1.0), (sphincter, (150, 60, 60), 1.0), (iuo, (255, 255, 255), 1.0),
                  (uo[-1] | uo[1], (30, 160, 230), 1.0), (tunnels, (230, 170, 40), 1.0), (uret & lumen, (255, 0, 0), 0.5)]
        check(g, layers, "bladder", [(0, x) for x in (0, -10, 10, round(orifice[-1][0]), round(orifice[1][0]), -28, 28)] +
              [(1, y) for y in (792, 795, 800, 806, 812, 818, 824)] + [(2, z) for z in (60, 65, 70, 75, 82)])

    parts = []
    parts.append(("XB_urinary_bladder", "Urinary bladder", detrusor, 0.8))
    parts.append(("XB_trigone_of_bladder", "trigone of bladder", trigone, 0.6))
    parts.append(("XB_internal_urethral_orifice", "internal urethral orifice", iuo, 0.5))
    parts.append(("XB_internal_urethral_sphincter", "internal urethral sphincter", sphincter, 0.6))
    # 左右の尿管口は1つの部品（左右の名前の部品があると、膀胱の語の中心と大きさが右の部品のものになる）
    parts.append(("XB_ureteric_orifice", "ureteric orifice", uo[-1] | uo[1], 0.5))
    out = []
    for pid, name, mask, sigma in parts:
        V, F = P.keep_big(*P.mesh_field(P.field(mask, sigma), g), min_faces=30)
        log(f"  {name}: {len(V)} 点 {len(F)} 三角形")
        out.append((pid, name, V, F))
    # 尿管: 膀胱の中の三角形を消し、壁の中の管をつなぐ
    for side in (-1, 1):
        entry, path, Vt, Ft, k, C = ureters[side]
        qi = g.index(Vt)
        ok = ((Vt >= g.lo) & (Vt < g.lo + np.array(g.shape) * H)).all(1)
        inB = np.zeros(len(Vt), bool)
        inB[ok] = P.dilate(B, 0.6)[tuple(qi[ok].T)]
        # 入口より下流（道のりで入口より先）の点も消す
        keepF = ~inB[Ft].any(1)
        Vk, Fk = P.compact(Vt, Ft[keepF])
        Vtube, Ftube = P.tube(path, URETER_R, sides=16)
        V, F = P.join((Vk, Fk), (Vtube, Ftube))
        name = "Right ureter" if side < 0 else "Left ureter"
        out.append(("XB_" + name.lower().replace(" ", "_"), name, V, F))
        log(f"  {name}: 元の三角形 {len(Ft)} → {len(Fk)}、壁の中の管 {len(Ftube)}")
    ERROR = {"Urinary bladder": 0.00005, "Right ureter": 0.00003, "Left ureter": 0.00003}
    json.dump({"about": "膀胱の中のつくりと、膀胱の壁を貫く尿管の終わり（scripts/bladder/bladder.py）",
               "parts": [{"id": pid, "name": name, "error": ERROR.get(name, 0.00003),
                          "positions": [round(float(x), 6) for x in (V / 1000.0).ravel()], "indices": [int(i) for i in F.ravel()]}
                         for pid, name, V, F in out]}, open(os.path.join(DIR, "parts.json"), "w"))
    log("書いた", os.path.join(DIR, "parts.json"), len(out), "部品")


def check(g, layers, tag, cuts):
    """断面: 矢状断（x）・横断（y）・前頭断（z）。layers は [(mask, 色, 濃さ)]（下から順に塗る）"""
    for axis, at in cuts:
        k = int((at - g.lo[axis]) / H)
        if not 0 <= k < g.shape[axis]:
            continue
        r, c = {0: (1, 2), 1: (2, 0), 2: (1, 0)}[axis]
        img = np.full((g.shape[r], g.shape[c], 3), 250, np.uint8)
        for m, col, alpha in layers:
            sl = np.take(m, k, axis=axis)
            sl = sl if [a for a in range(3) if a != axis] == [r, c] else sl.T
            img[sl] = (alpha * np.array(col) + (1 - alpha) * img[sl]).astype(np.uint8)
        for i in range(img.shape[0]):
            if int((g.lo[r] + i * H) // 10) != int((g.lo[r] + (i + 1) * H) // 10):
                img[i, ::4] = (120, 120, 200)
        for j in range(img.shape[1]):
            if int((g.lo[c] + j * H) // 10) != int((g.lo[c] + (j + 1) * H) // 10):
                img[::4, j] = (120, 120, 200)
        name = f"check-{tag}-{'xyz'[axis]}{at:g}.png"
        if axis == 1:
            P.save(img[::-1], name, 3)
        else:
            P.save(img[::-1, ::-1] if axis == 0 else img[::-1], name, 3)


if __name__ == "__main__":
    P.DIR = DIR
    main()
