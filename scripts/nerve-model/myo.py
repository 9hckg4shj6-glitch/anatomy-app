"""MyoSuite の筋骨格モデル（myo_sim の MyoArm・MyoLeg。Apache-2.0）を読み、筋ごとの関節のトルクを求める道具。

myo_sim の部品（*_assets.xml・*_chain.xml・*_tendon.xml・*_muscle.xml）は MyoTorso に取り付けて組み立てる作りなので、
ここでは胴を作らずに、腕は胸郭の枠（MoBL の thorax の座標。x 前・y 上・z 右）に、脚は骨盤を宙に固定して読む。
腕の筋のうち大胸筋・広背筋は胸郭の上に付着点があるので、MyoTorso の chest_r の付着点と巻きつく面だけを写す。

関節の連動（肩甲骨と鎖骨は肩の挙上に、膝蓋骨と脛骨の滑りは膝の角度に、多項式でついて動く。<equality><joint>）を
pose() で解いてから、筋の長さを角度で微分して「その運動の向きのモーメントアーム」を求める（連動する関節を通して
効く筋＝膝蓋骨に付く大腿四頭筋も入る）。
"""
from __future__ import annotations

import math
import os
import xml.etree.ElementTree as ET

import mujoco
import numpy as np


def build_xml(models: str, out_dir: str) -> dict[str, str]:
    """組み立てた MJCF を out_dir に書き、{"arm": path, "legs": path} を返す"""
    # 腕の部品は meshdir=".."（読む MJCF のフォルダーの1つ上）なので、MJCF を out_dir/model に置き、out_dir に meshes・textures のリンクを置く
    os.makedirs(os.path.join(out_dir, "model"), exist_ok=True)
    for name in ("meshes", "textures"):
        link = os.path.join(out_dir, name)
        if not os.path.islink(link):
            os.symlink(os.path.join(models, name), link)
    out_dir = os.path.join(out_dir, "model")
    torso = ET.parse(os.path.join(models, "torso/assets/myotorso_chain.xml")).getroot()
    chest = next(b for b in torso.iter("body") if b.get("name") == "chest_r")
    lines = ["<mujocoinclude>"]
    for el in chest:
        name = el.get("name", "")
        if el.tag not in ("site", "geom") or not (name.endswith("_r") or name in ("Thorax_ellipsoid", "Thorax_ellipsoid_PECM2", "Thorax_ellipsoid_PECM3")):
            continue
        attrs = {k: v for k, v in el.attrib.items() if k != "class"}
        if el.tag == "geom":
            attrs.update(type="ellipsoid" if len(attrs["size"].split()) == 3 else "sphere", contype="0", conaffinity="0", group="3")
        lines.append("<%s %s/>" % (el.tag, " ".join('%s="%s"' % kv for kv in attrs.items())))
    lines.append("</mujocoinclude>")
    with open(os.path.join(out_dir, "chest_r.xml"), "w") as f:
        f.write("\n".join(lines))
    # 鎖骨の根元: MyoTorso の cervical_spine（chest_r から -0.03634 0.025 0）の arm_attach_r（0.044675 -0.01807 0.025465）
    a = f"{models}/arm/assets/myoarm_r"
    arm = f"""<mujoco model="arm">
  <include file="{a}_assets.xml"/>
  <worldbody>
    <body name="chest_r" pos="0 0 1.4" euler="1.5707963 0 0">
      <include file="chest_r.xml"/>
      <body name="arm_root" pos="0.008335 0.00693 0.025465">
        <include file="{a}_chain.xml"/>
      </body>
    </body>
  </worldbody>
  <include file="{a}_tendon.xml"/>
  <include file="{a}_muscle.xml"/>
</mujoco>"""
    l = f"{models}/leg/assets/myolegs"
    legs = f"""<mujoco model="legs">
  <compiler meshdir="{models}" texturedir="{models}"/>
  <include file="{l}_assets.xml"/>
  <worldbody>
    <body name="root" pos="0 0 1.0">
      <include file="{l}_chain.xml"/>
    </body>
  </worldbody>
  <include file="{l}_tendon.xml"/>
  <include file="{l}_muscle.xml"/>
</mujoco>"""
    out = {}
    for key, text in (("arm", arm), ("legs", legs)):
        path = os.path.join(out_dir, f"{key}.xml")
        with open(path, "w") as f:
            f.write(text)
        out[key] = path
    return out


