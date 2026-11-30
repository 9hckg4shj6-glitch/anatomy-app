"""関節と筋の動き（動きの図鑑。docs/動きの図鑑.md「関節と筋の動き」）のデータを作る。

MyoSuite の myo_sim（Apache-2.0）の MyoArm（右腕 63筋）と MyoLeg（脚 80筋）で、ふだんの動き（ダンベルを持ち上げる・
腕を横に上げる・しゃがんで立ち上がる など）を決まった角度の時間変化で動かし、毎瞬「どの筋がどれだけ働くか」を
静的最適化（筋の活動の2乗の和を最も小さくして、重力・持った物・床からの力につり合うトルクを出す）で求める。

- 筋の張力は MuJoCo の筋のモデル（長さと速さで出せる力が変わる。伸ばされると受動の張力も出る）。速さは動きから入れるので、
  伸ばされながら働く筋（遠心性収縮）は同じ力を少ない活動で出せる。
- モーメントアームは筋の長さを関節の角度で微分して求める（肩甲骨・膝蓋骨のように連動して動く関節を通すぶんも入る。myo.py）。
- 重さによるトルクは、体の部分の位置エネルギーを角度で微分して求める（ゆっくりの動きなので慣性は入れない）。
- 両脚で立つ動き（しゃがむ・つま先立ち）は、体の重心が足の上に来るように体を前へ傾け（lean）、片脚に体重の半分の床反力を足の裏の点にかける。
- 筋の速さ（長さの変わる向き）で、縮みながら（求心性）・伸ばされながら（遠心性）・長さを変えずに（等尺性）を分ける。

結果は public/motions/joints/<ID>.json（アプリの関節の角度・筋の語ごとの活動と速さ・区分）と、
public/motions/joints/index.json（一覧）。モデルの筋 → アプリの筋の語は scripts/nerve-model/analyze.py の ARM・LEG。

使い方: python3 scripts/joint-motions/solve.py（mujoco・numpy・scipy。data-raw/nerve-model に myo_sim と hand-rest.json）
"""
from __future__ import annotations

import glob
import json
import math
import os
import sys

import mujoco
import numpy as np
from scipy.optimize import lsq_linear

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../.."))
sys.path.insert(0, os.path.join(ROOT, "scripts/nerve-model"))
from myo import Model, build_xml  # noqa: E402

RAW = os.path.join(ROOT, "data-raw/nerve-model")
OUT = os.path.join(ROOT, "public/motions/joints")
G = 9.81
BODY_MASS = 70.0
FRAMES = 96


def load_maps() -> tuple[dict[str, str], dict[str, str]]:
    """scripts/nerve-model/analyze.py の ARM・LEG（モデルの筋 → アプリの筋の語）を読む"""
    src = open(os.path.join(ROOT, "scripts/nerve-model/analyze.py"), encoding="utf-8").read()
    head = src.split("# ---------------------------------------------------------------- 運動（残る力）")[0]
    ns: dict = {"__file__": os.path.join(ROOT, "scripts/nerve-model/analyze.py")}
    exec(head.replace("from myo import Model, build_xml, settle  # noqa: E402", ""), ns)
    return ns["ARM"], ns["LEG"]


ARM_MAP, LEG_MAP = load_maps()
# この画面では、部分ごとの語がある筋はその語で示す（三角筋の鎖骨部・肩峰部・肩甲棘部、大腿四頭筋の4つなど）
FINE = {
    "DELT1": "clavicular-part-of-deltoid", "DELT2": "acromial-part-of-deltoid", "DELT3": "spinal-part-of-deltoid",
    "PECM1": "clavicular-part-of-pectoralis-major", "PECM2": "sternocostal-part-of-pectoralis-major", "PECM3": "sternocostal-part-of-pectoralis-major",
    "BIClong": "long-head-of-biceps-brachii", "BICshort": "short-head-of-biceps-brachii",
    "TRIlong": "long-head-of-triceps-brachii", "TRIlat": "lateral-head-of-triceps-brachii", "TRImed": "medial-head-of-triceps-brachii",
    "recfem_r": "rectus-femoris", "vaslat_r": "vastus-lateralis", "vasmed_r": "vastus-medialis", "vasint_r": "vastus-intermedius",
    "gaslat_r": "lateral-head-of-gastrocnemius", "gasmed_r": "medial-head-of-gastrocnemius", "soleus_r": "soleus",
    "bflh_r": "long-head-of-biceps-femoris", "semimem_r": "semimembranosus", "semiten_r": "semitendinosus",
}
ARM_MAP = {k: FINE.get(k, v) for k, v in ARM_MAP.items()}
LEG_MAP = {k: FINE.get(k, v) for k, v in LEG_MAP.items()}

