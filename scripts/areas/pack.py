#!/usr/bin/env python3
"""面のピン（data-raw/areas/fields/*.npz）を、アプリが読む形に詰める。

出力:
  content/areas.json                       部位ごとの置き場所・大きさ（アプリの JS に入る。約20KB）
  public/models/areas-<系統>.<ハッシュ>.bin  縁からの距離の格子を系統ごとに並べて gzip で縮めたもの（その系統の3Dと一緒に読む。src/areas.ts）
格子は z がいちばん速く回る並び。1点1バイトで、(値 − 128) ÷ 127 × l が縁からの距離（m。中が＋）。
使い方: python3 scripts/areas/pack.py
"""
import glob, gzip, hashlib, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rules import LINES, VIEWS

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FIELDS = os.path.join(ROOT, "data-raw/areas/fields")
MODELS = os.path.join(ROOT, "public/models")


def main():
    system = {}
    for file in glob.glob(os.path.join(ROOT, "content/terms/*.json")):
        d = json.load(open(file))
        for unit in d["units"]:
            for term in unit["terms"]:
                system[term["id"]] = os.path.basename(file)[:-5]
    ids = sorted(os.path.basename(f)[:-4] for f in glob.glob(os.path.join(FIELDS, "*.npz")))
    num = lambda x, n=5: float(round(float(x), n))
    # 寄る向き（ほかの骨に隠れる部位だけ。views.mjs が測って書く）
    seen = os.path.join(os.path.dirname(os.path.abspath(__file__)), "views.json")
    views = json.load(open(seen)) if os.path.exists(seen) else {}
    views.update(VIEWS)
    files, areas = {}, {}
    for name in sorted({system[i] for i in ids}):
        raw = b""
        for i in ids:
            if system[i] != name:
                continue
            g = np.load(os.path.join(FIELDS, i + ".npz"))
            # 0.13 h ほどの刻みに丸める（見た目は変わらず、よく縮む）。両端は「範囲の外」「縁から遠い中」
            q = g["data"].astype(int)
            q = np.where((q <= 3) | (q >= 253), q, np.round((q - 128) / 3).astype(int) * 3 + 128)
            q = np.where(q <= 3, 1, np.where(q >= 253, 255, q)).astype(np.uint8)
            one = {"s": name, "c": [num(v) for v in g["c"]], "r": num(g["r"]), "lo": [num(v, 6) for v in g["lo"]], "h": num(g["h"], 8),
                   "d": [int(v) for v in g["dims"]], "l": num(g["limit"], 6), "o": len(raw)}
            if np.linalg.norm(g["face"]) > 0:
                one["f"] = [num(v, 3) for v in g["face"]]
            if i in views:
                one["v"] = views[i]
            if bool(g["mirror"]):
                one["m"] = 1
            areas[i] = one
            raw += q.tobytes()
        packed = gzip.compress(raw, 9, mtime=0)
        url = f"areas-{name}.{hashlib.sha256(packed).hexdigest()[:10]}.bin"
        for old in glob.glob(os.path.join(MODELS, f"areas-{name}.*.bin")):
            if os.path.basename(old) != url:
                os.remove(old)
        with open(os.path.join(MODELS, url), "wb") as out:
            out.write(packed)
        files[name] = {"url": f"models/{url}", "bytes": len(packed), "size": len(raw)}
        print(f"{name}: {sum(1 for i in ids if system[i] == name)}件 {len(raw) / 1e6:.2f}MB → {len(packed) / 1e6:.2f}MB")
    # 線のピン（lines.py）: 折れ線の点をそのまま areas.json に入れる。0.1mm に丸める。b は2本目からの始まりの番号。n は右の線の点の数（続きは左の骨の上の線を右へ折り返したもの）
    lines = {}
    for file in sorted(glob.glob(os.path.join(ROOT, "data-raw/areas/lines/*.npz"))):
        i = os.path.basename(file)[:-4]
        g = np.load(file)
        one = {"c": [num(v) for v in g["c"]], "r": num(g["r"]), "w": num(g["w"]), "p": [int(round(v * 1e4)) for v in g["p"].ravel()]}
        if int(g["right"]) > 0:
            one["n"] = int(g["right"])
        if len(g["start"]) > 2:
            one["b"] = [int(v) for v in g["start"][1:-1]]
        if LINES.get(i, {}).get("kind") == "cleft" or LINES.get(i, {}).get("cord"):
            one["t"] = 1  # すき間（脳溝・縫合・肺の裂）は、面を塗る代わりに1本のひもで描く
        if i in views:
            one["v"] = views[i]
        if bool(g["mirror"]):
            one["m"] = 1
        lines[i] = one
    both = set(areas) & set(lines)
    if both:
        raise SystemExit(f"面と線の両方にある: {both}")
    with open(os.path.join(ROOT, "content/areas.json"), "w") as out:
        rows = ",\n".join(f'    {json.dumps(k)}: {json.dumps(v, separators=(",", ":"))}' for k, v in sorted(areas.items()))
        more = ",\n".join(f'    {json.dumps(k)}: {json.dumps(v, separators=(",", ":"))}' for k, v in sorted(lines.items()))
        out.write('{\n  "note": "面のピンと線のピン。scripts/areas/ の areas.py・lines.py・pack.py が書く（手で直さない）",\n'
                  f'  "files": {json.dumps(files, indent=2)},\n  "areas": {{\n{rows}\n  }},\n  "lines": {{\n{more}\n  }}\n}}\n')
    print(f"線 {len(lines)}件・{sum(len(v['p']) for v in lines.values()) // 3}点")
    print(f"面 {len(areas)}件 {sum(f['bytes'] for f in files.values()) / 1e6:.2f}MB")


if __name__ == "__main__":
    main()
