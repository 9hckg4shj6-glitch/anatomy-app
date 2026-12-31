"""胎児循環の模型の血管と臍帯（docs/骨格筋と胎児循環.md）。中心線を決め、体の中の血管は枝分かれをなめらかにつないだ1つの面に、手足・頭・臍帯は管にする。
使い方: python3 -E scripts/fetal/vessels.py → data-raw/fetal/vessels/raw.json・raw.bin（cm。scripts/fetal/body.py の体の座標）
心臓の大血管の付け根は、拍動する心臓（public/models/heartbeat）を src/motion-models/fetal.ts の HEART の置き方で置いた所に合わせてある。
大動脈弓と動脈管は、前から見て重ならないよう左へ開いて描いている（本物はもっと前後の向きに並ぶ）。
"""
import json
import sys
from pathlib import Path
import numpy as np
from scipy.interpolate import CubicSpline
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from isosurface import Writer, surface_nets

ROOT = Path(__file__).resolve().parents[2]
rng = np.random.default_rng(8)
STREAMS = ["uv", "dv", "liver", "ivc-low", "ivc", "svc", "pt", "da", "pa-r", "pa-l", "pv-r", "pv-l", "aao", "head", "isthmus", "dao", "ua-r", "ua-l", "legs", "hepatic"]


def curve(points, step=0.12):
    """点を通るなめらかな線を、ほぼ同じ間で"""
    p = np.array(points, float)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1) ** 0.5)])
    fine = CubicSpline(d, p)(np.linspace(0, d[-1], 400)) if len(p) > 2 else p[0] + np.linspace(0, 1, 400)[:, None] * (p[1] - p[0])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
    n = max(3, int(s[-1] / step))
    return np.stack([np.interp(np.linspace(0, s[-1], n), s, fine[:, k]) for k in range(3)], 1)


M = lambda pts: [[-x, y, z] for x, y, z in pts]
branches = []  # 名前, 流れ, 中心線, 太さ（初め・終わり）, 組（同じ組どうしはなめらかにつなぐ）, 体の中か, 流れの上の割合（初め・終わり）


def add(name, stream, pts, r0, r1, group, inside=True, span=(0, 1)):
    c = curve(pts)
    branches.append({"name": name, "stream": stream, "line": c, "r": np.linspace(r0, r1, len(c)), "group": group, "inside": inside, "span": span})
    return c


def twigs(name, stream, start, ends, r, group, span, wiggle=0.5):
    """1点から散る細い枝（臓器の中）"""
    start = np.array(start, float)
    for i, e in enumerate(ends):
        e = np.array(e, float)
        mid = (start + e) / 2 + rng.uniform(-wiggle, wiggle, 3)
        c = add(f"{name}-{i}", stream, [start, mid, e], r, r * 0.5, group, span=span)
        for k in range(2):
            a = c[int(len(c) * (0.45 + 0.25 * k))]
            d = (e - start) / np.linalg.norm(e - start)
            side = np.cross(d, rng.normal(size=3))
            side /= np.linalg.norm(side)
            add(f"{name}-{i}{k}", stream, [a, a + d * 0.9 + side * 0.8, a + d * 1.5 + side * 1.9], r * 0.5, r * 0.28, group, span=(span[1], span[1]))


NAVEL = [0, -14.4, 16.2]
# ---------------------------------------------------------------- 動脈
ARCH = [[-1.5, 2.1, 8.0], [-1.55, 4.0, 8.3], [-0.6, 6.2, 7.9], [1.3, 7.3, 6.6], [3.2, 6.7, 4.8], [4.3, 5.2, 3.4]]
add("aao", "aao", ARCH, 1.0, 0.72, "a")
DUCT_END = [4.6, 3.7, 2.6]
add("isthmus", "isthmus", [ARCH[-1], [4.55, 4.5, 2.95], DUCT_END], 0.62, 0.72, "a")
BIF = [0.3, -16.8, 1.6]
add("dao", "dao", [DUCT_END, [4.5, 0.5, 1.2], [3.8, -4.5, 0.7], [2.0, -10.5, 1.0], BIF], 0.84, 0.66, "a")
add("lcca", "head", [[0.7, 7.1, 7.0], [1.5, 9.4, 5.8], [2.0, 13.2, 3.9], [2.5, 17.6, 4.2], [2.9, 21, 4.4]], 0.46, 0.34, "a", span=(0, 0.6))
add("bct", "head", [[-0.75, 5.9, 8.0], [-1.7, 7.8, 7.0], [-2.1, 9.4, 5.8]], 0.52, 0.46, "a", span=(0, 0.2))
add("rcca", "head", [[-2.1, 9.4, 5.8], [-2.2, 13.2, 3.9], [-2.5, 17.6, 4.2], [-2.9, 21, 4.4]], 0.42, 0.34, "a", span=(0.2, 0.6))
ARM = [[9.6, 6.6, 3.0], [15.4, 2.4, 4.6], [20.4, -0.4, 6.8], [21.6, 5.4, 9.8], [22.3, 11.8, 12.7], [21.6, 16, 15.2]]
add("rsca", "head", [[-2.1, 9.4, 5.8], [-5.2, 8.8, 4.0], M(ARM)[0]], 0.36, 0.33, "a", span=(0.2, 0.5))
add("lsca", "head", [[2.3, 7.2, 5.7], [4.6, 8.7, 4.4], ARM[0]], 0.38, 0.33, "a", span=(0, 0.4))
for s, side in ((M(ARM), "r"), (ARM, "l")):
    add(f"{side}-arm-a", "head", s, 0.33, 0.16, "a", inside=False, span=(0.5, 1))
