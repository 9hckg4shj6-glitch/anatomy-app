"""関節と筋の動き（動きの図鑑。docs/動きの図鑑.md「関節と筋の動き」「動きを増やす」）のデータを作る。

上肢の模型（scripts/upper-limb/arm.py。Seth ら 2019 の肩〈CC BY 4.0〉＋Holzbaur ら 2005 の肘〈BSD-3-Clause〉＋Lee ら 2015 の手〈MIT〉、
77筋。肩甲骨と鎖骨も筋で動き、肩甲上腕リズムは Holzbaur の回帰）と MyoSuite の myo_sim（Apache-2.0）の MyoLeg（脚 80筋）で、ふだんの動き（ダンベルを持ち上げる・
腕を横に上げる・しゃがんで立ち上がる など）を決まった角度の時間変化で動かし、毎瞬「どの筋がどれだけ働くか」を
静的最適化（筋の活動の2乗の和を最も小さくして、重力・持った物・床からの力につり合うトルクを出す）で求める。

- 筋の張力は MuJoCo の筋のモデル（長さと速さで出せる力が変わる。伸ばされると受動の張力も出る。上肢は受動の張力を入れない〈myo.Model.PASSIVE〉）。速さは動きから入れるので、
  伸ばされながら働く筋（遠心性収縮）は同じ力を少ない活動で出せる。
- モーメントアームは筋の長さを関節の角度で微分して求める（肩甲骨・膝蓋骨のように連動して動く関節を通すぶんも入る。myo.py）。
- 重さによるトルクは、体の部分の位置エネルギーを角度で微分して求める（ゆっくりの動きなので慣性は入れない）。
- 両脚で立つ動き（しゃがむ・つま先立ち）は、体の重心が足の上に来るように体を前へ傾け（lean）、片脚に体重の半分の床反力を足の裏の点にかける。
- 筋の速さ（長さの変わる向き）で、縮みながら（求心性）・伸ばされながら（遠心性）・長さを変えずに（等尺性）を分ける。
- 片脚で立つ（single-leg）は、骨盤を水平に保ったまま右の股関節を内転させて、重心を右足の真上（両脚のときは体重の割合で分けた点）へ寄せる。
- 歩く（gait）は、関節の角度と関節のトルク（逆動力学）を Fukuchi ら 2018 の実測の平均（data-raw/gait。scripts/joint-motions/fetch_gait.py）
  からそのまま使い、そのトルクを出す筋の活動だけを求める。左脚は半周期ずらした同じ動き、腕の振りは股関節の動きからの目安。

- 体幹・首・股関節の回旋（axial.py）は、MyoSuite の MyoTorso・HYOID モデル（MIT）・OpenSim の gait2392（CC BY 3.0）で同じように求める。

結果は public/motions/joints/<ID>.json（アプリの関節の角度・筋の語ごとの活動と速さ・区分）と、
public/motions/joints/index.json（一覧）。モデルの筋 → アプリの筋の語は scripts/nerve-model/analyze.py の ARM・LEG。

使い方: data-raw/upper-limb/venv/bin/python scripts/joint-motions/solve.py（MuJoCo 4。data-raw/nerve-model に myo_sim と hand-rest.json、
data-raw/upper-limb に motor と holzbaur-rhythm.json。scripts/fetch-sources.sh）
"""
from __future__ import annotations

import glob
import json
import math
import os
import sys

import mujoco
import numpy as np
from scipy.optimize import least_squares, lsq_linear

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../.."))
sys.path.insert(0, os.path.join(ROOT, "scripts/nerve-model"))
sys.path.insert(0, os.path.join(ROOT, "scripts/upper-limb"))
from myo import Model, build_xml  # noqa: E402
sys.path.insert(0, HERE)
import arm as upper  # noqa: E402
import axial  # noqa: E402
import whole  # noqa: E402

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
    exec(head.replace("from myo import Model, build_xml, settle  # noqa: E402", "").replace("import arm as upper  # noqa: E402", ""), ns)
    return ns["ARM"], ns["LEG"]