class Model:
    def __init__(self, path: str):
        self.m = mujoco.MjModel.from_xml_path(path)
        self.d = mujoco.MjData(self.m)
        m = self.m
        self.muscles = [m.actuator(i).name for i in range(m.nu)]
        self.joints = [m.joint(j).name for j in range(m.njnt)]
        # 連動: q[j1] = Σ c_k q[j2]^k
        self.couple = []
        for e in range(m.neq):
            if m.eq_type[e] == mujoco.mjtEq.mjEQ_JOINT:
                self.couple.append((int(m.eq_obj1id[e]), int(m.eq_obj2id[e]), m.eq_data[e, :5].copy()))
        self.dependent = {j1 for j1, _, _ in self.couple}

    # 角度の名前 → 模型の関節の角度の倍率（scripts/upper-limb/arm.py の手首。ふだんは無い）
    SCALE: dict[str, float] = {}
    # settle で止めておく関節の慣性の足し（armature）。止めた関節に大きな力がかかると、質量行列を通して動ける関節（指）まで
    # 押し戻されるので、上肢の模型（scripts/upper-limb/arm.py）では大きくしてつながりを切る。None は模型のまま（下肢）
    LOCK_ARMATURE: float | None = None
    # 筋の受動の張力（伸ばされて出る力）を入れるか（settle と scripts/joint-motions/solve.py の静的最適化）。上肢の模型は、肘を伸ばした腕で
    # 長橈側手根伸筋の受動の張力が強く（Holzbaur 2005 の値で安静の手首でも約 40 N）、MuJoCo への変換で尺側手根伸筋なども OpenSim より
    # 大きく出る。そのままだと橈骨神経を切っても手首が垂れず、肘を曲げるだけで手首の屈筋が全力になるので、入れずに関節の受動の固さで代える
    PASSIVE = True

    def jid(self, name: str) -> int:
        return self.m.joint(name).id

    def angle(self, name: str, qpos: np.ndarray) -> float:
        """qpos から角度の名前の角度（°）"""
        return math.degrees(qpos[self.qadr(name)]) / self.SCALE.get(name, 1.0)

    def qadr(self, name: str) -> int:
        return int(self.m.jnt_qposadr[self.jid(name)])

    def pose(self, angles: dict[str, float], q: np.ndarray | None = None) -> np.ndarray:
        """角度（°）を置き、連動する関節を解いた qpos を返す（d.qpos にも入れる）"""
        m, d = self.m, self.d
        qpos = m.qpos0.copy() if q is None else q.copy()
        for name, deg in angles.items():
            qpos[self.qadr(name)] = math.radians(deg)
        for _ in range(3):
            for j1, j2, c in self.couple:
                x = qpos[m.jnt_qposadr[j2]]
                qpos[m.jnt_qposadr[j1]] = sum(c[k] * x**k for k in range(5))
        d.qpos[:] = qpos
        d.qvel[:] = 0
        return qpos

    def lengths(self) -> np.ndarray:
        mujoco.mj_forward(self.m, self.d)
        return self.d.actuator_length.copy()

    def active_force(self) -> np.ndarray:
        """今の姿勢で、全力（活動 1）のときの能動の張力（N）。受動の力（伸ばされて出る力）は除く"""
        d = self.d
        d.act[:] = 0
        mujoco.mj_forward(self.m, d)
        passive = d.actuator_force.copy()
        d.act[:] = 1
        mujoco.mj_forward(self.m, d)
        full = d.actuator_force.copy()
        d.act[:] = 0
        return -(full - passive)

    def torques(self, angles: dict[str, float], joint: str, h: float = 0.5) -> np.ndarray:
        """姿勢 angles で、joint の正の向きに筋ごとが全力で出すトルク（N·m）。連動する関節を通して効くぶんも入る"""
        base = self.pose(angles)
        F = self.active_force()
        plus = dict(angles, **{joint: angles.get(joint, 0) + h})
        minus = dict(angles, **{joint: angles.get(joint, 0) - h})
        self.pose(plus, base)
        Lp = self.lengths()
        self.pose(minus, base)
        Lm = self.lengths()
        self.pose(angles, base)
        r = -(Lp - Lm) / math.radians(2 * h)  # モーメントアーム（m）。縮むと正の向きに回す
        return r * F