for sx, side in ((-1, "r"), (1, "l")):
    add(f"{side}-cia", f"ua-{side}", [BIF, [sx * 1.9, -18.7, 2.2], [sx * 3.4, -20.4, 3.2]], 0.52, 0.46, "a", span=(0, 0.2))
    add(f"{side}-ua", f"ua-{side}", [[sx * 3.4, -20.4, 3.2], [sx * 4.0, -21.6, 5.2], [sx * 3.4, -21.0, 9.4], [sx * 1.9, -17.8, 13.8], [sx * 0.75, -15.0, 15.7], [sx * 0.6, NAVEL[1], NAVEL[2]]], 0.4, 0.34, "a", span=(0.2, 1))
    LEG = [[sx * 3.4, -20.4, 3.2], [sx * 5.6, -22.0, 5.2], [sx * 11, -23.6, 8.6], [sx * 20.8, -25.3, 13.6], [sx * 20.6, -28.6, 14.6], [sx * 16.6, -35, 15.2], [sx * 13.8, -39.6, 17.4]]
    add(f"{side}-leg-a", "legs", LEG[:3], 0.38, 0.32, "a", span=(0, 0.3))
    add(f"{side}-leg-b", "legs", LEG[2:], 0.32, 0.16, "a", inside=False, span=(0.3, 1))
    add(f"{side}-renal-a", "dao", [[2.0 - 0.1 * sx, -10.8, 1.0], [sx * 3.2, -11.3, 0.9], [sx * 4.6, -11.7, 1.2]], 0.26, 0.2, "a", span=(0.7, 0.7))
add("celiac", "dao", [[2.6, -8.6, 0.9], [1.6, -8.4, 3.2], [-0.6, -7.8, 5.2]], 0.3, 0.22, "a", span=(0.6, 0.6))

# ---------------------------------------------------------------- 肺動脈・動脈管・肺静脈
SPLIT = [1.9, 3.9, 8.0]
add("pt", "pt", [[0.95, 0.6, 8.7], [1.15, 2.2, 8.9], SPLIT], 0.95, 0.84, "p", span=(0.55, 1))
add("da", "da", [SPLIT, [3.0, 4.75, 6.4], [4.0, 4.6, 4.2], DUCT_END], 0.7, 0.64, "p")
add("rpa", "pa-r", [SPLIT, [0.2, 4.5, 6.7], [-2.4, 4.4, 5.4], [-5.2, 3.4, 4.4], [-6.6, 2.2, 3.8]], 0.5, 0.36, "p", span=(0, 0.6))
add("lpa", "pa-l", [SPLIT, [3.4, 3.7, 6.8], [5.2, 3.0, 5.2], [6.7, 1.9, 3.9]], 0.48, 0.36, "p", span=(0, 0.6))
for sx, side in ((-1, "r"), (1, "l")):
    twigs(f"{side}pa-t", f"pa-{side}", [sx * 6.6, 2.05, 3.85], [[sx * 7.6, 5.0, 3.4], [sx * 8.7, 2.4, 4.6], [sx * 7.9, -0.6, 3.2], [sx * 7.0, -3.0, 1.8]], 0.27, "p", (0.6, 1))
    twigs(f"{side}pv-t", f"pv-{side}", [sx * 6.2, 0.6, 3.0], [[sx * 7.4, 4.2, 1.8], [sx * 8.8, 1.0, 2.6], [sx * 8.0, -2.0, 4.2], [sx * 7.4, -3.6, 2.8]], 0.25, "v2", (0.4, 0))
