"""神経を切るの筋骨格モデル（docs/普段使い.md「神経を切るの筋骨格モデル」）。

上肢は scripts/upper-limb/arm.py の右腕（Seth ら 2019 の肩〈CC BY 4.0〉＋Holzbaur ら 2005 の肘〈BSD-3-Clause〉＋Lee ら 2015 の手首と手
〈MIT〉。77筋。肩甲骨と鎖骨も筋で動く）、下肢は MyoSuite の myo_sim（Apache-2.0）の MyoLeg（脚 80筋。Rajagopal ら 2016〈MIT〉から）で、
神経を切る所ごとに次の2つを求め、content/nerve-model.json に書く。前は上肢も MyoSuite の MyoArm だったが、MyoArm は MoBL-ARMS
（非商用に限る）から作られているので入れ替えた（docs/動きの図鑑.md「上肢の模型の入れ替え」）。

1. 残る力: 運動ごとに、その向きに回す筋が全力で出すトルク（N·m。筋の張力 × モーメントアーム。張力は筋の長さで変わる）の合計を、
   切る前と切ったあとで比べる。姿勢は運動ごとに3つの角度の平均。連動して動く関節（肩甲骨・膝蓋骨）を通して効くぶんも入る。
2. 動かしてみる: 「手首と指を伸ばそうとする」などの動きで、ふだんと同じ指令（筋ごとの活動）を出したとき、切った神経の筋は
   縮まない（伸ばされたときの弾性だけ残る）として、重力の下で手や足がどこに落ち着くかをシミュレーションする（MuJoCo）。
   ほかの関節は止めておく。結果はアプリの関節の角度（content/joints.json）に直す。
3. 左右を比べて動かす（REACHES）: 「腕を横に上げて」などの声かけで、ふだんなら目標の角度まで動く力の入れ方（その運動の筋を同じ割合で
   働かせる）のまま神経を切ると、どこまで動くか。1つの関節だけのつり合い（筋のトルク＝重力のトルク、または伸ばされた組織の弾性）で解く。
   弾性だけの運動では、固さの値は約されて結果に効かない（ふだんの力の入れ方が固さに比例するので）。

どの筋がどの神経かは、アプリの神経を切る所（src/nerve-cut.ts の lost・weak。scripts/nerve-model/sites.mjs が書き出す）に合わせる。
モデルの筋 → アプリの筋の語。lost の語の筋は止まり、weak の語の筋は SHARE の割合（無ければ半分）だけ止まる
（深指屈筋は示指・中指へが正中神経、環指・小指へが尺骨神経、など、モデルでは指ごとに分かれている筋）。

使い方: data-raw/upper-limb/venv/bin/python scripts/nerve-model/analyze.py（MuJoCo 4。scripts/fetch-sources.sh が作る。
data-raw/nerve-model に myo_sim・sites.json・hand-rest.json、data-raw/upper-limb に motor・holzbaur-rhythm.json が要る）
"""
from __future__ import annotations

import glob
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../upper-limb"))
from myo import Model, build_xml, settle  # noqa: E402
import arm as upper  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/nerve-model")
OUT = os.path.join(ROOT, "content/nerve-model.json")

# ---------------------------------------------------------------- モデルの筋 → アプリの筋の語

