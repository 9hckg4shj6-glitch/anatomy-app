"""胎児循環の模型の体の形を作る（docs/骨格筋と胎児循環.md）。MakeHuman の素体と赤ちゃんの形（どちらも CC0）を、
まぶたを閉じ・頭を大きめ・手足を短めにして、正期産の新生児のあお向けの姿勢（腕と脚を曲げて開く）にする。
使い方: python3 -E scripts/fetal/body.py → data-raw/fetal/body/raw.json・raw.bin（cm。x 本人の左・y 上・z 前。胸の真ん中が原点の近く）
"""
import json
import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from isosurface import Writer

SRC = Path(__file__).resolve().parents[2] / "data-raw/fetal/src"
verts, faces, group = [], [], None
for line in open(SRC / "base.obj"):
    p = line.split()
    if not p:
        continue
    if p[0] == "v":
        verts.append([float(v) for v in p[1:4]])
    elif p[0] == "g":
        group = p[1]
    elif p[0] == "f" and group == "body":
        q = [int(v.split("/")[0]) - 1 for v in p[1:]]
        faces += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] if len(q) == 4 else [q]
v = np.array(verts)
f = np.array(faces)


def target(name, w):
    for line in open(SRC / f"{name}.target"):
        if line[0] not in "#\n ":
            p = line.split()
            v[int(p[0])] += w * np.array([float(x) for x in p[1:4]])


for name, w in [("asian-female-baby", 0.5), ("asian-male-baby", 0.5), ("universal-female-baby-averagemuscle-averageweight", 0.5), ("universal-male-baby-averagemuscle-averageweight", 0.5),
                ("eye-left-closure", 1.0), ("eye-right-closure", 1.0)]:
    target(name, w)

rig = json.load(open(SRC / "default.mhskel"))
weights = json.load(open(SRC / "default_weights.mhw"))["weights"]
bones = rig["bones"]
at = {b: v[rig["joints"][d["head"]]].mean(0) for b, d in bones.items()}
end = {b: v[rig["joints"][d["tail"]]].mean(0) for b, d in bones.items()}
order = []


def visit(b):
    order.append(b)
    for c, d in bones.items():
        if d["parent"] == b:
            visit(c)


visit("root")
unit = lambda a: np.asarray(a, float) / np.linalg.norm(a)


def about(axis, deg):
    x, y, z = unit(axis)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    t = np.radians(deg)
    return np.eye(3) + np.sin(t) * k + (1 - np.cos(t)) * k @ k


def turn(a, b):
    a, b = unit(a), unit(b)
    c = np.cross(a, b)
    s = np.linalg.norm(c)
    return np.eye(3) if s < 1e-9 else about(c, np.degrees(np.arctan2(s, a @ b)))


# 体の軸に対する、曲げたあとの向き（左。右は折り返し）。twist は骨の軸のまわりの回転
AIM = {
    "clavicle.L": ((1, 0.18, 0.05), 0), "upperarm01.L": ((0.80, -0.52, 0.30), 0), "lowerarm01.L": ((0.10, 0.90, 0.42), 40), "wrist.L": ((-0.22, 0.78, 0.60), 50),
    "upperleg01.L": ((0.84, -0.10, 0.53), 0), "lowerleg01.L": ((-0.52, -0.84, 0.10), 0), "foot.L": ((-0.35, -0.50, 0.80), 0),
}
SCALE = {"head": 1.13, "upperarm01.L": 0.94, "upperleg01.L": 0.92, "wrist.L": 1.0, "lowerleg01.L": 0.95}
CURL = {"finger2": 46, "finger3": 50, "finger4": 52, "finger5": 50, "finger1": 16}
far = {"upperarm01": "lowerarm01", "lowerarm01": "wrist", "upperleg01": "lowerleg01", "lowerleg01": "foot"}
G, S, P = {}, {}, {}
flip = np.array([-1, 1, 1])
for b in order:
    parent = bones[b]["parent"]
    side = "R" if b.endswith(".R") else "L"
    left = b[:-2] + ".L" if b.endswith(".R") else b
    G[b] = G[parent] if parent else np.eye(3)
    S[b] = S[parent] if parent else 1.0
    P[b] = P[parent] + S[parent] * G[parent] @ (at[b] - at[parent]) if parent else at[b]
    if left in AIM:
        aim, twist = AIM[left]
        name = left[:-2]
        rest = (at[f"{far[name]}.{side}"] if name in far else end[b]) - at[b]
        if name == "wrist":
            rest = at[f"finger3-1.{side}"] - at[b]
        aim = np.array(aim) * (flip if side == "R" else 1)
        G[b] = about(aim, twist * (-1 if side == "R" else 1)) @ turn(G[b] @ rest, aim) @ G[b]
    if left in SCALE:
        S[b] = S[b] * SCALE[left]
    if b.startswith("finger"):
        across = G[f"wrist.{side}"] @ (at[f"finger5-1.{side}"] - at[f"finger2-1.{side}"])
        G[b] = about(across, CURL[b[:7]] * (-1 if side == "L" else 1)) @ G[b]
    if b == "neck01":
        G[b] = about((1, 0, 0), 5) @ G[b]
    if b == "head":
        G[b] = about((0, 0, 1), 4) @ about((1, 0, 0), 4) @ G[b]

