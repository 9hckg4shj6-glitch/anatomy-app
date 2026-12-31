"""体幹・首・股関節の回旋の動き（solve.py が使う。docs/動きの図鑑.md「体幹・首・股関節の動き」）。

- 体幹: MyoSuite の myo_sim（Apache-2.0）の MyoTorso（腰椎と胸郭の筋 210。Christophy ら 2012・Bruno ら 2015 の腰の模型〈MIT〉から）。
  腰椎の5つの高さが連動して、曲げ伸ばし・横に倒す・ひねるの3つの向きに動く。模型に無い腕と、軽すぎる頭の重さは足す
- 首: Mortensen・Vasavada・Merryweather 2018 の HYOID モデル（MIT）。osim.py で OpenSim のまま解く
- 股関節の回旋: OpenSim の gait2392（CC BY 3.0）。MyoLeg に無い大腿方形筋・双子筋がある

体幹と首の筋は左右で働き方が違うので、左の筋は語のあとに LEFT（@l）を付けて分ける（both の動きは左右をまとめる）。
"""
from __future__ import annotations

import math
import os

import mujoco
import numpy as np

G = 9.81
LEFT = "@l"

# ---------------------------------------------------------------- 模型の筋 → アプリの筋の語

TRUNK_PARTS = {
    "EO": "external-oblique", "IO": "internal-oblique", "IL": "iliocostalis-lumborum", "LT": "longissimus-thoracis",
    "MF": "multifidus", "Ps": "psoas-major", "QL": "quadratus-lumborum", "re": "rectus-abdominis",
}


def trunk_map(names: list[str]) -> dict[str, str]:
    return {n: TRUNK_PARTS[n[:2]] + (LEFT if n.endswith("_l") else "") for n in names}


NECK_PARTS = {
    "stern_mast": "sternocleidomastoid", "cleid_mast": "sternocleidomastoid", "cleid_occ": "sternocleidomastoid",
    "scalenus_ant": "anterior-scalene", "scalenus_med": "middle-scalene", "scalenus_post": "posterior-scalene",
    "long_cap_sklc4": "longus-capitis", "long_col_c1thx": "longus-colli", "long_col_c1c5": "longus-colli", "long_col_c5thx": "longus-colli",
    "trap_cl": "descending-part-of-trapezius", "trap_acr": "descending-part-of-trapezius",
    "splen_cap_sklc6": "splenius-capitis", "splen_cap_sklthx": "splenius-capitis", "splen_cerv_c3thx": "splenius-cervicis",
    "semi_cap_sklc5": "semispinalis-capitis", "semi_cap_sklthx": "semispinalis-capitis", "semi_cerv_c3thx": "semispinalis-cervicis",
    "levator_scap": "levator-scapulae", "longissi_cap_sklc6": "longissimus-capitis", "longissi_cerv_c4thx": "longissimus-cervicis",
    "iliocost_cerv_c5rib": "iliocostalis-cervicis", "rectcap_post_maj": "rectus-capitis-posterior-major",
    "rectcap_post_min": "rectus-capitis-posterior-minor", "obl_cap_sup": "obliquus-capitis-superior", "obl_cap_inf": "obliquus-capitis-inferior",
}
NECK_MAP = {**NECK_PARTS, **{f"{k}_L": v + LEFT for k, v in NECK_PARTS.items()}}

HIP_PARTS = {
    "glut_med1": "gluteus-medius", "glut_med2": "gluteus-medius", "glut_med3": "gluteus-medius",
    "glut_min1": "gluteus-minimus", "glut_min2": "gluteus-minimus", "glut_min3": "gluteus-minimus",
    "glut_max1": "gluteus-maximus", "glut_max2": "gluteus-maximus", "glut_max3": "gluteus-maximus",
    "semimem": "semimembranosus", "semiten": "semitendinosus", "bifemlh": "long-head-of-biceps-femoris", "bifemsh": "short-head-of-biceps-femoris",
    "sar": "sartorius", "add_long": "adductor-longus", "add_brev": "adductor-brevis", "add_mag1": "adductor-magnus", "add_mag2": "adductor-magnus",
    "add_mag3": "adductor-magnus", "tfl": "tensor-fasciae-latae", "pect": "pectineus", "grac": "gracilis", "iliacus": "iliacus", "psoas": "psoas-major",
    "quad_fem": "quadratus-femoris", "gem": "superior-gemellus", "peri": "piriformis", "rect_fem": "rectus-femoris",
    "vas_med": "vastus-medialis", "vas_int": "vastus-intermedius", "vas_lat": "vastus-lateralis",
    "med_gas": "medial-head-of-gastrocnemius", "lat_gas": "lateral-head-of-gastrocnemius",
}
HIP_MAP = {f"{k}_r": v for k, v in HIP_PARTS.items()}