ARM = {
    **{n: "trapezius" for n in ("TrapeziusClavicle_S", "TrapeziusScapula_S", "TrapeziusScapula_M", "TrapeziusScapula_I")},
    **{f"SerratusAnterior_{p}": "serratus-anterior" for p in "SMI"}, "Rhomboideus_S": "rhomboid-minor", "Rhomboideus_I": "rhomboid-major",
    "LevatorScapulae": "levator-scapulae", "PectoralisMinor": "pectoralis-minor",
    "DeltoideusClavicle_A": "deltoid", "DeltoideusScapula_M": "deltoid", "DeltoideusScapula_P": "deltoid",
    **{f"Supraspinatus_{p}": "supraspinatus" for p in "AP"}, **{f"Infraspinatus_{p}": "infraspinatus" for p in "SI"},
    **{f"Subscapularis_{p}": "subscapularis" for p in "SMI"}, "TeresMinor": "teres-minor", "TeresMajor": "teres-major",
    **{n: "pectoralis-major" for n in ("PectoralisMajorClavicle_S", "PectoralisMajorThorax_M", "PectoralisMajorThorax_I")},
    **{f"LatissimusDorsi_{p}": "latissimus-dorsi" for p in "SMI"}, "Coracobrachialis": "coracobrachialis",
    "TRIlong": "triceps-brachii", "TRIlat": "triceps-brachii", "TRImed": "triceps-brachii", "ANC": "anconeus", "SUP": "supinator",
    "BIC_long": "biceps-brachii", "BIC_brevis": "biceps-brachii", "BRA": "brachialis", "BRD": "brachioradialis",
    "ECRL": "extensor-carpi-radialis-longus", "ECRB": "extensor-carpi-radialis-brevis", "ECU": "extensor-carpi-ulnaris",
    "FCR": "flexor-carpi-radialis", "FCU": "flexor-carpi-ulnaris", "PL": "palmaris-longus", "PT": "pronator-teres", "PQ": "pronator-quadratus",
    **{f"FDS{k}": "flexor-digitorum-superficialis" for k in range(2, 6)},
    **{f"FDP{k}": "flexor-digitorum-profundus" for k in range(2, 6)},
    **{f"EDC{k}": "extensor-digitorum" for k in range(2, 6)},
    "EDM": "extensor-digiti-minimi", "EIP": "extensor-indicis", "EPL": "extensor-pollicis-longus", "EPB": "extensor-pollicis-brevis",
    "FPL": "flexor-pollicis-longus", "APL": "abductor-pollicis-longus",
    # 骨間筋（Lee ら 2015 の手。MyoHand と同じ名前）: RI は指の橈側、UI は尺側に付く。示指 RI2＝第1背側・UI2＝第1掌側、
    # 中指 RI3・UI3＝第2・第3背側、環指 RI4＝第2掌側・UI4＝第4背側、小指 RI5＝第3掌側・UI5＝小指外転筋（小指球筋）。母指球筋は模型に無い
    "RI2": "dorsal-interossei-of-hand", "UI_UB2": "palmar-interossei", "RI3": "dorsal-interossei-of-hand", "UI_UB3": "dorsal-interossei-of-hand",
    "RI4": "palmar-interossei", "UI_UB4": "dorsal-interossei-of-hand", "RI5": "palmar-interossei", "UI_UB5": "hypothenar-muscles",
    **{f"LU_RB{k}": "lumbricals-of-hand" for k in range(2, 6)},
}
LEG = {
    "addbrev": "adductor-brevis", "addlong": "adductor-longus", "addmagProx": "adductor-minimus", "addmagMid": "adductor-magnus",
    "addmagDist": "adductor-magnus", "addmagIsch": "adductor-magnus", "bflh": "hamstrings", "semimem": "hamstrings", "semiten": "hamstrings",
    "bfsh": "short-head-of-biceps-femoris", "edl": "extensor-digitorum-longus", "ehl": "extensor-hallucis-longus", "fdl": "flexor-digitorum-longus",
    "fhl": "flexor-hallucis-longus", "gaslat": "triceps-surae", "gasmed": "triceps-surae", "soleus": "triceps-surae",
    "glmax1": "gluteus-maximus", "glmax2": "gluteus-maximus", "glmax3": "gluteus-maximus", "glmed1": "gluteus-medius", "glmed2": "gluteus-medius",
    "glmed3": "gluteus-medius", "glmin1": "gluteus-minimus", "glmin2": "gluteus-minimus", "glmin3": "gluteus-minimus", "grac": "gracilis",
    "iliacus": "iliacus", "psoas": "psoas-major", "piri": "piriformis", "perbrev": "fibularis-brevis", "perlong": "fibularis-longus",
    "recfem": "quadriceps-femoris", "vasint": "quadriceps-femoris", "vaslat": "quadriceps-femoris", "vasmed": "quadriceps-femoris",
    "sart": "sartorius", "tfl": "tensor-fasciae-latae", "tibant": "tibialis-anterior", "tibpost": "tibialis-posterior",
}
LEG = {f"{k}_r": v for k, v in LEG.items()}

# weak の語（2つの神経が来る筋）のうち、モデルの筋ごとに、その神経が受け持つ割合
SHARE = {
    "BRA": {"musculocutaneous-nerve": 0.8},  # 上腕筋の外側の一部は橈骨神経
    "FDP2": {"median-nerve": 1, "ulnar-nerve": 0}, "FDP3": {"median-nerve": 1, "ulnar-nerve": 0},
    "FDP4": {"median-nerve": 0, "ulnar-nerve": 1}, "FDP5": {"median-nerve": 0, "ulnar-nerve": 1},
    "LU_RB2": {"median-nerve": 1, "ulnar-nerve": 0}, "LU_RB3": {"median-nerve": 1, "ulnar-nerve": 0},
    "LU_RB4": {"median-nerve": 0, "ulnar-nerve": 1}, "LU_RB5": {"median-nerve": 0, "ulnar-nerve": 1},
    # 大内転筋: 内転筋の部分は閉鎖神経、坐骨結節から来る部分（ハムストリングの部分）は坐骨神経（脛骨神経の部分）
    "addmagMid_r": {"obturator-nerve": 1, "sciatic-nerve": 0}, "addmagDist_r": {"obturator-nerve": 1, "sciatic-nerve": 0},
    "addmagIsch_r": {"obturator-nerve": 0, "sciatic-nerve": 1},
}

# ---------------------------------------------------------------- 運動（残る力）

