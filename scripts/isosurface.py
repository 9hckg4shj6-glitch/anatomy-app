"""3Dの濃さの場から面を取り出す（surface nets）。scripts/sarcomere/・scripts/fetal/ で使う。numpy だけ。"""
import json
from pathlib import Path
import numpy as np


def surface_nets(f, origin, step, iso=0.0):
    """f > iso が中。点（origin + step × 格子）と三角形（外向き）を返す"""
    f = np.asarray(f, np.float32) - iso
    inside = f > 0
    nx, ny, nz = f.shape
    corner = np.stack([inside[i:nx - 1 + i, j:ny - 1 + j, k:nz - 1 + k] for i in (0, 1) for j in (0, 1) for k in (0, 1)])
    total = corner.sum(0)
    active = (total > 0) & (total < 8)
    del corner
    cells = np.argwhere(active)
    ids = np.full(active.shape, -1, np.int64)
    ids[active] = np.arange(len(cells))
    acc = np.zeros((len(cells), 3), np.float64)
    n = np.zeros(len(cells))
    for axis in range(3):
        o1, o2 = [a for a in range(3) if a != axis]
        for a in (0, 1):
            for b in (0, 1):
                lo = np.zeros(3, int)
                lo[o1], lo[o2] = a, b
                hi = lo.copy()
                hi[axis] = 1
                p, q = cells + lo, cells + hi
                fp, fq = f[tuple(p.T)], f[tuple(q.T)]
                cut = (fp > 0) != (fq > 0)
                t = np.where(cut, fp / np.where(cut, fp - fq, 1), 0)
                v = lo + np.eye(3)[axis] * t[:, None]
                acc[cut] += v[cut]
                n[cut] += 1
    verts = np.asarray(origin) + (cells + acc / n[:, None]) * step
    faces = []
    for axis in range(3):
        o1, o2 = (axis + 1) % 3, (axis + 2) % 3
        sl0, sl1 = [slice(None)] * 3, [slice(None)] * 3
        sl0[axis], sl1[axis] = slice(0, -1), slice(1, None)
        cut = np.argwhere(inside[tuple(sl0)] != inside[tuple(sl1)])
        cut = cut[(cut[:, o1] > 0) & (cut[:, o2] > 0) & (cut[:, o1] < f.shape[o1] - 1) & (cut[:, o2] < f.shape[o2] - 1)]
        out = inside[tuple(cut.T)]
        e1, e2 = np.eye(3, dtype=int)[o1], np.eye(3, dtype=int)[o2]
        a, b, c, d = (ids[tuple((cut - s).T)] for s in (0 * e1, e1, e1 + e2, e2))
        quad = np.stack([a, b, c, d], 1)
        quad[~out] = quad[~out][:, ::-1]
        faces += [quad[:, [0, 1, 2]], quad[:, [0, 2, 3]]]
    return verts.astype(np.float32), np.concatenate(faces).astype(np.uint32)


def density(points, step, sigma, pad=4.0, weights=None):
    """点の集まりをぼかした濃さの場。(場, 原点)"""
    from scipy.ndimage import gaussian_filter
    lo = points.min(0) - pad * sigma
    size = np.ceil((points.max(0) + pad * sigma - lo) / step).astype(int) + 1
    grid, _ = np.histogramdd((points - lo) / step + 0.5, bins=size, range=[(0, s) for s in size], weights=weights)
    return gaussian_filter(grid.astype(np.float32), sigma / step), lo


class Writer:
    """面を raw.json・raw.bin に書きためる（Node の側で読む）"""

    def __init__(self, path):
        self.path, self.blob, self.head = Path(path), bytearray(), {"meshes": {}}

    def add(self, name, **arrays):
        entry = {}
        for key, a in arrays.items():
            a = np.ascontiguousarray(a)
            entry[key] = {"offset": len(self.blob), "dtype": a.dtype.name, "shape": list(a.shape)}
            self.blob += a.tobytes()
            self.blob += b"\0" * (-len(self.blob) % 4)
        self.head["meshes"][name] = entry

    def save(self, **extra):
        self.path.mkdir(parents=True, exist_ok=True)
        (self.path / "raw.json").write_text(json.dumps({**self.head, **extra}))
        (self.path / "raw.bin").write_bytes(self.blob)
