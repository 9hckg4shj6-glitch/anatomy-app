"""神経を切るの顔（src/nerve/face.ts）の形と絵を作る（docs/神経を切る.md「顔」）。

素材: USC-ICT の ICT-FaceKit（ICT Face Model Light。MIT License、Copyright (c) 2020 USC Institute for Creative Technologies）。
多くの人の顔を計測したものの平均の顔で、特定の人の顔ではない。scripts/nerve-face/fetch.sh で data-raw/face-ict/ に取ってから:

  python3 scripts/nerve-face/build.py      # 約10秒（numpy・Pillow）

出力:
  public/models/nerve-face.<ハッシュ>.bin   … 形（頂点・面・表情の形のずれ）。先頭 4 バイト＝見出し（JSON）の長さ、見出し、配列
  public/models/nerve-face.<ハッシュ>.webp  … 顔の色（肌・眉・口唇。UV の上に位置から描く。素材に絵は無いので自分で作る）
  src/nerve/face-file.ts                   … ファイルの名前

形は左右の別がある（_R は本人の右）。眼球は自分の中心のまわりに回す。
"""
import hashlib
import json
import math
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
RAW = os.path.join(ROOT, "data-raw/face-ict")
OUT = os.path.join(ROOT, "public/models")
# README の表の、面と頂点の番号の範囲。眼の水・まつげの影などの薄い板は使わない。
# 虹彩と瞳孔は白目の球の前に描く（src/nerve/face.ts。瞳孔の大きさを変えるため）ので、虹彩の形も使わない
PARTS = {
    "face": (0, 9230), "head": (9230, 11144), "mouth": (11144, 13226), "socketL": (13226, 13630), "socketR": (13630, 14034),
    "gums": (14034, 17006), "teeth": (17006, 21496), "eyeL": (21496, 22296),
    "eyeR": (23094, 23894), "lashL": (25304, 25844), "lashR": (25844, 26384),
}
LANDMARKS = [
    1225, 1888, 1052, 367, 1719, 1722, 2199, 1447, 966, 3661, 4390, 3927, 3924, 2608, 3272, 4088, 3443, 268, 493, 1914, 2044, 1401, 3615, 4240, 4114,
    2734, 2509, 978, 4527, 4942, 4857, 1140, 2075, 1147, 4269, 3360, 1507, 1542, 1537, 1528, 1518, 1511, 3742, 3751, 3756, 3721, 3725, 3732, 5708, 5695,
    2081, 0, 4275, 6200, 6213, 6346, 6461, 5518, 5957, 5841, 5702, 5711, 5533, 6216, 6207, 6470, 5517, 5966,
]
BASE_RANGE = 20.0  # cm
DELTA_RANGE = 5.0  # cm
SIZE = 1024


def verts(path):
    with open(path) as f:
        return np.array([line.split()[1:4] for line in f if line.startswith("v ")], np.float64)


def read_neutral():
    v, vt, faces = [], [], []
    with open(os.path.join(RAW, "generic_neutral_mesh.obj")) as f:
        for line in f:
            if line.startswith("v "):
                v.append([float(a) for a in line.split()[1:4]])
            elif line.startswith("vt "):
                vt.append([float(a) for a in line.split()[1:3]])
            elif line.startswith("f "):
                faces.append([tuple(int(b) - 1 for b in c.split("/")[:2]) for c in line.split()[1:]])
    return np.array(v), np.array(vt), faces


def smooth(points, closed=True, steps=10):
    """点を通るなめらかな曲線（Catmull-Rom）"""
    n = len(points)
    out = []
    for i in range(n if closed else n - 1):
        p = [points[(i + k) % n] if closed else points[min(max(i + k, 0), n - 1)] for k in (-1, 0, 1, 2)]
        for s in range(steps):
            t = s / steps
            out.append(0.5 * (2 * p[1] + (p[2] - p[0]) * t + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * t * t + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * t**3))
    if not closed:
        out.append(points[-1])
    return np.array(out)