FINGERS = range(2, 6)
PIP = {2: "pm2_flexion_r", 3: "pm3_flexion_r", 4: "pm4_flexion", 5: "pm5_flexion_r"}
DIP = {2: "md2_flexion_r", 3: "md3_flexion", 4: "md4_flexion_r", 5: "md5_flexion_r"}
MCP = {k: f"mcp{k}_flexion_r" for k in FINGERS}
ABD = {k: f"mcp{k}_abduction_r" for k in FINGERS}
HAND_BASE = {"elbow_flexion_r": 90, **{MCP[k]: 30 for k in FINGERS}, **{PIP[k]: 30 for k in FINGERS}, **{DIP[k]: 15 for k in FINGERS}}


def sweep(joint, values, base):
    return [dict(base, **{joint: v}) for v in values]


def sweep_all(joints, values, base):
    return [dict(base, **{j: v for j in joints}) for v in values]


# (ID, 名前, モデル, [(関節, 向き)]（向き 0 は両向き）, 姿勢の並び)
MOVES = [
    ("shoulder-abd", "腕を横に上げる（肩の外転）", "arm", [("shoulder_elv_r", 1)], sweep("shoulder_elv_r", (15, 45, 75), {"elv_angle_r": 0, "elbow_flexion_r": 10})),
    ("shoulder-flex", "腕を前に上げる（肩の屈曲）", "arm", [("shoulder_elv_r", 1)], sweep("shoulder_elv_r", (15, 45, 75), {"elv_angle_r": 90, "elbow_flexion_r": 10})),
    ("shoulder-ext", "前に上げた腕を下ろして後ろへ引く（肩の伸展）", "arm", [("shoulder_elv_r", -1)], sweep("shoulder_elv_r", (15, 45, 75), {"elv_angle_r": 90, "elbow_flexion_r": 10})),
    ("shoulder-er", "腕を外へひねる（肩の外旋）", "arm", [("shoulder_rot_r", -1)], sweep("shoulder_rot_r", (-20, 0, 20), {"elv_angle_r": 30, "shoulder_elv_r": 20, "elbow_flexion_r": 90})),
    ("shoulder-ir", "腕を内へひねる（肩の内旋）", "arm", [("shoulder_rot_r", 1)], sweep("shoulder_rot_r", (-20, 0, 20), {"elv_angle_r": 30, "shoulder_elv_r": 20, "elbow_flexion_r": 90})),
    ("elbow-flex", "肘を曲げる", "arm", [("elbow_flexion_r", 1)], sweep("elbow_flexion_r", (30, 60, 90), {"pro_sup_r": -45})),
    ("elbow-ext", "肘を伸ばす", "arm", [("elbow_flexion_r", -1)], sweep("elbow_flexion_r", (30, 60, 90), {"pro_sup_r": -45})),
    ("supination", "手のひらを上へ返す（前腕の回外）", "arm", [("pro_sup_r", -1)], sweep("pro_sup_r", (-30, 0, 30), {"elbow_flexion_r": 90})),
    ("pronation", "手のひらを下へ返す（前腕の回内）", "arm", [("pro_sup_r", 1)], sweep("pro_sup_r", (-30, 0, 30), {"elbow_flexion_r": 90})),
    ("wrist-ext", "手首をそらす（背屈）", "arm", [("flexion_r", -1)], sweep("flexion_r", (-20, 0, 20), HAND_BASE)),
    ("wrist-flex", "手首を手のひらの側へ曲げる（掌屈）", "arm", [("flexion_r", 1)], sweep("flexion_r", (-20, 0, 20), HAND_BASE)),
    ("wrist-rad", "手首を母指の側へ曲げる（橈屈）", "arm", [("deviation_r", 1)], sweep("deviation_r", (-5, 5, 15), HAND_BASE)),
    ("wrist-uln", "手首を小指の側へ曲げる（尺屈）", "arm", [("deviation_r", -1)], sweep("deviation_r", (-5, 5, 15), HAND_BASE)),
    ("mcp-ext", "指の付け根を伸ばす（中手指節関節の伸展）", "arm", [(MCP[k], -1) for k in FINGERS], sweep_all(list(MCP.values()), (10, 30, 50), HAND_BASE)),
    ("mcp-flex", "指の付け根を曲げる（中手指節関節の屈曲）", "arm", [(MCP[k], 1) for k in FINGERS], sweep_all(list(MCP.values()), (10, 30, 50), HAND_BASE)),
    ("pip-flex", "指のまん中の関節を曲げる（近位指節間関節）", "arm", [(PIP[k], 1) for k in FINGERS], sweep_all(list(PIP.values()), (15, 40, 65), HAND_BASE)),
    ("dip-flex-23", "示指・中指の先を曲げる（遠位指節間関節）", "arm", [(DIP[k], 1) for k in (2, 3)], sweep_all([DIP[2], DIP[3]], (10, 30, 50), HAND_BASE)),
    ("dip-flex-45", "環指・小指の先を曲げる（遠位指節間関節）", "arm", [(DIP[k], 1) for k in (4, 5)], sweep_all([DIP[4], DIP[5]], (10, 30, 50), HAND_BASE)),
    ("ip-ext", "指の先の2つの関節を伸ばす（指節間関節の伸展）", "arm", [(PIP[k], -1) for k in FINGERS] + [(DIP[k], -1) for k in FINGERS],
     sweep_all(list(PIP.values()) + list(DIP.values()), (10, 30, 50), HAND_BASE)),
    ("spread", "指を開く・閉じる（中手指節関節の内転・外転）", "arm", [(ABD[k], 0) for k in FINGERS], sweep_all(list(ABD.values()), (-5, 0, 5), HAND_BASE)),
    ("thumb-ip-flex", "母指の先を曲げる（指節間関節の屈曲）", "arm", [("ip_flexion_r", -1)], sweep("ip_flexion_r", (-30, -10, 10), HAND_BASE)),
    ("thumb-ext", "母指を伸ばす", "arm", [("ip_flexion_r", 1), ("mp_flexion_r", 1)], sweep_all(["ip_flexion_r", "mp_flexion_r"], (-30, -10, 10), HAND_BASE)),
    # 母指の対立は出さない（母指球の筋が模型に無く、長母指屈筋だけの力になって、母指球の残る切り方でも 0% と出てしまう）
    ("hip-flex", "股関節を曲げる（脚を前へ上げる）", "legs", [("hip_flexion_r", 1)], sweep("hip_flexion_r", (0, 30, 60), {"knee_angle_r": 30})),
    ("hip-ext", "股関節を伸ばす（脚を後ろへ引く）", "legs", [("hip_flexion_r", -1)], sweep("hip_flexion_r", (0, 30, 60), {"knee_angle_r": 30})),
    ("hip-abd", "脚を横へ開く（股関節の外転）", "legs", [("hip_adduction_r", -1)], sweep("hip_adduction_r", (-10, 0, 10), {"knee_angle_r": 10})),
    ("hip-add", "脚を内へ寄せる（股関節の内転）", "legs", [("hip_adduction_r", 1)], sweep("hip_adduction_r", (-10, 0, 10), {"knee_angle_r": 10})),
    ("hip-er", "脚を外へひねる（股関節の外旋）", "legs", [("hip_rotation_r", -1)], sweep("hip_rotation_r", (-15, 0, 15), {"knee_angle_r": 10})),
    ("hip-ir", "脚を内へひねる（股関節の内旋）", "legs", [("hip_rotation_r", 1)], sweep("hip_rotation_r", (-15, 0, 15), {"knee_angle_r": 10})),
    ("knee-ext", "膝を伸ばす", "legs", [("knee_angle_r", -1)], sweep("knee_angle_r", (15, 45, 75), {"hip_flexion_r": 30})),
    ("knee-flex", "膝を曲げる", "legs", [("knee_angle_r", 1)], sweep("knee_angle_r", (15, 45, 75), {"hip_flexion_r": 30})),
    ("ankle-df", "足首をそらす（背屈）", "legs", [("ankle_angle_r", 1)], sweep("ankle_angle_r", (-15, 0, 10), {"knee_angle_r": 20})),
    ("ankle-pf", "つま先を下げる（底屈）", "legs", [("ankle_angle_r", -1)], sweep("ankle_angle_r", (-15, 0, 10), {"knee_angle_r": 20})),
    ("inversion", "足の裏を内へ向ける（内反）", "legs", [("subtalar_angle_r", 1)], sweep("subtalar_angle_r", (-10, 0, 10), {"knee_angle_r": 20})),
    ("eversion", "足の裏を外へ向ける（外反）", "legs", [("subtalar_angle_r", -1)], sweep("subtalar_angle_r", (-10, 0, 10), {"knee_angle_r": 20})),
    ("toe-flex", "足の指を曲げる", "legs", [("mtp_angle_r", 1)], sweep("mtp_angle_r", (-10, 0, 10), {"knee_angle_r": 20})),
    ("toe-ext", "足の指をそらす", "legs", [("mtp_angle_r", -1)], sweep("mtp_angle_r", (-10, 0, 10), {"knee_angle_r": 20})),
]

