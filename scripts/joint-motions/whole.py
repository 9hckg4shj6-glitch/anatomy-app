"""体全体で体重を支える動き（solve.py が使う。docs/動きの図鑑.md「動きの種類を広げる」）: いすから立ち上がる・段を上がって下りる・かがんで物を持ち上げる。

solve.py の stand_pose・single_pose は前傾をくり返しでならして求めるので、膝を深く曲げると収束しない。ここでは
「重心が、足（両足に分けて立つときは体重の割合で分けた点）の真上に来る」「左足が決めた所にある」を式のまま解く。
脚は MyoLeg、かがんで物を持ち上げる動きの背中は MyoTorso（同じ前傾で傾けた重力）で、筋の活動は solve.py と同じ静的最適化。
"""
from __future__ import annotations

import json
import math
import os

import mujoco
import numpy as np
from scipy.optimize import least_squares, lsq_linear

import axial

G = 9.81
BODY_MASS = 70.0
# 上半身（頭・腕・体幹。体重の 0.62）の重心と、肩（物を下げた腕の付け根）の、骨盤からの高さ（m）。solve.py の lean_for と同じ
HAT, HAT_UP, SHOULDER_UP = 0.62 * BODY_MASS, 0.33, 0.47


def seg(seconds: float, to: dict[str, float], key: str) -> dict:
    return {"seconds": seconds, "to": to, "key": key}


# _on: 脚にかかる体重の割合（0＝いすの座面が受けている）、_up: 前傾の割合（1＝重心が足の真上）、_share: 右脚にかかる体重の割合、
# _foot: 左足の道すじ（0＝床、1＝段の上で右足の横）、_hold: 手に物の重さがかかっている割合
MOTIONS = [
    {
        # いすに浅く腰かけ、足を少し引き、体を前へ倒して重心を足の上へ移してから、立ち上がる・ゆっくり座る。両脚で半分ずつ
        "id": "sit-stand", "model": "legs", "whole": "chair", "both": True, "supported": ["hip_rotation_r"],
        "start": {"knee_angle_r": 80, "ankle_angle_r": 15, "_on": 0.0, "_up": 0.0},
        "segments": [seg(1.2, {"_up": 1.0, "_on": 0.35}, "lean"), seg(0.5, {"_on": 1.0, "knee_angle_r": 74, "ankle_angle_r": 16}, "off"),
                     seg(1.4, {"knee_angle_r": 3, "ankle_angle_r": 0}, "rise"), seg(0.7, {}, "stand"),
                     seg(2.0, {"knee_angle_r": 74, "ankle_angle_r": 16}, "sit"), seg(0.5, {"_on": 0.35, "knee_angle_r": 80, "ankle_angle_r": 15}, "land"),
                     seg(1.0, {"_up": 0.0, "_on": 0.0}, "back")],
    },
    {
        # 右足を 16 cm の段にのせ、体重を右脚へ移し、右脚1本で体を持ち上げて左足を段の上へ。次に左足を後ろの床へゆっくり下ろす
        "id": "step-up", "model": "legs", "whole": "step", "height": 0.16, "behind": 0.2,
        "start": {"knee_angle_r": 72, "ankle_angle_r": 17, "_share": 0.35, "_foot": 0.0},
        "segments": [seg(1.0, {"_share": 1.0, "ankle_angle_r": 21}, "shift"), seg(1.6, {"knee_angle_r": 6, "ankle_angle_r": 2, "_foot": 1.0}, "up"), seg(0.8, {}, "top"),
                     seg(2.0, {"knee_angle_r": 72, "ankle_angle_r": 21, "_foot": 0.0}, "down"), seg(1.0, {"_share": 0.35, "ankle_angle_r": 17}, "back")],
    },
    {
        # 背中をまっすぐに保ったまま、股関節から体を倒して、15 kg のバーベルを膝の高さまで下ろし、体を起こして持ち上げる
        "id": "lift", "model": "legs", "whole": "lift", "both": True, "supported": ["hip_rotation_r"], "plate": 15.0, "cop": 0.5,
        "start": {"knee_angle_r": 3, "ankle_angle_r": 0},
        "segments": [seg(1.8, {"knee_angle_r": 52, "ankle_angle_r": 7}, "lower"), seg(0.6, {}, "bottom"), seg(1.6, {"knee_angle_r": 3, "ankle_angle_r": 0}, "lift"), seg(0.8, {}, "stand")],
    },
    # ---- 2026-12-31 に足した動き
    {
        # まっすぐ立ったまま、体を1本の棒のように足首から前へ傾ける・戻す、後ろへ傾ける・戻す。_cop は体重をのせる点（踵 0 〜 足の指の付け根 1）
        "id": "sway", "model": "legs", "whole": "sway", "both": True, "supported": ["hip_adduction_r", "hip_rotation_r", "subtalar_angle_r"],
        "start": {"knee_angle_r": 3, "ankle_angle_r": 3, "_cop": 0.5},
        "segments": [seg(1.6, {"_cop": 0.95}, "forward"), seg(0.8, {}, "forward-hold"), seg(1.6, {"_cop": 0.5}, "return"), seg(0.6, {}, "middle"),
                     seg(1.4, {"_cop": 0.14}, "backward"), seg(0.8, {}, "backward-hold"), seg(1.4, {"_cop": 0.5}, "recover"), seg(0.6, {}, "rest")],
    },
    {
        # 右脚1本で立ち、左足を浮かせたまま、骨盤の左側をゆっくり下げる・水平より上まで引き上げる・水平に戻す。_drop は左が下がる角度（°）
        "id": "hip-hike", "model": "legs", "whole": "hike", "cop": 0.45, "supported": ["hip_rotation_r"],
        "start": {"knee_angle_r": 4, "ankle_angle_r": 3, "_drop": 0.0},
        "segments": [seg(1.6, {"_drop": 12.0}, "drop"), seg(0.7, {}, "drop-hold"), seg(1.8, {"_drop": -8.0}, "hike"), seg(0.8, {}, "hike-hold"), seg(1.4, {"_drop": 0.0}, "level"), seg(0.8, {}, "rest")],
    },
]


