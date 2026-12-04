# 心電図の見本（docs/心電図.md）のデータを作る。PTB-XL（CC BY 4.0）の 10 秒の 12誘導と、PTB-XL+（CC BY 4.0）の
# 12SL（GE Healthcare の解析）の代表の1拍・計測値から、アプリが読む JSON を public/ecg/records/<ID>.json に書く。
# 心臓の電気の向き（ベクトル心電図）は、代表の1拍の 12誘導から Kors の行列（Kors ら 1990）で求める。
# 使い方: python3 -E scripts/ecg/build.py [ID…]（はじめは PhysioNet から記録を取るので数分かかる）
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
from scipy import signal  # noqa: E402

from ptbxl import LEADS, ROOT, clean, database, features, median_beat, record  # noqa: E402

# アプリの見本の ID → PTB-XL の ecg_id（scripts/ecg/candidates.py で候補を出し、絵で1つずつ確かめて選んだ。docs/心電図.md）
EXAMPLES = {
    "normal": 1045,
    "sinus-tachycardia": 19505,
    "sinus-bradycardia": 14771,
    "atrial-fibrillation": 4117,
    "atrial-flutter": 16401,
    "psvt": 14286,
    "pvc": 628,
    "first-degree-av-block": 9619,
    "complete-av-block": 8620,
    "rbbb": 16128,
    "lbbb": 19403,
    "lafb": 447,
    "wpw": 11889,
    "lvh": 7821,
    "inferior-stemi": 12899,
    "anterior-stemi": 19067,
    "old-anterior-mi": 3243,
    "old-inferior-mi": 11125,
}
# P 波が QRS と関係なく出る（房室解離）ので、P 波を QRS とは別に探す見本（P 波を見やすい誘導）
FREE_P = {"complete-av-block": "II"}

# Kors の行列（12誘導の I・II・V1〜V6 → Frank の X・Y・Z）。BRAVEHEART（GitHub BIVectors/BRAVEHEART）の korsmatrix.m と同じ値
KORS = {
    "X": {"I": 0.38, "II": -0.07, "V1": -0.13, "V2": 0.05, "V3": -0.01, "V4": 0.14, "V5": 0.06, "V6": 0.54},
    "Y": {"I": -0.07, "II": 0.93, "V1": 0.06, "V2": -0.02, "V3": -0.05, "V4": 0.06, "V5": -0.17, "V6": 0.13},
    "Z": {"I": 0.11, "II": -0.23, "V1": -0.43, "V2": -0.06, "V3": -0.14, "V4": -0.20, "V5": -0.11, "V6": 0.31},
}
FS = 250  # アプリに渡す周波数
UNIT = 0.01  # 整数 1 = 0.01 mV（10 µV）


def kors(data: np.ndarray) -> np.ndarray:
    """(サンプル × 12) → (サンプル × 3) のアプリの向き（x 本人の左・y 上・z 前、mV）。
    Frank の X は左・Y は足の方・Z は後ろが正なので、y と z の符号を変える（正常の T 波が前を向くことで確かめる）"""
    out = np.zeros((data.shape[0], 3))
    for axis, row in enumerate(("X", "Y", "Z")):
        for lead, w in KORS[row].items():
            out[:, axis] += w * data[:, LEADS.index(lead)]
    out[:, 1] *= -1
    out[:, 2] *= -1
    return out


def num(x: dict, key: str):
    try:
        v = float(x.get(key, "") or "nan")
    except ValueError:
        return None
    return None if np.isnan(v) else v


def r_peaks(data: np.ndarray, fs: int) -> np.ndarray:
    """R 波（QRS の山）の位置: 12誘導の 5〜25 Hz の傾きの大きさを足して 80 ms でならした山。間は 0.24 秒以上"""
    b, a = signal.butter(2, [5 / (fs / 2), 25 / (fs / 2)], "band")
    energy = np.abs(np.diff(signal.filtfilt(b, a, data, axis=0), axis=0)).sum(axis=1)
    energy = np.convolve(energy, np.ones(int(0.08 * fs)) / int(0.08 * fs), mode="same")
    peaks, _ = signal.find_peaks(energy, height=0.3 * np.percentile(energy, 99), distance=int(0.24 * fs))
    return peaks