out_v = np.zeros_like(v)
total = np.zeros(len(v))
limb = np.zeros(len(v))
head_w = np.zeros(len(v))
for b, pairs in weights.items():
    idx = np.array([p[0] for p in pairs])
    w = np.array([p[1] for p in pairs])
    out_v[idx] += w[:, None] * ((v[idx] - at[b]) @ G[b].T * S[b] + P[b])
    total[idx] += w
    if any(k in b for k in ("arm", "wrist", "finger", "metacarpal", "leg", "foot", "toe")):
        limb[idx] += w
    chain = b
    while chain and chain != "head":
        chain = bones[chain]["parent"]
    if chain == "head":
        head_w[idx] += w
out_v /= np.maximum(total, 1e-9)[:, None]
used = np.unique(f)
remap = -np.ones(len(v), int)
remap[used] = np.arange(len(used))
f = remap[f]
p = out_v[used]
limb, head_w = limb[used], head_w[used]


def subdivide(p, f, attrs):
    """Loop 細分を1回（まるみを出す）"""
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    opp = np.concatenate([f[:, 2], f[:, 0], f[:, 1]])
    uniq, inv, count = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    n = len(p)

    def edge(a):
        side = np.zeros((len(uniq), a.shape[1]))
        np.add.at(side, inv, a[opp])
        mid = (a[uniq[:, 0]] + a[uniq[:, 1]]) / 2
        return np.where(count[:, None] == 2, 0.75 * mid + 0.125 * side, mid)

    border = uniq[count == 1]
    deg = np.bincount(uniq.ravel(), minlength=n)
    beta = np.where(deg == 3, 3 / 16, 3 / (8 * np.maximum(deg, 1)))[:, None]
    ring = np.zeros_like(p)
    np.add.at(ring, uniq[:, 0], p[uniq[:, 1]])
    np.add.at(ring, uniq[:, 1], p[uniq[:, 0]])
    q = (1 - deg[:, None] * beta) * p + beta * ring
    q[np.unique(border)] = p[np.unique(border)]
    m = n + inv.reshape(3, -1).T
    faces = np.concatenate([np.stack([f[:, 0], m[:, 0], m[:, 2]], 1), np.stack([m[:, 0], f[:, 1], m[:, 1]], 1), np.stack([m[:, 2], m[:, 1], f[:, 2]], 1), m])
    return np.concatenate([q, edge(p)]), faces, [np.concatenate([a, (a[uniq[:, 0]] + a[uniq[:, 1]]) / 2]) for a in attrs]


p, f, (limb, head_w) = subdivide(p, f, [limb, head_w])
joint = {k: P[k] for k in ("neck01", "head", "spine01", "spine03", "spine05", "root", "upperarm01.L", "upperleg01.L", "lowerarm01.L", "wrist.L", "lowerleg01.L", "foot.L")}
# 大きさ: 頭のてっぺんから、おしりまでを 66 cm に（正期産の頭殿長 約 35 cm の約 1.9 倍。心臓は成人の大きさのまま置く）
torso = (limb < 0.3)
crown, rump = p[:, 1].max(), p[torso][:, 1].min()
k = 66 / (crown - rump)
centre = np.array([0, crown - 36.5 / k, joint["spine01"][2]])
p = (p - centre) * k
joint = {n: ((q - centre) * k).round(2).tolist() for n, q in joint.items()}
print("点", len(p), "三角形", len(f), p.min(0).round(1), p.max(0).round(1))
print(joint)
for y in range(28, -34, -4):
    s = torso & (np.abs(p[:, 1] - y) < 1.2)
    if s.any():
        print(y, "幅", p[s][:, 0].min().round(1), p[s][:, 0].max().round(1), "前後", p[s][:, 2].min().round(1), p[s][:, 2].max().round(1))
w = Writer(SRC.parent / "body")
w.add("skin", position=p.astype(np.float32), index=f.astype(np.uint32), limb=limb.astype(np.float32), head=head_w.astype(np.float32))
w.save(joint=joint)
