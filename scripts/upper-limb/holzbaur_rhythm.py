"""Holzbaur ら 2005 の上肢の模型（Stanford-VA upper limb model。BSD-3。Lee ら 2015 の 2nd Hand model〈MIT〉に入っている版）を
OpenSim で動かし、肩の挙上の角度ごとの鎖骨・肩甲骨の向きと位置（胸郭の座標）と、上腕骨の向きの決め方（挙上の面・挙上・回旋の軸）を
data-raw/upper-limb/holzbaur-rhythm.json に書く。

肩甲上腕リズム（鎖骨と肩甲骨が腕の挙上についていく）は Holzbaur の模型では de Groot & Brand 2001 の回帰で、
挙上の角度 shoulder_elv だけで決まる（挙上の面・回旋にはよらない）。scripts/upper-limb/arm.py がこの表で
Seth ら 2019 の肩（肩甲骨が胸郭の上を自由に動く）の肩甲骨と鎖骨の角度を解く。

使い方: data-raw/upper-limb/venv/bin/python scripts/upper-limb/holzbaur_rhythm.py（opensim 4.6。scripts/fetch-sources.sh で取る）
"""
from __future__ import annotations

import json
import math
import os
import sys

import xml.etree.ElementTree as ET

import numpy as np
import opensim as osim

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/upper-limb")
OSIM = os.path.join(RAW, "motor/vendor/lee2015/Model/2nd_Hand_Model_An_attachments.osim")
OUT = os.path.join(RAW, "holzbaur-rhythm.json")


def rot(t: osim.Transform) -> np.ndarray:
    R = t.R()
    return np.array([[R.get(i, j) for j in range(3)] for i in range(3)])


def pos(t: osim.Transform) -> np.ndarray:
    p = t.p()
    return np.array([p.get(i) for i in range(3)])


def load() -> osim.Model:
    """Lee の模型を読む。OpenSim 4.6 は関数の無い関節の軸（座標の名前だけがある軸）を回さないので、恒等の関数を足す
    （OpenSim の古い版の意味。Holzbaur の shoulder1 の r2〈挙上の面を打ち消す回転〉と有頭骨の2つの軸がそう）"""
    root = ET.parse(OSIM).getroot()
    for axis in root.iter("TransformAxis"):
        if (axis.findtext("coordinates") or "").strip() and not any(child.get("name") == "function" for child in axis):
            ET.SubElement(ET.SubElement(axis, "LinearFunction", name="function"), "coefficients").text = "1 0"
    path = os.path.join(RAW, "gen/lee2015-identities.osim")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    ET.ElementTree(root).write(path)
    # 骨の形のフォルダー（読まなくてよいが、無いと警告が出る）
    geometry = os.path.join(os.path.dirname(path), "Geometry")
    if not os.path.exists(geometry):
        os.symlink(os.path.join(os.path.dirname(OSIM), "Geometry"), geometry)
    return osim.Model(path)


def main() -> None:
    m = load()
    s = m.initSystem()
    cs = m.getCoordinateSet()
    bodies = {n: m.getBodySet().get(n) for n in ("thorax", "clavicle", "scapula", "humerus")}

    def place(angles: dict[str, float]) -> dict[str, tuple[np.ndarray, np.ndarray]]:
        for name in ("elv_angle", "shoulder_elv", "shoulder_rot"):
            cs.get(name).setValue(s, math.radians(angles.get(name, 0.0)), False)
        m.assemble(s)
        m.realizePosition(s)
        T = bodies["thorax"].getTransformInGround(s)
        Rt, pt = rot(T), pos(T)
        out = {}
        for n, b in bodies.items():
            X = b.getTransformInGround(s)
            out[n] = (Rt.T @ rot(X), Rt.T @ (pos(X) - pt))
        return out

    table = []
    for e in range(0, 181, 2):
        p = place({"shoulder_elv": e})
        table.append({"elevation": e, **{n: {"R": p[n][0].round(6).tolist(), "p": p[n][1].round(6).tolist()} for n in ("clavicle", "scapula")}})
    # 上腕骨の向きの決め方: 挙上の面（胸郭の縦の軸のまわり）・挙上（面に直角な軸）・回旋（上腕骨の長軸）を、安静位の上腕骨の座標で
    rest = place({})["humerus"][0]

    def humerus(a: dict[str, float]) -> np.ndarray:
        return place(a)["humerus"][0]

    # 胸郭に対する上腕骨の回転 R(a) = 上腕骨(a) · 上腕骨(0)ᵀ。回転の軸を取り出す
    def axis_of(R: np.ndarray) -> np.ndarray:
        w = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
        return w / np.linalg.norm(w)

    elv_axis = axis_of(humerus({"shoulder_rot": 30}) @ rest.T)  # 回旋（挙上 0 では長軸＝挙上の面の軸）
    # 挙上の軸（挙上の面 0 で、上腕骨の胸郭に対する回転から）
    ev_axis = axis_of(humerus({"shoulder_elv": 30}) @ rest.T)

    def model(a: dict[str, float]) -> np.ndarray:
        def rotm(axis, deg):
            t = math.radians(deg)
            K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
            return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K
        p, e, r = a.get("elv_angle", 0), a.get("shoulder_elv", 0), a.get("shoulder_rot", 0)
        return rotm(elv_axis, p) @ rotm(ev_axis, e) @ rotm(elv_axis, -p) @ rotm(elv_axis, r)

    rng = np.random.default_rng(1)
    worst = 0.0
    for _ in range(200):
        a = {"elv_angle": rng.uniform(-60, 120), "shoulder_elv": rng.uniform(0, 150), "shoulder_rot": rng.uniform(-80, 20)}
        err = np.abs(humerus(a) @ rest.T - model(a)).max()
        worst = max(worst, float(err))
    print(f"挙上の面・回旋の軸 {elv_axis.round(4)}、挙上の軸 {ev_axis.round(4)}、式との差（回転行列の要素）最大 {worst:.2e}")
    if worst > 1e-3:
        sys.exit("上腕骨の向きの式が模型と合わない")
    out = {
        "source": "Holzbaur KRS, Murray WM, Delp SL 2005 (Stanford-VA upper limb model, BSD-3-Clause), as in Lee JH et al. 2015 2nd Hand model (MIT)",
        "frame": "thorax (x forward, y up, z right)",
        "elvAxis": elv_axis.round(6).tolist(), "evAxis": ev_axis.round(6).tolist(),
        "humerusRest": rest.round(6).tolist(),
        "rhythm": table,
    }
    with open(OUT, "w") as f:
        json.dump(out, f)
    print(f"{os.path.relpath(OUT, ROOT)}: 挙上 0〜180° の {len(table)} 点")


if __name__ == "__main__":
    main()
