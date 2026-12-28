# 黒質（中脳の大脳脚底と被蓋の間の、弓なりの板の形の核）を、BodyParts3D の中脳の形から作る。それまでは平面図だけの語だった。
# 元の形: アプリの大脳脚底（FJ1821・FJ1774）と被蓋（FJ1817・FJ1770）。scripts/areas/export.mjs が data-raw/areas/mesh.* に書く。
# 考え方: BodyParts3D の中脳は大脳脚底と被蓋が別の部品で、その境の面がちょうど黒質の前の面にあたる。被蓋の中の、大脳脚底から THICK までの層を黒質にし、
#   内側の端（脚間窩）・後ろ外側の端（中脳外側溝）と、上下の端は細くする。厚さと長さは Allen 脳研究所の脳地図（HRA の男性の脳）の黒質
#   （アプリの中脳に合わせると、長さ約 18mm・厚さ約 2.5mm の板）を目安にした。
# 使い方: python3 scripts/midbrain/nigra.py → data-raw/midbrain/parts.json（scripts/made/index.mjs が BodyParts3D の部品として読む。CC BY 4.0）
import json
import os
import sys

sys.path.append(os.path.expanduser("~/Library/Python/3.9/lib/python/site-packages"))
import numpy as np  # noqa: E402
from scipy import ndimage as ndi  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "..", "ear"), os.path.join(HERE, "..", "nasal")]
from ear import voxelize  # noqa: E402
from nasalseg import surface_nets, taubin  # noqa: E402

RAW = os.path.join(HERE, "..", "..", "data-raw")
OUT = os.path.join(RAW, "midbrain")
H = 0.2  # mm
LO, HI = np.array([-24.0, 1526.0, 70.0]), np.array([24.0, 1548.0, 102.0])
SHAPE = tuple(((HI - LO) / H).round().astype(int))
THICK = 2.2  # 真ん中の厚さ（mm）
BOTTOM, TOP = 1529.5, 1544.0  # 橋の上の縁から、視床下核のすぐ下まで
SIDES = {"r": ("Right", "FJ1821", "FJ1817"), "l": ("Left", "FJ1774", "FJ1770")}


def solid(name, meta, raw):
    p = meta[name]
    a, n = p["points"]
    b, m = p["indices"]
    v = np.frombuffer(raw[a:a + n * 4].tobytes(), np.float32).reshape(-1, 3).astype(float) * 1000
    f = np.frombuffer(raw[b:b + m * 4].tobytes(), np.uint32).reshape(-1, 3).astype(np.int64)
    return voxelize(v, f, LO, SHAPE, H)


def signed(m):
    return (ndi.distance_transform_edt(m) - ndi.distance_transform_edt(~m)) * H


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def main():
    meta = json.load(open(os.path.join(RAW, "areas/mesh.json")))["parts"]
    raw = np.memmap(os.path.join(RAW, "areas/mesh.bin"), dtype=np.uint8, mode="r")
    X, Y, Z = np.meshgrid(*[LO[k] + (np.arange(SHAPE[k]) + 0.5) * H for k in range(3)], indexing="ij")
    parts = []
    for side, (word, crus, tegmentum) in SIDES.items():
        c, t = (signed(solid(n, meta, raw)) for n in (crus, tegmentum))
        thick = THICK * ramp(np.abs(X), 1.8, 5.0) * ramp(Z, 81.0, 87.0) * ramp(Y, BOTTOM, BOTTOM + 3) * ramp(-Y, -TOP, -TOP + 3)
        # 大脳脚底から thick まで・被蓋の中（面から 0.25mm 内）
        f = np.minimum.reduce([thick + c, -c - 0.1, t - 0.25])
        f = ndi.gaussian_filter(f, 1.5)
        lab, _ = ndi.label(f > 0)
        keep = lab == np.bincount(lab.ravel())[1:].argmax() + 1
        f = np.where(keep | (f <= 0), f, -0.05)
        V, F = surface_nets(f, 0.0)
        V = LO + (taubin(V, F, iterations=8) + 0.5) * H
        F = np.asarray(F)
        a, b, d = (V[F[:, k]] - V.mean(0) for k in range(3))
        vol = np.einsum("ij,ij->", a, np.cross(b, d)) / 6
        if vol < 0:
            F = F[:, ::-1]
        print(f"黒質 {side}: {abs(vol):.0f} mm³・点 {len(V)}・範囲 {V.min(0).round(1)} 〜 {V.max(0).round(1)}")
        parts.append({"id": f"NG_substantia_nigra_{side}", "name": f"{word} substantia nigra", "error": 0.00003,
                      "positions": [round(float(x) / 1000, 6) for x in V.ravel()], "indices": F.ravel().tolist()})
    os.makedirs(OUT, exist_ok=True)
    json.dump({"about": "黒質（scripts/midbrain/nigra.py。BodyParts3D の大脳脚底と被蓋の境から作った形）", "parts": parts}, open(os.path.join(OUT, "parts.json"), "w"))


if __name__ == "__main__":
    main()