# 残る力で、教科書の働きと逆の向きの力は数えない筋（関節 → [(筋, 数える向き)]。+1 は曲げる向きだけ、-1 は伸ばす向きだけ）。
# Lee ら 2015 の手では、手の内在筋（骨間筋・虫様筋・小指外転筋）は指背腱膜の帯へ付くので、姿勢によっては中手指節関節を伸ばす向きになり
# （UI_UB5 は約 −9 mm）、数えると橈骨神経を切っても「指の付け根を伸ばす」が 4 割残る。小指伸筋も指背腱膜を通る道で、遠位指節間関節を
# わずかに曲げる向きになり、尺骨神経を切っても「環指・小指の先を曲げる」が 2% 残る
INTRINSIC = [f"{p}{k}" for p in ("RI", "UI_UB", "LU_RB") for k in range(2, 6)]
EXTRINSIC_EXT = [*(f"EDC{k}" for k in range(2, 6)), "EDM", "EIP"]
SIGN_ONLY = {
    **{MCP[k]: [*((n, 1) for n in INTRINSIC), *((n, -1) for n in EXTRINSIC_EXT)] for k in FINGERS},
    **{j: [(n, -1) for n in EXTRINSIC_EXT] for j in [*PIP.values(), *DIP.values()]},
}

# ---------------------------------------------------------------- 動かしてみる

