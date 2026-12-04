# 心電図の見本の候補を PTB-XL から選び、目で確かめる絵（SVG）を data-raw/ecg/review/ に書く。
# 使い方: python3 -I scripts/ecg/candidates.py [パターン…] → data-raw/ecg/review/<パターン>.svg（node scripts/ecg/png.mjs で PNG に）
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

from ptbxl import LEADS, RAW, clean, database, features, record  # noqa: E402

NOISE = ["baseline_drift", "static_noise", "burst_noise", "electrodes_problems"]
DIAG_OTHER = {"NORM", "SR", "SARRH", "LVOLT", "NDT", "NST_", "LOWT", "NT_", "ABQRS"}


def f(row, key, default=np.nan):
    try:
        return float(row.get(key, "") or default)
    except ValueError:
        return default


def quiet(row):
    return not any(row[k].strip() for k in NOISE) and row["pacemaker"].strip() == ""


def only(row, wanted: set[str], allowed: set[str] = frozenset()) -> bool:
    """codes が wanted を含み、ほかは allowed だけ"""
    codes = set(row["codes"])
    return wanted <= codes and codes <= wanted | allowed


PATTERNS = {
    # id: (条件, 並べ方のキー（小さいほど先）)
    "normal": (lambda r, x: only(r, {"NORM", "SR"}) and r["codes"]["NORM"] == 100 and 25 <= f(r, "age", 0) <= 50 and 60 <= f(x, "HR_Ventr_Global") <= 80, lambda r, x: abs(f(x, "R_AxisFrontal_Global") - 50)),
    "sinus-tachy": (lambda r, x: only(r, {"STACH"}, {"NORM", "SARRH"}) and f(x, "HR_Ventr_Global") >= 110, lambda r, x: -f(x, "HR_Ventr_Global")),
    "sinus-brady": (lambda r, x: only(r, {"SBRAD"}, {"NORM"}) and f(x, "HR_Ventr_Global") <= 50, lambda r, x: f(x, "HR_Ventr_Global")),
    "afib": (lambda r, x: only(r, {"AFIB"}, {"NORM", "NDT"}) and r["codes"]["AFIB"] == 100, lambda r, x: -f(x, "HR_Ventr_Global")),
    "aflutter": (lambda r, x: only(r, {"AFLT"}, {"NORM", "NDT", "NST_"}), lambda r, x: 0),
    "avb1": (lambda r, x: only(r, {"1AVB", "SR"}, {"NORM"}) and f(x, "PR_Int_Global") >= 260, lambda r, x: -f(x, "PR_Int_Global")),
    "avb2": (lambda r, x: "2AVB" in r["codes"], lambda r, x: len(r["codes"])),
    "avb3": (lambda r, x: "3AVB" in r["codes"], lambda r, x: len(r["codes"])),
    "rbbb": (lambda r, x: only(r, {"CRBBB", "SR"}) and r["codes"]["CRBBB"] == 100, lambda r, x: -f(x, "QRS_Dur_Global")),
    "lbbb": (lambda r, x: only(r, {"CLBBB", "SR"}) and r["codes"]["CLBBB"] == 100, lambda r, x: -f(x, "QRS_Dur_Global")),
    "lafb": (lambda r, x: only(r, {"LAFB", "SR"}) and r["codes"]["LAFB"] == 100, lambda r, x: f(x, "R_AxisFrontal_Global")),
    "wpw": (lambda r, x: "WPW" in r["codes"] and r["codes"]["WPW"] == 100, lambda r, x: f(x, "PR_Int_Global")),
    "pvc": (lambda r, x: only(r, {"PVC", "SR"}, {"NORM"}) and r["codes"]["PVC"] == 100, lambda r, x: 0),
    "pac": (lambda r, x: only(r, {"PAC", "SR"}, {"NORM"}), lambda r, x: 0),
    "lvh": (lambda r, x: only(r, {"LVH", "SR"}, {"VCLVH", "NDT", "ISC_", "LAO/LAE"}) and r["codes"]["LVH"] == 100, lambda r, x: -(f(x, "S_Amp_V1", 0) * -1 + f(x, "R_Amp_V5", 0))),
    "rvh": (lambda r, x: "RVH" in r["codes"] and r["codes"]["RVH"] == 100, lambda r, x: len(r["codes"])),
    "stemi-inferior": (lambda r, x: "IMI" in r["codes"] and r["infarction_stadium1"].strip() in ("Stadium I", "Stadium I-II") and f(x, "ST_Amp_III", 0) >= 0.15, lambda r, x: -(f(x, "ST_Amp_II", 0) + f(x, "ST_Amp_III", 0) + f(x, "ST_Amp_aVF", 0))),
    "stemi-anterior": (lambda r, x: bool({"ASMI", "AMI"} & set(r["codes"])) and r["infarction_stadium1"].strip() in ("Stadium I", "Stadium I-II") and f(x, "ST_Amp_V2", 0) >= 0.2, lambda r, x: -(f(x, "ST_Amp_V2", 0) + f(x, "ST_Amp_V3", 0) + f(x, "ST_Amp_V4", 0))),
    "old-inferior": (lambda r, x: only(r, {"IMI", "SR"}, {"NDT"}) and r["infarction_stadium1"].strip() in ("Stadium III", "Stadium II-III") and f(x, "Q_Amp_III", 0) <= -0.3, lambda r, x: f(x, "Q_Amp_aVF", 0)),
    "old-anterior": (lambda r, x: only(r, {"ASMI", "SR"}, {"NDT"}) and r["infarction_stadium1"].strip() in ("Stadium III", "Stadium II-III"), lambda r, x: f(x, "R_Amp_V2", 0) + f(x, "R_Amp_V3", 0)),
    "long-qt": (lambda r, x: "LNGQT" in r["codes"] and not {"CLBBB", "CRBBB", "AFIB"} & set(r["codes"]), lambda r, x: -f(x, "QT_IntCorr_Global")),
    "psvt": (lambda r, x: bool({"PSVT", "SVTAC"} & set(r["codes"])) and not {"AFIB", "AFLT", "CLBBB", "CRBBB", "WPW"} & set(r["codes"]) and f(x, "HR_Ventr_Global") >= 140 and f(x, "QRS_Dur_Global") <= 110, lambda r, x: -f(x, "HR_Ventr_Global")),
    "lateral-mi": (lambda r, x: bool({"LMI", "ALMI"} & set(r["codes"])) and r["infarction_stadium1"].strip() in ("Stadium I", "Stadium I-II"), lambda r, x: -(f(x, "ST_Amp_I", 0) + f(x, "ST_Amp_aVL", 0) + f(x, "ST_Amp_V5", 0) + f(x, "ST_Amp_V6", 0))),
}

