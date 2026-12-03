"""
動きの図鑑の映り込みの写真スタジオ（public/env/studio_small_09.hdr、src/cinematic.ts）を作る。

Poly Haven の Studio Small 09（Sergej Majboroda、CC0）の 1k の HDR を落とし、RGBE を箱フィルタで 256×128 に縮めて書く:

  curl -o data-raw/studio_small_09_1k.hdr https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_09_1k.hdr
  python3 scripts/motions/env_hdr.py data-raw/studio_small_09_1k.hdr public/env/studio_small_09.hdr 256
"""
import sys, numpy as np
src, dst, W = sys.argv[1], sys.argv[2], int(sys.argv[3])
data = open(src, 'rb').read()
i = 0; header = []
while True:
    j = data.index(b'\n', i); line = data[i:j]; i = j + 1
    if line == b'': break
    header.append(line)
j = data.index(b'\n', i); res = data[i:j].split(); i = j + 1
h, w = int(res[1]), int(res[3])
img = np.zeros((h, w, 4), np.uint8)
for y in range(h):
    if data[i] == 2 and data[i+1] == 2:
        i += 4
        for c in range(4):
            x = 0
            while x < w:
                n = data[i]; i += 1
                if n > 128:
                    n -= 128; img[y, x:x+n, c] = data[i]; i += 1
                else:
                    img[y, x:x+n, c] = np.frombuffer(data[i:i+n], np.uint8); i += n
                x += n
    else:
        img[y] = np.frombuffer(data[i:i+4*w], np.uint8).reshape(w, 4); i += 4*w
e = img[..., 3].astype(np.float64)
f = np.where(e > 0, np.ldexp(1.0, (e - 136).astype(int)), 0.0)
rgb = img[..., :3].astype(np.float64) * f[..., None]
k = w // W
H = h // k
small = rgb[:H*k, :W*k].reshape(H, k, W, k, 3).mean(axis=(1, 3))
m = small.max(axis=2)
mant, ex = np.frexp(m)
scale = np.where(m > 1e-32, mant * 256.0 / np.maximum(m, 1e-32), 0)
out = np.zeros((H, W, 4), np.uint8)
out[..., :3] = np.clip(small * scale[..., None], 0, 255).astype(np.uint8)
out[..., 3] = np.where(m > 1e-32, ex + 128, 0).astype(np.uint8)
with open(dst, 'wb') as fo:
    fo.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n')
    fo.write(f'-Y {H} +X {W}\n'.encode())
    fo.write(out.tobytes())
print(w, h, '->', W, H)