add("rspv", "pv-r", [[-6.2, 0.6, 3.0], [-5.2, 1.5, 3.8], [-4.4, 2.0, 4.3], [-3.2, 1.6, 3.8]], 0.34, 0.4, "v2", span=(0.4, 0.8))
add("ripv", "pv-r", [[-6.2, 0.6, 3.0], [-5.0, 0.4, 2.3], [-3.9, 0.4, 2.1], [-2.8, 0.4, 2.5]], 0.32, 0.38, "v2", span=(0.4, 0.8))
add("lspv", "pv-l", [[6.2, 0.6, 3.0], [4.7, 1.9, 3.8], [3.1, 2.5, 4.0], [1.9, 2.8, 3.7]], 0.34, 0.4, "v2", span=(0.4, 0.8))
add("lipv", "pv-l", [[6.2, 0.6, 3.0], [4.6, 0.8, 2.4], [3.2, 1.0, 2.1], [2.0, 1.4, 1.8]], 0.32, 0.38, "v2", span=(0.4, 0.8))

# ---------------------------------------------------------------- 静脈
add("svc", "svc", [[-2.7, 8.6, 7.2], [-3.05, 7.2, 7.9], [-3.15, 5.4, 7.8], [-3.2, 3.8, 6.9]], 0.76, 0.84, "v", span=(0.7, 1))
for sx, side in ((-1, "r"), (1, "l")):
    root = [-2.7, 8.6, 7.2] if sx < 0 else [-2.6, 8.3, 7.4]
    way = [[-3.0, 11, 5.4]] if sx < 0 else [[0.4, 9.0, 8.0], [3.0, 10.0, 6.2]]
    neck = [sx * 3.4, 13.6, 4.0]
    add(f"{side}-ijv", "svc", [[sx * 3.7, 20.5, 3.2], [sx * 3.6, 17, 3.4], neck, *way[::-1], root], 0.36, 0.52, "v", span=(0, 0.7))
    vein = [[sx * abs(x), y + 0.9, z + 0.9] for x, y, z in ARM]
    add(f"{side}-scv", "svc", [vein[0], [sx * 6.2, 8.8, 5.2], [sx * 3.2, 10.8, 5.8]], 0.32, 0.4, "v", span=(0.3, 0.6))
    add(f"{side}-arm-v", "svc", vein[::-1], 0.16, 0.32, "v", inside=False, span=(0, 0.3))
JOIN = [-3.0, -5.9, 3.0]
CONF = [-1.3, -17.4, 1.9]
add("ivc-low", "ivc-low", [CONF, [-2.0, -13, 1.6], [-2.8, -8.6, 2.3], JOIN], 0.66, 0.8, "v", span=(0.4, 1))
add("ivc", "ivc", [JOIN, [-3.15, -4.8, 3.3], [-3.2, -3.4, 3.9]], 0.86, 0.9, "v")
for sx, side in ((-1, "r"), (1, "l")):
    leg = [[sx * 13.4, -39.2, 18.2], [sx * 16.4, -34.6, 16.3], [sx * 20.2, -28.0, 15.9], [sx * 20.2, -24.2, 14.8], [sx * 10.8, -22.6, 9.6], [sx * 5.4, -21.0, 5.6], [sx * 3.4, -19.4, 3.0], CONF]
    add(f"{side}-leg-v", "ivc-low", leg[:5], 0.16, 0.32, "v", inside=False, span=(0, 0.25))
    add(f"{side}-iliac-v", "ivc-low", leg[4:], 0.34, 0.5, "v", span=(0.25, 0.4))
    add(f"{side}-renal-v", "ivc-low", [[sx * 4.7, -12.0, 1.8], [sx * 2.6 - 0.6, -11.7, 2.2], [-2.35, -11.2, 1.9]], 0.22, 0.28, "v", span=(0.6, 0.6))
FORK = [-1.3, -7.7, 7.6]
add("uv", "uv", [NAVEL, [-0.2, -12.4, 14.9], [-0.7, -9.6, 11.4], FORK], 0.62, 0.62, "v", span=(0.75, 1))
add("dv", "dv", [FORK, [-2.2, -7.1, 5.6], [-2.8, -6.4, 4.0], JOIN], 0.46, 0.42, "v")
twigs("portal", "liver", FORK, [[-5.0, -8.8, 8.6], [-7.6, -6.6, 6.4], [-6.4, -9.8, 5.0], [2.2, -6.0, 8.4], [4.4, -5.2, 7.0]], 0.34, "v", (0, 0.45), wiggle=0.35)
twigs("hepatic", "hepatic", [-3.1, -5.3, 3.4], [[-7.0, -4.4, 4.2], [-5.2, -4.0, 7.2], [0.6, -4.4, 6.4]], 0.32, "v", (1, 0.5), wiggle=0.35)

