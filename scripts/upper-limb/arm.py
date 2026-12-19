"""上肢の筋骨格モデル（商用に使える素材だけで作った右腕。docs/動きの図鑑.md「上肢の模型の入れ替え」）。

素材（どれも商用に使える。クレジットは src/ui/credits.ts）:
- 肩: Seth A, Dong M, Matias R, Delp SL 2019（Front Neurorobot 13:90）の thoracoscapular shoulder model（CC BY 4.0）。
  肩甲骨が胸郭の楕円の上を動き、僧帽筋・前鋸筋・菱形筋・肩甲挙筋・小胸筋を含む 33 筋。
- 肘の筋（上腕三頭筋の外側頭・内側頭・肘筋・上腕筋・腕橈骨筋）と前腕の回内筋: Holzbaur KRS, Murray WM, Delp SL 2005
  （Stanford-VA upper limb model。BSD-3-Clause）。
- 手首と手: Lee JH ら 2015（2nd Hand model。MIT。Holzbaur の上肢に指の関節と手の内在筋を足したもの）。内在筋の線維長・羽状角・断面積は
  Mirakhorlo M ら 2016（CC BY 4.0）の実測。
- MuJoCo への変換: Babon Innovations の motor（MIT。github.com/Babon-Innovations-b-v/motor の vendor/seth2019/mujoco。
  MyoConverter〈MyoHub, Apache-2.0〉を直して使ったもの。OpenSim 4.6 との筋の長さ・モーメントアームの比べは同じリポジトリの
  tools/seth_arm/CLAUDE.md）。MuJoCo 4 で読む（3.2 は腕橈骨筋〈肘 90° より曲げる〉と深指屈筋〈手首を曲げる〉の巻きつきで長さが跳ぶ）。
  上肢と下肢の計算は data-raw/upper-limb/venv（MuJoCo 4.2・OpenSim 4.6。scripts/fetch-sources.sh が作る）で動かす。

前に使っていた MyoSuite の MyoArm は MoBL-ARMS（非商用に限る）から作られているので使わない。

この模型の関節は MyoArm（MoBL-ARMS と同じく Holzbaur 2005 の関節の決め方）と違うので、Arm.pose は今までの角度の名前と意味を受け取って
この模型の関節に直す:
- 肩の elv_angle_r・shoulder_elv_r・shoulder_rot_r は胸郭に対する上腕骨の角度（Holzbaur の挙上の面・挙上・回旋。軸は
  data-raw/upper-limb/holzbaur-rhythm.json。scripts/upper-limb/holzbaur_rhythm.py が OpenSim で Holzbaur の模型から取る）。
- 鎖骨と肩甲骨（肩甲上腕リズム）: Holzbaur の模型の de Groot & Brand 2001 の回帰（鎖骨の後退 0.242・挙上 0.1025 × 挙上の角度、
  肩甲骨の向き）を目当てに、肩鎖関節がつながる（Seth の模型の AC の点が重なる）ように、鎖骨の2つの角度と肩甲骨の4つの角度を最小二乗で解く。
  Seth の肩甲骨は胸郭の楕円の上にあるので、Holzbaur の肩甲骨の向きと鎖骨の角度を同時にぴったりは満たせない。両方に同じ重みをかけて
  分け合う（180° で肩甲骨の向きは Holzbaur から外旋の向きに 13° 以内、上方回旋と後傾は数度。鎖骨は後退が Holzbaur より小さく、挙上は
  腕を上げるほど大きくなる）。安静位（挙上 0）は Seth の模型の既定の姿勢（keyframe）の鎖骨と肩甲骨。
- 肩甲上腕関節（plane_elv・shoulder_elv・axial_rot）: 上腕骨の胸郭に対する向きが Holzbaur の式の向きになるように解く。
- 手首の flexion_r は手首全体の角度。この模型の flexion は月状骨の回転で手首の半分（有頭骨が同じだけついていく）なので半分にする。
  deviation_r（橈屈が正）は、この模型の deviation（尺屈が正）の正負を逆にする。
- 指・母指は名前の付け方だけ違う（ALIAS）。
"""
from __future__ import annotations

import json
import math
import os
import sys

import mujoco
import numpy as np
from scipy.optimize import least_squares

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
sys.path.insert(0, os.path.join(ROOT, "scripts/nerve-model"))
from myo import Model  # noqa: E402

