"""男女の骨盤（scripts/pelvis）の共通: STL を読む・点を打って絵にする（目印を決める確認用）"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
RAW = os.path.join(ROOT, "data-raw/bonehub")
PARTS = ["hip-r", "hip-l", "sacrum"]


def stl(path):
    """三角形（n, 3, 3）と面の法線（n, 3）。単位は mm、CT の座標（x＝本人の左、y＝後ろ、z＝上）"""
    raw = np.fromfile(path, dtype=np.uint8)
    n = int(raw[80:84].view("<u4")[0])
    rows = raw[84:84 + n * 50].reshape(n, 50)[:, :48].copy().view("<f4").reshape(n, 4, 3)
    tri = rows[:, 1:].astype(np.float64)
    normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    return tri, normal / np.maximum(1e-12, np.linalg.norm(normal, axis=1))[:, None]


def splat(points, normals, right, up, size=520, span=None, center=None, tint=None):
    """右・上の向きを渡して、手前の面を打つ。返すのは絵と、点→画素の関数"""
    right, up = np.array(right, float), np.array(up, float)
    out = np.cross(right, up)
    u, v, d = points @ right, points @ up, points @ out
    if center is None:
        center = ((u.min() + u.max()) / 2, (v.min() + v.max()) / 2)
    span = span or max(np.ptp(u), np.ptp(v)) * 1.06
    s = size / span
    px = lambda a, b: ((a - center[0]) * s + size / 2, size / 2 - (b - center[1]) * s)
    x, y = px(u, v)
    x, y = x.astype(int), y.astype(int)
    ok = (x >= 0) & (x < size - 1) & (y >= 0) & (y < size - 1)
    order = np.argsort(d[ok])
    x, y = x[ok][order], y[ok][order]
    shade = np.clip(np.abs(normals[ok][order] @ out) * 0.75 + 0.2, 0, 1)
    base = np.array([232, 220, 196.0]) if tint is None else tint[ok][order]
    image = np.full((size, size, 3), 34, np.uint8)
    for dx in (0, 1):
        for dy in (0, 1):
            image[y + dy, x + dx] = (shade[:, None] * base).astype(np.uint8)
    return Image.fromarray(image), (lambda p: px(np.dot(p, right), np.dot(p, up)))
