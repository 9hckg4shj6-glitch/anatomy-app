# 目で確かめる用: モニターだけの見本（心室頻拍・心室細動・心静止。MIT-BIH Malignant Ventricular Ectopy Database・
# CU Ventricular Tachyarrhythmia Database、どちらも ODC-By 1.0）の候補の 10 秒を描く。docs/心電図の追加.md
# 使い方: python3 -E scripts/ecg/monitor_review.py <名前> <db/記録:始まりの秒[:誘導の番号]>… → data-raw/ecg/review/<名前>.svg
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

from ptbxl import RAW  # noqa: E402
from monitor_records import clean_monitor  # noqa: E402
from wfdb_lite import read_signals  # noqa: E402

PX = float(os.environ.get("PX", "3"))
SECONDS = float(os.environ.get("SECONDS", "10"))
name, *items = sys.argv[1:]
parts, y = [], 0
for item in items:
    rec, start, *rest = item.split(":")
    ch = int(rest[0]) if rest else 0
    data, fs, names = read_signals(os.path.join(RAW, rec))
    a = int(float(start) * fs)
    seg = clean_monitor(data[a : a + int(SECONDS * fs), ch], fs) * float(rest[1]) if len(rest) > 1 else clean_monitor(data[a : a + int(SECONDS * fs), ch], fs)
    parts.append(f'<text x="4" y="{y + 14}" font-size="13" font-family="sans-serif">{rec} {start}s ch{ch} ({names[ch]})</text>')
    y += 20
    h = 40 * PX
    width = SECONDS * 25
    for mm in range(0, int(width) + 1):
        c = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
        parts.append(f'<line x1="{mm * PX}" y1="{y}" x2="{mm * PX}" y2="{y + h}" stroke="{c}" stroke-width="0.6"/>')
    for mm in range(0, 41):
        c = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
        parts.append(f'<line x1="0" y1="{y + mm * PX}" x2="{width * PX}" y2="{y + mm * PX}" stroke="{c}" stroke-width="0.6"/>')
    mid = y + h / 2
    pts = " ".join(f"{(i / fs) * 25 * PX:.1f},{mid - float(np.clip(v, -2, 2)) * 10 * PX:.1f}" for i, v in enumerate(seg))
    parts.append(f'<polyline points="{pts}" fill="none" stroke="#111" stroke-width="1.1"/>')
    y += h + 10
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{SECONDS * 25 * PX}" height="{y}"><rect width="100%" height="100%" fill="#fff"/>{"".join(parts)}</svg>'
os.makedirs(os.path.join(RAW, "review"), exist_ok=True)
open(os.path.join(RAW, "review", f"{name}.svg"), "w").write(svg)