# ---------------------------------------------------------------- 体の中: 組ごとになめらかに、組どうしはそのまま合わせる
STEP = 0.125
lo, hi = np.array([-11.4, -23.6, -0.6]), np.array([11.4, 22, 17.4])
size = np.ceil((hi - lo) / STEP).astype(int) + 1
field = {}
for b in branches:
    if not b["inside"]:
        continue
    g = field.setdefault(b["group"], np.full(size, 3.0, np.float32))
    line, r = b["line"], b["r"]
    # 線を短く区切って、そのまわりの箱だけを書きかえる
    own = {}
    for i in range(0, len(line), 12):
        seg = slice(max(0, i - 1), i + 13)
        pts, rr = line[seg], r[seg]
        a = np.maximum(((pts.min(0) - rr.max() - 0.7 - lo) / STEP).astype(int), 0)
        z = np.minimum(((pts.max(0) + rr.max() + 0.7 - lo) / STEP).astype(int) + 1, size)
        if (a >= z).any():
            continue
        ax = [np.arange(a[k], z[k]) * STEP + lo[k] for k in range(3)]
        q = np.stack(np.meshgrid(*ax, indexing="ij"), -1).astype(np.float32)
        d = np.full(q.shape[:3], 9.0, np.float32)
        for p, s in zip(pts[::2] if len(pts) > 3 else pts, rr[::2] if len(pts) > 3 else rr):
            np.minimum(d, np.sqrt(((q - p.astype(np.float32)) ** 2).sum(-1)) - s, out=d)
        box = tuple(slice(a[k], z[k]) for k in range(3))
        own[i] = (box, d)
    part = np.full(size, 3.0, np.float32) if len(own) > 1 else None
    if part is None:
        box, d = next(iter(own.values()))
        old = g[box]
        h = np.clip(0.5 + 0.5 * (old - d) / 0.32, 0, 1)
        g[box] = old * (1 - h) + d * h - 0.32 * h * (1 - h)
        continue
    for box, d in own.values():
        part[box] = np.minimum(part[box], d)
    a = np.min([[s.start for s in box] for box, _ in own.values()], 0)
    z = np.max([[s.stop for s in box] for box, _ in own.values()], 0)
    box = tuple(slice(a[k], z[k]) for k in range(3))
    old, d = g[box], part[box]
    h = np.clip(0.5 + 0.5 * (old - d) / 0.32, 0, 1)
    g[box] = old * (1 - h) + d * h - 0.32 * h * (1 - h)

samples = np.concatenate([b["line"] for b in branches])
s_r = np.concatenate([b["r"] for b in branches])
s_id = np.concatenate([np.full(len(b["line"]), STREAMS.index(b["stream"])) for b in branches])
s_t = np.concatenate([np.linspace(*b["span"], len(b["line"])) for b in branches])
GROUPS = sorted({b["group"] for b in branches})
s_group = np.concatenate([np.full(len(b["line"]), GROUPS.index(b["group"])) for b in branches])


def label(v, group):
    """点ごとに、いちばん近い血管の 流れの番号・流れの上の割合・管の太さと、中心への向き"""
    pick = np.flatnonzero(s_group == GROUPS.index(group))
    d, i = cKDTree(samples[pick]).query(v, k=6)
    best = (d - s_r[pick][i]).argmin(1)
    i = pick[i[np.arange(len(v)), best]]
    return np.stack([s_id[i], s_t[i], s_r[i]], 1).astype(np.float32), (samples[i] - v).astype(np.float32)


