# 内耳の素材 IE-Map（Ahmadi ほか、Scientific Reports 2021、CC BY 4.0。https://zenodo.org/records/10625570）を読み、アプリの体の位置に置く。
# 健康な63人・126耳の MRI から作った平均の形で、骨迷路の輪郭（液の入る所）・蝸牛の2つの階・らせんの帯・膜迷路の部品がある
# （膜迷路の部品 ls_Hsapiens_* の元は David ほか 2016、CC BY 4.0）。scripts/fetch-sources.sh が data-raw/ear/iemap/ に取る。
# 素材は右の耳、mm、RAS（x＝右・y＝前・z＝上）。
# 置き方: 右の耳は PLACE（回転と倍率と移動）。前のアプリの内耳と側頭骨・アブミ骨に合う向きを ICP で求めた値で、形そのものは素材のまま（倍率 1.054）。
# 左の耳は、耳小骨と鼓膜の左右の置き方のちがい（回転と移動だけ）を足して、左右を反転した向きのまま返す（ear.py が反転して戻す）。
import os

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIR = os.path.join(ROOT, "data-raw", "ear", "iemap")
SCALE = 1.0538938119619843
ROT = np.array([[-0.83281094, -0.46049504, 0.30719741], [0.1382707, 0.36430812, 0.92095646], [-0.53601039, 0.80945902, -0.23972682]])
MOVE = np.array([-36.04803543, 1507.96422078, 84.19613483])
FILES = {
    "labyrinth": "segT2_th1.07_Otsu", "scala_tympani": "seg_coch_inner_scala_tympani", "scala_vestibuli": "seg_coch_inner_scala_vestibuli",
    "cupula": "seg_coch_inner_cupula", "cochlea": "mesh_david_cochlea", "sacculus": "mesh_david_sacculus",
    **{k: f"ls_Hsapiens_{k}" for k in ("utricle", "UCp", "Sa", "Aa", "Sp", "Ap", "Sl", "Al", "SC", "CCa", "CCp")},
    **{f"{c}_{w}": f"ls_Hsapiens_{c}_Cup_{w}" for c in ("Ant", "Lat", "Post") for w in ("Wall", "Duct", "Ut")},
}


def read_vtk(path):
    """古い形の VTK（BINARY・POLYDATA・三角形だけ）を読む"""
    b = open(path, "rb").read()
    i = b.index(b"POINTS")
    n = int(b[i:b.index(b"\n", i)].split()[1])
    o = b.index(b"\n", i) + 1
    P = np.frombuffer(b, ">f4", n * 3, o).reshape(-1, 3).astype(float)
    i = b.index(b"POLYGONS", o + n * 12)
    _, k, size = b[i:b.index(b"\n", i)].split()
    F = np.frombuffer(b, ">i4", int(size), b.index(b"\n", i) + 1)
    if int(size) != 4 * int(k) or (F[::4] != 3).any():
        raise SystemExit(f"{path}: 三角形だけの面ではありません")
    return P, F.reshape(-1, 4)[:, 1:].astype(np.int64)


def rigid(A, B):
    """点の組 A → B の回転と移動"""
    a, b = A.mean(0), B.mean(0)
    U, _, Vt = np.linalg.svd((A - a).T @ (B - b))
    R = (Vt.T * [1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T
    return R, b - R @ a


def place(ossicles):
    """ossicles: 名前 → (右の点, 置く側の点)。返り値: 名前 → (点 mm, 三角形)"""
    R, t = rigid(np.vstack([a for a, _ in ossicles.values()]), np.vstack([b for _, b in ossicles.values()]))
    out = {}
    for name, file in FILES.items():
        path = os.path.join(DIR, file + ".vtk")
        if not os.path.exists(path):
            raise SystemExit(f"{path} がありません。scripts/fetch-sources.sh で取ります")
        P, F = read_vtk(path)
        P = SCALE * P @ ROT.T + MOVE
        A, B, C = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]
        if np.einsum("ij,ij->i", A, np.cross(B, C)).sum() < 0:
            F = F[:, ::-1]  # 面の向きを外へそろえる
        out[name] = (P @ R.T + t, F)
    return out