def paint(v, vt, faces):
    """顔の色の絵。UV の上に、もとの位置と目印から肌・眉・口唇を描く"""
    rng = np.random.default_rng(3)
    a, b = PARTS["face"]
    uv_of = {}
    for face in faces[a:b]:
        for vi, ti in face:
            uv_of.setdefault(vi, vt[ti])
    px = lambda p: np.array([p[0] * SIZE, (1 - p[1]) * SIZE])  # noqa: E731
    lm = [px(uv_of[i]) for i in LANDMARKS]
    # 肌の色むら: 頬・鼻・耳・まぶたを少し赤く、額とあごはそのまま（縁では元の色に戻して、頭の後ろの色とつなぐ）
    img = Image.new("RGB", (SIZE, SIZE), (255, 255, 255))
    red = Image.new("L", (SIZE, SIZE), 0)
    d = ImageDraw.Draw(red)
    dot = lambda c, rx, ry, k: d.ellipse((c[0] - rx, c[1] - ry, c[0] + rx, c[1] + ry), fill=k)  # noqa: E731
    eye_r, eye_l = np.mean(lm[36:42], 0), np.mean(lm[42:48], 0)
    mouth_r, mouth_l = lm[48], lm[54]
    for eye, mouth in ((eye_r, mouth_r), (eye_l, mouth_l)):
        cheek = eye * 0.45 + mouth * 0.55
        out = np.sign(eye[0] - (eye_r[0] + eye_l[0]) / 2)
        dot(cheek + [out * 38, 0], 70, 52, 120)
        dot(eye, 62, 30, 70)
    dot(lm[33] * 0.4 + lm[30] * 0.6, 42, 34, 110)
    red = red.filter(ImageFilter.GaussianBlur(26))
    arr = np.asarray(img, np.float32) / 255
    r = np.asarray(red, np.float32)[..., None] / 255
    arr = arr * (1 - r * np.array([0.02, 0.26, 0.24]))
    # 細かいむら
    noise = rng.normal(0, 1, (SIZE // 4, SIZE // 4)).astype(np.float32)
    small = Image.fromarray(noise).resize((SIZE, SIZE), Image.BICUBIC)
    arr *= 1 + 0.018 * np.asarray(small)[..., None]
    img = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))

    def layer(color, draw, blur, strength):
        nonlocal img
        big = Image.new("L", (SIZE * 2, SIZE * 2), 0)
        draw(ImageDraw.Draw(big))
        mask = big.resize((SIZE, SIZE), Image.LANCZOS).filter(ImageFilter.GaussianBlur(blur))
        mask = mask.point(lambda k: int(k * strength))
        img = Image.composite(Image.new("RGB", img.size, color), img, mask)

    # 口唇（外の輪郭の中。内側は口の中へ続くので同じ色で塗る）
    lips = smooth(np.array(lm[48:60]))
    layer((204, 118, 112), lambda g: g.polygon([tuple(p * 2) for p in lips], fill=255), 2.2, 0.9)
    # 眼のふち
    for ring in (lm[36:42], lm[42:48]):
        curve = smooth(np.array(ring))
        layer((150, 92, 84), lambda g, c=curve: g.line([tuple(p * 2) for p in c] + [tuple(c[0] * 2)], fill=255, width=9), 1.6, 0.6)
    # 眉: 目印の線に沿って、短い毛をたくさん描く。眉頭は上向き、眉尻は外向き
    mid = (lm[21][0] + lm[22][0]) / 2
    for brow in (lm[17:22], lm[22:27][::-1]):  # どちらも眉尻 → 眉頭
        curve = smooth(np.array(brow), closed=False, steps=40)
        out = np.sign(curve[0][0] - mid)

        def body(g, c=curve):
            n = len(c)
            for i, p in enumerate(c):
                w = 7.5 * math.sin(math.pi * min(1, 0.12 + 0.95 * i / n)) ** 0.6 * (1 if i < n * 0.85 else 0.85)
                g.ellipse((p[0] * 2 - w * 2, p[1] * 2 - w * 1.5 + 6, p[0] * 2 + w * 2, p[1] * 2 + w * 1.5 + 6), fill=150)

        def hairs(g, c=curve, out=out):
            n = len(c)
            for _ in range(900):
                u = rng.random() * 0.98
                p = c[int(u * (n - 1))]
                w = 8.0 * math.sin(math.pi * min(1, 0.14 + 0.92 * u)) ** 0.6
                y = p[1] + 3 + rng.uniform(-1, 1) * w
                x = p[0] + rng.normal(0, 1.5)
                lean = (1 - u) * 1.15 + 0.25 + rng.normal(0, 0.12)  # 0＝真上、大きいほど外へ倒れる
                length = rng.uniform(9, 16)
                g.line([(x * 2, y * 2), ((x + out * math.sin(lean) * length) * 2, (y - math.cos(lean) * length * 0.8) * 2)], fill=int(rng.uniform(140, 255)), width=3)

        layer((92, 66, 54), body, 3.5, 0.75)
        layer((58, 40, 33), hairs, 0.5, 0.85)
    return img