def sweep(line, r, sides=12):
    t = np.gradient(line, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    n = np.cross(t[0], [0.3, 0.2, 1.0])
    rings = []
    for i in range(len(line)):
        n = n - t[i] * (n @ t[i])
        n /= np.linalg.norm(n)
        a = np.linspace(0, 2 * np.pi, sides + 1)[:-1]
        rings.append(line[i] + r[i] * (np.cos(a)[:, None] * n + np.sin(a)[:, None] * np.cross(t[i], n)))
    v = np.concatenate(rings)
    i, j = np.meshgrid(np.arange(len(line) - 1), np.arange(sides), indexing="ij")
    q = [i * sides + j, i * sides + (j + 1) % sides, (i + 1) * sides + (j + 1) % sides, (i + 1) * sides + j]
    f = np.concatenate([np.stack([q[0], q[1], q[2]], -1).reshape(-1, 3), np.stack([q[0], q[2], q[3]], -1).reshape(-1, 3)])
    return v.astype(np.float32), f.astype(np.uint32)


out = Writer(ROOT / "data-raw/fetal/vessels")
for group, g in field.items():
    v, f = surface_nets(-g, lo, STEP)
    info, to = label(v, group)
    out.add(f"tree-{group}", position=v, index=f, info=info, core=to)
    print("tree", group, len(f))
for group in ("a", "v"):
    vs, fs, n = [], [], 0
    for b in branches:
        if b["inside"] or b["group"] != group:
            continue
        v, f = sweep(b["line"][::3], b["r"][::3], 9)
        vs.append(v)
        fs.append(f + n)
        n += len(v)
    v = np.concatenate(vs)
    info, to = label(v, group)
    out.add(f"limb-{group}", position=v, index=np.concatenate(fs), info=info, core=to)

# ---------------------------------------------------------------- 臍帯: ゼリーのさやの中で、臍静脈のまわりを2本の臍動脈が巻く
CORD = curve([NAVEL, [2.0, -15.4, 19.6], [6.4, -19.4, 23.4], [12.4, -23.4, 25.8], [19.4, -23.6, 25.2], [26.0, -19.6, 22.0], [31.0, -16.0, 16.6], [34.2, -15.0, 12.2]], 0.3)
t = np.gradient(CORD, axis=0)
t /= np.linalg.norm(t, axis=1, keepdims=True)
n = np.zeros_like(CORD)
n[0] = [1, 0, 0]
for i in range(len(CORD)):
    m = n[max(0, i - 1)]
    m = m - t[i] * (m @ t[i])
    n[i] = m / np.linalg.norm(m)
b = np.cross(t, n)
s = np.linspace(0, 1, len(CORD))
ease = np.minimum(1, np.minimum(s, 1 - s) / 0.05)[:, None]
TURNS = 6.5


def wind(phase, radius):
    a = 2 * np.pi * TURNS * s + phase
    return CORD + ease * radius * (np.cos(a)[:, None] * n + np.sin(a)[:, None] * b)


cords = {"cord-uv": wind(0, 0.34), "cord-ua-r": wind(2 * np.pi * 0.36, 0.72), "cord-ua-l": wind(2 * np.pi * 0.64, 0.72)}
for name, line in cords.items():
    v, f = sweep(line, np.full(len(line), 0.46 if name == "cord-uv" else 0.27), 14)
    out.add(name, position=v, index=f)
# さや: 中の血管のねじれに沿って少しくびれる
sides = 30
a = np.linspace(0, 2 * np.pi, sides + 1)[:-1]
flare = 1 + 0.3 * np.exp(-(s / 0.05) ** 2) + 1.25 * np.exp(-((1 - s) / 0.045) ** 2)
R = np.stack([(1.18 + 0.12 * np.cos(2 * (a - 2 * np.pi * TURNS * s[i])) + 0.05 * np.sin(9 * a + 40 * s[i])) * flare[i] for i in range(len(CORD))])
v = (CORD[:, None] + R[..., None] * (np.cos(a)[None, :, None] * n[:, None] + np.sin(a)[None, :, None] * b[:, None])).reshape(-1, 3)
i, j = np.meshgrid(np.arange(len(CORD) - 1), np.arange(sides), indexing="ij")
q = [i * sides + j, i * sides + (j + 1) % sides, (i + 1) * sides + (j + 1) % sides, (i + 1) * sides + j]
out.add("cord", position=v.astype(np.float32), index=np.concatenate([np.stack([q[0], q[1], q[2]], -1).reshape(-1, 3), np.stack([q[0], q[2], q[3]], -1).reshape(-1, 3)]).astype(np.uint32))

lines = {b["name"]: b["line"][:: max(1, len(b["line"]) // 28)].tolist() + [b["line"][-1].tolist()] for b in branches if "-t-" not in b["name"] and not b["name"].startswith(("portal", "hepatic")) or b["name"].count("-") <= 2 and len(b["name"].split("-")[-1]) == 1}
lines |= {k: v[::3].tolist() + [v[-1].tolist()] for k, v in cords.items()}
out.save(streams=STREAMS, lines={k: np.round(v, 2).tolist() for k, v in lines.items()}, cordEnd=CORD[-1].tolist())
print("線", len(lines), list(lines))