def _com(limb, angles: dict[str, float], plate: float, trunk_up: np.ndarray | None = None) -> np.ndarray:
    """左右の脚＋骨盤＋上半身＋手に下げた物の重心（骨盤の座標）。物は肩から真下に下がるので、肩の所に重さがあるのと同じ"""
    M = limb.M
    M.pose(angles)
    m, d = M.m, M.d
    mujoco.mj_kinematics(m, d)
    mujoco.mj_comPos(m, d)
    mass, moment = 0.0, np.zeros(3)
    for b in range(m.nbody):
        if m.body(b).name in ("world", "root"):
            continue
        mass += m.body_mass[b]
        moment += m.body_mass[b] * d.xipos[b]
    pelvis = d.xpos[m.body("pelvis").id]
    for kg, up in ((HAT, HAT_UP), (plate, SHOULDER_UP)):
        mass += kg
        moment += kg * (pelvis + (np.array([0, 0, 1.0]) if trunk_up is None else trunk_up) * up)
    return moment / mass


# 体重をのせる点（踵の骨の付け根 0 〜 足の指の付け根 1）。深く曲げる動きでは踵寄りにのせる。動きごとに変えるときは "cop"
COP = 0.36


def _foot(limb, side: str, cop: float) -> np.ndarray:
    """足の、体重をのせる点（pose のあとに呼ぶ）"""
    return (1 - cop) * limb.point(f"calcn_{side}", (0, 0, 0)) + cop * limb.point(f"toes_{side}", (0, 0, 0))


def _axes(lean: float) -> tuple[np.ndarray, np.ndarray]:
    """骨盤の座標（x 左・y 後ろ・z 上）での、鉛直の上と水平の前（体を lean ラジアン前へ倒したとき）"""
    return np.array([0, math.sin(lean), math.cos(lean)]), np.array([0, -math.cos(lean), math.sin(lean)])