RAW = os.path.join(ROOT, "data-raw/upper-limb")
SOURCE = os.path.join(RAW, "motor/vendor/seth2019/mujoco/seth2019_shoulder.xml")
RHYTHM = os.path.join(RAW, "holzbaur-rhythm.json")
# motor の版（scripts/fetch-sources.sh の MOTOR と同じ）
MOTOR = "018e37d03c99c5e067b48d16c7cbbd29a9c0e5cf"
SOURCE_NAME = "Seth ら 2019 の肩・Holzbaur ら 2005 の肘・Lee ら 2015 の手の上肢の模型（motor による MuJoCo 版）"
SOURCE_LICENSE = "CC BY 4.0・BSD-3-Clause・MIT"


def version() -> str:
    return MOTOR[:7]

# 今までの角度の名前（MyoArm）→ この模型の関節
ALIAS = {
    "elbow_flexion_r": "elbow_flexion", "pro_sup_r": "pro_sup", "deviation_r": "deviation", "flexion_r": "flexion",
    "cmc_flexion": "cmc_flexion", "cmc_abduction": "cmc_abduction", "mp_flexion_r": "mp_flexion", "ip_flexion_r": "ip_flexion",
    **{f"mcp{k}_flexion_r": f"mcp{k}_flexion" for k in range(2, 6)},
    **{f"mcp{k}_abduction_r": f"mcp{k}_abduction" for k in range(2, 6)},
    "pm2_flexion_r": "pm2_flexion", "pm3_flexion_r": "pm3_flexion", "pm4_flexion": "pm4_flexion", "pm5_flexion_r": "pm5_flexion",
    "md2_flexion_r": "md2_flexion", "md3_flexion": "md3_flexion", "md4_flexion_r": "md4_flexion", "md5_flexion_r": "md5_flexion",
}
# 今までの角度 → この模型の関節の角度の倍率（手首の掌屈・背屈は月状骨と有頭骨で半分ずつ。橈屈・尺屈は正負が逆で、
# この模型の deviation は尺屈が正〈長橈側手根伸筋が負の向きに回す〉。今までの deviation_r は橈屈が正）
SCALE = {"flexion_r": 0.5, "deviation_r": -1.0}
SHOULDER = ("elv_angle_r", "shoulder_elv_r", "shoulder_rot_r")
GIRDLE = ["clav_prot", "clav_elev", "scapula_abduction", "scapula_elevation", "scapula_upward_rot", "scapula_winging"]
GLENOHUMERAL = ["plane_elv", "shoulder_elv", "axial_rot"]
THORAX = ["ground_thorax_tx", "ground_thorax_ty", "ground_thorax_tz", "ground_thorax_rot_x", "ground_thorax_rot_y", "ground_thorax_rot_z"]
# 鎖骨の目当て（Holzbaur の胸鎖関節の連動。rad / rad）: 後退（clav_prot の負の向き）と挙上
CLAV_PROT, CLAV_ELEV = -0.242, 0.1025
# 肩甲骨そのものの動き（肩をすくめる・下げる・前へ出す・寄せる）: 肩甲上腕リズムの鎖骨の角度に足す角度（°）。
# 正は挙上・前方突出（アプリの girdle・girdle-protract と同じ向き）。肩甲骨は向きを保ったまま鎖骨の外側端について行き、上腕は胸郭に対する向きを保つ
GIRDLE_EXTRA = ("girdle_elev_r", "girdle_prot_r")


def build_xml(out_dir: str) -> str:
    """形のファイルの置き場を書き足した MJCF を out_dir/arm.xml に書く"""
    if int(mujoco.__version__.split(".")[0]) < 4:
        raise RuntimeError("上肢の模型は MuJoCo 4 で読む（data-raw/upper-limb/venv/bin/python で動かす）")
    with open(SOURCE, encoding="utf-8") as f:
        text = f.read()
    mesh_dir = os.path.dirname(SOURCE)
    text = text.replace("<compiler ", f'<compiler meshdir="{mesh_dir}" ', 1)
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "arm.xml")
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return path


def rotm(axis: np.ndarray, deg: float) -> np.ndarray:
    a = np.asarray(axis, dtype=float)
    a = a / np.linalg.norm(a)
    t = math.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K


def orthonormal(R: np.ndarray) -> np.ndarray:
    U, _, Vt = np.linalg.svd(R)
    return U @ Vt


