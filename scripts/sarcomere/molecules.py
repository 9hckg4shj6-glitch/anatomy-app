"""骨格筋の収縮の模型の分子の形を、PDB の実測構造から作る（docs/骨格筋と胎児循環.md）。
使い方: python3 -E scripts/sarcomere/molecules.py → data-raw/sarcomere/raw.json・raw.bin（nm）。続けて node scripts/sarcomere/glb.mjs

細いフィラメント: 6KN7（Ca²⁺ なし）の1反復分（アクチン14個・トロポミオシン・トロポニン）。軸を x、ポインテッド端（M線の側）を +x に。
ミオシン頭部: 5H53（アクチンに結合した骨格筋ミオシン S1・首振りの後）。細いフィラメントの軸を x（M線の側が +x）、頭部の向きを +y、
  結合したアクチンの真ん中を x = 0 に。運動ドメイン（〜779）とレバーアーム（780〜・軽鎖2本）に分け、レバーアームは折れる所（780）を原点に。
"""
import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from isosurface import Writer, density, surface_nets
from pdb import RAW, fit, read, screw

out = Writer(RAW.parent)


def ca(d, chain):
    s = (d["chain"] == chain) & (d["atom"] == "CA") & (d["element"] == "C")
    return dict(zip(d["res"][s], d["xyz"][s]))


def pair(a, b):
    k = sorted(set(a) & set(b))
    return np.array([a[i] for i in k]), np.array([b[i] for i in k])


def surface(name, xyz, sigma=0.32, step=0.16, level=0.3, **extra):
    f, lo = density(xyz, step, sigma)
    v, t = surface_nets(f, lo, step, level * np.percentile(f[f > f.max() * 0.05], 90))
    out.add(name, position=v, index=t, **extra)
    print(name, len(xyz), "原子", len(t), "三角形", v.min(0).round(1), v.max(0).round(1))


# ---------------------------------------------------------------- 細いフィラメント
thin = read("6KN7")
A, B = ca(thin, "A"), ca(thin, "B")
axis, point, twist, rise = screw(*fit(*pair(A, B)))
if rise < 0:
    axis, rise, twist = -axis, -rise, -twist
# 残基 33〜69（サブドメイン2）がある側がポインテッド端
sub2 = np.mean([A[i] for i in range(33, 70)], 0) - np.mean([A[i] for i in [*range(5, 33), *range(145, 181)]], 0)
polar = np.sign(sub2 @ axis)
x = axis * polar
y = np.mean(list(A.values()), 0) - point
y -= x * (y @ x)
y /= np.linalg.norm(y)
frame = np.stack([x, y, np.cross(x, y)])
local = (thin["xyz"] - point) @ frame.T
chains = {c: local[thin["chain"] == c] for c in sorted(set(thin["chain"]))}
centre = {c: chains[c].mean(0) for c in "ABCDEFGHIJKLMNO"}
start = min(v[0] for v in centre.values())
order = sorted(centre, key=lambda c: centre[c][0])
shift = np.array([start, 0, 0])
surface("actin", chains[order[0]] - shift)
# アクチンの並び: 1つ目からの回転と進み（2つ目以降は、らせんの平均でそろえる）
angles = np.unwrap([np.arctan2(centre[c][2], centre[c][1]) for c in order])
turn = np.degrees(np.polyfit(range(len(order)), angles, 1)[0])
step_x = np.polyfit(range(len(order)), [centre[c][0] for c in order], 1)[0]
for name, group in {"tropomyosin": ("PQ", "WX"), "tnt": ("T", "a"), "tni": ("U", "b"), "tnc": ("V", "c")}.items():
    for k, ids in enumerate(group):
        surface(f"{name}-{k}", np.concatenate([chains[c] for c in ids]) - shift, sigma=0.3 if name == "tropomyosin" else 0.36)
# Ca²⁺ の結合部位: トロポニン C の N ドメイン（65〜76 番の輪）の真ん中
sites = []
for c in "Vc":
    s = (thin["chain"] == c) & (thin["res"] >= 65) & (thin["res"] <= 76)
    sites.append((local[s].mean(0) - shift).round(3).tolist())
# Ca²⁺ が結合したときのトロポミオシンの回転（6KN8 をアクチンで重ねて比べる）
bound = read("6KN8")
r, t = fit(*pair(ca(bound, "A"), A))
moves = []
for c in "PQWX":
    a, b = pair(ca(thin, c), {k: r @ v + t for k, v in ca(bound, c).items()})
    a, b = (a - point) @ frame.T, (b - point) @ frame.T
    moves.append(np.median((np.degrees(np.arctan2(b[:, 2], b[:, 1]) - np.arctan2(a[:, 2], a[:, 1])) + 180) % 360 - 180))
print("アクチン 1つの回転", round(turn, 2), "進み", round(step_x, 3), "nm。Ca²⁺ でのトロポミオシンの回転", np.round(moves, 1))

# ---------------------------------------------------------------- ミオシン頭部
s1 = read("5H53")
D, E = ca(s1, "D"), ca(s1, "E")
axis, point, _, _ = screw(*fit(*pair(D, E)))
sub2 = np.mean([D[i] for i in range(33, 70)], 0) - np.mean([D[i] for i in [*range(5, 33), *range(145, 181)]], 0)
x = axis * np.sign(sub2 @ axis)
M = ca(s1, "A")
y = M[780] - point
y -= x * (y @ x)
y /= np.linalg.norm(y)
frame = np.stack([x, y, np.cross(x, y)])
origin = point + x * ((np.mean(list(D.values()), 0) - point) @ x)
local = (s1["xyz"] - origin) @ frame.T
pivot = (M[780] - origin) @ frame.T
tail = (M[845] - origin) @ frame.T
head = (s1["chain"] == "A") & (s1["res"] < 781)
surface("motor", local[head], sigma=0.36)
surface("motor-detail", local[head], sigma=0.26, step=0.13, level=0.34)
surface("lever-heavy", local[(s1["chain"] == "A") & (s1["res"] >= 777)] - pivot, sigma=0.36)
surface("lever-rlc", local[s1["chain"] == "B"] - pivot, sigma=0.36)
surface("lever-elc", local[s1["chain"] == "C"] - pivot, sigma=0.36)
print("折れる所", pivot.round(2), "レバーアームの先", tail.round(2))
out.save(actin={"turn": float(turn), "rise": float(step_x)}, calcium=sites, tropomyosin=[float(m) for m in moves],
         pivot=pivot.round(4).tolist(), tail=tail.round(4).tolist())
