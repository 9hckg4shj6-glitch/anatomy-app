#!/usr/bin/env python3
"""面のピンを一覧の絵にする（確かめ用）。アプリのシェーダーと同じく、格子から縁までの距離を読んで骨・器官の面を塗る。
使い方: python3 scripts/areas/sheet.py <出力.png> [--cols 7] [--size 230] <ID>…  （ID を書かなければ全部を何枚かに分ける）
左上の細い輪が、前の丸の印の広さ。"""
import argparse, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import areas as A

FONT = "/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc"


def sample_grid(g, p):
    q = (p - g["lo"]) / g["h"]
    d = g["dims"]
    ok = ((q >= 0) & (q <= d - 1)).all(1)
    q = np.clip(q, 0, d - 1.0001)
    i = q.astype(int)
    t = q - i
    x = (g["data"].astype(float) - 128) / 127 * g["limit"]
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = np.abs(1 - a - t[:, 0]) * np.abs(1 - b - t[:, 1]) * np.abs(1 - c - t[:, 2])
                k = np.minimum(i + [a, b, c], d - 1)
                out = out + w * x[k[:, 0], k[:, 1], k[:, 2]]
    return np.where(ok, out, -g["limit"])


def tile(args):
    pid, size = args
    im = Image.new("RGB", (size, size + 18), (28, 30, 36))
    dr = ImageDraw.Draw(im)
    font = ImageFont.truetype(FONT, 11)
    dr.text((3, size + 2), f"{A.TERMS[pid]['ja']} {pid}"[:34], fill=(235, 235, 235), font=font)
    file = os.path.join(A.RAW, "fields", pid + ".npz")
    if not os.path.exists(file):
        dr.text((10, 10), "無し", fill=(255, 90, 90), font=font)
        return np.asarray(im)
    g = dict(np.load(file))
    pin = A.PINS[pid]
    host = A.elements_of(pid, 'all' if A.PINS[pid].get('one') else 'right')
    v, f = A.merge(host)
    c, r = g["c"], float(g["r"])
    view = np.array(pin.get("cam") or pin.get("n") or pin.get("v") or [0, 0, 1], float)
    if np.linalg.norm(g["face"]) > 0 and not pin.get("cam"):
        view = g["face"].astype(float)
    view /= np.linalg.norm(view)
    up = np.array([0, 1, 0.0]) if abs(view[1]) < 0.9 else np.array([0, 0, 1.0])
    right = np.cross(up, view); right /= np.linalg.norm(right)
    up = np.cross(view, right)
    half = r * 1.9 + 0.003
    mid = v[f].mean(1)
    near = (np.abs((mid - c) @ right) < half * 1.6) & (np.abs((mid - c) @ up) < half * 1.6)
    v, f = A.compact(v, f[near])
    px = 2 * half / size
    n = A.normals(v, f)
    tri = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    front = tri @ view > 0  # 手前を向いた三角形だけ
    f, tri = f[front], tri[front]
    # 見かけの面積に応じた数の点を打つ（1画素におよそ4点）
    want = (tri @ view) / 2 / px ** 2 * 4 + 1
    count = np.minimum(np.ceil(want), 4000).astype(int)
    if count.sum() > 900000:
        count = np.maximum((count * (900000 / count.sum())).astype(int), 1)
    who = np.repeat(np.arange(len(f)), count)
    rng = np.random.default_rng(1)
    s, t = rng.random(len(who)), rng.random(len(who))
    over = s + t > 1
    s[over], t[over] = 1 - s[over], 1 - t[over]
    w = np.stack([1 - s - t, s, t], 1)[:, :, None]
    P = (v[f[who]] * w).sum(1)
    M = (n[f[who]] * w).sum(1)
    M /= np.maximum(np.linalg.norm(M, axis=1, keepdims=True), 1e-9)
    x = (((P - c) @ right + half) / px).astype(int)
    y = ((half - (P - c) @ up) / px).astype(int)
    ok = (x >= 0) & (x < size) & (y >= 0) & (y < size)
    P, M, x, y = P[ok], M[ok], x[ok], y[ok]
    z = (P - c) @ view
    o = np.argsort(z)
    at = np.full(size * size, -1)
    at[(y * size + x)[o]] = o
    hit = at >= 0
    P, M = P[at[hit]], M[at[hit]]
    light = 0.25 + 0.75 * np.clip(M @ (view * 0.8 + up * 0.45 - right * 0.35), 0, 1)
    d = sample_grid(g, P)
    face = g["face"]
    inside = d > 0
    if np.linalg.norm(face) > 0:
        inside &= M @ face > -0.3
    base = np.array([225, 215, 195.0])
    col = np.where(inside[:, None], np.array([240, 125, 30.0]), base) * light[:, None]
    line = inside & (d < px * 1.6)
    col[line] *= 0.55
    q = np.array([[p[0], p[1], p[2]] for p in pin["at"]])
    ring = np.abs(np.min(np.linalg.norm(P[:, None] - q[None], axis=2), axis=1) - pin["r"]) < px * 0.7
    col[ring] = col[ring] * 0.4 + np.array([40, 120, 255]) * 0.6
    a = np.asarray(im).copy()
    flat = a[:size].reshape(-1, 3)
    flat[hit] = np.clip(col, 0, 255)
    a[:size] = flat.reshape(size, size, 3)
    return a


def main():
    p = argparse.ArgumentParser()
    p.add_argument("out")
    p.add_argument("ids", nargs="*")
    p.add_argument("--cols", type=int, default=8)
    p.add_argument("--rows", type=int, default=6)
    p.add_argument("--size", type=int, default=190)
    p.add_argument("--jobs", type=int, default=4)
    o = p.parse_args()
    ids = o.ids or sorted((f[:-4] for f in os.listdir(os.path.join(A.RAW, "fields"))), key=lambda i: (A.TERMS[i].get("of", ""), i))
    with ProcessPoolExecutor(o.jobs) as ex:
        tiles = list(ex.map(tile, [(i, o.size) for i in ids], chunksize=4))
    per = o.cols * o.rows
    for k in range(0, len(tiles), per):
        t = tiles[k:k + per]
        t += [np.full_like(t[0], 20)] * (-len(t) % o.cols)
        img = np.concatenate([np.concatenate(t[i:i + o.cols], 1) for i in range(0, len(t), o.cols)], 0)
        name = o.out if len(tiles) <= per else o.out.replace(".png", f"-{k // per + 1}.png")
        Image.fromarray(img).save(name)
        print(name)


if __name__ == "__main__":
    main()
