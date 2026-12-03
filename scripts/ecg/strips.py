# 目で確かめる用: 選んだ記録の誘導を大きく描く。python3 -E scripts/ecg/strips.py <名前> <ecg_id[:誘導,誘導]>…
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ptbxl import LEADS, RAW, clean, database, record  # noqa: E402

PX = float(os.environ.get("PX", "4"))
name, *items = sys.argv[1:]
rows = {r["id"]: r for r in database()}
parts, y = [], 0
for item in items:
    ecg_id, _, leads = item.partition(":")
    leads = leads.split(",") if leads else ["II", "V1"]
    row = rows[int(ecg_id)]
    data, fs = record(row)
    data = clean(data, fs)
    parts.append(f'<text x="4" y="{y + 14}" font-size="13" font-family="sans-serif">#{ecg_id} {row["codes"]} | {row["report"][:90].replace("&", "&amp;").replace("<", "&lt;")}</text>')
    y += 20
    for lead in leads:
        h = 30 * PX
        for mm in range(0, 251):
            c = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
            parts.append(f'<line x1="{mm * PX}" y1="{y}" x2="{mm * PX}" y2="{y + h}" stroke="{c}" stroke-width="0.6"/>')
        for mm in range(0, 31):
            c = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
            parts.append(f'<line x1="0" y1="{y + mm * PX}" x2="{250 * PX}" y2="{y + mm * PX}" stroke="{c}" stroke-width="0.6"/>')
        k = LEADS.index(lead)
        mid = y + h / 2
        pts = " ".join(f"{(i / fs) * 25 * PX:.1f},{mid - v * 10 * PX:.1f}" for i, v in enumerate(data[:, k]))
        parts.append(f'<polyline points="{pts}" fill="none" stroke="#111" stroke-width="1.2"/>')
        parts.append(f'<text x="4" y="{y + 16}" font-size="14" font-family="sans-serif" fill="#036">{lead}</text>')
        y += h + 4
    y += 10
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{250 * PX}" height="{y}"><rect width="100%" height="100%" fill="#fff"/>{"".join(parts)}</svg>'
open(os.path.join(RAW, "review", f"{name}.svg"), "w").write(svg)
