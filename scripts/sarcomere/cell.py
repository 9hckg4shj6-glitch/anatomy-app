"""骨格筋の収縮の模型の、分子より大きい部分（docs/骨格筋と胎児循環.md）: 筋小胞体の網と終末槽・T管・筋の膜・Z線・M線・太いフィラメントの軸。
使い方: python3 -E scripts/sarcomere/cell.py → data-raw/sarcomere/cell/raw.json・raw.bin（cm。x が筋の長さの向き、y 上、z 手前）
並びは脊椎動物の骨格筋の六角格子: 太いフィラメントの間 45 nm、細いフィラメントは3本の太いフィラメントの真ん中。手前の半分は切り取って中を見せる
"""
import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from isosurface import Writer, surface_nets

NM = 10 / (42 * 2.755)  # 1 nm = 0.0864 cm（細いフィラメント 10 cm にアクチン 42 個）
A = 45 * NM
CORE = -2.0  # 筋原線維の真ん中の z
R = 8.6  # 筋小胞体の筒の半径
OPEN = np.radians(64)  # 手前を切り取る角度（正面から）
out = Writer(Path(__file__).resolve().parents[2] / "data-raw/sarcomere/cell")
rng = np.random.default_rng(5)


def grid(lo, hi, step):
    axes = [np.arange(a, b + step, step) for a, b in zip(lo, hi)]
    return np.stack(np.meshgrid(*axes, indexing="ij"), -1).astype(np.float32), np.array(lo, float), step


def save(name, f, lo, step, **extra):
    v, t = surface_nets(-f, lo, step)
    out.add(name, position=v, index=t)
    print(name, len(t), "三角形", v.min(0).round(1), v.max(0).round(1))


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def capsule(p, a, b, r):
    a, b = np.asarray(a, np.float32), np.asarray(b, np.float32)
    d = b - a
    t = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * d, axis=-1) - r


def lump(p, scale, seed):
    """なめらかなむら（-1〜1）"""
    s = np.random.default_rng(seed).uniform(0, 6.28, (3, 3))
    q = p * scale
    return (np.sin(q[..., 0] + s[0, 0] + np.sin(q[..., 1] * 1.3 + s[1, 0])) + np.sin(q[..., 1] + s[0, 1] + np.sin(q[..., 2] * 1.1 + s[1, 1]))
            + np.sin(q[..., 2] + s[0, 2] + np.sin(q[..., 0] * 1.2 + s[1, 2]))) / 3


def shell(p):
    """筒の面からの距離・まわりの角度（正面 0、上 +）"""
    y, z = p[..., 1], p[..., 2] - CORE
    return np.hypot(y, z) - R, np.arctan2(y, z)


def rim(theta):
    """切り取った縁までの長さ（中が負）"""
    return (OPEN - np.abs(theta)) * R


def network(p, x0, x1, cell=(1.75, 1.35), seed=1):
    """網: 点をばらまき、点の領分（ボロノイ）の境を管にする"""
    from scipy.spatial import cKDTree
    d, th = shell(p)
    s = th * R
    nx, ns = int((x1 - x0) / cell[0]) + 3, int(2 * np.pi * R / cell[1]) + 1
    gx, gs = np.meshgrid(np.arange(nx) - 1, np.arange(ns), indexing="ij")
    r = np.random.default_rng(seed)
    pts = np.stack([x0 + (gx + 0.5 * (gs % 2) + r.uniform(-0.28, 0.28, gx.shape)) * cell[0], -np.pi * R + (gs + r.uniform(-0.28, 0.28, gx.shape)) * cell[1]], -1).reshape(-1, 2)
    q = np.stack([p[..., 0], s], -1).reshape(-1, 2)
    near, _ = cKDTree(pts).query(q, k=2, workers=1)
    edge = ((near[:, 1] - near[:, 0]) / 2).reshape(d.shape)
    return np.hypot(edge, d) - (0.27 + 0.05 * lump(p, 0.9, seed))


def ring(p, x, r, squash=1.0):
    d, _ = shell(p)
    return np.hypot((p[..., 0] - x) / squash, d) - r


STEP = 0.13
lo, hi = [-8.4, -R - 1.4, CORE - R - 1.4], [8.4, R + 1.4, CORE + R * np.cos(OPEN) + 0.9]
p, o, h = grid(lo, hi, STEP)
_, th = shell(p)
f = network(p, -6.6, 6.6)
f = np.maximum(f, np.abs(p[..., 0]) - 6.9)
for x in (-7.05, 7.05):
    f = smin(f, ring(p, x, 0.56 + 0.06 * lump(p, 1.4, 9), 0.86), 0.35)
save("sr-a", np.maximum(f, rim(th)), o, h)

# I帯の側の網（x は 0〜1。両端の終末槽は別の部品）
lo, hi = [-0.4, -R - 1.4, CORE - R - 1.4], [7.6, R + 1.4, CORE + R * np.cos(OPEN) + 0.9]
p, o, h = grid(lo, hi, STEP)
_, th = shell(p)
f = np.maximum(network(p, 0, 7.2, seed=4), np.maximum(-p[..., 0] - 0.1, p[..., 0] - 7.3))
save("sr-i", np.maximum(f, rim(th)), o, h)
lo, hi = [-1, -R - 1.4, CORE - R - 1.4], [1, R + 1.4, CORE + R * np.cos(OPEN) + 0.9]
p, o, h = grid(lo, hi, 0.11)
_, th = shell(p)
save("cistern", np.maximum(ring(p, 0, 0.56 + 0.06 * lump(p, 1.4, 12), 0.86), rim(th)), o, h)

