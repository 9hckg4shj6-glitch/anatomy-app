#!/usr/bin/env python3
"""筋の付着面（data-raw/areas/attach/*.npz。attach.py が作る）を、アプリが読む形に詰める。

出力:
  public/models/attach-<体の部分>.<ハッシュ>.bin  gzip。ほどくと [見出しの長さ u32][見出し JSON][格子]。見出しは { "筋の語ID@origin": { b: [骨の語ID], t: [格子の置き場所…] } }
  content/attach-areas.json                    体の部分ごとのファイルと、筋 → 体の部分・いっしょに示さなくてよい骨の部位のピン（JS に入る）
起始・停止を示すときだけ、その筋の体の部分のファイルを読む。使い方: python3 scripts/areas/pack_attach.py
"""
import glob, gzip, hashlib, json, os, sys
from collections import Counter
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from areas import META, PINS, RAW, ROOT, TERMS  # noqa: E402
from attach import sources  # noqa: E402

MODELS = os.path.join(ROOT, "public/models")
UPPER = "clavicle scapula humerus radius ulna scaphoid lunate triquetrum pisiform trapezium trapezoid capitate hamate metacarpals phalanges-hand carpal-bones".split()
LOWER = "hip-bone femur patella tibia fibula talus calcaneus navicular cuboid cuneiforms metatarsals phalanges-foot tarsal-bones".split()
HEAD = "occipital-bone parietal-bone frontal-bone temporal-bone sphenoid-bone maxilla mandible zygomatic-bone nasal-bone hyoid-bone".split()
LIMIT = 62  # アプリが1度に塗れる数（src/viewer.ts の SPOT_MAX）


def main():
    num = lambda x, n=5: float(round(float(x), n))
    src = sources()
    got = {os.path.basename(f)[:-4]: np.load(f) for f in sorted(glob.glob(os.path.join(RAW, "attach/*.npz")))}
    bones, place = {}, {}
    for key, items in src.items():
        names = [x["bone"] if kind == "patch" else x[0] if kind == "ball" else TERMS[x]["of"] for kind, x in items]
        bones[key] = sorted(set(names))
        muscle = key.split("@")[0]
        place.setdefault(muscle, Counter()).update("upper" if n in UPPER else "lower" if n in LOWER else "head" if n in HEAD else "trunk" for n in bones[key])
    files, of = {}, {}
    slots = Counter()
    for part in ("head", "trunk", "upper", "lower"):
        head, raw = {}, b""
        for key, g in got.items():
            muscle, kind = key.split("@")
            if max(sorted(place[muscle]), key=place[muscle].get) != part:
                continue
            tiles, seen = [], []
            for i in range(int(g["n"])):
                q = g[f"data_{i}"].astype(int)
                lo, h = g[f"lo_{i}"], float(g[f"h_{i}"])
                seen.append(np.argwhere(q > 128) * h + lo)
                # 縁から遠い所は大まかに、縁のそばは細かく丸める（見た目は変わらず、よく縮む）
                q = np.where((q <= 3) | (q >= 253), q, np.round((q - 128) / 3).astype(int) * 3 + 128)
                q = np.where(q <= 3, 1, np.where(q >= 253, 255, q)).astype(np.uint8)
                one = {"c": [num(v) for v in g[f"c_{i}"]], "r": num(g[f"r_{i}"]), "lo": [num(v, 6) for v in lo], "h": num(h, 8),
                       "d": [int(v) for v in g[f"dims_{i}"]], "l": num(g[f"limit_{i}"], 6), "o": len(raw), "w": num(np.clip(float(g[f"area_{i}"]) ** 0.5 * 0.03, 0.0006, 0.0015))}
                if np.linalg.norm(g[f"face_{i}"]) > 0:
                    one["f"] = [num(v, 3) for v in g[f"face_{i}"]]
                if bool(g[f"fold_{i}"]):
                    one["m"] = 1
                tiles.append(one)
                raw += q.tobytes()
            slots[muscle] += len(tiles)
            head[key] = {"b": bones[key], "t": tiles}
            # 付着面の中（すぐそば）にある骨の部位のピンは、重ねて示さない（同じ所を2つの形で塗らないように）
            pts = np.concatenate(seen)
            hide = []
            for pid in TERMS[muscle].get(kind + "At") or []:
                p = PINS.get(pid)
                if p and TERMS[pid].get("of") in bones[key]:
                    near = min(np.linalg.norm(pts - np.array(a) * s, axis=1).min() for a in p["at"] for s in ([1, 1, 1], [-1, 1, 1]))
                    if near < p["r"] + 0.012:
                        hide.append(pid)
            of[key] = [part, *hide]
        text = json.dumps(head, separators=(",", ":")).encode()
        packed = gzip.compress(len(text).to_bytes(4, "little") + text + raw, 9, mtime=0)
        url = f"attach-{part}.{hashlib.sha256(packed).hexdigest()[:10]}.bin"
        for old in glob.glob(os.path.join(MODELS, f"attach-{part}.*.bin")):
            if os.path.basename(old) != url:
                os.remove(old)
        with open(os.path.join(MODELS, url), "wb") as out:
            out.write(packed)
        files[part] = {"url": f"models/{url}", "bytes": len(packed)}
        print(f"{part}: {len(head)}件 {len(raw) / 1e6:.2f}MB → {len(packed) / 1e6:.2f}MB")
    rows = ",\n".join(f"    {json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(of.items()))
    with open(os.path.join(ROOT, "content/attach-areas.json"), "w") as out:
        out.write('{\n  "note": "筋の付着面。scripts/areas/ の attach.py・pack_attach.py が書く（手で直さない）",\n'
                  f'  "files": {json.dumps(files, indent=2)},\n  "of": {{\n{rows}\n  }}\n}}\n')
    print("格子の多い筋", slots.most_common(6), "※多すぎる" if slots.most_common(1)[0][1] > LIMIT else "")


if __name__ == "__main__":
    main()