# ---------------------------------------------------------------- 動き

FINGERS = (2, 3, 4, 5)
MCP = {k: f"mcp{k}_flexion_r" for k in FINGERS}
PIP = {2: "pm2_flexion_r", 3: "pm3_flexion_r", 4: "pm4_flexion", 5: "pm5_flexion_r"}
DIP = {2: "md2_flexion_r", 3: "md3_flexion", 4: "md4_flexion_r", 5: "md5_flexion_r"}
ABD = {k: f"mcp{k}_abduction_r" for k in FINGERS}
ARM_COORDS = ["elv_angle_r", "shoulder_elv_r", "shoulder_rot_r", "elbow_flexion_r", "pro_sup_r", "deviation_r", "flexion_r",
              "cmc_flexion", "cmc_abduction", "mp_flexion_r", "ip_flexion_r", *MCP.values(), *ABD.values(), *PIP.values(), *DIP.values()]
LEG_COORDS = ["hip_flexion_r", "hip_adduction_r", "hip_rotation_r", "knee_angle_r", "ankle_angle_r", "subtalar_angle_r", "mtp_angle_r"]
# 肩甲骨を回す筋（MyoArm には無い。肩甲骨は肩の挙上に連動して動くだけ）。腕を上げる角度の約 1/3 は肩甲骨の上方回旋なので、
# その分を受け持つ筋を、肩の挙上（shoulder_elv_r）の向きだけに効く力の出し手として足す。(語, 全力のトルク N·m, 向き)
SCAPULAR = [
    ("serratus-anterior", 25.0, 1), ("descending-part-of-trapezius", 10.0, 1), ("ascending-part-of-trapezius", 12.0, 1),
    ("rhomboid-major", 12.0, -1), ("pectoralis-minor", 10.0, -1),
]
# 腕の動きでつり合わせる関節（肩・肘・前腕・手首）。手の指は握る動きだけ
ARM_BALANCE = ARM_COORDS[:7]
# 手の指はふつう軽く曲げておく（握る動き以外）
HAND_RELAXED = {**{MCP[k]: 20 for k in FINGERS}, **{PIP[k]: 25 for k in FINGERS}, **{DIP[k]: 10 for k in FINGERS}}


def seg(seconds: float, to: dict[str, float], key: str, **extra) -> dict:
    """区分: seconds 秒かけて to の角度へ（なめらかに）。key は区分の名前（src/joint-motions.ts の文と結ぶ）"""
    return {"seconds": seconds, "to": to, "key": key, **extra}