HAND = ["flexion_r", "deviation_r", "cmc_flexion", "cmc_abduction", "mp_flexion_r", "ip_flexion_r",
        *MCP.values(), *ABD.values(), *PIP.values(), *DIP.values()]
FOOT = ["ankle_angle_r", "subtalar_angle_r", "mtp_angle_r"]
# 関節の受動の固さ（N·m/rad, 中立の角度°）。関節包・靱帯・皮膚のぶん（模型は 0 なので足す。手首 1〜4、指 0.03〜0.1 は文献の目安の大きさ）
ARM_SPRING = {"flexion_r": (1.0, 0), "deviation_r": (4.0, 0),
              **{MCP[k]: (0.06, 20) for k in FINGERS}, **{ABD[k]: (0.1, 0) for k in FINGERS},
              **{PIP[k]: (0.04, 20) for k in FINGERS}, **{DIP[k]: (0.03, 10) for k in FINGERS},
              **{j: (0.1, 0) for j in ("cmc_flexion", "cmc_abduction", "mp_flexion_r", "ip_flexion_r")}}
LEG_SPRING = {"ankle_angle_r": (3.0, -10), "subtalar_angle_r": (3.0, 0), "mtp_angle_r": (0.5, 0), "knee_angle_r": (0.5, 45)}
# 腕を前に出して手のひらを下に（肩の屈曲 80°・肘を伸ばす・前腕を回内）。アプリでは src/nerve-cut.ts の ARM_FORWARD と同じ形
ARM_FORWARD = {"elv_angle_r": 90, "shoulder_elv_r": 80, "elbow_flexion_r": 0, "pro_sup_r": 90}
EXTENSORS = ["EDC2", "EDC3", "EDC4", "EDC5", "EDM", "EIP", "EPL", "EPB", "APL"]
FLEXORS = [*(f"FDS{k}" for k in FINGERS), *(f"FDP{k}" for k in FINGERS), "FPL", *(f"{p}{k}" for p in ("RI", "LU_RB", "UI_UB") for k in FINGERS)]

# (ID, 名前, モデル, 止めておく姿勢, 動ける関節, 活動, アプリの止めておく姿勢)。見る関節は MAIN
# 上肢の活動の大きさは、ふだんの形が「手首を少しそらして指を伸ばす」「手首をまっすぐにして握る」になるように選んだ
# （上肢の模型では筋の受動の張力を入れないので、指の伸筋は MyoArm のときより強く、手首の伸筋は弱く）
TASKS = [
    ("extend", "腕を前に出して、手首と指を伸ばそうとすると", "arm", ARM_FORWARD, HAND,
     {**{n: 0.5 for n in EXTENSORS}, "ECRL": 0.15, "ECRB": 0.1, "ECU": 0.2}, {"shoulder-flex": 80, "forearm": 170}),
    ("fist", "腕を前に出して、こぶしを握ろうとすると", "arm", ARM_FORWARD, HAND,
     {**{n: 0.3 for n in FLEXORS}, "ECRL": 0.3, "ECRB": 0.4, "ECU": 0.4}, {"shoulder-flex": 80, "forearm": 170}),
    ("dorsiflex", "脚を上げて、つま先を上げようとすると", "legs", {"hip_flexion_r": 30, "knee_angle_r": 45}, FOOT,
     {"tibant_r": 0.3, "edl_r": 0.3, "ehl_r": 0.3, "perlong_r": 0.1, "perbrev_r": 0.1}, {"hip-flex": 30, "knee": 45}),
    ("plantarflex", "脚を上げて、つま先を下へ伸ばそうとすると", "legs", {"hip_flexion_r": 30, "knee_angle_r": 45}, FOOT,
     {**{n: 0.3 for n in ("gaslat_r", "gasmed_r", "soleus_r", "tibpost_r", "fdl_r", "fhl_r")}, "perlong_r": 0.2, "perbrev_r": 0.2}, {"hip-flex": 30, "knee": 45}),
    ("knee-extend", "腰かけて、膝を伸ばそうとすると", "legs", {"hip_flexion_r": 90, "knee_angle_r": 90}, ["knee_angle_r", *FOOT],
     {n: 0.3 for n in ("recfem_r", "vasint_r", "vaslat_r", "vasmed_r")}, {"hip-flex": 90}),
]
# 動かしてみるで見る関節（ここが SHOW_CHANGE° より大きく変わる切る所に出す）
WRIST_AND_FINGERS = ["flexion_r", "deviation_r", *MCP.values(), *PIP.values(), *DIP.values()]
MAIN = {"extend": WRIST_AND_FINGERS, "fist": WRIST_AND_FINGERS, "dorsiflex": ["ankle_angle_r", "subtalar_angle_r"],
        "plantarflex": ["ankle_angle_r", "subtalar_angle_r"], "knee-extend": ["knee_angle_r"]}