def main():
    v, vt, faces = read_neutral()
    used = np.zeros(len(v), bool)
    render, index, parts = [], [], []
    for name, (a, b) in PARTS.items():
        seen = {}
        i0 = len(index)
        v0 = len(render)
        for face in faces[a:b]:
            ids = []
            for vi, ti in face:
                if (vi, ti) not in seen:
                    seen[(vi, ti)] = len(render)
                    render.append((vi, ti))
                    used[vi] = True
                ids.append(seen[(vi, ti)])
            for k in range(1, len(ids) - 1):
                index += [ids[0], ids[k], ids[k + 1]]
        parts.append({"name": name, "vertex": [v0, len(render) - v0], "index": [i0, len(index) - i0]})
    new = -np.ones(len(v), int)
    new[used] = np.arange(used.sum())
    assert len(render) < 65536
    blobs, header = [], {"parts": parts, "vertices": len(render), "points": int(used.sum()), "baseRange": BASE_RANGE, "deltaRange": DELTA_RANGE, "shapes": {}}

    def put(array):
        data = array.tobytes()
        data += b"\0" * (-len(data) % 4)
        offset = sum(len(x) for x in blobs)
        blobs.append(data)
        return [offset, int(array.size)]

    quant = lambda x, r: np.clip(np.round(x / r * 32767), -32767, 32767).astype("<i2")  # noqa: E731
    header["base"] = put(quant(v[used], BASE_RANGE).ravel())
    header["source"] = put(np.array([new[i] for i, _ in render], "<u2"))
    uv = np.array([vt[t] % 1 for _, t in render])
    header["uv"] = put(np.round(uv * 65535).astype("<u2").ravel())
    header["index"] = put(np.array(index, "<u2"))
    for file in sorted(os.listdir(RAW)):
        if not file.endswith(".obj") or "neutral" in file or file.startswith("Pupil"):
            continue
        delta = (verts(os.path.join(RAW, file)) - v)[used]
        on = np.where(np.linalg.norm(delta, axis=1) > 0.004)[0]
        header["shapes"][file[:-4]] = {"index": put(on.astype("<u2")), "delta": put(quant(delta[on], DELTA_RANGE).ravel())}
    # 眼球の中心（白目の球の中心）と、眼・口の目印（本人の右・左）
    header["eyes"] = {}
    for side, (a, b) in {"L": (21451, 22221), "R": (23021, 23791)}.items():
        s = v[a:b]
        header["eyes"][side] = [round(float(x), 4) for x in (s.min(0) + s.max(0)) / 2]
    header["marks"] = {name: [round(float(x), 4) for x in np.mean(v[[LANDMARKS[k] for k in ks]], 0)] for name, ks in
                       {"browR": range(17, 22), "browL": range(22, 27), "mouthR": [48], "mouthL": [54], "lipTop": [51], "lipBottom": [57], "nose": [30], "chin": [8]}.items()}
    head = json.dumps(header, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    data = struct.pack("<I", len(head)) + head + b"".join(blobs)
    image = paint(v, vt, faces)
    for old in os.listdir(OUT):
        if old.startswith("nerve-face."):
            os.remove(os.path.join(OUT, old))
    name = f"nerve-face.{hashlib.sha256(data).hexdigest()[:10]}.bin"
    with open(os.path.join(OUT, name), "wb") as f:
        f.write(data)
    tmp = os.path.join(OUT, "nerve-face.tmp.webp")
    image.save(tmp, quality=86, method=6)
    with open(tmp, "rb") as f:
        skin = f"nerve-face.{hashlib.sha256(f.read()).hexdigest()[:10]}.webp"
    os.rename(tmp, os.path.join(OUT, skin))
    os.makedirs(os.path.join(ROOT, "src/nerve"), exist_ok=True)
    with open(os.path.join(ROOT, "src/nerve/face-file.ts"), "w") as f:
        f.write("// scripts/nerve-face/build.py が書く（神経を切るの顔。中身のハッシュつきの名前）\n"
                f'export const FACE_BIN = "models/{name}";\nexport const FACE_SKIN = "models/{skin}";\n')
    print(name, round(len(data) / 1e6, 2), "MB", skin, os.path.getsize(os.path.join(OUT, skin)) // 1000, "KB", "頂点", len(render), "三角形", len(index) // 3)


if __name__ == "__main__":
    main()