def main():
    want = sys.argv[1:] or list(EXAMPLES)
    rows = {r["id"]: r for r in database()}
    feats = features()
    out_dir = os.path.join(ROOT, "public", "ecg", "records")
    os.makedirs(out_dir, exist_ok=True)
    # 一覧の小さい絵（II の 0.5〜4.5 秒・125 Hz）。一部だけ作り直すときは、前の分と合わせる
    thumbs_path = os.path.join(ROOT, "public", "ecg", "thumbs.json")
    thumbs = json.load(open(thumbs_path)) if os.path.exists(thumbs_path) else {}
    for key in want:
        ecg_id = EXAMPLES[key]
        row, x = rows[ecg_id], feats[ecg_id]
        on = {k: num(x, f"{name}_Global") for k, name in (("pOn", "P_On"), ("pOff", "P_Off"), ("qrsOn", "QRS_On"), ("qrsOff", "QRS_Off"), ("tOn", "T_On"), ("tOff", "T_Off"))}
        if num(x, "P_Found_Global") == 0:
            on["pOn"] = on["pOff"] = None

        # 代表の1拍（500 Hz）→ 250 Hz
        med500, fs500 = median_beat(ecg_id, on["qrsOn"])
        med = signal.resample_poly(med500, 1, 2, axis=0)
        vcg = kors(med)
        # R の時刻 = QRS の間でベクトルがいちばん大きい所
        q0, q1 = int(on["qrsOn"] / 1000 * FS), int(on["qrsOff"] / 1000 * FS)
        r_med = q0 + int(np.argmax(np.linalg.norm(vcg[q0:q1], axis=1)))

        # 10 秒の記録（500 Hz → 見せる波形にして 250 Hz）
        raw, fs = record(row)
        data = clean(raw, fs)[:: fs // FS]
        rec_vcg = kors(data)
        peaks = r_peaks(data, FS)
        # 代表の1拍と同じ決め方で R を合わせ、形が代表の1拍と違う拍（心室期外収縮など）を分ける
        w0, w1 = int(0.12 * FS), int(0.30 * FS)
        template = med[r_med - w0 : r_med + w1].ravel()
        beats = []
        for p in peaks:
            a, b = max(0, p - int(0.06 * FS)), min(len(data), p + int(0.06 * FS))
            r = a + int(np.argmax(np.linalg.norm(rec_vcg[a:b], axis=1)))
            if r - w0 < 0 or r + w1 > len(data):
                # 端で切れている拍は形を比べられないので、高さの近さだけで
                beats.append([round(r / FS, 3), 0, None])
                continue
            seg = data[r - w0 : r + w1].ravel()
            corr = float(np.corrcoef(seg, template)[0, 1])
            beats.append([round(r / FS, 3), 0 if corr >= 0.75 else 1, round(corr, 2)])
        # 端の拍は、となりの拍と同じ種類に
        for i, beat in enumerate(beats):
            if beat[2] is None:
                beat[1] = beats[i - 1][1] if i else (beats[1][1] if len(beats) > 1 else 0)

        fid = {k: (round((v / 1000) - r_med / FS, 3) if v is not None else None) for k, v in on.items()}

        # P 波（房室解離のときだけ）: QRS と T 波のある所を除いた P 波の山を探し、心房の拍数の間隔の格子に合わせる
        p_list = None
        if key in FREE_P:
            lead = data[:, LEADS.index(FREE_P[key])]
            b, a = signal.butter(2, 15 / (FS / 2), "low")
            smooth = signal.filtfilt(b, a, lead)
            mask = np.ones(len(smooth), bool)
            for t, _, _ in beats:
                i = int(t * FS)
                mask[max(0, i - int(0.12 * FS)) : i + int(0.50 * FS)] = False
            found, _ = signal.find_peaks(np.where(mask, smooth, -9), prominence=0.04, distance=int(0.3 * FS))
            pp = 60 / num(x, "HR_Atrial_Global")
            best = None
            for phase in found / FS:
                grid = phase + pp * np.arange(-40, 40)
                grid = grid[(grid > 0.05) & (grid < len(data) / FS - 0.05)]
                hits = sum(np.min(np.abs(grid - f / FS)) < 0.06 for f in found)
                if best is None or hits > best[0]:
                    best = (hits, grid)
            # 間隔を、当たった P 波に最小二乗で合わせ直す
            grid = best[1]
            matched = [(g, f / FS) for g in grid for f in found if abs(g - f / FS) < 0.06]
            if len(matched) >= 3:
                k = np.round((np.array([m[1] for m in matched]) - grid[0]) / pp)
                slope, intercept = np.polyfit(k, [m[1] for m in matched], 1)
                grid = intercept + slope * np.arange(0, len(grid) + 2)
                grid = grid[(grid > 0.05) & (grid < len(data) / FS - 0.05)]
            p_list = [[round(float(g), 3), int(mask[min(len(mask) - 1, int(g * FS))])] for g in grid]

        measures = {
            "hr": num(x, "HR_Ventr_Global"), "atrial": num(x, "HR_Atrial_Global"), "pr": num(x, "PR_Int_Global"),
            "qrs": num(x, "QRS_Dur_Global"), "qt": num(x, "QT_Int_Global"), "qtc": num(x, "QT_IntBazett_Global"),
            "axis": num(x, "R_AxisFrontal_Global"), "pAxis": num(x, "P_AxisFront_Global"), "tAxis": num(x, "T_AxisFront_Global"),
        }
        doc = {
            "id": key,
            "source": {"ptbxl": ecg_id, "codes": row["codes"]},
            "fs": FS,
            "unit": UNIT,
            "leads": [[int(round(v / UNIT)) for v in data[:, k]] for k in range(12)],
            "beats": [[t, kind] for t, kind, _ in beats],
            "fid": fid,
            "p": p_list,
            "median": {
                "fs": FS,
                "r": round(r_med / FS, 3),
                "on": {k: (round(v / 1000, 3) if v is not None else None) for k, v in on.items()},
                "leads": [[int(round(v / UNIT)) for v in med[:, k]] for k in range(12)],
                "xyz": [[int(round(v / UNIT)) for v in vcg[:, k]] for k in range(3)],
            },
            "measures": measures,
        }
        with open(os.path.join(out_dir, f"{key}.json"), "w") as f:
            json.dump(doc, f, separators=(",", ":"))
        thumbs[key] = [int(round(v / UNIT)) for v in data[int(0.5 * FS) : int(4.5 * FS) : 2, LEADS.index("II")]]
        kinds = "".join("N" if k == 0 else "X" for _, k, _ in beats)
        # 確かめ: QRS の山と T 波の山でベクトルが向く所（正常なら QRS は左・下・後ろ、T は左・下・前）
        t0, t1 = int(on["tOn"] / 1000 * FS) if on["tOn"] else q1 + 10, int(on["tOff"] / 1000 * FS)
        t_peak = t0 + int(np.argmax(np.linalg.norm(vcg[t0:t1], axis=1)))
        print(f"{key:24s} #{ecg_id:5d} beats {len(beats):2d} {kinds} R {np.round(vcg[r_med], 2)} T {np.round(vcg[t_peak], 2)} p {len(p_list) if p_list else '-'}")

    # build_extra.py の見本（records にある）の絵は残す
    thumbs = {k: v for k, v in thumbs.items() if k in EXAMPLES or os.path.exists(os.path.join(out_dir, f"{k}.json"))}
    with open(thumbs_path, "w") as f:
        json.dump(thumbs, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