# 動き。start は初めの角度（モデルの関節°）、segments は区分の並び（最後は start に戻る）。
# hold は動かさずに止めておく角度。load は外の力:
#   weight: (体の部分, 部分の中の点 m, kg)  … 手に持つ物・足首のおもり（下向きの重さ）
#   pull:   (体の部分, 点, 力 N の向き（体の外の座標）)  … 上から引くロープなど
#   torque: {関節: N·m}  … ゴムバンド・ねじ回しの抵抗（区分ごとに seg の torque で変える）
# stand: 両脚で立つ（体を傾けて重心を足の上に。床反力を片脚に体重の半分）
# gravity: 重力の向き（体の外の座標。寝ている姿勢）
MOTIONS = [
    {
        # 肘を脇につけ（上腕は体で支える）、手のひらを上にしてダンベルを持ち上げる・下ろす
        "id": "elbow-flex", "model": "arm", "supported": ARM_COORDS[:3], "balance": ARM_COORDS[3:7],
        "start": {"elbow_flexion_r": 5, "pro_sup_r": -85, **HAND_RELAXED},
        "load": {"weight": ("lunate_r", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.6, {"elbow_flexion_r": 125}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"elbow_flexion_r": 5}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # あおむけに寝て、上腕を天井へ向けて立て、おもりを持った肘を伸ばす（ライイング・トライセプス・エクステンション）
        "id": "elbow-ext", "model": "arm", "gravity": (-G, 0.0, 0.0), "supported": ARM_COORDS[:3], "balance": ARM_COORDS[3:7],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 90, "elbow_flexion_r": 125, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate_r", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.6, {"elbow_flexion_r": 10}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"elbow_flexion_r": 125}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        "id": "shoulder-abd", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 0, "shoulder_elv_r": 5, "elbow_flexion_r": 5, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate_r", (0.0, 0.0, 0.0), 1.0)},
        "segments": [seg(2.0, {"shoulder_elv_r": 150}, "raise"), seg(0.8, {}, "hold"), seg(2.4, {"shoulder_elv_r": 5}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        "id": "shoulder-flex", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 5, "elbow_flexion_r": 5, "pro_sup_r": 0, **HAND_RELAXED},
        "segments": [seg(2.0, {"shoulder_elv_r": 120}, "raise"), seg(0.8, {}, "hold"), seg(2.4, {"shoulder_elv_r": 5}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 腕を伸ばしたまま、上のロープを下まで引き下ろす（ストレートアーム・プルダウン）。ロープは手を前上へ引く
        "id": "shoulder-ext", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 130, "elbow_flexion_r": 10, "pro_sup_r": 80, **HAND_RELAXED},
        "load": {"pull": ("lunate_r", (0.0, 0.0, 0.0), (25.0, 0.0, 55.0))},
        "segments": [seg(1.8, {"shoulder_elv_r": 10}, "pull"), seg(0.8, {}, "hold"), seg(2.2, {"shoulder_elv_r": 130}, "return"), seg(0.8, {}, "rest")],
    },
    {
        # 肘を 90° に曲げて脇につけ、ゴムバンドを外へ引く（外旋）・内へ引く（内旋）
        "id": "shoulder-rot", "model": "arm", "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4],
        "start": {"elv_angle_r": 30, "shoulder_elv_r": 10, "shoulder_rot_r": 0, "elbow_flexion_r": 90, "pro_sup_r": 0, **HAND_RELAXED},
        "segments": [
            seg(1.6, {"shoulder_rot_r": -50}, "er", torque={"shoulder_rot_r": 2.0}),
            seg(1.8, {"shoulder_rot_r": 0}, "er-back", torque={"shoulder_rot_r": 2.0}),
            seg(0.6, {}, "switch"),
            seg(1.6, {"shoulder_rot_r": 35}, "ir", torque={"shoulder_rot_r": -2.0}),
            seg(1.8, {"shoulder_rot_r": 0}, "ir-back", torque={"shoulder_rot_r": -2.0}),
            seg(0.6, {}, "rest"),
        ],
    },
    {
        # 肘を 90° に曲げて、固いねじ（ドアノブ）を手のひらを上へ返して回し（回外）、下へ返して回す（回内）
        "id": "forearm-rot", "model": "arm", "supported": ARM_COORDS[:3], "balance": ARM_COORDS[3:7],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 50, **HAND_RELAXED},
        "segments": [
            seg(1.6, {"pro_sup_r": -70}, "supinate", torque={"pro_sup_r": 0.8}),
            seg(0.6, {}, "switch"),
            seg(1.6, {"pro_sup_r": 50}, "pronate", torque={"pro_sup_r": -0.5}),
            seg(0.6, {}, "rest"),
        ],
    },
    {
        # 前腕を台にのせ、手のひらを下にして、おもりを持った手首をそらす・下ろす
        "id": "wrist-ext", "model": "arm", "supported": ARM_COORDS[:5], "balance": ["deviation_r", "flexion_r"],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 85, "flexion_r": 40, **HAND_RELAXED},
        "load": {"weight": ("thirdmc_r", (0.0, -0.03, 0.0), 1.0)},
        "segments": [seg(1.4, {"flexion_r": -45}, "lift"), seg(0.8, {}, "hold"), seg(1.8, {"flexion_r": 40}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # やわらかいボールを握る（指を曲げる力を出す間は指に抵抗）。手首は動かさない
        "id": "grip", "model": "arm", "supported": ARM_COORDS[:5], "balance": [c for c in ARM_COORDS[5:]],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, "flexion_r": -25, **{MCP[k]: 5 for k in FINGERS}, **{PIP[k]: 5 for k in FINGERS},
                  **{DIP[k]: 5 for k in FINGERS}, "mp_flexion_r": 0, "ip_flexion_r": 0},
        "segments": [
            seg(1.4, {**{MCP[k]: 50 for k in FINGERS}, **{PIP[k]: 70 for k in FINGERS}, **{DIP[k]: 40 for k in FINGERS}, "mp_flexion_r": -20, "ip_flexion_r": -30},
                "close", torque={**{MCP[k]: -0.35 for k in FINGERS}, **{PIP[k]: -0.22 for k in FINGERS}, **{DIP[k]: -0.1 for k in FINGERS}, "ip_flexion_r": 0.15, "mp_flexion_r": 0.2}),
            seg(1.0, {}, "squeeze", torque={**{MCP[k]: -0.5 for k in FINGERS}, **{PIP[k]: -0.32 for k in FINGERS}, **{DIP[k]: -0.15 for k in FINGERS}, "ip_flexion_r": 0.2, "mp_flexion_r": 0.25}),
            seg(1.4, {**{MCP[k]: 5 for k in FINGERS}, **{PIP[k]: 5 for k in FINGERS}, **{DIP[k]: 5 for k in FINGERS}, "mp_flexion_r": 0, "ip_flexion_r": 0}, "open"),
            seg(0.6, {}, "rest"),
        ],
    },
    {
        # 片脚で立ち、右の腿を前へ上げる（膝は曲がるにまかせる）
        "id": "hip-flex", "model": "legs",
        "start": {"hip_flexion_r": 0, "knee_angle_r": 5},
        "segments": [seg(1.4, {"hip_flexion_r": 90, "knee_angle_r": 90}, "raise"), seg(0.8, {}, "hold"), seg(1.6, {"hip_flexion_r": 0, "knee_angle_r": 5}, "lower"), seg(0.6, {}, "rest")],
    },
    {
        # 左脚で立ち、右脚を横へ上げる（膝は伸ばしたまま）
        "id": "hip-abd", "model": "legs",
        "start": {"hip_adduction_r": 0, "knee_angle_r": 3},
        "segments": [seg(1.4, {"hip_adduction_r": -40}, "raise"), seg(0.8, {}, "hold"), seg(1.8, {"hip_adduction_r": 0}, "lower"), seg(0.6, {}, "rest")],
    },
    {
        # 両脚で立ち、しゃがんで（スクワット）立ち上がる
        "id": "squat", "model": "legs", "stand": "midfoot",
        "start": {"hip_flexion_r": 0, "knee_angle_r": 3, "ankle_angle_r": 0},
        "segments": [seg(2.0, {"knee_angle_r": 65, "ankle_angle_r": 20}, "down"), seg(0.6, {}, "bottom"),
                     seg(1.6, {"knee_angle_r": 3, "ankle_angle_r": 0}, "up"), seg(0.6, {}, "rest")],
    },
    {
        # いすに腰かけ、足首におもり（2 kg）を付けて膝を伸ばす
        "id": "knee-ext", "model": "legs", "supported": LEG_COORDS[:3], "balance": LEG_COORDS[3:],
        "start": {"hip_flexion_r": 90, "knee_angle_r": 90, "ankle_angle_r": 0},
        "load": {"weight": ("talus_r", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.6, {"knee_angle_r": 3}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"knee_angle_r": 90}, "lower"), seg(0.6, {}, "rest")],
    },
    {
        # うつぶせに寝て、膝を曲げてかかとをおしりへ近づける
        "id": "knee-flex", "model": "legs", "gravity": (0.0, -G, 0.0), "supported": LEG_COORDS[:3], "balance": LEG_COORDS[3:],
        "start": {"hip_flexion_r": 0, "knee_angle_r": 3, "ankle_angle_r": -20},
        "load": {"weight": ("talus_r", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.8, {"knee_angle_r": 120}, "lift"), seg(0.6, {}, "hold"), seg(2.0, {"knee_angle_r": 3}, "lower"), seg(0.6, {}, "rest")],
    },
    {
        # 両脚で立ち、かかとを上げてつま先立ちになる
        "id": "heel-raise", "model": "legs", "stand": "ball", "supported": ["mtp_angle_r"], "balance": LEG_COORDS[:6],
        "start": {"hip_flexion_r": 0, "knee_angle_r": 3, "ankle_angle_r": 0, "mtp_angle_r": 0},
        "segments": [seg(1.4, {"ankle_angle_r": -30}, "rise"), seg(0.8, {}, "hold"), seg(1.8, {"ankle_angle_r": 0}, "lower"), seg(0.6, {}, "rest")],
    },
    {
        # いすに腰かけ、かかとを床につけたまま、つま先を上げる（背屈）・下ろす
        "id": "ankle-df", "model": "legs", "supported": LEG_COORDS[:4], "balance": LEG_COORDS[4:],
        "start": {"hip_flexion_r": 90, "knee_angle_r": 75, "ankle_angle_r": -25},
        "load": {"weight": ("calcn_r", (0.15, 0.0, 0.0), 1.0)},
        "segments": [seg(1.2, {"ankle_angle_r": 20}, "lift"), seg(0.8, {}, "hold"), seg(1.6, {"ankle_angle_r": -25}, "lower"), seg(0.6, {}, "rest")],
    },
]