# 動かしてみるの結果を、その切る所の徴候（src/nerve-cut.ts の signs の ja）の形にする
TASK_SIGNS = {
    ("radial-nerve", "axilla", "extend"): "下垂手", ("radial-nerve", "groove", "extend"): "下垂手", ("radial-nerve", "forearm", "extend"): "下垂指",
    ("median-nerve", "elbow", "fist"): "祝福の手",
    ("common-fibular-nerve", "neck", "dorsiflex"): "下垂足", ("sciatic-nerve", "buttock", "dorsiflex"): "下垂足",
    ("tibial-nerve", "knee", "plantarflex"): "踵足",
}
# 動かしてみるを出す切る所（形が 10° より大きく変わるもの）
SHOW_CHANGE = 15


# MyoLeg の世界の座標で、骨盤の前（右股関節を曲げると膝が動く向き。main で確かめる）
FRONT_OF_LEGS = np.array([0.0, -1.0, 0.0])
# 左右を比べて動かす: (ID, モデル, 関節, 始めの角度, ふだんの目標, ほかの関節, 重力とつり合う〈True〉か弾性とつり合う〈False〉か, アプリの関節, 換算)
# 重力は模型の上下のまま（立つ・座る）。FLIP はうつぶせ・あおむけのように、体を回した向きの重力（模型の座標の下向き）
REACHES = [
    ("shoulder-abd", "arm", "shoulder_elv_r", 5, 90, {"elv_angle_r": 0, "elbow_flexion_r": 5}, True, "shoulder-abd", lambda v: v),
    ("shoulder-er", "arm", "shoulder_rot_r", 0, -50, {"elv_angle_r": 30, "shoulder_elv_r": 10, "elbow_flexion_r": 90}, False, "shoulder-rot", lambda v: -v),
    ("elbow-flex", "arm", "elbow_flexion_r", 5, 100, {"pro_sup_r": -80}, True, "elbow", lambda v: v),
    ("elbow-ext", "arm", "elbow_flexion_r", 110, 15, {"elv_angle_r": 90, "shoulder_elv_r": 155}, True, "elbow", lambda v: v),
    ("supination", "arm", "pro_sup_r", 0, -70, {"elbow_flexion_r": 90}, False, "forearm", lambda v: v + 80),
    ("pronation", "arm", "pro_sup_r", 0, 75, {"elbow_flexion_r": 90}, False, "forearm", lambda v: v + 80),
    ("hip-flex", "legs", "hip_flexion_r", 0, 80, {"knee_angle_r": 80}, True, "hip-flex", lambda v: v),
    ("hip-abd", "legs", "hip_adduction_r", 0, -35, {"knee_angle_r": 3}, True, "hip-abd", lambda v: -v),
    ("hip-add", "legs", "hip_adduction_r", -30, 0, {"knee_angle_r": 3}, False, "hip-abd", lambda v: -v),
    ("hip-ext", "legs", "hip_flexion_r", 0, -18, {"knee_angle_r": 5}, "prone", "hip-flex", lambda v: v),
    ("knee-ext", "legs", "knee_angle_r", 90, 5, {"hip_flexion_r": 90}, True, "knee", lambda v: v),
    ("knee-flex", "legs", "knee_angle_r", 5, 90, {}, True, "knee", lambda v: v),
    ("ankle-df", "legs", "ankle_angle_r", -25, 12, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "ankle", lambda v: v),
    ("ankle-pf", "legs", "ankle_angle_r", 0, -40, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "ankle", lambda v: v),
    ("inversion", "legs", "subtalar_angle_r", 0, 20, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "subtalar", lambda v: v),
    ("eversion", "legs", "subtalar_angle_r", 0, -16, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "subtalar", lambda v: v),
    ("toe-flex", "legs", "mtp_angle_r", 0, 30, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "toes", lambda v: v),
    ("toe-ext", "legs", "mtp_angle_r", 0, -30, {"hip_flexion_r": 90, "knee_angle_r": 70}, False, "toes", lambda v: v),
]


def weight_moment(mm, angles: dict[str, float], joint: str, down: np.ndarray, h: float = 1.0) -> float:
    """姿勢 angles で joint の正の向きにかかる重力のトルク（N·m）。位置エネルギーを角度で微分する"""
    def energy(v: float) -> float:
        mm.pose(dict(angles, **{joint: v}))
        mm.lengths()
        return float(-9.81 * (mm.m.body_mass[:, None] * mm.d.xipos * down).sum())
    v = angles[joint]
    return -(energy(v + h) - energy(v - h)) / np.radians(2 * h)


