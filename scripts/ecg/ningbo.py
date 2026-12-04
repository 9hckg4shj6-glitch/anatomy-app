# Chapman 大学・紹興市人民医院・寧波第一医院の 12誘導の記録（PhysioNet「A large scale 12-lead electrocardiogram database
# for arrhythmia study」1.0.0、CC BY 4.0。10 秒・500 Hz・45,152 記録。医師2人の判定つき）の読み書き。docs/心電図の追加.md
# PTB-XL に良い記録が無かった2度房室ブロック（ウェンケバッハ型・モビッツⅡ型）をここから取る。
# 判定の一覧（data-raw/ecg/ningbo/dx.tsv）は、全部の .hea の #Dx の行を集めたもの（集め方は docs/心電図の追加.md）。
# 使い方（目で確かめる絵）: python3 -E scripts/ecg/ningbo.py <コード|JS番号>… → data-raw/ecg/review/ningbo-<…>.svg
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

from ptbxl import LEADS, RAW, clean, fetch  # noqa: E402

S3 = "https://physionet-open.s3.amazonaws.com/ecg-arrhythmia/1.0.0"
HERE = os.path.join(RAW, "ningbo")
# SNOMED CT のコード（ConditionNames_SNOMED-CT.csv）
CODES = {
    "2AVB1": "54016002", "2AVB2": "28189009", "2AVB": "195042002", "3AVB": "27885002", "1AVB": "270492004",
    "SR": "426783006", "SB": "426177001", "ST": "427084000", "SA": "427393009", "SVT": "426761007", "AVNRT": "233896004",
    "AVRT": "233897008", "AT": "713422000", "QTIE": "111975006",
}
NAMES = {v: k for k, v in CODES.items()}


def dx_table() -> dict[str, tuple[str, list[str]]]:
    """JS 番号 → (.hea のパス, 判定のコードの並び)"""
    out = {}
    for line in open(os.path.join(HERE, "dx.tsv"), encoding="utf-8"):
        path, _, dx = line.rstrip("\n").partition("\t")
        codes = dx.replace("#Dx:", "").strip().split(",") if dx else []
        out[os.path.basename(path)[:-4]] = (path, [c.strip() for c in codes if c.strip()])
    return out


def record(js: str, path: str) -> tuple[np.ndarray, int]:
    """10 秒の 12誘導（500 Hz、mV、LEADS の順）。.mat は MAT v4 の 24 バイトの見出しのあとに 16 ビットの値が誘導ごとに交互に並ぶ"""
    rel = path[:-4]
    base = os.path.join(HERE, "records", js)
    fetch(f"{S3}/{rel}.hea", base + ".hea")
    fetch(f"{S3}/{rel}.mat", base + ".mat")
    lines = [line for line in open(base + ".hea", encoding="utf-8").read().splitlines() if line and not line.startswith("#")]
    head = lines[0].split()
    n_sig, fs, n = int(head[1]), int(head[2]), int(head[3])
    gains, names = [], []
    for line in lines[1 : 1 + n_sig]:
        parts = line.split()
        gains.append(float(parts[2].split("/")[0]))
        names.append(parts[-1])
    raw = np.fromfile(base + ".mat", dtype="<i2", offset=24)[: n * n_sig].reshape(n, n_sig).astype(np.float64)
    data = raw / np.array(gains)
    index = [[name.upper() for name in names].index(lead.upper()) for lead in LEADS]
    return data[:, index], fs


def main():
    from candidates import PX, ecg_svg

    table = dx_table()
    os.makedirs(os.path.join(RAW, "review"), exist_ok=True)
    for arg in sys.argv[1:]:
        if arg.startswith("JS"):
            picks = [arg]
        else:
            code, _, start = arg.partition(":")
            start = int(start or 0)
            want = CODES.get(code, code)
            found = sorted(js for js, (_, codes) in table.items() if want in codes)
            # ほかの判定が少ないものから
            found.sort(key=lambda js: len(table[js][1]))
            print(code, len(found), found[:12])
            picks = found[start : start + 3]
        parts, h = [], 0
        for js in picks:
            path, codes = table[js]
            data, fs = record(js, path)
            data = clean(data, fs)
            title = f"{js} " + ",".join(NAMES.get(c, c) for c in codes)
            parts += ecg_svg(data, fs, h, title)
            h += 20 + 120 * PX + 10
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{250 * PX}" height="{max(h, 10)}"><rect width="100%" height="100%" fill="#fff"/>{"".join(parts)}</svg>'
        open(os.path.join(RAW, "review", f"ningbo-{arg.replace(':', '-')}.svg"), "w").write(svg)


if __name__ == "__main__":
    main()