OSIM = {
    "neck": ("neck/Mortensen2018.osim", NECK_MAP, ["skull", "jaw", *(f"cerv{k}" for k in range(1, 8))],
             ["pitch2", "roll2", "yaw2", "pitch1", "roll1", "yaw1"]),
    "hip": ("gait2392/gait2392_thelen2003muscle.osim", HIP_MAP, [], ["hip_flexion_r", "hip_adduction_r", "hip_rotation_r", "knee_angle_r"]),
}
SOURCES = {
    "neck": "HYOID（Mortensen ら 2018、MIT）", "hip": "OpenSim gait2392（Delp ら 1990、CC BY 3.0）",
}
# 体幹の筋の力の倍率: MyoTorso が全力で出せるトルク（伸展 125・屈曲 111・側屈 140 N·m）は、実測の最大（健康な男性で およそ 伸展 200〜330・
# 屈曲 180・側屈 190 N·m）より小さいので、合うように全部の筋を同じ倍率にする（首は側屈 44・回旋 20 N·m で、実測の 36・15 N·m に近いのでそのまま）
TRUNK_STRENGTH = 1.8
# 首の上の関節（後頭骨〜第2頚椎）で、模型から外した舌骨の筋と靱帯が受ける分の目安（N·m）
NECK_RESERVE = {"pitch1": 2.0, "roll1": 2.0, "yaw1": 0.5}
TRUNK_COORDS = ["flex_extension", "lat_bending", "axial_rotation"]

# ---------------------------------------------------------------- 動き


def seg(seconds: float, to: dict[str, float], key: str, **extra) -> dict:
    return {"seconds": seconds, "to": to, "key": key, **extra}


def neck(flex: float = 0, side: float = 0, turn: float = 0) -> dict[str, float]:
    """頚椎全体の屈曲・右への側屈・左への回旋（°）→ 模型の上（頭〜第2頚椎）と下（第2頚椎〜第1胸椎）。割合は scripts/joints.mjs の NECK_SHARE と同じ"""
    return {"pitch1": -0.3 * flex, "pitch2": -0.7 * flex, "roll1": 0.08 * side, "roll2": 0.92 * side, "yaw1": 0.62 * turn, "yaw2": 0.38 * turn}


# 模型に足す重さ（胸郭の座標 x 前・y 上・z 右 m、kg）: 両腕（体重 70kg の 1.1 割）と、頭の足りない分
HEAD_EXTRA = ("torso", (0.0, 0.56, 0.0), 2.4)
ARMS_CHEST = ("torso", (0.12, 0.20, 0.0), 7.8)
ARMS_SIDE = ("torso", (0.03, 0.19, 0.0), 7.8)