class Arm(Model):
    """Seth 2019 の肩＋Holzbaur 2005 の肘＋Lee 2015 の手の右腕。pose は今までの（MyoArm の）角度の名前で受け取る"""

    SCALE = SCALE
    LOCK_ARMATURE = 1e3
    PASSIVE = False

    def __init__(self, path: str):
        super().__init__(path)
        m = self.m
        # 重力の下で手を落ち着かせる（myo.settle）ときの安定のため、MyoArm と同じ刻み（2 ms）と関節の慣性の足し（armature 1e-4）にする。
        # 変換で範囲の止めが外れている指の関節（mcp3_flexion・md2_flexion）も、ほかの指と同じく範囲で止める
        # 骨や筋の巻きつく面の形はどれも接触の判定を持つ（変換のまま）が、ここでは筋の長さと重力だけで動かすので接触は切る
        # （切らないと胸郭と肩甲骨・筋の円柱が当たり続け、指の骨どうしも当たって手が動かない）
        m.opt.timestep = 0.002
        m.opt.disableflags |= int(mujoco.mjtDisableBit.mjDSBL_CONTACT)
        m.dof_armature[:] = np.maximum(m.dof_armature, 1e-4)
        for name in set(ALIAS.values()):
            j = m.joint(name).id
            m.jnt_limited[j] = 1
        # 橈屈の範囲は Holzbaur の 10° では狭い（日本整形外科学会の参考可動域は 25°）。MyoArm と同じ 25° まで広げる（尺屈は 25° のまま）
        m.jnt_range[m.joint("deviation").id] = np.radians([-25.0, 25.0])
        # 連動（q[j1] = Σ c_k q[j2]^k）。相手の関節の無い等式（胸郭の位置を止めるもの）は除く
        self.couple = [(j1, j2, c) for j1, j2, c in self.couple if j2 >= 0]
        self.dependent = {j1 for j1, _, _ in self.couple}
        with open(RHYTHM, encoding="utf-8") as f:
            H = json.load(f)
        self.elv_axis = np.array(H["elvAxis"])
        self.ev_axis = np.array(H["evAxis"])
        self.humerus_rest = np.array(H["humerusRest"])
        self.table = H["rhythm"]
        self.h0 = np.array(self.table[0]["scapula"]["R"])
        # 安静位: Seth の模型の既定の姿勢の鎖骨と肩甲骨。胸郭はまっすぐ立てる（傾き 0）。ほかの関節は 0
        q = m.qpos0.copy()
        key = m.key_qpos[0]
        for n in GIRDLE + ["st_slide"]:
            q[self._adr(n)] = key[self._adr(n)]
        for n in THORAX:
            q[self._adr(n)] = 0.0
        self.base = q
        self.b_thorax, self.b_scapula, self.b_clavicle, self.b_humerus = (m.body(n).id for n in ("thorax", "scapula", "clavicle", "humerus"))
        self.ac = (m.site("AC_clavicle").id, m.site("AC_scapula").id)
        self._kin(self.base)
        self.scap_rest = self._rel(self.b_scapula)
        self.cache_girdle: dict[tuple, np.ndarray] = {}
        self.cache_gh: dict[tuple, np.ndarray] = {}
        self.last_gh = np.zeros(3)
        self.rest_girdle = np.array([self.base[self._adr(n)] for n in GIRDLE])
        self.last_girdle = self.rest_girdle.copy()
        self.base = self._shoulder(self.base, 0.0, 0.0, 0.0)

    # ------------------------------------------------------------ 名前

    def _adr(self, joint: str) -> int:
        return int(self.m.jnt_qposadr[self.m.joint(joint).id])

    def jid(self, name: str) -> int:
        if name in SHOULDER:
            raise KeyError(f"{name} は胸郭に対する角度で、この模型の1つの関節ではない")
        return self.m.joint(ALIAS.get(name, name)).id

    def qadr(self, name: str) -> int:
        return int(self.m.jnt_qposadr[self.jid(name)])

    # ------------------------------------------------------------ 肩

    def _couple(self, q: np.ndarray) -> None:
        m = self.m
        for _ in range(3):
            for j1, j2, c in self.couple:
                x = q[m.jnt_qposadr[j2]]
                q[m.jnt_qposadr[j1]] = sum(c[k] * x**k for k in range(5))

    def _kin(self, q: np.ndarray) -> None:
        q = q.copy()
        self._couple(q)
        self.d.qpos[:] = q
        mujoco.mj_kinematics(self.m, self.d)

    def _rel(self, body: int) -> np.ndarray:
        d = self.d
        return d.xmat[self.b_thorax].reshape(3, 3).T @ d.xmat[body].reshape(3, 3)

    def _target_scapula(self, elevation: float) -> np.ndarray:
        """挙上の角度（°）での肩甲骨の目当ての向き（胸郭の座標）: Holzbaur の安静位からの回転を Seth の安静位にかける"""
        i = min(max(elevation, 0.0), 180.0) / 2
        lo = int(math.floor(i))
        hi = min(lo + 1, len(self.table) - 1)
        t = i - lo
        R = orthonormal((1 - t) * np.array(self.table[lo]["scapula"]["R"]) + t * np.array(self.table[hi]["scapula"]["R"]))
        return R @ self.h0.T @ self.scap_rest

    def _girdle(self, elevation: float, lift: float = 0.0, forward: float = 0.0) -> np.ndarray:
        """鎖骨・肩甲骨の角度。lift・forward は肩甲上腕リズムに足す鎖骨の挙上・前方突出（°。GIRDLE_EXTRA）"""
        key = (round(elevation, 4), round(lift, 4), round(forward, 4))
        if key in self.cache_girdle:
            return self.cache_girdle[key]
        q = self.base.copy()
        adr = [self._adr(n) for n in GIRDLE]
        sc, ss = self.ac
        if lift or forward:
            # 足す動き: リズムで解いた鎖骨の角度から、言われた分だけ確かに動かす（重み 20）。肩甲骨はリズムの解の向きからなるべく変えずについて行く
            base = self._girdle(elevation)
            q[adr] = base
            self._kin(q)
            T = self._rel(self.b_scapula).copy()
            cp, ce, w = base[0] + math.radians(forward), base[1] + math.radians(lift), 20.0
            start = base
        else:
            e = math.radians(elevation)
            cp = self.rest_girdle[0] + CLAV_PROT * e
            ce = self.rest_girdle[1] + CLAV_ELEV * e
            T = self._target_scapula(elevation)
            w = 1.0
            start = self.last_girdle

        def resid(x: np.ndarray) -> np.ndarray:
            q[adr] = x
            self._kin(q)
            gap = self.d.site_xpos[sc] - self.d.site_xpos[ss]
            return np.concatenate([1000 * gap, (self._rel(self.b_scapula) - T).ravel(), [w * (x[0] - cp), w * (x[1] - ce)]])

        x = least_squares(resid, start).x
        self.last_girdle = x
        self.cache_girdle[key] = x
        return x

    def _shoulder(self, q: np.ndarray, plane: float, elevation: float, rotation: float, lift: float = 0.0, forward: float = 0.0) -> np.ndarray:
        """胸郭に対する上腕骨の角度（°）から、鎖骨・肩甲骨・肩甲上腕関節の角度を q に入れる"""
        q = q.copy()
        x = self._girdle(elevation, lift, forward)
        for n, v in zip(GIRDLE, x):
            q[self._adr(n)] = v
        key = (round(plane, 4), round(elevation, 4), round(rotation, 4), round(lift, 4), round(forward, 4))
        gh = self.cache_gh.get(key)
        adr = [self._adr(n) for n in GLENOHUMERAL]
        if gh is None:
            T = rotm(self.elv_axis, plane) @ rotm(self.ev_axis, elevation) @ rotm(self.elv_axis, -plane) @ rotm(self.elv_axis, rotation) @ self.humerus_rest
            guess = self.last_gh.copy()

            def resid(y: np.ndarray) -> np.ndarray:
                q[adr] = y
                self._kin(q)
                # 肩甲上腕関節の挙上が小さいと挙上の面と回旋が決まらないので、前の解からの変化にわずかな重みをかける
                return np.concatenate([(self._rel(self.b_humerus) - T).ravel(), 1e-3 * (y - guess)])

            best = None
            for start in (guess, np.zeros(3), np.array([0.0, math.radians(elevation) * 0.6, 0.0])):
                r = least_squares(resid, start)
                if best is None or r.cost < best.cost - 1e-12:
                    best = r
            gh = best.x
            self.cache_gh[key] = gh
            self.last_gh = gh
        q[adr] = gh
        return q

    # ------------------------------------------------------------ 姿勢

    def pose(self, angles: dict[str, float], q: np.ndarray | None = None) -> np.ndarray:
        """角度（°。今までの名前）を置き、肩・連動する関節を解いた qpos を返す（d.qpos にも入れる）"""
        qpos = self.base.copy() if q is None else q.copy()
        qpos = self._shoulder(qpos, angles.get("elv_angle_r", 0.0), angles.get("shoulder_elv_r", 0.0), angles.get("shoulder_rot_r", 0.0),
                              angles.get("girdle_elev_r", 0.0), angles.get("girdle_prot_r", 0.0))
        for name, deg in angles.items():
            if name in SHOULDER or name in GIRDLE_EXTRA:
                continue
            qpos[self.qadr(name)] = math.radians(deg) * self.SCALE.get(name, 1.0)
        self._couple(qpos)
        self.d.qpos[:] = qpos
        self.d.qvel[:] = 0
        return qpos