# ふだんの力の入れ方の余裕（目標までちょうどの力では、ほかの神経の筋がわずかに減っただけで動き出せなくなる）
MARGIN = 1.1


class Reach:
    """1つの関節の運動。活動は「ふだん目標の角度でつり合う」大きさ（その向きに回す筋がみな同じ割合で働く）"""

    def __init__(self, mm, spec):
        self.id, _, joint, self.start, self.goal, fixed, gravity, self.joint, self.app = spec
        self.sign = 1 if self.goal > self.start else -1
        g = mm.m.opt.gravity / np.linalg.norm(mm.m.opt.gravity)
        # うつぶせ: 体の前（模型の世界の前）が下
        down = FRONT_OF_LEGS if gravity == "prone" else g
        n = 16
        # 肘を伸ばすなど、重力が助ける向きの区間から始まる運動では、必要な力は 0 より小さくなる（その間は進む）
        self.angles = np.linspace(self.start, self.goal, n + 1)
        self.cap, self.need = [], []
        for v in self.angles:
            pose = dict(fixed, **{joint: float(v)})
            self.cap.append(np.maximum(0, self.sign * mm.torques(pose, joint)))
            self.need.append(-self.sign * weight_moment(mm, pose, joint, down) if gravity else abs(v - self.start))
        self.cap, self.need = np.array(self.cap), np.array(self.need)
        # ふだんの力の入れ方: 途中のどこでも足り、目標でつり合う（目標より手前で山を越える運動は、その山を越えられる大きさ）
        whole = self.cap.sum(axis=1)
        self.act = MARGIN * float(np.max(self.need / np.maximum(whole, 1e-6)))

    def end(self, keep: np.ndarray) -> float:
        """筋の残り keep（筋ごとに 0〜1）で、同じ力の入れ方をして止まる角度（アプリの関節の角度）"""
        net = self.act * (self.cap * keep).sum(axis=1) - self.need
        net[0] = max(net[0], 0) if abs(self.need[0]) < 1e-6 else net[0]
        v = self.angles
        if net[0] < 0:
            return self.app(float(v[0]))
        for i in range(1, len(v)):
            if net[i] < -1e-9:
                t = net[i - 1] / (net[i - 1] - net[i])
                return self.app(float(v[i - 1] + t * (v[i] - v[i - 1])))
        return self.app(float(v[-1]))


def app_pose(model: str, angles: dict[str, float], base: dict[str, float], rest: dict) -> dict[str, float]:
    """モデルの関節の角度 → アプリの関節の角度（content/joints.json）。手の指はアプリの3Dの手がはじめから曲がっているぶんを引く"""
    out = dict(base)
    if model == "arm":
        out["wrist-flex"] = angles["flexion_r"]
        out["wrist-dev"] = angles["deviation_r"]
        for k in FINGERS:
            r = rest[str(k)]
            out[f"mcp{k}"] = angles[MCP[k]] - r["mcp"]
            out[f"pip{k}"] = angles[PIP[k]] - r["pip"]
            out[f"dip{k}"] = angles[DIP[k]] - r["dip"]
    else:
        if "knee_angle_r" in angles:
            out["knee"] = angles["knee_angle_r"]
        out["ankle"] = angles["ankle_angle_r"]
        out["subtalar"] = angles["subtalar_angle_r"]
        out["toes"] = angles["mtp_angle_r"]
        out["hallux"] = angles["mtp_angle_r"]
    return {k: round(v) for k, v in out.items() if round(v) != 0}