# ---------------------------------------------------------------- 時間変化


def timeline(motion: dict) -> tuple[np.ndarray, list[dict[str, float]], list[dict], list[tuple[float, float, str]]]:
    """FRAMES 点の時刻・角度・その時刻の区分（torque など）・区分の [初め, 終わり, key]（1周を 0〜1 で）"""
    keys = [dict(motion["start"])]
    for s in motion["segments"]:
        keys.append({**keys[-1], **s["to"]})
    total = sum(s["seconds"] for s in motion["segments"])
    spans, t0 = [], 0.0
    for s in motion["segments"]:
        spans.append((t0 / total, (t0 + s["seconds"]) / total, s["key"]))
        t0 += s["seconds"]
    times = np.arange(FRAMES) / FRAMES * total
    poses, segs = [], []
    for t in times:
        acc = 0.0
        for k, s in enumerate(motion["segments"]):
            if t < acc + s["seconds"] or k == len(motion["segments"]) - 1:
                u = min(1.0, max(0.0, (t - acc) / s["seconds"]))
                e = u**3 * (10 - 15 * u + 6 * u**2)  # なめらかに（最小躍度）
                a, b = keys[k], keys[k + 1]
                poses.append({j: a.get(j, 0) + (b.get(j, 0) - a.get(j, 0)) * e for j in set(a) | set(b)})
                segs.append(s)
                break
            acc += s["seconds"]
    return times, poses, segs, spans