# floor: (角度の名前, 離れ始める角度, 離れきる角度) … 床に休んでいる間は重さを床が受ける。角度がそこを過ぎると、なめらかに筋が受ける
MOTIONS = [
    {
        # あおむけで膝を立て、骨盤を床につけたまま、頭と肩を起こす（上体起こし。クランチ）・下ろす。腕は体の横に伸ばす
        "id": "trunk-curl", "model": "trunk", "both": True, "gravity": (-G, 0.0, 0.0), "weights": [HEAD_EXTRA, ARMS_SIDE],
        "start": {"flex_extension": 0}, "floor": ("flex_extension", 0.0, -10.0),
        "segments": [seg(2.0, {"flex_extension": -18}, "curl"), seg(0.8, {}, "hold"), seg(2.0, {"flex_extension": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # うつぶせで、骨盤と脚を床につけたまま、胸を床から持ち上げて背中を反らす（バックエクステンション）・下ろす
        "id": "trunk-ext", "model": "trunk", "both": True, "gravity": (G, 0.0, 0.0), "weights": [HEAD_EXTRA, ARMS_SIDE],
        "start": {"flex_extension": 0}, "floor": ("flex_extension", 0.0, 3.0),
        "segments": [seg(1.6, {"flex_extension": 12}, "lift"), seg(0.8, {}, "hold"), seg(2.0, {"flex_extension": 0}, "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 立って、右手に 10 kg のダンベルを下げ、体を右へ倒す・起こす（サイドベンド）
        "id": "trunk-side", "model": "trunk", "gravity": (0.0, -G, 0.0), "weights": [HEAD_EXTRA, ARMS_SIDE, ("torso", (0.03, 0.31, 0.20), 10.0)],
        "start": {"lat_bending": 0},
        "segments": [seg(1.8, {"lat_bending": 14}, "bend"), seg(0.8, {}, "hold"), seg(1.6, {"lat_bending": 0}, "raise"), seg(0.8, {}, "rest")],
    },
    {
        # いすに腰かけ、右から引くケーブル（32 N·m）に逆らって、体を左へひねる・戻す。模型は腰椎だけで回るので、実際に胸椎が受け持つ分は
        # 画面の角度に足す（app_scale）
        "id": "trunk-rot", "model": "trunk", "gravity": (0.0, -G, 0.0), "weights": [HEAD_EXTRA, ARMS_CHEST],
        "start": {"axial_rotation": 0}, "app_scale": 1.35,
        "segments": [seg(1.6, {"axial_rotation": 22}, "turn", torque={"axial_rotation": -32.0}), seg(0.8, {}, "hold", torque={"axial_rotation": -32.0}),
                     seg(1.8, {"axial_rotation": 0}, "return", torque={"axial_rotation": -32.0}), seg(0.8, {}, "rest", torque={"axial_rotation": -32.0})],
    },
    {
        # あおむけで、頭を床から持ち上げてあごを引く・下ろす
        "id": "neck-flex", "model": "neck", "both": True, "gravity": (-G, 0.0, 0.0), "start": neck(), "floor": ("pitch2", 0.0, -5.0),
        "segments": [seg(1.4, neck(flex=38), "lift"), seg(0.8, {}, "hold"), seg(1.6, neck(), "lower"), seg(0.8, {}, "rest")],
    },
    {
        # うつぶせで台の端から頭を出し、垂らした頭を持ち上げてそらす・下ろす
        "id": "neck-ext", "model": "neck", "both": True, "gravity": (G, 0.0, 0.0), "start": neck(flex=30),
        "segments": [seg(1.6, neck(flex=-25), "lift"), seg(0.8, {}, "hold"), seg(1.8, neck(flex=30), "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 腰かけて、手で軽く押さえた抵抗（1.5 N·m）に逆らって、頭を左へ向ける・戻す
        "id": "neck-rot", "model": "neck", "gravity": (0.0, -G, 0.0), "start": neck(),
        "segments": [seg(1.4, neck(turn=45), "turn", torque={"yaw1": -1.5, "yaw2": -1.5}), seg(0.8, {}, "hold", torque={"yaw1": -1.5, "yaw2": -1.5}),
                     seg(1.6, neck(), "return", torque={"yaw1": -1.5, "yaw2": -1.5}), seg(0.8, {}, "rest")],
    },
    {
        # 左を下にして横になり、頭を枕から右へ持ち上げる・下ろす
        "id": "neck-side", "model": "neck", "gravity": (0.0, 0.0, -G), "start": neck(side=-12), "floor": ("roll2", -11.0, -7.0),
        "segments": [seg(1.4, neck(side=25), "lift"), seg(0.8, {}, "hold"), seg(1.6, neck(side=-12), "lower"), seg(0.8, {}, "rest")],
    },
    {
        # 立って、骨盤を動かさずに背中を丸めて前へ倒す（おじぎ）・起こす、次に後ろへ反らす・戻す。腕は体の横に下げる
        "id": "bow", "model": "trunk", "both": True, "gravity": (0.0, -G, 0.0), "weights": [HEAD_EXTRA, ARMS_SIDE],
        "start": {"flex_extension": 0},
        "segments": [seg(1.8, {"flex_extension": -22}, "bow"), seg(0.7, {}, "bow-hold"), seg(1.6, {"flex_extension": 0}, "up"), seg(0.6, {}, "switch"),
                     seg(1.5, {"flex_extension": 12}, "arch"), seg(0.7, {}, "arch-hold"), seg(1.5, {"flex_extension": 0}, "arch-back"), seg(0.6, {}, "rest")],
    },
    {
        # うつぶせで両肘とつま先をつき、体をまっすぐに保つ（プランク）。腰がゆっくり落ちる（反る）・まっすぐに引き上げる。両肘に合わせて約 400 N（体重の約 6 割）
        "id": "plank", "model": "trunk", "both": True, "plank": "front", "gravity": (G, 0.0, 0.0), "weights": [HEAD_EXTRA, ARMS_SIDE],
        "load": {"pull": ("torso", (0.0, 0.31, 0.0), (-400.0, 0.0, 0.0))}, "start": {"flex_extension": 0},
        "segments": [seg(2.0, {}, "hold"), seg(1.8, {"flex_extension": 10}, "sag"), seg(0.6, {}, "low"), seg(1.6, {"flex_extension": 0}, "lift")],
    },
    {
        # 右を下にして横になり、右肘と右足をついて、体をまっすぐに保つ（サイドプランク）。腰がゆっくり落ちる・まっすぐに引き上げる。右肘に約 370 N
        "id": "side-plank", "model": "trunk", "plank": "side", "gravity": (0.0, 0.0, G), "weights": [HEAD_EXTRA, ARMS_SIDE],
        "load": {"pull": ("torso", (0.0, 0.31, 0.17), (0.0, 0.0, -370.0))}, "start": {"lat_bending": 0},
        "segments": [seg(2.0, {}, "hold"), seg(1.8, {"lat_bending": -10}, "sag"), seg(0.6, {}, "low"), seg(1.6, {"lat_bending": 0}, "lift")],
    },
    {
        # うつぶせで右の膝を直角に曲げ、足首のゴムバンド（8 N·m）に逆らって、すねを内へ倒す（股関節の外旋）・外へ倒す（内旋）
        "id": "hip-rot", "model": "hip", "gravity": (0.0, 0.0, 0.0), "start": {"hip_rotation_r": 0, "knee_angle_r": -90},
        "segments": [
            seg(1.4, {"hip_rotation_r": -35}, "er", torque={"hip_rotation_r": 8.0}), seg(1.6, {"hip_rotation_r": 0}, "er-back", torque={"hip_rotation_r": 8.0}),
            seg(0.6, {}, "switch"),
            seg(1.4, {"hip_rotation_r": 30}, "ir", torque={"hip_rotation_r": -8.0}), seg(1.6, {"hip_rotation_r": 0}, "ir-back", torque={"hip_rotation_r": -8.0}),
            seg(0.6, {}, "rest"),
        ],
    },
]


def floor_share(motion: dict, angles: dict[str, float]) -> float:
    """床から離れている割合（0〜1。床に休んでいれば 0）"""
    if "floor" not in motion:
        return 1.0
    name, a, b = motion["floor"]
    u = min(1.0, max(0.0, (angles.get(name, 0.0) - a) / (b - a)))
    return u * u * (3 - 2 * u)


def build_trunk(models: str, out: str) -> str:
    """MyoTorso だけの模型（腕と脚は付けない。OpenSim と同じ x 前・y 上・z 右のまま置く）"""
    t = f"{models}/torso/assets/myotorso"
    xml = f"""<mujoco model="torso"><compiler meshdir="{models}" texturedir="{models}"/>
<include file="{t}_assets.xml"/><include file="{models}/head/assets/myohead_simple_assets.xml"/>
<worldbody><body name="root"><include file="{t}_chain.xml"/></body></worldbody>
<include file="{t}_tendon.xml"/><include file="{t}_muscle.xml"/></mujoco>"""
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "torso.xml")
    with open(path, "w") as f:
        f.write(xml)
    return path


def solve_osim(motion: dict, raw: str, timeline, frames: int) -> dict:
    """首・股関節の回旋（OpenSim の模型）"""
    from osim import Osim
    file, names, bodies, balance = OSIM[motion["model"]]
    model = Osim(os.path.join(raw, file), names, bodies)
    times, poses, segs, spans = timeline(motion)
    g = np.array(motion["gravity"])
    share = [floor_share(motion, p) for p in poses]
    r = model.solve(times, poses, [g * s for s in share], balance, [s.get("torque", {}) for s in segs],
                    reserve=NECK_RESERVE if motion["model"] == "neck" else None)
    return {"times": times, "poses": poses, "spans": spans, "act": r["act"], "speed": r["speed"], "resid": r["resid"], "lean": np.zeros(frames),
            "period": times[1] * frames, "extra": {}, "shares": None, "names": r["names"], "map": names, "fmax": r["fmax"]}


def app_pose(motion: dict, a: dict[str, float], trunk=None) -> dict[str, float]:
    """模型の角度 → アプリの関節。体幹は、模型の3つの角度と胸郭の実際の傾きが違う（連動の倍率がある）ので、胸郭の向きから読む"""
    model = motion["model"]
    if model == "neck":
        return {
            "neck-flex": -(a.get("pitch1", 0) + a.get("pitch2", 0)), "neck-side": a.get("roll1", 0) + a.get("roll2", 0),
            "neck": a.get("yaw1", 0) + a.get("yaw2", 0),
        }
    if model == "hip":
        return {"hip-rot": -a.get("hip_rotation_r", 0), "knee": -a.get("knee_angle_r", 0)}
    trunk.pose(a)
    mujoco.mj_kinematics(trunk.m, trunk.d)
    R = trunk.d.xmat[trunk.m.body("torso").id].reshape(3, 3).copy()
    trunk.pose({})
    mujoco.mj_kinematics(trunk.m, trunk.d)
    R = R @ trunk.d.xmat[trunk.m.body("torso").id].reshape(3, 3).T  # 安静位からの傾き
    deg = math.degrees
    k = motion.get("app_scale", 1.0)
    out = {"trunk-flex": deg(math.atan2(-R[1, 0], R[0, 0])), "trunk-side": deg(math.atan2(R[2, 1], R[1, 1])), "trunk-rot": deg(math.atan2(-R[2, 0], R[0, 0]))}
    # 主な向きだけ（ほかの向きの 1〜2° は模型の左右差）
    main = {"flex_extension": "trunk-flex", "lat_bending": "trunk-side", "axial_rotation": "trunk-rot"}[next(iter(motion["start"]))]
    return {main: out[main] * k}


# プランクの骨の姿勢: アプリの骨の長さ（m。足首から第3腰椎・第3腰椎から肩）と、つま先と肘をついたときの足首と肩の高さの差（横向きは体の正中の線で）
PLANK = {"front": (0.985, 0.345, 0.18), "side": (0.985, 0.345, 0.35)}


def app_plank(motion: dict, poses: list[dict[str, float]]) -> tuple[list[dict[str, float]], list[float], list[float]]:
    """プランク: 腰の曲がり E に合わせて、足と肘が床に着いたままになる体の傾き P を解き（下半身は P、胸郭は P+E だけ頭の側が高い）、
    上腕をまっすぐ下へ向ける。返すのは姿勢・前傾（うつぶせ。°）・左右の傾き（横向き。°）"""
    low, high, rise = PLANK[motion["plank"]]
    front = motion["plank"] == "front"
    out, tilt = [], []
    for p in poses:
        E = -p.get("trunk-flex" if front else "trunk-side", 0.0)
        a, b = -40.0, 60.0
        for _ in range(50):
            P = (a + b) / 2
            if low * math.sin(math.radians(P)) + high * math.sin(math.radians(P + E)) > rise:
                b = P
            else:
                a = P
        out.append({**p, ("shoulder-flex" if front else "shoulder-abd"): 90.0 - (P + E), "elbow": 72.0, "forearm": 150.0 if front else 80.0})
        tilt.append(-P)
    zero = [0.0] * len(poses)
    return (out, tilt, zero) if front else (out, zero, tilt)