def main() -> None:
    models = glob.glob(os.path.join(RAW, "myo_sim-*/myo_sim/models"))
    if not models:
        sys.exit("data-raw/nerve-model/myo_sim-* が無い（scripts/fetch-sources.sh）")
    version = os.path.basename(os.path.dirname(os.path.dirname(models[0]))).split("-", 1)[1]
    with open(os.path.join(RAW, "sites.json")) as f:
        data = json.load(f)
    with open(os.path.join(RAW, "hand-rest.json")) as f:
        rest = json.load(f)
    terms = data["terms"]
    for name, term in {**ARM, **LEG}.items():
        assert term in terms, f"{name}: 筋の語 {term} が無い"
    paths = build_xml(models[0], os.path.join(RAW, "gen"))
    M = {"arm": upper.Arm(upper.build_xml(os.path.join(ROOT, "data-raw/upper-limb/gen"))), "legs": Model(paths["legs"])}
    maps = {"arm": ARM, "legs": LEG}

    # 運動ごと・筋ごとのトルク（姿勢の平均。その向きに回すぶんだけ）
    capacity = {}
    for move_id, ja, model, joints, poses in MOVES:
        mm = M[model]
        total = np.zeros(mm.m.nu)
        for pose in poses:
            for joint, sign in joints:
                t = mm.torques(pose, joint)
                for name, keep_sign in SIGN_ONLY.get(joint, []) if model == "arm" else []:
                    if name in mm.muscles:
                        i = mm.muscles.index(name)
                        t[i] = max(t[i], 0.0) if keep_sign > 0 else min(t[i], 0.0)
                total += np.abs(t) if sign == 0 else np.maximum(0, sign * t)
        capacity[move_id] = total / len(poses)

    def keep_of(model: str, site: dict) -> dict[str, float]:
        keep = {}
        for name, term in maps[model].items():
            if term in site["lost"]:
                keep[name] = 0.0
            elif term in site["weak"]:
                keep[name] = 1.0 - SHARE.get(name, {}).get(site["nerve"], 0.5)
        return keep

    reaches = {spec[0]: (spec[1], Reach(M[spec[1]], spec)) for spec in REACHES}
    # ふだんの動かしてみる
    normal = {}
    for task_id, ja, model, fixed, free, ctrl, base in TASKS:
        spring = ARM_SPRING if model == "arm" else LEG_SPRING
        normal[task_id] = settle(M[model], fixed, free, ctrl, {}, spring=spring)

    out = {"source": {"upper": {"name": upper.SOURCE_NAME, "version": upper.version(), "license": upper.SOURCE_LICENSE},
                      "lower": {"name": "MyoSuite myo_sim MyoLeg", "version": version, "license": "Apache-2.0"}},
           "handRest": {k: [v["mcp"], v["pip"], v["dip"]] for k, v in rest.items()}, "moves": {},
           "tasks": {t[0]: app_pose(t[2], normal[t[0]], t[6], rest) for t in TASKS},
           "reaches": {k: {"joint": r.joint, "start": round(r.app(r.start)), "goal": round(r.end(np.ones(M[model].m.nu)))} for k, (model, r) in reaches.items()},
           "sites": {}}
    for move_id, ja, model, _, _ in MOVES:
        out["moves"][move_id] = {"ja": ja, "limb": "upper" if model == "arm" else "lower"}
    print(f"{'切る所':40s} 運動ごとの残る力")
    for site in data["sites"]:
        if site["region"] == "head":
            continue
        model = "arm" if site["region"] == "upper" else "legs"
        mm, names = M[model], M[model].muscles
        keep = keep_of(model, site)
        in_model = set(maps[model].values())
        missing = [t for t in [*site["lost"], *site["weak"]] if t not in in_model]
        strength = []
        for move_id, _, move_model, _, _ in MOVES:
            if move_model != model:
                continue
            cap = capacity[move_id]
            k = np.array([keep.get(n, 1.0) for n in names])
            whole = float(cap.sum())
            left = float((cap * k).sum())
            if whole <= 0:
                continue
            # 失った力の大きい順の筋の語
            lost = {}
            for i, n in enumerate(names):
                if n in maps[model] and keep.get(n, 1.0) < 1:
                    lost[maps[model][n]] = lost.get(maps[model][n], 0) + cap[i] * (1 - keep[n])
            top = [t for t, v in sorted(lost.items(), key=lambda kv: -kv[1]) if v / whole >= 0.03][:4]
            strength.append({"move": move_id, "left": round(left / whole, 2), "normal": round(whole, 1), "lost": top})
        tasks = []
        for task_id, ja, tmodel, fixed, free, ctrl, base in TASKS:
            if tmodel != model:
                continue
            spring = ARM_SPRING if model == "arm" else LEG_SPRING
            cut = settle(mm, fixed, free, ctrl, keep, spring=spring)
            changed = max(abs(cut[j] - normal[task_id][j]) for j in MAIN[task_id])
            sign = TASK_SIGNS.get((site["nerve"], site["site"], task_id))
            if changed < SHOW_CHANGE and not sign:
                continue
            tasks.append({
                "id": task_id, "ja": ja, **({"sign": sign} if sign else {}),
                "from": app_pose(model, normal[task_id], base, rest), "to": app_pose(model, cut, base, rest),
                "speed": max(normal[task_id]["_speed"], cut["_speed"]),
            })
        key = f"{site['nerve']}/{site['site']}"
        reach = {}
        k = np.array([keep.get(n, 1.0) for n in names])
        for rid, (rmodel, r) in reaches.items():
            if rmodel != model:
                continue
            end, goal = round(r.end(k)), out["reaches"][rid]["goal"]
            if abs(end - goal) >= max(5, 0.2 * abs(goal - out["reaches"][rid]["start"])):
                reach[rid] = end
        out["sites"][key] = {"strength": strength, "tasks": tasks, "reach": reach, "missing": missing}
        weak = [f"{out['moves'][s['move']]['ja'].split('（')[0]} {round(s['left'] * 100)}%" for s in strength if s["left"] < 0.9]
        print(f"{key:40s} {', '.join(weak) or '（モデルの筋は変わらない）'}  動かしてみる {[t['id'] for t in tasks]}  どこまで {reach}  モデルに無い筋 {len(missing)}")
    with open(OUT, "w") as f:
        f.write(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print(f"{os.path.relpath(OUT, ROOT)}: {len(out['sites'])} か所")


if __name__ == "__main__":
    main()