def settle(M: Model, angles: dict[str, float], free: list[str], ctrl: dict[str, float], keep: dict[str, float] | None = None,
           tone: float = 0.02, seconds: float = 12.0, start: dict[str, float] | None = None,
           spring: dict[str, tuple[float, float]] | None = None, damping: float = 4.0) -> dict[str, float]:
    """重力の下で、free の関節だけを動けるようにして、筋の活動 ctrl（筋名 → 0〜1。無い筋は tone）で落ち着く姿勢（°）。
    keep は筋の残り（筋名 → 0〜1。切った神経の筋は 0）。止まった筋も受動の張力（伸ばされた筋の弾性）は残る（M.PASSIVE のとき）。
    ほかの関節は angles のまま止めておく（連動する関節は止めた関節についていく）"""
    m, d = M.m, M.d
    q0 = M.pose({**angles, **(start or {})})
    freeIds = {M.jid(n) for n in free}
    # 連動して動く関節（膝の滑り・膝蓋骨）は、動ける関節についていく
    moving = set(freeIds)
    for j1, j2, _ in M.couple:
        if j2 in freeIds:
            moving.add(j1)
    lockQ = [int(m.jnt_qposadr[j]) for j in range(m.njnt) if j not in moving]
    lockV = [int(m.jnt_dofadr[j]) for j in range(m.njnt) if j not in moving]
    # 関節の受動の固さ（関節包・靱帯・皮膚。関節名 → (N·m/rad, 中立の角度°)）と、落ち着くまでの粘り
    saved = (m.jnt_stiffness.copy(), m.qpos_spring.copy(), m.dof_damping.copy(), m.dof_armature.copy())
    if M.LOCK_ARMATURE is not None:
        m.dof_armature[lockV] = M.LOCK_ARMATURE
    bias = m.actuator_biasprm.copy()
    if not M.PASSIVE:
        m.actuator_biasprm[:, 7] = 0  # MuJoCo の筋の fpmax（受動の張力の大きさ）
    for name, (k, ref) in (spring or {}).items():
        j = M.jid(name)
        s = M.SCALE.get(name, 1.0)  # 模型の関節が角度の s 倍なら、同じ固さになるように k / s²
        m.jnt_stiffness[j] = k / s**2
        m.qpos_spring[m.jnt_qposadr[j]] = math.radians(ref) * s
    for j in freeIds:
        m.dof_damping[m.jnt_dofadr[j]] *= damping
    keep = keep or {}
    u = np.array([ctrl.get(n, tone) * keep.get(n, 1.0) for n in M.muscles])
    d.qpos[:] = q0
    d.qvel[:] = 0
    d.act[:] = 0
    d.ctrl[:] = u
    steps = int(seconds / m.opt.timestep)
    for _ in range(steps):
        mujoco.mj_step(m, d)
        d.qpos[lockQ] = q0[lockQ]
        d.qvel[lockV] = 0
    m.jnt_stiffness[:], m.qpos_spring[:], m.dof_damping[:], m.dof_armature[:] = saved
    m.actuator_biasprm[:] = bias
    speed = float(np.max(np.abs(d.qvel[[int(m.jnt_dofadr[j]) for j in freeIds]]))) if freeIds else 0.0
    out = {n: round(M.angle(n, d.qpos), 1) for n in free}
    out["_speed"] = round(speed, 4)
    return out


def widen(M: Model, joint: str, low: float | None = None, high: float | None = None) -> None:
    """関節の動く範囲（°）を広げる"""
    j = M.jid(joint)
    if low is not None:
        M.m.jnt_range[j, 0] = math.radians(low)
    if high is not None:
        M.m.jnt_range[j, 1] = math.radians(high)