ARM_MAP, LEG_MAP = load_maps()
# この画面では、部分ごとの語がある筋はその語で示す（三角筋の鎖骨部・肩峰部・肩甲棘部、大腿四頭筋の4つなど）
FINE = {
    "DeltoideusClavicle_A": "clavicular-part-of-deltoid", "DeltoideusScapula_M": "acromial-part-of-deltoid", "DeltoideusScapula_P": "spinal-part-of-deltoid",
    "PectoralisMajorClavicle_S": "clavicular-part-of-pectoralis-major", "PectoralisMajorThorax_M": "sternocostal-part-of-pectoralis-major",
    "PectoralisMajorThorax_I": "sternocostal-part-of-pectoralis-major",
    "TrapeziusClavicle_S": "descending-part-of-trapezius", "TrapeziusScapula_S": "descending-part-of-trapezius",
    "TrapeziusScapula_M": "transverse-part-of-trapezius", "TrapeziusScapula_I": "ascending-part-of-trapezius",
    "BIC_long": "long-head-of-biceps-brachii", "BIC_brevis": "short-head-of-biceps-brachii",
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
# 手で物（ダンベル・ゴムバンド）を握って手首を動かすときは、指と母指は握った物に支えられる（指の屈筋・母指の筋も手首を回せる。
# 上肢の模型〈Holzbaur 2005〉の手首の筋だけでは、手首を 45° 曲げた所で 1.5 kg を支えきれない）
HOLDING = ARM_COORDS[:5] + ARM_COORDS[7:]
# 腕の動きでつり合わせる関節（肩・肘・前腕・手首）。手の指は握る動きだけ
ARM_BALANCE = ARM_COORDS[:7]
# 手の指はふつう軽く曲げておく（握る動き以外）
HAND_RELAXED = {**{MCP[k]: 20 for k in FINGERS}, **{PIP[k]: 25 for k in FINGERS}, **{DIP[k]: 10 for k in FINGERS}}


# 指を伸ばす・開く動き: 曲げた指の形、伸ばす指に逆らうゴムの輪のトルク（N·m）、中指を軸に指を開く角度（°。または開く向きのトルク N·m）
FINGER_CURL = {**{MCP[k]: 50 for k in FINGERS}, **{PIP[k]: 50 for k in FINGERS}, **{DIP[k]: 25 for k in FINGERS}}
FINGER_BAND = {**{MCP[k]: 0.12 for k in FINGERS}, **{PIP[k]: 0.05 for k in FINGERS}, **{DIP[k]: 0.02 for k in FINGERS}}


THUMB = ["cmc_flexion", "cmc_abduction", "mp_flexion_r", "ip_flexion_r"]
# 母指を立てるときの輪ゴム（N·m）。母指の付け根の側にかける
THUMB_BAND = {"cmc_flexion": -0.2, "mp_flexion_r": -0.12, "ip_flexion_r": -0.02}
# 手首の分回し: 関節 → (真ん中の角度°, 円の半径°, 三角関数, 真ん中へ引き戻すばね N·m/°)
CIRCLE = {"flexion_r": (-6.0, 28.0, math.cos, 0.014), "deviation_r": (6.0, 14.0, math.sin, 0.045)}


# 指を開くときのゴムの輪は、いちばん外の示指と小指を強く閉じる向きに押す（示指は大きな第1背側骨間筋が受け持つ）
SPREAD_BAND = {ABD[2]: -0.17, ABD[4]: 0.04, ABD[5]: 0.12}


def fan(x: float) -> dict[str, float]:
    return {ABD[2]: x, ABD[4]: -0.8 * x, ABD[5]: -1.2 * x}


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
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.6, {"elbow_flexion_r": 125}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"elbow_flexion_r": 5}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # あおむけに寝て、上腕を天井へ向けて立て、おもりを持った肘を伸ばす（ライイング・トライセプス・エクステンション）
        "id": "elbow-ext", "model": "arm", "gravity": (-G, 0.0, 0.0), "supported": ARM_COORDS[:3], "balance": ARM_COORDS[3:7],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 90, "elbow_flexion_r": 125, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 2.0)},
        "segments": [seg(1.6, {"elbow_flexion_r": 10}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"elbow_flexion_r": 125}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        "id": "shoulder-abd", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 0, "shoulder_elv_r": 5, "elbow_flexion_r": 5, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 1.0)},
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
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (25.0, 0.0, 55.0))},
        "segments": [seg(1.8, {"shoulder_elv_r": 10}, "pull"), seg(0.8, {}, "hold"), seg(2.2, {"shoulder_elv_r": 130}, "return"), seg(0.8, {}, "rest")],
    },
    {
        # 肘を 90° に曲げて脇につけ、ゴムバンドを外へ引く（外旋）・内へ引く（内旋）
        "id": "shoulder-rot", "model": "arm", "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4],
        "start": {"elv_angle_r": 30, "shoulder_elv_r": 10, "shoulder_rot_r": 0, "elbow_flexion_r": 90, "pro_sup_r": 0, **HAND_RELAXED},
        "segments": [
            seg(1.6, {"shoulder_rot_r": -50}, "er", torque={"shoulder_rot_r": 4.0}),
            seg(1.8, {"shoulder_rot_r": 0}, "er-back", torque={"shoulder_rot_r": 4.0}),
            seg(0.6, {}, "switch"),
            seg(1.6, {"shoulder_rot_r": 35}, "ir", torque={"shoulder_rot_r": -4.0}),
            seg(1.8, {"shoulder_rot_r": 0}, "ir-back", torque={"shoulder_rot_r": -4.0}),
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
        "id": "wrist-ext", "model": "arm", "supported": HOLDING, "balance": ["deviation_r", "flexion_r"],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 85, "flexion_r": 40, **HAND_RELAXED},
        "load": {"weight": ("thirdmc", (0.0, -0.03, 0.0), 1.0)},
        "segments": [seg(1.4, {"flexion_r": -45}, "lift"), seg(0.8, {}, "hold"), seg(1.8, {"flexion_r": 40}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # やわらかいボールを握る（指を曲げる力を出す間は指に抵抗）。手首は動かさない
        "id": "grip", "model": "arm", "supported": ARM_COORDS[:5], "balance": [c for c in ARM_COORDS[5:]],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, "flexion_r": -25, **{MCP[k]: 5 for k in FINGERS}, **{PIP[k]: 5 for k in FINGERS},
                  **{DIP[k]: 5 for k in FINGERS}, "mp_flexion_r": 0, "ip_flexion_r": 0},
        "segments": [
            # 握る力は上肢の模型（Lee ら 2015 の手。MyoHand より指・母指の筋が弱い）で出せる大きさに合わせる
            seg(1.4, {**{MCP[k]: 50 for k in FINGERS}, **{PIP[k]: 70 for k in FINGERS}, **{DIP[k]: 40 for k in FINGERS}, "mp_flexion_r": -20, "ip_flexion_r": -30},
                "close", torque={**{MCP[k]: -0.2 for k in FINGERS}, **{PIP[k]: -0.13 for k in FINGERS}, **{DIP[k]: -0.06 for k in FINGERS}, "ip_flexion_r": 0.05, "mp_flexion_r": 0.06}),
            seg(1.0, {}, "squeeze", torque={**{MCP[k]: -0.3 for k in FINGERS}, **{PIP[k]: -0.19 for k in FINGERS}, **{DIP[k]: -0.09 for k in FINGERS}, "ip_flexion_r": 0.06, "mp_flexion_r": 0.08}),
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
    # ---------------------------------------------------------------- 2026-12-04 に足した動き（docs/動きの図鑑.md「動きを増やす」）
    {
        # あおむけで、バーベル（片手 8 kg）を胸の上から天井へ押し上げる（ベンチプレス）。肩の水平内転と肘の伸展
        "id": "bench-press", "model": "arm", "gravity": (-G, 0.0, 0.0), "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4],
        "start": {"elv_angle_r": 85, "shoulder_elv_r": 88, "elbow_flexion_r": 8, "pro_sup_r": 60, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 8.0)},
        "segments": [seg(2.0, {"elv_angle_r": 15, "shoulder_elv_r": 75, "elbow_flexion_r": 95}, "lower"), seg(0.5, {}, "bottom"),
                     seg(1.6, {"elv_angle_r": 85, "shoulder_elv_r": 88, "elbow_flexion_r": 8}, "press"), seg(0.8, {}, "top")],
    },
    {
        # 腰かけて、前から引くケーブル（80 N）を、肘を曲げながら体へ引き寄せる（シーテッド・ロウ）
        "id": "row", "model": "arm", "supported": [], "balance": ARM_COORDS[:7],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 80, "elbow_flexion_r": 5, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (80.0, 0.0, 0.0))},
        "segments": [seg(1.6, {"shoulder_elv_r": 12, "elbow_flexion_r": 110}, "pull"), seg(0.8, {}, "hold"),
                     seg(2.0, {"shoulder_elv_r": 80, "elbow_flexion_r": 5}, "return"), seg(0.8, {}, "rest")],
    },
    # ---- 肩甲骨そのものの動き（2026-12-19。上肢の模型〈Seth 2019〉に肩甲骨を動かす筋がそろったので足せた）。
    # girdle_elev_r・girdle_prot_r は肩甲上腕リズムに足す鎖骨の挙上・前方突出（°。scripts/upper-limb/arm.py の GIRDLE_EXTRA）。上腕は胸郭に対する向きを保つ。
    # 肘は伸ばしきって骨（肘頭）で支える（supported。曲げると、肘を保つ筋が肩甲骨の筋より目立つ）
    {
        # 両手に 10 kg のダンベルを下げ、肘を伸ばしたまま肩をすくめる（シュラッグ）・下ろす
        "id": "shrug", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 0, "shoulder_elv_r": 5, "elbow_flexion_r": 0, "pro_sup_r": 0, "girdle_elev_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 10.0)},
        "segments": [seg(1.4, {"girdle_elev_r": 12}, "lift"), seg(1.0, {}, "hold"), seg(1.8, {"girdle_elev_r": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # いすに腰かけ、体の横の座面に手をついて、肘を伸ばしたまま肩を下げて体を持ち上げる（肩甲骨の下制。プッシュアップ）。
        # 片腕に体重の約 4 割（280 N）が座面から上向きにかかる
        "id": "depress", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 0, "shoulder_elv_r": 5, "elbow_flexion_r": 0, "pro_sup_r": 0, "girdle_elev_r": 0, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (0.0, 0.0, 280.0))},
        "segments": [seg(1.4, {"girdle_elev_r": -8}, "push"), seg(1.0, {}, "hold"), seg(1.6, {"girdle_elev_r": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 腕を前に水平に伸ばし、手のひらで押し返してくる 60 N に逆らって、肘を伸ばしたまま腕を前へ突き出す（肩甲骨の外転。パンチ）・戻す
        "id": "protract", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 90, "elbow_flexion_r": 0, "pro_sup_r": 0, "girdle_prot_r": 0, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (-60.0, 0.0, 0.0))},
        "segments": [seg(1.2, {"girdle_prot_r": 12}, "punch"), seg(0.6, {}, "hold"), seg(1.6, {"girdle_prot_r": 0}, "return"), seg(0.8, {}, "rest")],
    },
    {
        # 腕を前に水平に伸ばし、前から引くゴムバンド（60 N）に逆らって、肘を伸ばしたまま肩甲骨を背骨へ寄せる（内転）・戻す
        "id": "retract", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 90, "shoulder_elv_r": 90, "elbow_flexion_r": 0, "pro_sup_r": 0, "girdle_prot_r": 0, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (60.0, 0.0, 0.0))},
        "segments": [seg(1.4, {"girdle_prot_r": -12}, "squeeze"), seg(0.8, {}, "hold"), seg(1.6, {"girdle_prot_r": 0}, "return"), seg(0.8, {}, "rest")],
    },
    # ---- 2026-12-24 に足した動き。_u は手の道すじの上の割合（REACH。肩から見た手の位置 → 肩・肘の角度を reach_pose で解く）
    {
        # 腰かけて、両手のダンベル（6 kg ずつ）を肩の高さから頭の上へ押し上げる（ショルダープレス）・下ろす
        "id": "overhead-press", "model": "arm", "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4], "reach": "press",
        "start": {"_u": 0, "pro_sup_r": 60, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 6.0)},
        "segments": [seg(1.8, {"_u": 1}, "press"), seg(0.8, {}, "hold"), seg(2.0, {"_u": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 腰かけて、頭の上のバー（片手 180 N で上へ引かれる）を、肘を体の横へ下ろしながら胸の前まで引き下ろす（ラットプルダウン）・戻す
        "id": "pulldown", "model": "arm", "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4], "reach": "pulldown",
        "start": {"_u": 0, "pro_sup_r": 60, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (50.0, 0.0, 172.0))},
        "segments": [seg(1.8, {"_u": 1}, "pull"), seg(0.8, {}, "hold"), seg(2.2, {"_u": 0}, "return"), seg(0.8, {}, "rest")],
    },
    {
        # 前腕を台にのせ、手のひらを上にして、おもりを持った手首を曲げる（掌屈。リストカール）・下ろす
        "id": "wrist-flex", "model": "arm", "supported": HOLDING, "balance": ["deviation_r", "flexion_r"],
        "start": {"elbow_flexion_r": 90, "pro_sup_r": -85, "flexion_r": -40, **HAND_RELAXED},
        "load": {"weight": ("thirdmc", (0.0, -0.03, 0.0), 1.5)},
        "segments": [seg(1.4, {"flexion_r": 45}, "lift"), seg(0.8, {}, "hold"), seg(1.8, {"flexion_r": -40}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 肘を 90° に曲げ、親指を上にして前腕を台にのせ、ゴムバンドに逆らって手首を親指の側へ（橈屈）・小指の側へ（尺屈）倒す
        "id": "wrist-dev", "model": "arm", "supported": HOLDING, "balance": ["deviation_r", "flexion_r"], "still": 0.0012,
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, "deviation_r": 5, **HAND_RELAXED},
        "segments": [
            seg(1.4, {"deviation_r": 24}, "radial", torque={"deviation_r": -1.5}),
            seg(1.6, {"deviation_r": 5}, "radial-back", torque={"deviation_r": -1.5}),
            seg(0.6, {}, "switch"),
            seg(1.4, {"deviation_r": -9}, "ulnar", torque={"deviation_r": 1.5}),
            seg(1.6, {"deviation_r": 5}, "ulnar-back", torque={"deviation_r": 1.5}),
            seg(0.6, {}, "rest"),
        ],
    },
    {
        # 左脚で立ち、横へ開いた右脚を、外へ引くケーブル（32 N·m）に逆らって内へ寄せ、左脚の前まで交差させる（股関節の内転）
        "id": "hip-add", "model": "legs", "supported": ["subtalar_angle_r", "mtp_angle_r"], "balance": LEG_COORDS[:5],
        "start": {"hip_flexion_r": 8, "hip_adduction_r": -25, "knee_angle_r": 3},
        "segments": [seg(1.4, {"hip_adduction_r": 8}, "pull", torque={"hip_adduction_r": -32.0}), seg(0.6, {}, "hold", torque={"hip_adduction_r": -32.0}),
                     seg(1.8, {"hip_adduction_r": -25}, "return", torque={"hip_adduction_r": -32.0}), seg(0.6, {}, "rest", torque={"hip_adduction_r": -32.0})],
    },
    {
        # いすに腰かけて足を少し浮かせ、ゴムバンドに逆らって足の裏を内へ向ける（内がえし）・外へ向ける（外がえし）
        "id": "foot-inv", "model": "legs", "supported": LEG_COORDS[:4] + ["mtp_angle_r"], "balance": ["ankle_angle_r", "subtalar_angle_r"],
        "start": {"hip_flexion_r": 90, "knee_angle_r": 75, "ankle_angle_r": -10, "subtalar_angle_r": 0},
        "segments": [
            seg(1.3, {"subtalar_angle_r": 18}, "invert", torque={"subtalar_angle_r": -4.0}),
            seg(1.5, {"subtalar_angle_r": 0}, "invert-back", torque={"subtalar_angle_r": -4.0}),
            seg(0.6, {}, "switch"),
            seg(1.3, {"subtalar_angle_r": -15}, "evert", torque={"subtalar_angle_r": 4.0}),
            seg(1.5, {"subtalar_angle_r": 0}, "evert-back", torque={"subtalar_angle_r": 4.0}),
            seg(0.6, {}, "rest"),
        ],
    },
    {
        # 両脚で立ち、体重を右脚へ移して、左脚を上げて右脚1本で立つ（中殿筋・小殿筋が骨盤を水平に保つ）。_share は右脚にかかる体重の割合
        "id": "single-leg", "model": "legs", "stand": "single", "supported": ["mtp_angle_r"], "balance": LEG_COORDS[:6],
        "start": {"knee_angle_r": 3, "ankle_angle_r": 0, "knee_angle_l": 3, "_share": 0.5},
        "segments": [seg(1.6, {"_share": 1.0}, "shift"), seg(1.4, {"hip_flexion_l": 45, "knee_angle_l": 75, "ankle_angle_l": -10}, "lift"), seg(1.6, {}, "hold"),
                     seg(1.4, {"hip_flexion_l": 0, "knee_angle_l": 3, "ankle_angle_l": 0}, "lower"), seg(1.6, {"_share": 0.5}, "back")],
    },
    {
        # あおむけで膝を立て、足と肩を床につけたまま、骨盤の上にのせた 40 kg のバーベルごとお尻を持ち上げる（ヒップリフト）・下ろす。_h は股関節の上がった高さ（m）
        "id": "bridge", "model": "legs", "bridge": True, "plate": 40.0, "supported": ["subtalar_angle_r", "mtp_angle_r"], "balance": LEG_COORDS[:5],
        "start": {"_h": 0.0},
        "segments": [seg(1.6, {"_h": 0.21}, "lift"), seg(1.0, {}, "hold"), seg(1.8, {"_h": 0.0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 歩く（歩行周期。右脚の踵が着いてから、次に右脚の踵が着くまで）。関節の角度と関節のトルクは実測（Fukuchi ら 2018）
        "id": "gait", "model": "legs", "gait": True, "supported": ["subtalar_angle_r", "mtp_angle_r"], "balance": LEG_COORDS[:5],
    },
    # ---- 2026-12-25 に足した動き（docs/動きの図鑑.md「動きの種類を広げる」）。体全体で体重を支える動きは whole.py、あごと眼は head.mjs
    {
        # 肘を台について、指にかけたゴムの輪に逆らって指を伸ばして開く・ゆっくり戻す。手首は動かさない
        "id": "finger-ext", "model": "arm", "supported": [*ARM_COORDS[:5], *ARM_COORDS[7:11]], "balance": ["deviation_r", "flexion_r", *MCP.values(), *ABD.values(), *PIP.values(), *DIP.values()],
        "rename": {"UI_UB5": "abductor-digiti-minimi-of-hand"},
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, **FINGER_CURL},
        "segments": [seg(1.4, {**{MCP[k]: 0 for k in FINGERS}, **{PIP[k]: 5 for k in FINGERS}, **{DIP[k]: 3 for k in FINGERS}}, "open", torque=FINGER_BAND),
                     seg(0.8, {}, "hold", torque=FINGER_BAND), seg(1.6, FINGER_CURL, "back", torque=FINGER_BAND), seg(0.8, {}, "rest")],
    },
    {
        # 手のひらを下にして、指にかけたゴムの輪に逆らって指を開く（外転）・戻す。次に、指の間にはさんだスポンジを押しつぶして閉じる（内転）
        "id": "finger-spread", "model": "arm", "supported": [*ARM_COORDS[:7], *ARM_COORDS[7:11]], "balance": [*MCP.values(), *ABD.values(), *PIP.values(), *DIP.values()],
        "still": 0.0005, "rename": {"UI_UB5": "abductor-digiti-minimi-of-hand"},
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 80, **fan(0)},
        "segments": [seg(1.3, fan(15), "spread", torque=SPREAD_BAND), seg(0.8, {}, "spread-hold", torque=SPREAD_BAND), seg(1.4, fan(0), "spread-back", torque=SPREAD_BAND),
                     seg(0.9, fan(11), "switch"), seg(1.3, fan(-3), "close", torque=fan(0.1)), seg(0.8, {}, "close-hold", torque=fan(0.1)), seg(0.9, fan(0), "rest")],
    },
    {
        # いすに腰かけて膝を直角に曲げ、膝の上に約 30 kg をのせて、かかとを上げる・ゆっくり下ろす（ヒラメ筋のつま先立ち）
        "id": "seated-calf", "model": "legs", "supported": [*LEG_COORDS[:4], "subtalar_angle_r", "mtp_angle_r"], "balance": ["ankle_angle_r"], "app": "heel",
        "start": {"hip_flexion_r": 90, "knee_angle_r": 90, "ankle_angle_r": 3},
        "segments": [seg(1.4, {"ankle_angle_r": -25}, "rise", torque={"ankle_angle_r": 40.0}), seg(0.8, {}, "hold", torque={"ankle_angle_r": 40.0}),
                     seg(1.8, {"ankle_angle_r": 3}, "lower", torque={"ankle_angle_r": 40.0}), seg(0.8, {}, "rest")],
    },
    {
        # あおむけで、右の膝を伸ばしたまま脚を持ち上げる（下肢伸展挙上。SLR）・ゆっくり下ろす
        "id": "leg-raise", "model": "legs", "gravity": (0.0, G, 0.0), "floor": ("hip_flexion_r", 0.0, 6.0),
        "start": {"hip_flexion_r": 0, "knee_angle_r": 2, "ankle_angle_r": -10},
        "segments": [seg(1.6, {"hip_flexion_r": 55}, "raise"), seg(0.8, {}, "hold"), seg(2.0, {"hip_flexion_r": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # いすに腰かけ、足の指にかけたゴムバンド（付け根で約 2 N·m）に逆らって指を曲げる・戻す。次に甲の側へ反らす・戻す
        "id": "toes", "model": "legs", "supported": [*LEG_COORDS[:4], "subtalar_angle_r"], "balance": ["ankle_angle_r", "mtp_angle_r"], "still": 0.0015,
        "start": {"hip_flexion_r": 90, "knee_angle_r": 75, "ankle_angle_r": 0, "mtp_angle_r": 0},
        "segments": [seg(1.2, {"mtp_angle_r": 28}, "curl", torque={"mtp_angle_r": -2.0}), seg(1.4, {"mtp_angle_r": 0}, "curl-back", torque={"mtp_angle_r": -2.0}), seg(0.6, {}, "switch"),
                     seg(1.2, {"mtp_angle_r": -38}, "extend", torque={"mtp_angle_r": 2.0}), seg(1.4, {"mtp_angle_r": 0}, "extend-back", torque={"mtp_angle_r": 2.0}), seg(0.6, {}, "rest")],
    },
    # ---- 2026-12-31 に足した動き（docs/動きの図鑑.md「動きをさらに増やす」）
    {
        # 横に上げた腕を、右上から引くケーブル（75 N）に逆らって、体の横へ引き下ろす（肩の内転）・戻す
        "id": "shoulder-add", "model": "arm", "supported": ARM_COORDS[3:7], "balance": ARM_COORDS[:3],
        "start": {"elv_angle_r": 0, "shoulder_elv_r": 95, "elbow_flexion_r": 5, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"pull": ("lunate", (0.0, 0.0, 0.0), (0.0, -45.0, 60.0))},
        "segments": [seg(1.6, {"shoulder_elv_r": 12}, "pull"), seg(0.8, {}, "hold"), seg(2.0, {"shoulder_elv_r": 95}, "return"), seg(0.8, {}, "rest")],
    },
    {
        # 3 kg の物を、体の近くから前へ遠ざけて差し出す・引き寄せる（重さは同じで、肩と肘のてこだけが変わる）
        "id": "reach-out", "model": "arm", "supported": ARM_COORDS[4:7], "balance": ARM_COORDS[:4],
        "start": {"elv_angle_r": 85, "shoulder_elv_r": 12, "elbow_flexion_r": 110, "pro_sup_r": 0, **HAND_RELAXED},
        "load": {"weight": ("lunate", (0.0, 0.0, 0.0), 3.0)},
        "segments": [seg(1.8, {"shoulder_elv_r": 82, "elbow_flexion_r": 8}, "out"), seg(0.8, {}, "far"), seg(1.8, {"shoulder_elv_r": 12, "elbow_flexion_r": 110}, "back"), seg(0.8, {}, "near")],
    },
    {
        # 前腕を台にのせ、棒を握った手首を、真ん中へ引き戻すばね（倒した角度に比例）に逆らって、ぐるりと1周回す（分回し）。
        # _r は円の大きさ（0〜1）、_c は円の上の向き（0＝掌屈・90＝橈屈・180＝背屈・270＝尺屈）。CIRCLE
        "id": "wrist-circle", "model": "arm", "supported": ARM_COORDS[:5], "balance": ["deviation_r", "flexion_r"], "still": 0.0012, "circle": True,
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, "_r": 0, "_c": 0, **HAND_RELAXED},
        "segments": [seg(0.9, {"_r": 1}, "flex"), seg(1.2, {"_c": 45}, "flex", ease="in"), seg(1.2, {"_c": 135}, "radial", ease="linear"), seg(1.2, {"_c": 225}, "extend", ease="linear"),
                     seg(1.2, {"_c": 315}, "ulnar", ease="linear"), seg(1.2, {"_c": 360}, "back", ease="out"), seg(0.9, {"_r": 0}, "back"), seg(0.6, {}, "rest")],
    },
    {
        # 中指で、指先だけを曲げる（中節を押さえて。深指屈筋）・指の中ほどで曲げる（ほかの指を伸ばして押さえて。浅指屈筋）。診察で2つの屈筋を見分ける方法
        "id": "finger-tip", "model": "arm", "supported": [c for c in ARM_COORDS if c not in (PIP[3], DIP[3])], "balance": [PIP[3], DIP[3]], "still": 0.0005,
        "start": {"elbow_flexion_r": 90, "pro_sup_r": -60, **{MCP[k]: 0 for k in FINGERS}, **{PIP[k]: 3 for k in FINGERS}, **{DIP[k]: 2 for k in FINGERS}},
        "segments": [seg(1.2, {DIP[3]: 50}, "tip", torque={DIP[3]: -0.2}, held=[PIP[3]]), seg(0.8, {}, "tip-hold", torque={DIP[3]: -0.2}, held=[PIP[3]]),
                     seg(1.2, {DIP[3]: 2}, "tip-back", torque={DIP[3]: -0.2}, held=[PIP[3]]), seg(0.6, {}, "switch"),
                     seg(1.2, {PIP[3]: 40}, "middle", torque={PIP[3]: -0.35}), seg(0.8, {}, "middle-hold", torque={PIP[3]: -0.35}), seg(1.2, {PIP[3]: 3}, "middle-back", torque={PIP[3]: -0.35}), seg(0.6, {}, "rest")],
    },
    {
        # 小指の側を台につけた手の母指を、輪ゴムに逆らって立てる（伸展と橈側外転）・戻す。次に母指の先だけを曲げる・戻す
        "id": "thumb-up", "model": "arm", "supported": [c for c in ARM_COORDS if c not in THUMB], "balance": THUMB, "still": 0.0005,
        "start": {"elbow_flexion_r": 90, "pro_sup_r": 0, "cmc_flexion": -20, "cmc_abduction": 0, "mp_flexion_r": -20, "ip_flexion_r": -25, **FINGER_CURL},
        "segments": [seg(1.2, {"cmc_flexion": 10, "mp_flexion_r": 0, "ip_flexion_r": 5}, "up", torque=THUMB_BAND), seg(0.8, {}, "hold", torque=THUMB_BAND),
                     seg(1.4, {"cmc_flexion": -20, "mp_flexion_r": -20, "ip_flexion_r": -25}, "back", torque=THUMB_BAND), seg(0.5, {}, "switch"),
                     seg(1.2, {"ip_flexion_r": -65}, "bend", torque={"ip_flexion_r": 0.2}), seg(0.8, {}, "bend-hold", torque={"ip_flexion_r": 0.2}), seg(1.2, {"ip_flexion_r": -25}, "bend-back", torque={"ip_flexion_r": 0.2}), seg(0.6, {}, "rest")],
    },
    {
        # 左脚で立ち、右の膝を外へ開きながら曲げて、足首を左の膝の上へ持っていく（あぐらの形。縫工筋）・戻す
        "id": "cross-leg", "model": "legs", "supported": LEG_COORDS[4:], "balance": LEG_COORDS[:4],
        "start": {"hip_flexion_r": 0, "hip_adduction_r": 0, "hip_rotation_r": 0, "knee_angle_r": 5},
        "segments": [seg(1.8, {"hip_flexion_r": 45, "hip_adduction_r": -24, "hip_rotation_r": -25, "knee_angle_r": 95}, "lift"), seg(0.8, {}, "hold"),
                     seg(2.0, {"hip_flexion_r": 0, "hip_adduction_r": 0, "hip_rotation_r": 0, "knee_angle_r": 5}, "lower"), seg(0.8, {}, "rest")],
    },
]

# 指先つまみの姿勢と力（pinch_pose で母指の先と示指の先が合うように決める）
PINCH: dict[str, float] = {}
PINCH_FORCE: dict[str, float] = {}

# ---------------------------------------------------------------- 歩行（Fukuchi ら 2018、CC BY 4.0）

GAIT_DIR = os.path.join(ROOT, "data-raw/gait/wbds")
# 1歩行周期の長さ（秒）。平均の歩く速さ 1.26 m/s の目安（ストライド 約 1.36 m、毎分 約 111 歩）
GAIT_PERIOD = 1.08


TIP_AXIS: dict[str, np.ndarray] = {}


def finger_tips(M: Model, angles: dict[str, float]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """母指の先・示指の先（末節骨の付け根から、骨の向きに 2.4 cm・1.7 cm）と、示指の先が曲がる向き。
    骨の向きは、まっすぐの姿勢で1つ手前の骨の付け根から末節骨の付け根へ向かう向きを、末節骨の座標で覚えておく"""
    m, d = M.m, M.d
    if not TIP_AXIS:
        M.pose({})
        mujoco.mj_kinematics(m, d)
        for tip, base in (("distal_thumb", "proximal_thumb"), ("distph2", "midph2")):
            v = d.xpos[m.body(tip).id] - d.xpos[m.body(base).id]
            TIP_AXIS[tip] = d.xmat[m.body(tip).id].reshape(3, 3).T @ (v / np.linalg.norm(v))

    def tips(a: dict[str, float]) -> tuple[np.ndarray, np.ndarray]:
        M.pose(a)
        mujoco.mj_kinematics(m, d)
        out = []
        for name, length in (("distal_thumb", 0.024), ("distph2", 0.017)):
            b = m.body(name).id
            out.append(d.xpos[b] + length * d.xmat[b].reshape(3, 3) @ TIP_AXIS[name])
        return out[0], out[1]

    thumb_tip, index_tip = tips(angles)
    _, bent = tips(dict(angles, **{DIP[2]: angles.get(DIP[2], 0) + 5, PIP[2]: angles.get(PIP[2], 0) + 5}))
    moved = bent - index_tip
    return thumb_tip, index_tip, moved / (np.linalg.norm(moved) + 1e-9)


def pinch_setup(M: Model, base: dict[str, float]) -> None:
    """指先つまみ: 示指を曲げた形（MCP 45°・PIP 55°・DIP 25°）に、母指の先が届く母指の姿勢を探し（PINCH）、
    つまむ力 10 N（示指の先を押し返し、母指の先を押し返す）を関節のトルクにする（PINCH_FORCE。力の仕事を角度で微分）"""
    index = {MCP[2]: 45, PIP[2]: 55, DIP[2]: 25}
    best = None
    for cf in range(-45, 11, 5):
        for ca in range(-25, 41, 5):
            for mp in (-30, -20, -10, 0):
                for ip in (-30, -20, -10, 0):
                    a = dict(base, cmc_flexion=cf, cmc_abduction=ca, mp_flexion_r=mp, ip_flexion_r=ip, **index)
                    t, i, _ = finger_tips(M, a)
                    d = float(np.linalg.norm(t - i))
                    if best is None or d < best[0]:
                        best = (d, {"cmc_flexion": cf, "cmc_abduction": ca, "mp_flexion_r": mp, "ip_flexion_r": ip, **index})
    PINCH.clear()
    PINCH.update(best[1])
    pose = dict(base, **PINCH)
    _, _, n = finger_tips(M, pose)
    force = 10.0
    PINCH_FORCE.clear()
    for c in ["cmc_flexion", "cmc_abduction", "mp_flexion_r", "ip_flexion_r", MCP[2], PIP[2], DIP[2], ABD[2], "flexion_r", "deviation_r"]:
        w = []
        for sign in (1, -1):
            t, i, _ = finger_tips(M, dict(pose, **{c: pose.get(c, 0) + sign * 0.4}))
            # 示指の先には曲がる向きと逆の力、母指の先には同じ大きさで逆向き（曲がる向き）の力
            w.append(float((-force * n) @ i + (force * n) @ t))
        PINCH_FORCE[c] = (w[0] - w[1]) / math.radians(0.8)
    print(f"   つまむ姿勢 {PINCH}（先の間 {best[0] * 1000:.1f} mm）、トルク {{{', '.join(f'{k}: {v:.2f}' for k, v in PINCH_FORCE.items())}}}")


def gait_curves() -> dict:
    """若い成人（24人）が地面をふつうの速さで歩いたときの、右脚の関節の角度（°）と関節のトルク（N·m/kg）の平均。
    1歩行周期（右の踵が着いた時を 0%）を FRAMES 点に。WBDS の walkOC（Visual3D の値。時間で 0〜100% の 101 点）"""
    import csv
    info = list(csv.DictReader(open(os.path.join(GAIT_DIR, "WBDSinfo.csv"))))
    young = {int(r["Subject"]) for r in info if r["AgeGroup"] == "Young"}

    def mean(kind: str) -> tuple[list[str], np.ndarray]:
        arr, head = [], []
        for p in sorted(glob.glob(os.path.join(GAIT_DIR, f"WBDS*walkOC{kind}.txt"))):
            if int(os.path.basename(p)[4:6]) not in young:
                continue
            rows = [line.rstrip("\n").split("\t") for line in open(p)]
            head = rows[0]
            arr.append([[float(x) for x in r] for r in rows[1:]])
        return head, np.nanmean(np.array(arr), axis=0)

    ha, A = mean("ang")
    hk, K = mean("knt")
    x = np.arange(FRAMES) / FRAMES * 100

    def col(head: list[str], X: np.ndarray, name: str) -> np.ndarray:
        return np.interp(x, np.arange(101), X[:, head.index(name)])

    out = {
        "n": len(young),
        # 角度: Visual3D の股関節 Z＝屈曲・X＝内転・Y＝内旋、膝 Z＝屈曲、足首 Z＝背屈
        "hip_flexion_r": col(ha, A, "RHipAngleZ"), "hip_adduction_r": col(ha, A, "RHipAngleX"),
        "hip_rotation_r": col(ha, A, "RHipAngleY") - float(np.mean(A[:, ha.index("RHipAngleY")])),
        "knee_angle_r": col(ha, A, "RKneeAngleZ"), "ankle_angle_r": col(ha, A, "RAnkleAngleZ"),
        # 骨盤（右の周期）: X＝傾き（左右）・Y＝回旋・Z＝前傾
        "pelvis_list": col(ha, A, "RPelvisAngleX"), "pelvis_rot": col(ha, A, "RPelvisAngleY"),
        "pelvis_tilt": col(ha, A, "RPelvisAngleZ") - float(np.mean(A[:, ha.index("RPelvisAngleZ")])),
        # 関節のトルク（内部モーメント、N·m/kg）→ モデルの関節の正の向き。股関節 Z＝屈筋・X＝外転筋・Y＝内旋筋、膝 Z＝伸筋、足首 Z＝底屈筋
        "tau": {
            "hip_flexion_r": col(hk, K, "RHipMomentZ"), "hip_adduction_r": -col(hk, K, "RHipMomentX"), "hip_rotation_r": col(hk, K, "RHipMomentY"),
            "knee_angle_r": -col(hk, K, "RKneeMomentZ"), "ankle_angle_r": -col(hk, K, "RAnkleMomentZ"),
        },
        "grf": col(hk, K, "RGRFY"),
    }
    stance = out["grf"] > 0.5
    out["toe_off"] = float(next(i for i in range(FRAMES // 3, FRAMES) if not stance[i]) / FRAMES)
    return out


def gait_timeline(motion: dict) -> tuple[np.ndarray, list[dict[str, float]], list[dict], list[tuple[float, float, str]], dict]:
    """歩行の時刻・右脚の角度・区分（Perry の8つのうち初期接地を除く7つ。右脚で）・関節のトルク（N·m）"""
    g = gait_curves()
    times = np.arange(FRAMES) / FRAMES * GAIT_PERIOD
    keys = ["hip_flexion_r", "hip_adduction_r", "hip_rotation_r", "knee_angle_r", "ankle_angle_r"]
    poses = [{k: float(g[k][i]) for k in keys} for i in range(FRAMES)]
    to = g["toe_off"]
    # 左のつま先が離れる＝荷重応答期の終わり（左の踵が着く 50% の 12% 前のつま先離地と同じ割合で、0% から to−0.5 のところ）
    spans = [(0.0, to - 0.5, "loading"), (to - 0.5, 0.31, "midstance"), (0.31, 0.5, "terminal-stance"), (0.5, to, "preswing"),
             (to, to + (1 - to) / 3, "initial-swing"), (to + (1 - to) / 3, to + 2 * (1 - to) / 3, "midswing"), (to + 2 * (1 - to) / 3, 1.0, "terminal-swing")]
    tau = {k: v * BODY_MASS for k, v in g["tau"].items()}
    return times, poses, [{}] * FRAMES, spans, {"tau": tau, "curves": g}

# ---------------------------------------------------------------- 時間変化


def timeline(motion: dict) -> tuple[np.ndarray, list[dict[str, float]], list[dict], list[tuple[float, float, str]]]:
    """FRAMES 点の時刻・角度・その時刻の区分（torque など）・区分の [初め, 終わり, key]（1周を 0〜1 で）"""
    keys = [dict(motion["start"])]
    for s in motion["segments"]:
        to = PINCH if s["to"] == "PINCH" else s["to"]
        keys.append({**keys[-1], **to})
    total = sum(s["seconds"] for s in motion["segments"])
    spans, t0 = [], 0.0
    for s in motion["segments"]:
        # 同じ名前の区分が続くときは1つにまとめる（分回しの円の初めと終わり）
        first = spans.pop()[0] if spans and spans[-1][2] == s["key"] else t0 / total
        spans.append((first, (t0 + s["seconds"]) / total, s["key"]))
        t0 += s["seconds"]
    times = np.arange(FRAMES) / FRAMES * total
    poses, segs = [], []
    for t in times:
        acc = 0.0
        for k, s in enumerate(motion["segments"]):
            if t < acc + s["seconds"] or k == len(motion["segments"]) - 1:
                u = min(1.0, max(0.0, (t - acc) / s["seconds"]))
                # なめらかに（最小躍度）。止まらずに続ける円の動きは、初めだけ速くなり・同じ速さ・終わりだけ遅くなる
                e = {"in": u**2, "linear": u, "out": 1 - (1 - u) ** 2}.get(s.get("ease"), u**3 * (10 - 15 * u + 6 * u**2))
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


RAWQ = "q:"  # この印の付いた座標は、上肢の模型の関節そのもの（鎖骨・肩甲骨・肩甲上腕関節。raw_shoulder）


def raw_shoulder() -> list[str]:
    """肩をつり合わせるときの座標: 胸鎖関節の2つ・肩甲胸郭の4つ・肩甲上腕関節の3つ（上肢の模型の関節）"""
    return [RAWQ + n for n in upper.GIRDLE + upper.GLENOHUMERAL]


def _rotvec(R: np.ndarray) -> np.ndarray:
    """小さい回転行列 → 回転ベクトル（rad）"""
    return 0.5 * np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])


def frame_terms(limb: Limb, angles: dict[str, float], gravity: np.ndarray, forces: list[tuple[str, tuple, np.ndarray]],
                torque: dict[str, float], h: float = 0.4) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """関節ごとに筋が出すべきトルク tau（N·m）と、筋の長さの角度微分 dL（筋 × 関節。m/rad）と、肩鎖関節のすき間の角度微分 dG
    （3 × 関節。m/rad。上肢の模型の関節を直に動かすとき〈RAW〉だけ。肩鎖関節でつながる力を求めるため）。
    RAWQ の座標は、姿勢の qpos からその関節だけを動かす（連動する関節はついていく）。そのとき外からのトルク（肩の回旋のゴムバンド）は、
    上腕骨の長軸のまわりの回転の量で分ける"""
    M = limb.M
    n = len(limb.coords)
    tau = np.zeros(n)
    dL = np.zeros((M.m.nu, n))
    dG = np.zeros((3, n))
    raw = any(c.startswith(RAWQ) for c in limb.coords)
    if raw:
        m, d = M.m, M.d
        q0 = M.pose(angles).copy()
        hum, uln = m.body("humerus").id, m.body("ulna").id
        sc, ss = m.site("AC_clavicle").id, m.site("AC_scapula").id

        def humerus_state(q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            d.qpos[:] = q
            mujoco.mj_kinematics(m, d)
            axis = d.xpos[uln] - d.xpos[hum]
            return d.xmat[hum].reshape(3, 3).copy(), axis / np.linalg.norm(axis)

        # 肩の回旋（今までの角度）1° あたりの、上腕骨の長軸のまわりの回転（rad）
        rot_torque = torque.get("shoulder_rot_r", 0.0)
        if rot_torque:
            Rp, a = humerus_state(M.pose(dict(angles, shoulder_rot_r=angles.get("shoulder_rot_r", 0) + 0.5)))
            Rm, _ = humerus_state(M.pose(dict(angles, shoulder_rot_r=angles.get("shoulder_rot_r", 0) - 0.5)))
            per_rad = float(_rotvec(Rp @ Rm.T) @ a) / math.radians(1.0)
            M.pose(angles)
    for c, name in enumerate(limb.coords):
        vals = []
        if name.startswith(RAWQ):
            adr = int(M.m.jnt_qposadr[M.m.joint(name[len(RAWQ):]).id])
            hr = math.radians(h)
            for sign in (1, -1):
                q = q0.copy()
                q[adr] += sign * hr
                M._couple(q)
                R, a = humerus_state(q)
                V = limb.potential(gravity)
                W = sum(f @ limb.point(body, local) for body, local, f in forces)
                mujoco.mj_forward(M.m, M.d)
                vals.append((V - W, M.d.actuator_length.copy(), M.d.site_xpos[sc] - M.d.site_xpos[ss], R, a))
            rad = 2 * hr
            tau[c] = (vals[0][0] - vals[1][0]) / rad
            if rot_torque:
                dtheta = float(_rotvec(vals[0][3] @ vals[1][3].T) @ vals[0][4]) / per_rad  # 回旋の角度（rad）の変わり
                tau[c] -= rot_torque * dtheta / rad
            dL[:, c] = (vals[0][1] - vals[1][1]) / rad
            dG[:, c] = (vals[0][2] - vals[1][2]) / rad
            M.d.qpos[:] = q0
            continue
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
    return tau, dL, dG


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
    if stand in ("midfoot", "single"):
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


def body_com(limb: Limb, angles: dict[str, float]) -> np.ndarray:
    """両脚（左右それぞれの姿勢）＋骨盤＋上半身（体重の 0.62。骨盤の上 0.33 m）の重心（骨盤の座標）"""
    M = limb.M
    M.pose(angles)
    mujoco.mj_kinematics(M.m, M.d)
    mujoco.mj_comPos(M.m, M.d)
    m, d = M.m, M.d
    mass, moment = 0.0, np.zeros(3)
    for b in range(m.nbody):
        name = m.body(b).name
        if name in ("world", "root"):
            continue
        mass += m.body_mass[b]
        moment += m.body_mass[b] * d.xipos[b]
    pelvis = d.xpos[m.body("pelvis").id]
    hat = 0.62 * BODY_MASS
    return (moment + hat * (pelvis + np.array([0, 0, 0.33]))) / (mass + hat)


def left_support(limb: Limb) -> np.ndarray:
    """左足の中ほど（pose のあとに呼ぶ）"""
    return 0.35 * limb.point("calcn_l", (0, 0, 0)) + 0.65 * limb.point("toes_l", (0, 0, 0))


def single_pose(limb: Limb, angles: dict[str, float]) -> tuple[dict[str, float], float, float]:
    """右脚で立つ姿勢。右脚にかかる体重の割合 share（0.5＝両脚に半分ずつ、1＝右脚だけ）に合わせて、
    骨盤を水平に保ったまま右へ寄せ（右の股関節の内転＝左の股関節の外転 α°。足の裏は距骨下関節で床に平らに）、
    重心が「右足と左足を share で分けた点」の真上に来るようにする。前後は体を前へ傾ける（lean。しゃがむと同じ）"""
    a = dict(angles)
    share = a.pop("_share", 1.0)
    alpha = 0.0
    lean = 0.0
    for _ in range(60):
        a["hip_adduction_r"] = alpha
        a["hip_adduction_l"] = -alpha
        a["subtalar_angle_r"] = max(-20.0, min(20.0, -alpha))
        a["hip_flexion_r"] = a.get("knee_angle_r", 0) - a.get("ankle_angle_r", 0) + math.degrees(lean)
        com = body_com(limb, a)
        right = support_point(limb, "midfoot")
        target = share * right + (1 - share) * left_support(limb)
        # 左右: 重心が目標より左（+x）なら、右足をもっと内（+x）へ＝内転を増やす（脚の長さ 0.85 m で角度へ）
        alpha += math.degrees((com[0] - target[0]) / 0.85) * 0.6
        v = com - target
        lean = 0.5 * lean + 0.5 * math.atan2(v[1], v[2])
    return a, lean, share


# 手の道すじ: 肩（上腕骨頭）から見た手首の位置（前・右・上 m）の初めと終わりと、そのときの肘の位置の目安
REACH = {
    # 中ほどの点は、肘が外へ張り出して前腕がまっすぐ立つ所（決めないと肘が前へ寄り、外転 90° の近くで上腕がねじれる）
    "press": (((0.10, 0.16, 0.06), (0.05, 0.14, -0.20)), ((0.06, 0.20, 0.27), (0.04, 0.27, 0.03)), ((0.02, 0.06, 0.52), (0.03, 0.12, 0.26))),
    "pulldown": (((0.18, 0.10, 0.46), (0.13, 0.09, 0.22)), ((0.28, 0.10, 0.24), (0.18, 0.18, 0.03)), ((0.27, 0.10, 0.02), (-0.04, 0.10, -0.23))),
}
REACH_ANGLES = ["elv_angle_r", "shoulder_elv_r", "shoulder_rot_r", "elbow_flexion_r"]


def reach_poses(M: Model, motion: dict, poses: list[dict[str, float]]) -> list[dict[str, float]]:
    """手の道すじの割合 _u → 肩と肘の角度。_u を 0〜1 の 21 点で順に解き（前の点から続けて）、間は線形に補う"""
    (h0, e0), (hm, em), (h1, e1) = (np.array(x) for x in REACH[motion["reach"]])
    limb = Limb(M, [], [], [])
    base = {k: v for k, v in motion["start"].items() if k != "_u"}
    x = np.array([40.0, 60.0, -20.0, 110.0])
    grid = []

    def place(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        M.pose(dict(base, **dict(zip(REACH_ANGLES, x))))
        shoulder = limb.point("humerus", (0, 0, 0))
        out = []
        for body in ("lunate", "ulna"):
            v = limb.point(body, (0, 0, 0)) - shoulder
            out.append(np.array([v[0], -v[1], v[2]]))
        return out[0], out[1]

    for i in range(21):
        u = i / 20
        # 初め・中ほど・終わりの3点を通るなめらかな曲線（2次式）
        w0, wm, w1 = (1 - u) * (1 - 2 * u), 4 * u * (1 - u), u * (2 * u - 1)
        hand, elbow = h0 * w0 + hm * wm + h1 * w1, e0 * w0 + em * wm + e1 * w1
        prev = x.copy()

        def resid(q: np.ndarray) -> np.ndarray:
            h, e = place(q)
            return np.concatenate([(h - hand) * 10, (e - elbow) * 3, (q - prev) * (0.0 if i == 0 else 0.001)])

        x = least_squares(resid, prev, bounds=([-90, 0, -90, 0], [130, 175, 60, 146]), diff_step=0.02, x_scale=30.0).x
        grid.append(x)
        if i in (0, 10, 20):
            h, _ = place(x)
            print(f"   {motion['id']} 手の道 {u:.1f}: 角度 {x.round(0)} 手 {h.round(2)}（目当て {hand.round(2)}）")
    grid = np.array(grid)
    return [{**{k: v for k, v in p.items() if k != "_u"}, **{a: float(np.interp(p["_u"], np.linspace(0, 1, 21), grid[:, j])) for j, a in enumerate(REACH_ANGLES)}}
            for p in poses]


# ブリッジ: 肩の床に着く点（股関節から頭の側へ m）・床に休んでいるときの股関節の高さ・足首の高さ、床に残る頭と腕の重さ（kg）
BRIDGE = {"trunk": 0.45, "hip": 0.09, "ankle": 0.09, "resting": 0.18 * BODY_MASS}


def bridge_poses(limb: Limb, poses: list[dict[str, float]], plate: float = 0.0) -> list[tuple[dict[str, float], float, float, float]]:
    """股関節の高さ _h → 脚の角度・体の傾き ψ（ラジアン。股関節が肩より高い向き）・片足の床反力（N）・床から離れた割合。
    肩と足首は床の上で動かさず、足の裏は床に平らに保つ。床反力は、肩のまわりの重さのモーメントのつり合いから"""
    M = limb.M
    m, d = M.m, M.d
    names = ["hip_flexion_r", "knee_angle_r", "ankle_angle_r"]

    def axes(psi: float) -> tuple[np.ndarray, np.ndarray]:
        return np.array([0, -math.cos(psi), -math.sin(psi)]), np.array([0, math.sin(psi), -math.cos(psi)])  # 上・足の側（骨盤の座標）

    def where(x: np.ndarray, psi: float) -> tuple[float, float, float]:
        """股関節から見た足首の 足の側・上 の位置と、足の裏の傾き"""
        M.pose(dict(zip(names, x)))
        up, caudal = axes(psi)
        v = limb.point("talus_r", (0, 0, 0)) - limb.point("femur_r", (0, 0, 0))
        sole = limb.point("toes_r", (0, 0, 0)) - limb.point("calcn_r", (0, 0, 0))
        return float(v @ caudal), float(v @ up), float(sole @ up)

    M.pose({})
    sole0 = limb.point("toes_r", (0, 0, 0)) - limb.point("calcn_r", (0, 0, 0))
    flat = float(sole0[2])  # まっすぐ立ったときの、踵の骨の付け根から足の指の付け根への上下の差
    # 休んでいる姿勢: 膝を 120° 曲げて足の裏を床に
    start = least_squares(lambda q: [where(np.array([q[0], 120.0, q[1]]), 0)[1] - (BRIDGE["ankle"] - BRIDGE["hip"]), where(np.array([q[0], 120.0, q[1]]), 0)[2] - flat], [55.0, 10.0]).x
    x = np.array([start[0], 120.0, start[1]])
    foot = where(x, 0)[0] + BRIDGE["trunk"]  # 肩から足首までの床の上の距離
    out = []
    for p in poses:
        h = p["_h"]
        psi = math.asin(h / BRIDGE["trunk"])
        hip_x = BRIDGE["trunk"] * math.cos(psi)
        target = (foot - hip_x, BRIDGE["ankle"] - BRIDGE["hip"] - h, flat)
        x = least_squares(lambda q: np.array(where(q, psi)) - target, x).x
        angles = dict(zip(names, (float(v) for v in x)))
        M.pose(angles)
        mujoco.mj_kinematics(m, d)
        mujoco.mj_comPos(m, d)
        _, caudal = axes(psi)
        hip = limb.point("femur_r", (0, 0, 0))
        moment = sum(2 * m.body_mass[b] * (float((d.xipos[b] - hip) @ caudal) + hip_x) for b in limb.bodies)
        pelvis = m.body_mass[m.body("pelvis").id]
        torso = 0.62 * BODY_MASS - BRIDGE["resting"]
        moment += pelvis * (hip_x - 0.07 * math.cos(psi)) + torso * (hip_x - 0.24 * math.cos(psi)) + plate * hip_x
        u = min(1.0, h / 0.03)
        out.append((angles, psi, moment * G / (foot + 0.03) / 2, u * u * (3 - 2 * u)))
    return out


def rot_x(phi: float) -> np.ndarray:
    c, s = math.cos(phi), math.sin(phi)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def solve_motion(motion: dict, models: dict[str, Model]) -> dict:
    M = models[motion["model"]]
    arm = motion["model"] == "arm"
    trunk = motion["model"] == "trunk"
    if motion.get("reach"):
        # 手の道すじは先に肩・肘の角度にしておく（初めの姿勢も）
        times, poses, segs, spans = timeline(motion)
        reached = reach_poses(M, motion, poses)
        motion = {**motion, "start": reached[0]}
    names = M.muscles
    mapping = ARM_MAP if arm else axial.trunk_map(names) if trunk else LEG_MAP
    if trunk:
        muscles = list(range(len(names)))
        coords = axial.TRUNK_COORDS
        bodies = [b for b in range(M.m.nbody) if M.m.body(b).name not in ("world", "root", "sacrum")]
    elif arm:
        muscles = [i for i, n in enumerate(names) if n in ARM_MAP]
        coords = ARM_COORDS
        bodies = [b for b in range(M.m.nbody) if M.m.body(b).name not in ("world", "ground", "thorax")]
    else:
        muscles = [i for i, n in enumerate(names) if n in LEG_MAP]
        coords = LEG_COORDS
        right = {"femur_r", "tibia_r", "talus_r", "calcn_r", "toes_r", "patella_r"}
        bodies = [b for b in range(M.m.nbody) if M.m.body(b).name in right]
    # つり合わせる関節（balance）。支えられている関節（supported。いす・台・床）はつり合わせない。
    # どちらでもない関節（ふだんの手の指）をまたぐ筋は使わない（指を曲げ伸ばしせずに、手首や肘だけに効かせることはできないので）
    balance = motion.get("balance") or (ARM_BALANCE if arm else axial.TRUNK_COORDS if trunk else LEG_COORDS)
    supported = set(motion.get("supported", []))
    loose = [c for c in coords if c not in balance and c not in supported]
    if loose:
        first = {c: v for c, v in motion["start"].items() if c[0] != "_"}
        M.pose(first)
        _, dL0, _ = frame_terms(Limb(M, loose, muscles, bodies), first, np.array([0, 0, -G]), [], {})
        muscles = [i for i in muscles if np.max(np.abs(dL0[i])) < 0.004]
    coords = list(balance)
    # 上肢で肩をつり合わせるときは、胸郭に対する上腕の角度（今までの3つ）の代わりに、鎖骨・肩甲骨・肩甲上腕関節の9つの関節そのものを
    # つり合わせる（肩甲骨を回す・支える筋〈僧帽筋・前鋸筋・菱形筋など〉が、肩甲骨にかかる力のつり合いで働く）。
    # 肩鎖関節でつながる力（3つ。向きは自由）も一緒に求める
    if arm and any(c in upper.SHOULDER for c in coords):
        coords = [c for c in coords if c not in upper.SHOULDER] + raw_shoulder()
    limb = Limb(M, coords, muscles, bodies)
    extra: dict = {}
    if motion.get("gait"):
        times, poses, segs, spans, extra = gait_timeline(motion)
    else:
        times, poses, segs, spans = timeline(motion)
    if motion.get("reach"):
        poses = reached
    bridge = bridge_poses(limb, poses, motion.get("plate", 0.0)) if motion.get("bridge") else None
    if bridge:
        poses = [b[0] for b in bridge]
    if motion.get("circle"):
        poses = [{**{k: v for k, v in p.items() if k not in ("_r", "_c")}, **{c: mid + p["_r"] * r * fn(math.radians(p["_c"])) for c, (mid, r, fn, _) in CIRCLE.items()}} for p in poses]
    total = times[1] * FRAMES
    dt = times[1]
    shares = None
    if motion.get("stand") == "single":
        single = [single_pose(limb, p) for p in poses]
        poses = [p for p, _, _ in single]
        stood = [(p, lean) for p, lean, _ in single]
        shares = [s for _, _, s in single]
    else:
        stood = [stand_pose(limb, motion["stand"], p) for p in poses] if motion.get("stand") else []
    if stood:
        poses = [p for p, _ in stood]
    qs = [limb.qpos(p) for p in poses]
    load = motion.get("load", {})
    act = np.zeros((FRAMES, M.m.nu))
    speed = np.zeros((FRAMES, M.m.nu))
    resid = np.zeros(FRAMES)
    leans = np.zeros(FRAMES)
    for k, angles in enumerate(poses):
        qvel = (qs[(k + 1) % FRAMES] - qs[k - 1]) / (2 * dt)
        # 床に休んでいる間は、重さを床が受ける（axial.floor_share）
        gravity = np.array(motion.get("gravity", (0.0, 0.0, -G))) * axial.floor_share(motion, angles)
        forces = [(body, local, gravity * kg) for body, local, kg in motion.get("weights", [])]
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
            forces.append((body, local, up * BODY_MASS * G * (shares[k] if shares else 0.5)))
        if bridge:
            _, psi, force, lifted = bridge[k]
            up = np.array([0, -math.cos(psi), -math.sin(psi)])
            gravity = -G * lifted * up
            forces.append(("calcn_r", (0.03, 0.0, 0.0), up * force * lifted))
            leans[k] = -psi
        torque = segs[k].get("torque", {})
        if torque == "PINCH_FORCE":
            torque = PINCH_FORCE
        if motion.get("circle"):
            torque = {c: -k_spring * (angles[c] - mid) for c, (mid, _, _, k_spring) in CIRCLE.items()}
        tau, dL, dG = frame_terms(limb, angles, gravity, forces, torque)
        if bridge and lifted > 0:
            # 足の裏の摩擦（床の上の前後の力。肩の摩擦とつり合い、大きさは決まらない）は、膝のトルクがほぼ 0 になる大きさにする（すねをまっすぐ床に押す）
            caudal = np.array([0, math.sin(psi), -math.cos(psi)])
            slid, _, _ = frame_terms(limb, angles, gravity, [*forces, ("calcn_r", (0.03, 0.0, 0.0), caudal)], torque)
            per = slid - tau
            tau = tau - per * tau[coords.index("knee_angle_r")] / per[coords.index("knee_angle_r")]
        if "tau" in extra:
            # 歩行: 関節のトルクは実測（逆動力学。床反力・体の部分の重さと加速度を含む）をそのまま使う
            tau = np.array([extra["tau"][c][k] for c in coords])
        if os.environ.get("DEBUG") and k % 12 == 0:
            print("   ", k, {c[2:] if c.startswith(RAWQ) else c: round(float(v), 1) for c, v in zip(coords, tau)}, {c: round(v) for c, v in angles.items() if abs(v) > 3})
        A, P, v = tensions(limb, angles, qvel)
        if trunk:
            A = A * axial.TRUNK_STRENGTH
        if not M.PASSIVE or bridge:
            P = np.zeros_like(P)  # 上肢の模型は受動の張力を入れない（myo.Model.PASSIVE）。ブリッジも（膝を深く曲げて床に休む所で、広筋の受動の張力が出すぎる）
        R = -dL  # 縮むと正の向きに回す
        idx = muscles
        B = R[idx, :].T * A[idx]  # 関節 × 筋
        b = tau - R[idx, :].T @ P[idx]
        # 関節ごとのつり合いの重み。腕を下ろしているとき（肩の挙上が小さい）は挙上の面（elv_angle）が決まらないので、その分だけ軽くする
        Wt = np.full(len(coords), 1.0e3)
        # 肩の関節そのもの（RAWQ）をつり合わせるときも、挙上の面（plane_elv）は挙上が小さいと回旋（axial_rot）とほぼ同じ軸になるので同じように軽くする
        # （軽くしないと、腱板の筋〈棘下筋・肩甲下筋〉は2つの行に同じ大きさで効くのに要るトルクが2つの行で逆向きになり、回旋に使えなくなる）
        # 肩甲上腕関節の挙上は、肩甲骨に対する角度（模型の関節 shoulder_elv。tensions で姿勢にしたまま）で見る
        if "elv_angle_r" in coords:
            Wt[coords.index("elv_angle_r")] *= math.sin(math.radians(min(90.0, angles.get("shoulder_elv_r", 0)))) ** 2
        if RAWQ + "plane_elv" in coords:
            gh = float(M.d.qpos[M.m.jnt_qposadr[M.m.joint("shoulder_elv").id]])
            Wt[coords.index(RAWQ + "plane_elv")] *= math.sin(min(math.pi / 2, abs(gh))) ** 2
        # この区分の間だけ手で押さえられている関節（指先だけを曲げるときの中節）はつり合わせない
        for c in segs[k].get("held", []):
            Wt[coords.index(c)] = 0.0
        nm = B.shape[1]
        lo, hi, reg = np.zeros(nm), np.ones(nm), np.ones(nm)
        if np.any(dG):
            # 肩鎖関節でつながる力（N。向きは自由で、活動のように小さくはしない）
            B = np.hstack([B, dG.T])
            lo, hi, reg = np.concatenate([lo, np.full(3, -np.inf)]), np.concatenate([hi, np.full(3, np.inf)]), np.concatenate([reg, np.full(3, 1e-4)])
        lhs = np.vstack([np.sqrt(Wt)[:, None] * B, np.diag(reg)])
        rhs = np.concatenate([np.sqrt(Wt) * b, np.zeros(B.shape[1])])
        sol = lsq_linear(lhs, rhs, bounds=(lo, hi), method="bvls")
        act[k, idx] = sol.x[:nm]
        speed[k] = v
        err = (B @ sol.x - b) * np.sqrt(Wt / 1.0e3)
        resid[k] = float(np.max(np.abs(err)))
        if resid[k] > 0.5 and os.environ.get("DEBUG"):
            print("   ", k, {coords[c]: round(float(err[c]), 2) for c in range(len(coords)) if abs(err[c]) > 0.3})
    return {"times": times, "poses": poses, "spans": spans, "act": act, "speed": speed, "resid": resid, "lean": leans, "period": total, "extra": extra,
            "shares": shares,
            "names": names, "map": mapping, "fmax": tensions(limb, poses[0], np.zeros(M.m.nv))[0]}


# ---------------------------------------------------------------- アプリの関節へ


# ---------------------------------------------------------------- 肩の角度をアプリの関節に分ける
# Holzbaur ら 2005 の胸郭の座標での軸（挙上の面・回旋は上腕骨の長軸のまわり、挙上は面に直角。data-raw/upper-limb/holzbaur-rhythm.json と同じ）。OpenSim の座標（x 前・y 上・z 右）→ アプリ（x 左・y 上・z 前）
ELV_AXIS = np.array([0.0048, 0.9991, 0.0424])
EV_AXIS = np.array([-0.9983, 0.0023, 0.0589])
OS_TO_APP = np.array([[0, 0, -1], [0, 1, 0], [1, 0, 0]], dtype=float)
with open(os.path.join(ROOT, "content/joints.json"), encoding="utf-8") as _f:
    _J = json.load(_f)
APP_AXES = [np.array(_J["shoulder-flex"]["axis"], dtype=float), np.array(_J["shoulder-abd"]["axis"], dtype=float), np.array(_J["shoulder-rot"]["axis"], dtype=float)]
_shoulder_prev: list = [None]
# 肩の角度を前のコマからなめらかにつなぐ重み（shoulder_app。向きのずれ〈回転行列の差〉に対する、角度の変化〈ラジアン〉の重み）
SHOULDER_SMOOTH = 0.3


def rotm(axis: np.ndarray, deg: float) -> np.ndarray:
    a = axis / np.linalg.norm(axis)
    t = math.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K


def shoulder_app(plane: float, elevation: float, rotation: float) -> dict[str, float]:
    """上肢の模型の肩（胸郭に対する上腕骨の挙上の面・挙上・回旋 °。Holzbaur の決め方）→ アプリの肩関節の屈曲・外転・回旋（°）。上腕骨の向き（胸郭に対する回転）が同じになるように解く。
    アプリの肩は 屈曲・外転・回旋 の順に回すので、外転 90° の近くでは屈曲と回旋の軸がそろい（ジンバルロック）、向きをぴったり合わせる解は
    1コマで屈曲・回旋が ±70° 跳ぶ（腕を横に上げるで、上腕が1コマでねじれて見えた）。そこで前のコマからの変化にも小さな重み（SHOULDER_SMOOTH）を
    かけて解き、向きのずれをわずかに許して角度がなめらかにつながるようにする（ふだんの遅れは1コマの変化の 5% ほど）"""
    R = rotm(ELV_AXIS, plane) @ rotm(EV_AXIS, elevation) @ rotm(ELV_AXIS, -plane) @ rotm(ELV_AXIS, rotation)
    target = OS_TO_APP @ R @ OS_TO_APP.T
    # 動きの初めのコマ（前のコマが無い）は向きだけで解く
    prev = _shoulder_prev[0]
    smooth = 0.0 if prev is None else SHOULDER_SMOOTH
    if prev is None:
        prev = np.zeros(3)

    def resid(x: np.ndarray) -> np.ndarray:
        orient = (rotm(APP_AXES[0], x[0]) @ rotm(APP_AXES[1], x[1]) @ rotm(APP_AXES[2], x[2]) - target).ravel()
        return np.concatenate([orient, smooth * np.radians(x - prev)])

    best = None
    for guess in (prev, np.zeros(3), np.array([elevation, 0, 0]), np.array([0, elevation, 0]), np.array([0, 0, rotation]), np.array([0, 0, -rotation])):
        r = least_squares(resid, guess)
        # 同じ向きになる角度の組は1つではない（180° 反転した組など）。向きが合い、前のコマに近い・角度の小さい組を選ぶ
        score = r.cost + 1e-7 * float(np.sum(r.x ** 2) + 0.5 * np.sum((r.x - prev) ** 2))
        if best is None or score < best[0]:
            best = (score, r.x)
    _shoulder_prev[0] = best[1]
    flex, abd, rot = (float(v) for v in best[1])
    return {"shoulder-flex": flex, "shoulder-abd": abd, "shoulder-rot": rot}


def app_pose(model: str, a: dict[str, float], rest: dict, lean: float = 0.0) -> dict[str, float]:
    """モデルの関節の角度 → アプリの関節（content/joints.json）の角度"""
    out: dict[str, float] = {}
    if model == "arm":
        # 肩: 上腕骨の胸郭に対する向き（挙上の面・挙上・回旋）を、アプリの肩関節の屈曲・外転・回旋に分ける。
        # 鎖骨と肩甲骨の動き（肩甲上腕リズム）はアプリが挙上の角度から足す（src/joint-rhythm.ts。Holzbaur ら 2005 の模型と同じ de Groot & Brand 2001 の係数）
        out.update(shoulder_app(a.get("elv_angle_r", 0), a.get("shoulder_elv_r", 0), a.get("shoulder_rot_r", 0)))
        # 肩甲骨そのものの動き（鎖骨の挙上・前方突出を足す）。肩甲骨と上腕は向きを保つ（girdle-un は girdle に連動して戻す。
        # 前方突出は scap-unretract で戻す）
        if "girdle_elev_r" in a:
            out["girdle"] = a["girdle_elev_r"]
        if "girdle_prot_r" in a:
            out["girdle-protract"] = a["girdle_prot_r"]
            out["scap-unretract"] = -a["girdle_prot_r"]
        out["elbow"] = a.get("elbow_flexion_r", 0)
        out["forearm"] = a.get("pro_sup_r", 0) + 80
        out["wrist-flex"] = a.get("flexion_r", 0)
        out["wrist-dev"] = a.get("deviation_r", 0)
        for k in FINGERS:
            r = rest[str(k)]
            out[f"mcp{k}"] = a.get(MCP[k], 0) - r["mcp"]
            out[f"pip{k}"] = a.get(PIP[k], 0) - r["pip"]
            out[f"dip{k}"] = a.get(DIP[k], 0) - r["dip"]
            if ABD[k] in a:
                out[f"mcp{k}-abd"] = a[ABD[k]]
        out["thumb-mp"] = -a.get("mp_flexion_r", 0)
        out["thumb-ip"] = -a.get("ip_flexion_r", 0)
        # 母指の手根中手関節: モデルの屈曲（負＝手のひらの前へ回す対立の向き）→ アプリの屈曲（母指が手のひらを横切る）と掌側外転
        out["thumb-flex"] = -a.get("cmc_flexion", 0) * THUMB_FLEX
        out["thumb-abd"] = a.get("cmc_abduction", 0) * THUMB_ABD - a.get("cmc_flexion", 0) * THUMB_OPP
    else:
        # 左脚（片脚立ち・歩行）はアプリの左の関節（<ID>-l。scripts/joints.mjs で右を折り返したもの）
        for side, suffix in (("_r", ""), ("_l", "-l")):
            if side == "_l" and not any(k.endswith("_l") for k in a):
                continue
            out[f"hip-flex{suffix}"] = a.get(f"hip_flexion{side}", 0)
            out[f"hip-abd{suffix}"] = -a.get(f"hip_adduction{side}", 0)
            out[f"hip-rot{suffix}"] = -a.get(f"hip_rotation{side}", 0)
            out[f"knee{suffix}"] = a.get(f"knee_angle{side}", 0)
            out[f"ankle{suffix}"] = a.get(f"ankle_angle{side}", 0)
            out[f"subtalar{suffix}"] = a.get(f"subtalar_angle{side}", 0)
            out[f"toes{suffix}"] = a.get(f"mtp_angle{side}", 0)
            out[f"hallux{suffix}"] = a.get(f"mtp_angle{side}", 0)
    return out


# アプリの母指の手根中手関節の角度（モデルの角度に掛ける。画面で母指の先が示指の先に合うように決めた）
THUMB_FLEX = 1.0
THUMB_ABD = 1.0
THUMB_OPP = 0.6


def gait_app(r: dict) -> tuple[list[dict[str, float]], dict[str, list[float]]]:
    """歩行のアプリの姿勢: 右脚は実測、左脚は半周期ずらした同じ動き、腕は反対の脚と一緒に前後へ振る（目安）。
    体全体（body）は骨盤の実測の傾き・回旋・前傾で動かし、胸郭と頭は腰椎（trunk-…）で戻す: 左右の傾きと前傾は打ち消して水平・まっすぐに、
    回旋は骨盤と反対向きに半分（胸郭は骨盤と逆に回る）"""
    g = r["extra"]["curves"]
    n = FRAMES
    half = n // 2
    keys = ["hip_flexion_r", "hip_adduction_r", "hip_rotation_r", "knee_angle_r", "ankle_angle_r"]
    hip_mean = float(np.mean(g["hip_flexion_r"]))
    poses = []
    for k in range(n):
        a = {key: float(g[key][k]) for key in keys}
        for key in keys:
            a[key[:-2] + "_l"] = float(g[key][(k - half) % n])
        # 足の指の付け根: 踵が上がってからつま先が離れるまで（周期の 40〜62%）そらす
        for side, shift in (("_r", 0), ("_l", half)):
            u = ((k - shift) % n) / n
            lift = max(0.0, math.sin(math.pi * min(1.0, max(0.0, (u - 0.38) / (g["toe_off"] - 0.38)))))
            a[f"mtp_angle{side}"] = -38.0 * lift ** 1.5
        out = app_pose("legs", a, {})
        # 腕の振り: 右腕は左脚と一緒（右の股関節が伸びているほど右腕が前へ）。肘は前へ振るほど少し曲がる
        for side, shift, suffix in (("_r", 0, ""), ("_l", half, "-l")):
            hip = float(g["hip_flexion_r"][(k - shift) % n]) - hip_mean
            swing = -0.75 * hip
            out[f"shoulder-flex{suffix}"] = swing
            out[f"elbow{suffix}"] = 16 + 0.6 * max(0.0, swing)
            out[f"forearm{suffix}"] = 80
        roll, yaw, pitch = -float(g["pelvis_list"][k]), float(g["pelvis_rot"][k]), float(g["pelvis_tilt"][k])
        out["trunk-side"] = -roll
        out["trunk-rot"] = -1.5 * yaw
        out["trunk-flex"] = -pitch
        poses.append(out)
    body = {
        "roll": [round(-float(v), 2) for v in g["pelvis_list"]],
        "yaw": [round(float(v), 2) for v in g["pelvis_rot"]],
        "pitch": [round(float(v), 2) for v in g["pelvis_tilt"]],
    }
    return poses, body


def main() -> None:
    models = glob.glob(os.path.join(RAW, "myo_sim-*/myo_sim/models"))
    if not models:
        sys.exit("data-raw/nerve-model/myo_sim-* が無い（scripts/fetch-sources.sh）")
    version = os.path.basename(os.path.dirname(os.path.dirname(models[0]))).split("-", 1)[1]
    with open(os.path.join(RAW, "hand-rest.json")) as f:
        rest = json.load(f)
    paths = build_xml(models[0], os.path.join(RAW, "gen"))
    trunk = Model(axial.build_trunk(models[0], os.path.join(RAW, "gen")))
    trunk.PASSIVE = False  # 体幹の筋の受動の張力は入れない（深く曲げた所で、靱帯の受け持ちと分けられないので）
    M = {"trunk": trunk, "arm": upper.Arm(upper.build_xml(os.path.join(ROOT, "data-raw/upper-limb/gen"))), "legs": Model(paths["legs"])}
    sources = {"arm": f"{upper.SOURCE_NAME} {upper.version()}（{upper.SOURCE_LICENSE}）", "legs": f"MyoSuite myo_sim MyoLeg {version[:7]}（Apache-2.0）",
               "trunk": f"MyoSuite myo_sim MyoTorso {version[:7]}（Apache-2.0）", **axial.SOURCES}
    limbs = {"arm": "upper", "legs": "lower", "hip": "lower", "trunk": "trunk", "neck": "neck"}
    os.makedirs(OUT, exist_ok=True)
    only = set(sys.argv[1:])
    index = []
    for motion in MOTIONS + axial.MOTIONS + whole.MOTIONS:
        if only and motion["id"] not in only:
            continue
        r = (axial.solve_osim(motion, RAW, timeline, FRAMES) if motion["model"] in axial.OSIM
             else whole.solve(motion, M, sys.modules[__name__]) if motion.get("whole") else solve_motion(motion, M))
        _shoulder_prev[0] = None
        names, mp = r["names"], {**r["map"], **motion.get("rename", {})}
        # 筋の語ごと: 活動は張力（最大の力）で重みをつけた平均、速さは同じ重みの平均（筋の長さの変わる速さ m/s）
        terms: dict[str, dict] = {}
        for i, n in enumerate(names):
            if n not in mp:
                continue
            # 左右で同じ動き（上体起こしなど）は、左右の筋をまとめて右の語に（画面では左にも同じ色を出す）
            term = mp[n].removesuffix(axial.LEFT) if motion.get("both") else mp[n]
            t = terms.setdefault(term, {"w": 0.0, "act": np.zeros(FRAMES), "speed": np.zeros(FRAMES), "parts": []})
            w = float(r["fmax"][i])
            t["w"] += w
            t["act"] += w * r["act"][:, i]
            t["speed"] += w * r["speed"][:, i]
            t["parts"].append(n)
        muscles = []
        for term, t in terms.items():
            a = t["act"] / t["w"]
            s = t["speed"] / t["w"]
            if a.max() < 0.04:
                continue
            muscles.append({"term": term, "act": [round(float(x), 3) for x in a], "speed": [round(float(x), 4) for x in s]})
            if term == "superior-gemellus":
                # gait2392 は上下の双子筋を1つにまとめている
                muscles.append({**muscles[-1], "term": "inferior-gemellus"})
        muscles.sort(key=lambda m: -max(m["act"]))
        body = None
        if motion.get("gait"):
            app, body = gait_app(r)
        else:
            axial_model = motion["model"] in ("trunk", *axial.OSIM)
            app = [axial.app_pose(motion, p, trunk) if axial_model else app_pose(motion["model"], p, rest) for p in r["poses"]]
            if motion.get("whole"):
                app = whole.app_arms(motion, app, r["lean"])
            elif motion.get("app") == "heel":
                app = whole.app_heel(app)
            roll = r.get("roll")
            if motion.get("plank"):
                app, lean, roll = axial.app_plank(motion, app)
                r["lean"] = np.radians(lean)
            if roll and any(roll):
                # 骨盤（プランクは体全体）の左右の傾き（正＝左が上がる）。骨盤だけが傾くときは、胸郭を腰椎で立て直す
                body = {"roll": [round(float(v), 2) for v in roll], "yaw": [0.0] * FRAMES, "pitch": [0.0] * FRAMES}
        # 動く関節（明るく見せる骨）。体幹（歩行で胸郭を戻す腰椎）は見せたい動きではないので入れない
        joints_used = sorted({j for p in app for j, v in p.items() if abs(v - app[0].get(j, 0)) > 0.5 and (motion["model"] == "trunk" or not j.startswith("trunk-"))})
        keep = sorted({j for p in app for j, v in p.items() if abs(v) > 0.5})
        out = {
            "id": motion["id"],
            "source": sources[motion["model"]],
            "limb": limbs[motion["model"]],
            "period": round(r["period"], 2),
            "frames": FRAMES,
            "spans": [{"key": key, "from": round(a, 4), "to": round(b, 4)} for a, b, key in r["spans"]],
            "pose": {j: [round(p.get(j, 0), 1) for p in app] for j in keep},
            "moving": joints_used,
            "lean": [round(math.degrees(x), 1) for x in r["lean"]] if motion.get("stand") or motion.get("bridge") or motion.get("whole") or motion.get("plank") else None,
            "muscles": muscles,
        }
        if body:
            out["body"] = body
        if motion.get("gait"):
            # 歩行: 骨盤の動き（°）。上下は画面で、どちらかの足がいつも床に着くように決める（ground）
            out["ground"] = True
            out["speed"] = 1.26
            out["toeOff"] = round(r["extra"]["curves"]["toe_off"], 3)
            out["subjects"] = r["extra"]["curves"]["n"]
        if motion.get("still"):
            # 筋の長さの変わる速さがこれより小さければ「長さを変えずに」（m/s。モーメントアームの小さい手首の横の動き）
            out["still"] = motion["still"]
        if r["shares"]:
            out["share"] = [round(float(x), 3) for x in r["shares"]]
        with open(os.path.join(OUT, f"{motion['id']}.json"), "w") as f:
            f.write(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
        index.append(motion["id"])
        top = ", ".join(f"{m['term']} {max(m['act']):.2f}" for m in muscles[:7])
        print(f"{motion['id']:14s} 残差 {r['resid'].max():.2f} N·m  {top}")


if __name__ == "__main__":
    main()