def _tilted(lean: float, drop: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """骨盤の左側が drop°下がり、前へ lean ラジアン倒れたときの、骨盤の座標での鉛直の上・水平の前・水平の左"""
    s, c = math.sin(math.radians(drop)), math.cos(math.radians(drop))
    up0, fwd = _axes(lean)
    left = np.array([1.0, 0, 0])
    return c * up0 - s * left, fwd, c * left + s * up0


def _solve_pose(limb, motion: dict, p: dict[str, float], x: np.ndarray) -> tuple[dict[str, float], float, np.ndarray]:
    """1コマの姿勢: 未知数 x を解いて、脚の角度と前傾（ラジアン）を返す"""
    kind = motion["whole"]
    knee, ankle = p["knee_angle_r"], p["ankle_angle_r"]
    plate = motion.get("plate", 0.0)

    def legs(lean: float, alpha: float = 0.0, hip_l: float | None = None, knee_l: float | None = None, ankle_l: float | None = None) -> dict[str, float]:
        hip = knee - ankle + math.degrees(lean)
        a = {"hip_flexion_r": hip, "knee_angle_r": knee, "ankle_angle_r": ankle, "hip_adduction_r": alpha, "subtalar_angle_r": max(-20.0, min(20.0, -alpha))}
        a |= {"hip_flexion_l": hip if hip_l is None else hip_l, "knee_angle_l": knee if knee_l is None else knee_l,
              "ankle_angle_l": ankle if ankle_l is None else ankle_l, "hip_adduction_l": -alpha}
        return a

    if kind in ("chair", "lift"):
        def resid(q: np.ndarray) -> np.ndarray:
            a = legs(q[0])
            com = _com(limb, a, plate)
            return np.array([(com - _foot(limb, "r", motion.get("cop", COP))) @ _axes(q[0])[1]])
        x = least_squares(resid, x, bounds=(-0.2, 1.4)).x
        lean = float(x[0]) * p.get("_up", 1.0)
        a = legs(lean)
        return {k: v for k, v in a.items() if k.endswith("_r")}, lean, x

    if kind == "sway":
        # 膝と股関節は動かさず、足首だけで傾く（足の裏は床に平らなので、足首の背屈＝膝＋前傾）
        def standing(lean: float) -> dict[str, float]:
            return {"hip_flexion_r": 0.0, "knee_angle_r": knee, "ankle_angle_r": knee + math.degrees(lean), "hip_flexion_l": 0.0, "knee_angle_l": knee, "ankle_angle_l": knee + math.degrees(lean)}

        def off(q: np.ndarray) -> np.ndarray:
            com = _com(limb, standing(q[0]), plate)
            return np.array([(com - _foot(limb, "r", p["_cop"])) @ _axes(q[0])[1]])
        x = least_squares(off, x, bounds=(-0.4, 0.4)).x
        return {k: v for k, v in standing(float(x[0])).items() if k.endswith("_r")}, float(x[0]), x

    if kind == "hike":
        # 右脚1本: 骨盤が左へ drop 下がった分だけ右の股関節は内転する。左脚は真下へ垂れる。上半身はまっすぐ立てたまま（骨盤の傾きは腰椎で戻す）、前後のつり合いは足首でとる
        drop = p["_drop"]

        def one(tilt: float, alpha: float) -> dict[str, float]:
            hip = knee - tilt
            return {"hip_flexion_r": hip, "knee_angle_r": knee, "ankle_angle_r": tilt, "hip_adduction_r": alpha, "subtalar_angle_r": max(-20.0, min(20.0, drop - alpha)),
                    "hip_flexion_l": hip + 14.0, "knee_angle_l": 48.0, "ankle_angle_l": -8.0, "hip_adduction_l": -drop}

        def over(q: np.ndarray) -> np.ndarray:
            up, fwd, side = _tilted(0.0, drop)
            v = _com(limb, one(q[0], q[1]), plate, up) - _foot(limb, "r", motion["cop"])
            return np.array([v @ fwd, v @ side])
        x = least_squares(over, x, bounds=([-15, -30], [20, 40]), x_scale=[5, 5]).x
        return one(float(x[0]), float(x[1])), 0.0, x

    # 段: 左足の道すじ（右足から見て、後ろの床 → 段の上の横）。先に上がり、段のふちを越えてから前へ。下りるときは逆
    u = p["_foot"]
    ease = lambda t: (lambda x: x * x * (3 - 2 * x))(min(1.0, max(0.0, t)))  # noqa: E731
    back = motion["behind"] * (1 - ease((u - 0.12) / 0.88))
    up = -motion["height"] * (1 - ease(u / 0.72)) + 0.045 * ease(u / 0.6) * ease((1 - u) / 0.4)
    # 踵から離れる（つま先を下げる）→ 段の上では平ら
    ankle_l = -motion.get("toe", 22.0) * ease(u / 0.3) * ease((0.9 - u) / 0.5)
    share = p["_share"]

    def resid(q: np.ndarray) -> np.ndarray:
        a = legs(q[0], q[1], q[2], q[3], 0.0)
        # 左足の裏は床と平ら（膝と股関節で決まる角度）に、つま先を下げる分（ankle_l）を足す
        a["ankle_angle_l"] = a["knee_angle_l"] - a["hip_flexion_l"] + math.degrees(q[0]) + ankle_l
        com = _com(limb, a, plate)
        r, l = _foot(limb, "r", motion.get("cop", COP)), _foot(limb, "l", motion.get("cop", COP))
        upv, fwd = _axes(q[0])
        v = com - (share * r + (1 - share) * l)
        w = l - r
        return np.array([v @ fwd, v[0], w @ fwd + back, w @ upv - up])
    x = least_squares(resid, x, bounds=([-0.2, -12, -30, 0], [1.2, 15, 110, 120]), x_scale=[0.1, 3, 10, 10]).x
    a = legs(x[0], x[1], x[2], x[3], 0.0)
    a["ankle_angle_l"] = a["knee_angle_l"] - a["hip_flexion_l"] + math.degrees(x[0]) + ankle_l
    return a, float(x[0]), x


def solve(motion: dict, models: dict, t) -> dict:
    """t は solve.py（道具を借りる）"""
    M = models["legs"]
    names = M.muscles
    muscles = [i for i, n in enumerate(names) if n in t.LEG_MAP]
    right = {"femur_r", "tibia_r", "talus_r", "calcn_r", "toes_r", "patella_r"}
    bodies = [b for b in range(M.m.nbody) if M.m.body(b).name in right]
    coords = [c for c in t.LEG_COORDS[:6] if c not in motion.get("supported", [])]
    limb = t.Limb(M, coords, muscles, bodies)
    times, raw, _, spans = t.timeline(motion)
    n = len(raw)
    x = {"step": np.array([0.3, 4.0, 5.0, 10.0]), "hike": np.array([3.0, 4.0]), "sway": np.array([0.02])}.get(motion["whole"], np.array([0.3]))
    poses, leans = [], []
    for p in raw:
        a, lean, x = _solve_pose(limb, motion, p, x)
        poses.append(a)
        leans.append(lean)
    qs = [limb.qpos(p) for p in poses]
    dt = times[1]
    act, speed, resid = np.zeros((n, M.m.nu)), np.zeros((n, M.m.nu)), np.zeros(n)
    total = BODY_MASS + motion.get("plate", 0.0)
    for k, a in enumerate(poses):
        qvel = (qs[(k + 1) % n] - qs[k - 1]) / (2 * dt)
        up = _tilted(leans[k], raw[k].get("_drop", 0.0))[0]
        on = raw[k].get("_on", 1.0)
        M.pose(a)
        support = _foot(limb, "r", raw[k].get("_cop", motion.get("cop", COP)))
        b = M.m.body("calcn_r").id
        local = tuple(M.d.xmat[b].reshape(3, 3).T @ (support - M.d.xpos[b]))
        force = up * total * G * raw[k].get("_share", 1.0 if motion["whole"] == "hike" else 0.5) * on
        tau, dL, _ = t.frame_terms(limb, a, -G * on * up, [("calcn_r", local, force)], {})
        A, P, v = t.tensions(limb, a, qvel)
        R = -dL[muscles].T
        B = R * A[muscles]
        rhs = tau - R @ (P[muscles] * on)
        w = math.sqrt(1.0e3)
        sol = lsq_linear(np.vstack([w * B, np.eye(len(muscles))]), np.concatenate([w * rhs, np.zeros(len(muscles))]), bounds=(0, 1), method="bvls")
        act[k, muscles] = sol.x
        speed[k] = v
        resid[k] = float(np.max(np.abs(B @ sol.x - rhs)))
        if os.environ.get("DEBUG") and k % 6 == 0:
            print("   ", k, round(math.degrees(leans[k]), 1), {c: round(v) for c, v in a.items()}, "tau", tau.round(0), "残", round(resid[k], 2))
    out = {"times": times, "poses": poses, "spans": spans, "act": act, "speed": speed, "resid": resid, "lean": np.array(leans), "period": times[1] * n, "extra": {},
           "shares": [p["_share"] for p in raw] if motion["whole"] == "step" else None, "names": list(names), "map": dict(t.LEG_MAP), "fmax": t.tensions(limb, poses[0], np.zeros(M.m.nv))[0]}
    if motion["whole"] == "hike":
        out["roll"] = [-p["_drop"] for p in raw]
    if motion["whole"] in ("chair", "lift"):
        back = _trunk(motion, models["trunk"], leans, t)
        out |= {"act": np.hstack([act, back["act"]]), "speed": np.hstack([speed, back["speed"]]), "names": [*names, *back["names"]], "map": {**t.LEG_MAP, **back["map"]},
                "fmax": np.concatenate([out["fmax"], back["fmax"]]), "resid": np.maximum(resid, back["resid"])}
    return out


def _trunk(motion: dict, M, leans: list[float], t) -> dict:
    """背中（いすから立つ・かがんで物を持ち上げる）: 腰椎を曲げずに（骨盤と一緒に）前へ倒した上半身と、肩から下がった物を支える"""
    names = M.muscles
    mapping = {k: v for k, v in axial.trunk_map(names).items() if v.removesuffix(axial.LEFT) != "psoas-major"}
    muscles = [i for i, k in enumerate(names) if k in mapping]
    bodies = [b for b in range(M.m.nbody) if M.m.body(b).name not in ("world", "root", "sacrum")]
    limb = t.Limb(M, axial.TRUNK_COORDS, muscles, bodies)
    n = len(leans)
    act, speed, resid = np.zeros((n, M.m.nu)), np.zeros((n, M.m.nu)), np.zeros(n)
    # 肩（胸郭の座標）に、腕と物の重さ
    weights = [axial.HEAD_EXTRA, ("torso", (0.0, 0.31, 0.0), 7.8 + motion.get("plate", 0.0))]
    for k, lean in enumerate(leans):
        # MyoTorso は x 前・y 上。体が前へ倒れると、体から見た重力は前へ傾く
        gravity = G * np.array([math.sin(lean), -math.cos(lean), 0.0])
        tau, dL, _ = t.frame_terms(limb, {}, gravity, [(body, local, gravity * kg) for body, local, kg in weights], {})
        A, _, v = t.tensions(limb, {}, np.zeros(M.m.nv))
        B = -dL[muscles].T * A[muscles] * axial.TRUNK_STRENGTH
        w = math.sqrt(1.0e3)
        sol = lsq_linear(np.vstack([w * B, np.eye(len(muscles))]), np.concatenate([w * tau, np.zeros(len(muscles))]), bounds=(0, 1), method="bvls")
        act[k, muscles] = sol.x
        speed[k] = v
        resid[k] = float(np.max(np.abs(B @ sol.x - tau)))
    return {"act": act, "speed": speed, "resid": resid, "names": names, "map": mapping, "fmax": t.tensions(limb, {}, np.zeros(M.m.nv))[0]}


# ---------------------------------------------------------------- アプリの骨の姿勢


def app_arms(motion: dict, poses: list[dict[str, float]], lean: np.ndarray) -> list[dict[str, float]]:
    """腕（見せるためだけの姿勢）: 体が前へ倒れた分だけ肩を曲げて、腕を真下へ垂らす。いすから立つときは、つり合いのために少し前へ出す"""
    # 物を持ち上げるときは、手（棒）が肩の真下に来るように（肘から先が少し前へ向く分を、肩で戻す）
    ahead = {"chair": 14.0, "lift": -9.0}.get(motion["whole"], 0.0)
    out = []
    for p, x in zip(poses, lean):
        deg = math.degrees(float(x))
        flex = deg + ahead * min(1.0, max(0.0, deg / 40.0))
        q = {**p, "shoulder-flex": flex, "elbow": 6.0}
        if motion["whole"] == "step":
            q |= {"shoulder-flex-l": flex, "elbow-l": 6.0}
        if motion["whole"] == "hike":
            # 骨盤が傾いても、胸郭と頭はまっすぐ立てたまま（腰椎で戻す）
            q["trunk-side"] = p["hip-abd-l"]
        out.append(q)
    return out


def app_heel(poses: list[dict[str, float]]) -> list[dict[str, float]]:
    """腰かけたつま先立ち: 骨盤と足の指の付け根を動かさずに、足首の角度に合う股関節と膝の角度を、アプリの関節の中心から解く（かかとが上がると膝も上がる）"""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../content/joints.json")
    with open(path, encoding="utf-8") as f:
        joints = json.load(f)
    hip, knee, ankle, toes = (np.array(joints[k]["pivot"][1:]) for k in ("hip-flex", "knee", "ankle", "hallux"))  # y 上・z 前

    def turn(v: np.ndarray, deg: float) -> np.ndarray:
        """股関節の屈曲の向き（下へ伸びた脚が前へ）に回す"""
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        return np.array([c * v[0] + s * v[1], -s * v[0] + c * v[1]])

    def place(h: float, k: float, a: float) -> np.ndarray:
        return hip + turn(knee - hip, h) + turn(ankle - knee, h - k) + turn(toes - ankle, h - k + a)
    start = poses[0]
    goal = place(start["hip-flex"], start["knee"], start["ankle"])
    tilt0 = start["hip-flex"] - start["knee"] + start["ankle"]
    out, x = [], np.array([start["hip-flex"], start["knee"]])
    for p in poses:
        x = least_squares(lambda q: (place(q[0], q[1], p["ankle"]) - goal) * 10, x).x
        # 足の指は床に平らのまま（足の裏が傾いた分だけ、付け根で反る）
        tilt = float(x[0] - x[1] + p["ankle"]) - tilt0
        out.append({**p, "hip-flex": float(x[0]), "knee": float(x[1]), "toes": tilt, "hallux": tilt})
    return out