# T管: 終末槽の間の輪と、筋の膜へのぼる管（上はらっぱの形に開いて膜とつながる）
MEMBRANE = 11.2
p, o, h = grid([-1.6, -R - 0.6, CORE - R - 0.6], [1.6, MEMBRANE + 0.7, CORE + R * np.cos(OPEN) + 0.4], 0.1)
_, th = shell(p)
f = np.maximum(ring(p, 0, 0.27), rim(th))
radial = np.hypot(p[..., 0], p[..., 2] - CORE)
rise = np.maximum(radial - (0.27 + 0.95 * np.exp(-(MEMBRANE - p[..., 1]) / 0.42)), np.maximum(R - 0.1 - p[..., 1], p[..., 1] - MEMBRANE - 0.22))
bore = np.maximum(radial - (0.12 + 0.8 * np.exp(-(MEMBRANE - p[..., 1]) / 0.42)), MEMBRANE - 1.8 - p[..., 1])
save("t-tubule", np.maximum(smin(f, rise, 0.2), -bore), o, h)

# 筋小胞体の足（リアノジン受容体）: 終末槽と T管の間に並ぶつぶの置き場
feet = [[float(x), float(t)] for t in np.arange(-np.pi + 0.05, np.pi, 0.105) if abs(t) > OPEN + 0.04 for x in (-0.44, 0.44)]

# ---------------------------------------------------------------- 六角格子
thick = [(y * A, z * A * np.sqrt(3) / 2) for y, z in [(-1, 0), (0, 0), (1, 0), (-1.5, -1), (-0.5, -1), (0.5, -1), (1.5, -1)]]
a, t3 = A, A / np.sqrt(3)
row = [-1.5 * a, -0.5 * a, 0.5 * a, 1.5 * a]
thin = [(y, z) for z in (t3 / 2, -t3 / 2) for y in row] + [(y * a, -t3) for y in (-1, 0, 1)] + [(y * a, -2 * t3) for y in (-1, 0, 1)]

# Z線: となりの細いフィラメントの端をジグザグに結ぶ αアクチニンの網
p, o, h = grid([-1.0, -7.6, -5.8], [1.0, 7.6, 2.2], 0.1)
f = np.full(p.shape[:3], 9.0, np.float32)
for i, (y0, z0) in enumerate(thin):
    f = smin(f, capsule(p, (-0.5, y0, z0), (0.5, y0, z0), 0.42), 0.15)
    for y1, z1 in thin[i + 1:]:
        if abs(np.hypot(y1 - y0, z1 - z0) - t3) < 0.1 or (abs(z1 - z0) < 0.1 and abs(abs(y1 - y0) - a) < 0.1):
            s = 0.36 if (i % 2) else -0.36
            f = smin(f, capsule(p, (s, y0, z0), (-s, y1, z1), 0.24), 0.18)
            f = smin(f, capsule(p, (-s, y0, z0), (s, y1, z1), 0.24), 0.18)
plate = np.maximum(np.abs(p[..., 0]) - 0.2, np.maximum(np.abs(p[..., 1]) - 6.9, np.maximum(p[..., 2] - 1.25, -5.0 - p[..., 2])))
f = smin(f, plate + 0.05 * lump(p, 3.1, 3), 0.2) + 0.05 * lump(p, 4.2, 8)
save("z-disc", f, o, h)

# M線: となりの太いフィラメントを結ぶ M橋（3本の並び）
p, o, h = grid([-1.4, -6.8, -4.2], [1.4, 6.8, 0.9], 0.075)
f = np.full(p.shape[:3], 9.0, np.float32)
for i, (y0, z0) in enumerate(thick):
    for y1, z1 in thick[i + 1:]:
        if abs(np.hypot(y1 - y0, z1 - z0) - a) < 0.1:
            for x in (-0.95, 0, 0.95):
                f = smin(f, capsule(p, (x, y0, z0), (x, y1, z1), 0.1), 0.06)
            my, mz = (y0 + y1) / 2, (z0 + z1) / 2
            f = smin(f, capsule(p, (-1.1, my, mz), (1.1, my, mz), 0.12), 0.1)
save("m-line", f + 0.015 * lump(p, 6, 2), o, h)

# 太いフィラメントの軸: ミオシンの尾が束になってねじれる（直径 15 nm、端は細い）
nx, nf = 150, 26
xs = np.linspace(-8, 8, nx)
ph = np.linspace(0, 2 * np.pi, nf + 1)[:-1]
X, F = np.meshgrid(xs, ph, indexing="ij")
bare = np.exp(-((X / 1.0) ** 4))
taper = np.clip((8.02 - np.abs(X)) / 1.6, 0, 1) ** 0.5
rad = 7.5 * NM * taper * (0.93 + 0.085 * np.cos(3 * (F - 2.1 * X)) + 0.05 * np.cos(9 * F + 5 * X) - 0.08 * bare)
v = np.stack([X, rad * np.cos(F), rad * np.sin(F)], -1).reshape(-1, 3).astype(np.float32)
i, j = np.meshgrid(np.arange(nx - 1), np.arange(nf), indexing="ij")
q = [i * nf + j, i * nf + (j + 1) % nf, (i + 1) * nf + (j + 1) % nf, (i + 1) * nf + j]
t = np.concatenate([np.stack([q[0], q[1], q[2]], -1).reshape(-1, 3), np.stack([q[0], q[2], q[3]], -1).reshape(-1, 3)]).astype(np.uint32)
out.add("thick", position=v, index=t)
out.save(nm=NM, a=A, core=CORE, R=R, membrane=MEMBRANE, thick=thick, thin=thin, feet=feet)