GRID = [["I", "aVR", "V1", "V4"], ["II", "aVL", "V2", "V5"], ["III", "aVF", "V3", "V6"]]
PX = 3.0  # 1 mm の px


def ecg_svg(data: np.ndarray, fs: int, y0: float, title: str) -> list[str]:
    """12誘導（3行×4列、2.5 秒ずつ）と II のリズム（10 秒）。25 mm/秒・10 mm/mV"""
    out = [f'<text x="4" y="{y0 + 14}" font-size="13" font-family="sans-serif">{title}</text>']
    top = y0 + 20
    width = 250 * PX
    rows = 4
    row_h = 30 * PX
    out.append(f'<g transform="translate(0,{top})">')
    for mm in range(0, 251):
        x = mm * PX
        color = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
        out.append(f'<line x1="{x}" y1="0" x2="{x}" y2="{rows * row_h}" stroke="{color}" stroke-width="{0.8 if mm % 5 == 0 else 0.4}"/>')
    for mm in range(0, rows * 30 + 1):
        y = mm * PX
        color = "#f3b6b6" if mm % 5 == 0 else "#fbe3e3"
        out.append(f'<line x1="0" y1="{y}" x2="{width}" y2="{y}" stroke="{color}" stroke-width="{0.8 if mm % 5 == 0 else 0.4}"/>')
    def trace(values, x0, mid):
        pts = " ".join(f"{x0 + (i / fs) * 25 * PX:.1f},{mid - v * 10 * PX:.1f}" for i, v in enumerate(values))
        return f'<polyline points="{pts}" fill="none" stroke="#111" stroke-width="1"/>'
    seg = int(2.5 * fs)
    for r, names in enumerate(GRID):
        mid = r * row_h + row_h / 2
        for c, name in enumerate(names):
            k = LEADS.index(name)
            out.append(trace(data[c * seg : (c + 1) * seg, k], c * 62.5 * PX, mid))
            out.append(f'<text x="{c * 62.5 * PX + 3}" y="{mid - 30}" font-size="12" font-family="sans-serif" fill="#036">{name}</text>')
    mid = 3 * row_h + row_h / 2
    out.append(trace(data[:, LEADS.index("II")], 0, mid))
    out.append(f'<text x="3" y="{mid - 30}" font-size="12" font-family="sans-serif" fill="#036">II</text>')
    out.append("</g>")
    return out


def main():
    # "名前" か "名前:何番目から"（3つずつ見る）
    want = sys.argv[1:] or list(PATTERNS)
    rows = database()
    feats = features()
    os.makedirs(os.path.join(RAW, "review"), exist_ok=True)
    for arg in want:
        name, _, start = arg.partition(":")
        start = int(start or 0)
        cond, key = PATTERNS[name]
        found = []
        for row in rows:
            x = feats.get(row["id"])
            if x is None or row["validated_by_human"] != "True" or not quiet(row):
                continue
            try:
                if cond(row, x):
                    found.append((key(row, x), row, x))
            except (KeyError, ValueError):
                continue
        found.sort(key=lambda item: item[0])
        print(name, len(found), [r["id"] for _, r, _ in found[:6]])
        picks = found[start : start + 3]
        parts = []
        h = 0
        for _, row, x in picks:
            data, fs = record(row)
            data = clean(data, fs)
            meas = f"HR {x.get('HR_Ventr_Global')} PR {x.get('PR_Int_Global')} QRS {x.get('QRS_Dur_Global')} QTc {x.get('QT_IntCorr_Global')} axis {x.get('R_AxisFrontal_Global')}"
            title = f"#{row['id']} {row['codes']} {row['infarction_stadium1']} | {meas} | {row['report'][:70]}"
            title = title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            parts += ecg_svg(data, fs, h, title)
            h += 20 + 120 * PX + 10
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{250 * PX}" height="{max(h, 10)}" viewBox="0 0 {250 * PX} {max(h, 10)}"><rect width="100%" height="100%" fill="#fff"/>{"".join(parts)}</svg>'
        open(os.path.join(RAW, "review", f"{name}{'-' + str(start) if start else ''}.svg"), "w").write(svg)


if __name__ == "__main__":
    main()