# ---------------------------------------------------------------- 力学


class Limb:
    def __init__(self, model: Model, coords: list[str], muscles: list[int], bodies: list[int]):
        self.M = model
        self.coords = coords
        self.muscles = muscles
        self.bodies = bodies  # 重さを数える体の部分

    def qpos(self, angles: dict[str, float]) -> np.ndarray:
        return self.M.pose(angles).copy()

    def potential(self, gravity: np.ndarray) -> float:
        m, d = self.M.m, self.M.d
        mujoco.mj_kinematics(m, d)
        mujoco.mj_comPos(m, d)
        return float(sum(-m.body_mass[b] * gravity @ d.xipos[b] for b in self.bodies))

    def point(self, body: str, local: tuple) -> np.ndarray:
        m, d = self.M.m, self.M.d
        mujoco.mj_kinematics(m, d)
        b = m.body(body).id
        return d.xpos[b] + d.xmat[b].reshape(3, 3) @ np.array(local)


def frame_terms(limb: Limb, angles: dict[str, float], gravity: np.ndarray, forces: list[tuple[str, tuple, np.ndarray]],
                torque: dict[str, float], h: float = 0.4) -> tuple[np.ndarray, np.ndarray]:
    """関節ごとに筋が出すべきトルク tau（N·m）と、筋の長さの角度微分 dL（筋 × 関節。m/rad）"""
    M = limb.M
    n = len(limb.coords)
    tau = np.zeros(n)
    dL = np.zeros((M.m.nu, n))
    for c, name in enumerate(limb.coords):
        vals = []
        for sign in (1, -1):
            a = dict(angles, **{name: angles.get(name, 0) + sign * h})
            M.pose(a)
            V = limb.potential(gravity)
            W = sum(f @ limb.point(body, local) for body, local, f in forces)  # 外の力の仕事
            mujoco.mj_forward(M.m, M.d)
            vals.append((V - W, M.d.actuator_length.copy()))
        rad = math.radians(2 * h)
        tau[c] = (vals[0][0] - vals[1][0]) / rad - torque.get(name, 0.0)
        dL[:, c] = (vals[0][1] - vals[1][1]) / rad
    return tau, dL


def tensions(limb: Limb, angles: dict[str, float], qvel: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """活動 1 のときの能動の張力 A・受動の張力 P（N）・筋の長さの変わる速さ（m/s）"""
    M = limb.M
    M.pose(angles)
    d = M.d
    d.qvel[:] = qvel
    d.act[:] = 0
    mujoco.mj_forward(M.m, d)
    passive = -d.actuator_force.copy()
    speed = d.actuator_velocity.copy()
    d.act[:] = 1
    mujoco.mj_forward(M.m, d)
    full = -d.actuator_force.copy()
    d.act[:] = 0
    d.qvel[:] = 0
    return np.maximum(full - passive, 1e-6), np.maximum(passive, 0), speed


def lean_for(limb: Limb, angles: dict[str, float], support: np.ndarray) -> float:
    """両脚で立つ姿勢で、体の重心が足の支える点の真上に来る前傾の角度（ラジアン。x 軸まわり）"""
    M = limb.M
    M.pose(angles)
    mujoco.mj_kinematics(M.m, M.d)
    mujoco.mj_comPos(M.m, M.d)
    m, d = M.m, M.d
    # 脚（左右同じ形）＋骨盤＋上半身（頭・腕・体幹。体重の 0.62。骨盤の上 0.33 m）
    legs = [b for b in range(m.nbody) if m.body(b).name.endswith("_r") and m.body(b).name != "root"]
    mass, moment = 0.0, np.zeros(3)
    for b in legs:
        mass += 2 * m.body_mass[b]
        p = d.xipos[b].copy()
        moment += m.body_mass[b] * p
        moment += m.body_mass[b] * p * np.array([-1, 1, 1])
    pelvis = d.xpos[m.body("pelvis").id]
    hat = 0.62 * BODY_MASS
    mass += hat + m.body_mass[m.body("pelvis").id]
    moment += hat * (pelvis + np.array([0, 0, 0.33])) + m.body_mass[m.body("pelvis").id] * pelvis
    com = moment / mass
    # 骨盤の座標で、重心と支える点を結ぶ線が鉛直になる向き（y は前が負）
    v = com - support
    return math.atan2(v[1], v[2])  # 骨盤の座標での鉛直の傾き（重心と支える点を結ぶ線の向き）


def support_point(limb: Limb, stand: str) -> np.ndarray:
    """足の支える点（足の中ほど＝しゃがむ、母趾球＝つま先立ち）。pose のあとに呼ぶ"""
    if stand == "midfoot":
        return 0.35 * limb.point("calcn_r", (0, 0, 0)) + 0.65 * limb.point("toes_r", (0, 0, 0))
    return limb.point("toes_r", (0, 0, 0))


def stand_pose(limb: Limb, stand: str, angles: dict[str, float]) -> tuple[dict[str, float], float]:
    """両脚で立つ姿勢を、足を床につけたまま、重心が支える点の真上に来るようにする（体の前傾 _lean ラジアン）。
    体を前へ lean 傾けると足の先は下がるので、しゃがむ: 足の裏が床に平らになるよう 股関節＝膝−足首＋前傾、
    つま先立ち: 足の指が床に平らになるよう MTP＝足首−前傾（負＝指が反る）。
    つま先立ちでは体はまっすぐのまま、母趾球を支点に傾ける"""
    a = dict(angles)
    lean = 0.0
    for _ in range(40):
        if stand == "midfoot":
            a["hip_flexion_r"] = a.get("knee_angle_r", 0) - a.get("ankle_angle_r", 0) + math.degrees(lean)
        limb.M.pose(a)
        target = lean_for(limb, a, support_point(limb, stand))
        lean = 0.5 * lean + 0.5 * target
    if stand == "ball":
        a["mtp_angle_r"] = max(-30.0, min(30.0, a.get("ankle_angle_r", 0) - math.degrees(lean)))
    return a, lean


def rot_x(phi: float) -> np.ndarray:
    c, s = math.cos(phi), math.sin(phi)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def solve_motion(motion: dict, models: dict[str, Model]) -> dict:
    M = models[motion["model"]]
    arm = motion["model"] == "arm"
    names = M.muscles
    if arm:
        muscles = [i for i, n in enumerate(names) if n in ARM_MAP]
        coords = ARM_COORDS
        bodies = [b for b in range(M.m.nbody) if M.m.body(b).name not in ("world", "chest_r", "arm_root")]
    else:
        muscles = [i for i, n in enumerate(names) if n in LEG_MAP]
        coords = LEG_COORDS
        right = {"femur_r", "tibia_r", "talus_r", "calcn_r", "toes_r", "patella_r"}
        bodies = [b for b in range(M.m.nbody) if M.m.body(b).name in right]
    # つり合わせる関節（balance）。支えられている関節（supported。いす・台・床）はつり合わせない。
    # どちらでもない関節（ふだんの手の指）をまたぐ筋は使わない（指を曲げ伸ばしせずに、手首や肘だけに効かせることはできないので）
    balance = motion.get("balance") or (ARM_BALANCE if arm else LEG_COORDS)
    supported = set(motion.get("supported", []))
    loose = [c for c in coords if c not in balance and c not in supported]
    if loose:
        M.pose(motion["start"])
        _, dL0 = frame_terms(Limb(M, loose, muscles, bodies), motion["start"], np.array([0, 0, -G]), [], {})
        muscles = [i for i in muscles if np.max(np.abs(dL0[i])) < 0.004]
    coords = list(balance)
    limb = Limb(M, coords, muscles, bodies)
    times, poses, segs, spans = timeline(motion)
    total = times[1] * FRAMES
    dt = times[1]
    stood = [stand_pose(limb, motion["stand"], p) for p in poses] if motion.get("stand") else []
    if stood:
        poses = [p for p, _ in stood]
    qs = [limb.qpos(p) for p in poses]
    load = motion.get("load", {})
    act = np.zeros((FRAMES, M.m.nu))
    speed = np.zeros((FRAMES, M.m.nu))
    resid = np.zeros(FRAMES)
    leans = np.zeros(FRAMES)
    virtual = SCAPULAR if arm and "shoulder_elv_r" in coords else []
    vact = np.zeros((FRAMES, len(virtual)))
    vspeed = np.zeros((FRAMES, len(virtual)))
    for k, angles in enumerate(poses):
        qvel = (qs[(k + 1) % FRAMES] - qs[k - 1]) / (2 * dt)
        gravity = np.array(motion.get("gravity", (0.0, 0.0, -G)))
        forces = []
        if "weight" in load:
            body, local, kg = load["weight"]
            forces.append((body, local, gravity / G * kg * G))
        if "pull" in load:
            body, local, f = load["pull"]
            forces.append((body, local, np.array(f)))
        if motion.get("stand"):
            # 足の支える点: 足の中ほど（しゃがむ）か母趾球（つま先立ち）。骨盤を傾けたぶん重力と床反力の向きを回す
            M.pose(angles)
            support = support_point(limb, motion["stand"])
            body, local = "calcn_r", None
            phi = stood[k][1]
            leans[k] = phi
            up = rot_x(-phi) @ np.array([0, 0, 1.0])
            gravity = -G * up
            if local is None:
                # 足の中ほどの点を踵骨の座標で
                M.pose(angles)
                mujoco.mj_kinematics(M.m, M.d)
                b = M.m.body("calcn_r").id
                local = tuple(M.d.xmat[b].reshape(3, 3).T @ (support - M.d.xpos[b]))
            forces.append((body, local, up * BODY_MASS * G / 2))
        torque = segs[k].get("torque", {})
        tau, dL = frame_terms(limb, angles, gravity, forces, torque)
        A, P, v = tensions(limb, angles, qvel)
        R = -dL  # 縮むと正の向きに回す
        idx = muscles
        B = R[idx, :].T * A[idx]  # 関節 × 筋
        b = tau - R[idx, :].T @ P[idx]
        # 肩甲骨を回す筋（MyoArm に無い）: 肩の挙上の向きだけに効くトルクの出し手として足す
        if virtual:
            V = np.zeros((len(coords), len(virtual)))
            for j, (_, cap, sign) in enumerate(virtual):
                V[coords.index("shoulder_elv_r"), j] = sign * cap
            B = np.hstack([B, V])
        # 関節ごとのつり合いの重み。腕を下ろしているとき（肩の挙上が小さい）は挙上の面（elv_angle）が決まらないので、その分だけ軽くする
        Wt = np.full(len(coords), 1.0e3)
        if "elv_angle_r" in coords:
            Wt[coords.index("elv_angle_r")] *= math.sin(math.radians(min(90.0, angles.get("shoulder_elv_r", 0)))) ** 2
        lhs = np.vstack([np.sqrt(Wt)[:, None] * B, np.eye(B.shape[1])])
        rhs = np.concatenate([np.sqrt(Wt) * b, np.zeros(B.shape[1])])
        sol = lsq_linear(lhs, rhs, bounds=(0, 1), method="bvls")
        act[k, idx] = sol.x[:len(idx)]
        vact[k] = sol.x[len(idx):]
        dq = qvel[M.qadr("shoulder_elv_r")] if arm else 0.0
        vspeed[k] = [-sign * 0.03 * dq for _, _, sign in virtual]
        speed[k] = v
        err = (B @ sol.x - b) * np.sqrt(Wt / 1.0e3)
        resid[k] = float(np.max(np.abs(err)))
        if resid[k] > 0.5 and os.environ.get("DEBUG"):
            print("   ", k, {coords[c]: round(float(err[c]), 2) for c in range(len(coords)) if abs(err[c]) > 0.3})
    return {"times": times, "poses": poses, "spans": spans, "act": act, "speed": speed, "resid": resid, "lean": leans, "period": total,
            "names": names, "map": ARM_MAP if arm else LEG_MAP, "fmax": tensions(limb, poses[0], np.zeros(M.m.nv))[0],
            "virtual": [(term, vact[:, j], vspeed[:, j]) for j, (term, _, _) in enumerate(virtual)]}


# ---------------------------------------------------------------- アプリの関節へ


def app_pose(model: str, a: dict[str, float], rest: dict, lean: float = 0.0) -> dict[str, float]:
    """モデルの関節の角度 → アプリの関節（content/joints.json）の角度"""
    out: dict[str, float] = {}
    if model == "arm":
        E = a.get("shoulder_elv_r", 0)
        plane = a.get("elv_angle_r", 0)
        # 肩甲上腕リズム: 腕を上げる角度の 1/3 は肩甲骨の上方回旋、2/3 は肩関節（肩甲骨は MyoArm でも肩の挙上に連動して動く）
        w = min(1.0, max(0.0, plane / 90))
        out["scapula-rot"] = E / 3
        out["girdle"] = E / 12
        out["shoulder-abd"] = (1 - w) * E * 2 / 3 + w * E * 0.08
        out["shoulder-flex"] = w * E * 0.8
        out["shoulder-rot"] = -a.get("shoulder_rot_r", 0)
        out["elbow"] = a.get("elbow_flexion_r", 0)
        out["forearm"] = a.get("pro_sup_r", 0) + 80
        out["wrist-flex"] = a.get("flexion_r", 0)
        out["wrist-dev"] = a.get("deviation_r", 0)
        for k in FINGERS:
            r = rest[str(k)]
            out[f"mcp{k}"] = a.get(MCP[k], 0) - r["mcp"]
            out[f"pip{k}"] = a.get(PIP[k], 0) - r["pip"]
            out[f"dip{k}"] = a.get(DIP[k], 0) - r["dip"]
        out["thumb-mp"] = -a.get("mp_flexion_r", 0)
        out["thumb-ip"] = -a.get("ip_flexion_r", 0)
    else:
        out["hip-flex"] = a.get("hip_flexion_r", 0)
        out["hip-abd"] = -a.get("hip_adduction_r", 0)
        out["hip-rot"] = -a.get("hip_rotation_r", 0)
        out["knee"] = a.get("knee_angle_r", 0)
        out["ankle"] = a.get("ankle_angle_r", 0)
        out["subtalar"] = a.get("subtalar_angle_r", 0)
        out["toes"] = a.get("mtp_angle_r", 0)
        out["hallux"] = a.get("mtp_angle_r", 0)
    return out


def main() -> None:
    models = glob.glob(os.path.join(RAW, "myo_sim-*/myo_sim/models"))
    if not models:
        sys.exit("data-raw/nerve-model/myo_sim-* が無い（scripts/fetch-sources.sh）")
    version = os.path.basename(os.path.dirname(os.path.dirname(models[0]))).split("-", 1)[1]
    with open(os.path.join(RAW, "hand-rest.json")) as f:
        rest = json.load(f)
    paths = build_xml(models[0], os.path.join(RAW, "gen"))
    M = {"arm": Model(paths["arm"]), "legs": Model(paths["legs"])}
    os.makedirs(OUT, exist_ok=True)
    only = set(sys.argv[1:])
    index = []
    for motion in MOTIONS:
        if only and motion["id"] not in only:
            continue
        r = solve_motion(motion, M)
        names, mp = r["names"], r["map"]
        # 筋の語ごと: 活動は張力（最大の力）で重みをつけた平均、速さは同じ重みの平均（筋の長さの変わる速さ m/s）
        terms: dict[str, dict] = {}
        for i, n in enumerate(names):
            if n not in mp:
                continue
            t = terms.setdefault(mp[n], {"w": 0.0, "act": np.zeros(FRAMES), "speed": np.zeros(FRAMES), "parts": []})
            w = float(r["fmax"][i])
            t["w"] += w
            t["act"] += w * r["act"][:, i]
            t["speed"] += w * r["speed"][:, i]
            t["parts"].append(n)
        for term, a, sp in r["virtual"]:
            terms[term] = {"w": 1.0, "act": a, "speed": sp, "parts": [], "virtual": True}
        muscles = []
        for term, t in terms.items():
            a = t["act"] / t["w"]
            s = t["speed"] / t["w"]
            if a.max() < 0.04:
                continue
            muscles.append({"term": term, "act": [round(float(x), 3) for x in a], "speed": [round(float(x), 4) for x in s], **({"added": True} if t.get("virtual") else {})})
        muscles.sort(key=lambda m: -max(m["act"]))
        joints_used = sorted({j for p in r["poses"] for j, v in app_pose(motion["model"], p, rest).items()
                              if abs(v - app_pose(motion["model"], r["poses"][0], rest).get(j, 0)) > 0.5})
        app = [app_pose(motion["model"], p, rest) for p in r["poses"]]
        keep = sorted({j for p in app for j, v in p.items() if abs(v) > 0.5})
        out = {
            "id": motion["id"],
            "source": f"MyoSuite myo_sim {version[:7]}（Apache-2.0）",
            "limb": "upper" if motion["model"] == "arm" else "lower",
            "period": round(r["period"], 2),
            "frames": FRAMES,
            "spans": [{"key": key, "from": round(a, 4), "to": round(b, 4)} for a, b, key in r["spans"]],
            "pose": {j: [round(p.get(j, 0), 1) for p in app] for j in keep},
            "moving": joints_used,
            "lean": [round(math.degrees(x), 1) for x in r["lean"]] if motion.get("stand") else None,
            "muscles": muscles,
        }
        with open(os.path.join(OUT, f"{motion['id']}.json"), "w") as f:
            f.write(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
        index.append(motion["id"])
        top = ", ".join(f"{m['term']} {max(m['act']):.2f}" for m in muscles[:7])
        print(f"{motion['id']:14s} 残差 {r['resid'].max():.2f} N·m  {top}")


if __name__ == "__main__":
    main()
