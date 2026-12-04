# PTB-XL に無い見本のデータを作る（docs/心電図の追加.md）。どれも目で1つずつ確かめて選んだ記録。
# - 2度房室ブロック（12誘導）: Chapman・紹興・寧波の 12誘導（PhysioNet ecg-arrhythmia 1.0.0、CC BY 4.0）。
#   12SL の解析が無いので、代表の1拍・区切り・計測値はこのスクリプトで求める（measures.by = "app"）。
#   P 波は QRS とは別に探し、次の QRS 波を起こしたか（伝わったか）を付ける。くり返す所（loop）は、抜ける P 波を1つ含む1周期を目で決めた。
# - モニターだけの見本（誘導1つ）: 心室頻拍・心室細動・心静止。MIT-BIH Malignant Ventricular Ectopy Database（vfdb、ODC-By 1.0）。
# 使い方: python3 -E scripts/ecg/build_extra.py [ID…] → public/ecg/records/<ID>.json（と public/ecg/thumbs.json）
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
from scipy import signal  # noqa: E402

from build import FS, UNIT, kors, r_peaks  # noqa: E402
from monitor_records import clean_monitor  # noqa: E402
from ningbo import NAMES, dx_table, record as ningbo_record  # noqa: E402
from ptbxl import LEADS, RAW, ROOT, clean  # noqa: E402
from wfdb_lite import read_signals  # noqa: E402

# 12誘導の見本: Chapman・紹興・寧波の記録の名前、P 波を探す誘導、くり返す所（秒）
NINGBO = {
    # 5:4 のウェンケバッハ型。V1 で P 波がはっきり見え、PQ が 0.21 → 0.27 → 0.30 → 0.39 秒と延びて 5 つ目の P 波（4.10 秒・9.04 秒）が抜ける。
    # くり返す所は、抜けた P 波のあとの平らな所から、次に抜けた P 波のあとの平らな所まで（P 波 5 つ分 ＝ 4.94 秒）
    "wenckebach": {"js": "JS12462", "p_lead": "V1", "loop": [4.62, 9.56]},
}
# モニターだけの見本: データベース・記録・始まりの秒・誘導の番号
MONITOR = {
    # 単形性の持続性心室頻拍（約 140/分）。幅の広い同じ形の QRS 波が規則正しく続く
    "vt": {"db": "vfdb", "record": "611", "start": 1600.0, "ch": 0},
    # 粗い心室細動。形も間隔も高さもばらばらの波だけ
    "vf": {"db": "vfdb", "record": "422", "start": 1800.0, "ch": 0},
    # 心静止。平らな線（細動のあとの心静止。電極は付いている）
    "asystole": {"db": "vfdb", "record": "427", "start": 2000.0, "ch": 0},
}
P_HALF = 0.05
# 心室頻拍の区切り（R からの秒）。build_monitor の説明を見る
VT_FID = {"qrsOn": -0.07, "qrsOff": 0.13, "tOn": 0.14, "tOff": 0.34}


def p_waves(data: np.ndarray, beats: list[float], lead: str) -> list[list]:
    """P 波の山の時刻（秒）、見えるか、伝わったか。QRS と T 波の所を除いた山を探し、洞の間隔（PP）にそろっているものだけ"""
    x = data[:, LEADS.index(lead)]
    b, a = signal.butter(2, 12 / (FS / 2), "low")
    s = signal.filtfilt(b, a, x)
    # P 波の向き: 伝わった拍の QRS の 0.12〜0.45 秒前で、絶対値のいちばん大きい向き
    mask = np.ones(len(s), bool)
    for r in beats:
        i = int(r * FS)
        mask[max(0, i - int(0.07 * FS)) : i + int(0.46 * FS)] = False
    sign = 1.0
    seg = s[mask]
    if np.abs(seg.min()) > np.abs(seg.max()) * 1.3:
        sign = -1.0
    found, _ = signal.find_peaks(np.where(mask, s * sign, -9), prominence=0.03, distance=int(0.35 * FS))
    out = []
    for f in found:
        t = f / FS
        nxt = [r for r in beats if r > t]
        conducted = bool(nxt) and 0.10 <= nxt[0] - t <= 0.60
        out.append([round(t, 3), 1, 1 if conducted else 0])
    return out


def median_of(data: np.ndarray, beats: list[float], before=0.5, after=0.7) -> tuple[np.ndarray, int]:
    """拍を R でそろえた代表の1拍（1.2 秒）"""
    w0, w1 = int(before * FS), int(after * FS)
    segs = [data[int(r * FS) - w0 : int(r * FS) + w1] for r in beats if int(r * FS) - w0 >= 0 and int(r * FS) + w1 <= len(data)]
    med = np.median(np.stack(segs), axis=0)
    return med, w0


def delineate(med: np.ndarray, r: int) -> dict:
    """代表の1拍の QRS の始まり・終わり、T 波の始まり・終わり（窓の初めからの秒）"""
    sv = np.abs(np.diff(med, axis=0)).sum(axis=1)
    sv = np.convolve(sv, np.ones(3) / 3, mode="same")
    base = np.median(sv[max(0, r - int(0.30 * FS)) : r - int(0.10 * FS)])
    thr = base + 0.12 * (sv[r - int(0.06 * FS) : r + int(0.06 * FS)].max() - base)
    on = r
    while on > r - int(0.12 * FS) and sv[on] > thr:
        on -= 1
    off = r
    while off < r + int(0.16 * FS) and sv[off] > thr:
        off += 1
    ref = med[max(0, on - 5) : on].mean(axis=0)
    mag = np.linalg.norm(med - ref, axis=1)
    lo, hi = off + int(0.08 * FS), min(len(med) - 1, r + int(0.55 * FS))
    peak = lo + int(np.argmax(mag[lo:hi]))
    t_end = peak
    while t_end < len(med) - 1 and mag[t_end] > 0.15 * mag[peak]:
        t_end += 1
    t_on = peak
    while t_on > off + int(0.02 * FS) and mag[t_on] > 0.35 * mag[peak]:
        t_on -= 1
    return {"qrsOn": on / FS, "qrsOff": off / FS, "tOn": t_on / FS, "tOff": t_end / FS}


def build_ningbo(key: str, spec: dict) -> dict:
    table = dx_table()
    path, codes = table[spec["js"]]
    raw, fs = ningbo_record(spec["js"], path)
    data = clean(raw, fs)[:: fs // FS]
    peaks = r_peaks(data, FS)
    vcg = kors(data)
    beats = []
    for p in peaks:
        a, b = max(0, p - int(0.06 * FS)), min(len(data), p + int(0.06 * FS))
        beats.append((a + int(np.argmax(np.linalg.norm(vcg[a:b], axis=1)))) / FS)
    ps = p_waves(data, beats, spec["p_lead"])
    med, r_med = median_of(data, beats)
    on = delineate(med, r_med)
    on["pOn"] = on["pOff"] = None
    fid = {k: (round(v - r_med / FS, 3) if v is not None else None) for k, v in on.items()}
    # 計測値（このアプリで求めたもの）
    lo, hi = spec["loop"]
    in_loop = [r for r in beats if lo <= r < hi]
    rr = np.diff(beats)
    pp = np.diff([p[0] for p in ps])
    prs = []
    for r in in_loop:
        before = [p for p in ps if p[2] == 1 and 0.10 <= r - p[0] <= 0.60]
        if before:
            prs.append(round(((r + fid["qrsOn"]) - (before[-1][0] - P_HALF)) * 1000))
    i = med[:, LEADS.index("I")]
    f = med[:, LEADS.index("aVF")]
    q0, q1 = int(on["qrsOn"] * FS), int(on["qrsOff"] * FS)
    axis = float(np.degrees(np.arctan2(f[q0:q1].sum(), i[q0:q1].sum())))
    qt = (on["tOff"] - on["qrsOn"]) * 1000
    mean_rr = float(np.mean(rr))
    measures = {
        # 抜ける所を含めた心拍数（くり返す1周期の拍の数から）
        "hr": round(len(in_loop) / (hi - lo) * 60), "atrial": round(60 / float(np.median(pp))), "pr": prs[0] if prs else None,
        "qrs": round((on["qrsOff"] - on["qrsOn"]) * 1000), "qt": round(qt), "qtc": round(qt / np.sqrt(mean_rr)),
        "axis": round(axis), "pAxis": None, "tAxis": None, "by": "app", "prs": prs,
    }
    doc = {
        "id": key,
        # 判定は略号の分かるものだけ（scripts/ecg/ningbo.py の CODES）
        "source": {"ningbo": spec["js"], "codes": {NAMES[c]: 100 for c in codes if c in NAMES}},
        "fs": FS,
        "unit": UNIT,
        "leads": [[int(round(v / UNIT)) for v in data[:, k]] for k in range(12)],
        "beats": [[round(r, 3), 0] for r in beats],
        "fid": fid,
        "p": ps,
        "loop": spec["loop"],
        "median": {
            "fs": FS, "r": round(r_med / FS, 3), "on": {k: (round(v, 3) if v is not None else None) for k, v in on.items()},
            "leads": [[int(round(v / UNIT)) for v in med[:, k]] for k in range(12)],
            "xyz": [[int(round(v / UNIT)) for v in kors(med)[:, k]] for k in range(3)],
        },
        "measures": measures,
    }
    print(f"{key:12s} {spec['js']} beats {len(beats)} P {''.join('c' if p[2] else 'x' for p in ps)} PR {prs} fid {fid} {measures['hr']}/{measures['atrial']}")
    return doc


def build_monitor(key: str, spec: dict) -> dict:
    data, fs, _ = read_signals(os.path.join(RAW, spec["db"], spec["record"]))
    assert int(fs) == FS
    a = int((spec["start"] - 1) * FS)
    x = clean_monitor(data[a : a + 12 * FS, spec["ch"]], FS)[FS : 11 * FS]
    beats, fid = [], {k: None for k in ("pOn", "pOff", "qrsOn", "qrsOff", "tOn", "tOff")}
    loop = [0.3, 9.7]
    hr = None
    qrs = None
    if key == "vt":
        # QRS の山: 5〜25 Hz の傾きの大きさの山。代表の形から QRS の始まり・終わりを決める
        b, a2 = signal.butter(2, [5 / (FS / 2), 25 / (FS / 2)], "band")
        e = np.abs(np.diff(signal.filtfilt(b, a2, x)))
        e = np.convolve(e, np.ones(int(0.08 * FS)) / int(0.08 * FS), mode="same")
        peaks, _ = signal.find_peaks(e, height=0.4 * np.percentile(e, 99), distance=int(0.25 * FS))
        # R ＝ その近くでいちばん大きく振れる所（下向き）
        rs = [p - int(0.06 * FS) + int(np.argmax(np.abs(x[max(0, p - int(0.06 * FS)) : p + int(0.06 * FS)]))) for p in peaks]
        rr = np.diff(rs) / FS
        mrr = float(np.median(rr))
        # 区切りは代表の形（拍を R でそろえた中央値）を目で見て決めた: R（下向きのいちばん深い所）の 0.07 秒前に鋭く下がり始め、
        # 0.13 秒後に基線を上へ越える（QRS 幅 約 0.20 秒）。そのあとの幅の広い上向きの波が T 波（QRS と逆向き）
        fid.update(VT_FID)
        beats = [[round(r / FS, 3), 1] for r in rs]
        hr = round(60 / mrr)
        qrs = round((VT_FID["qrsOff"] - VT_FID["qrsOn"]) * 1000)
        # くり返す所: 拍と拍の間（T 波の終わりと次の QRS の間）で、初めと終わりの高さが近い所
        times = [r / FS for r in rs]
        first = times[1] + fid["tOff"] + 0.015
        best = None
        for k in range(len(times) - 2, len(times) // 2, -1):
            end = times[k] + fid["tOff"] + 0.015
            jump = abs(x[int(end * FS)] - x[int(first * FS)])
            if best is None or jump < best[0]:
                best = (jump, end)
        loop = [round(float(first), 3), round(float(best[1]), 3)]
    measures = {"hr": hr, "atrial": None, "pr": None, "qrs": qrs, "qt": None, "qtc": None, "axis": None, "pAxis": None, "tAxis": None, "by": "app"}
    doc = {
        "id": key, "fs": FS, "unit": UNIT, "leads": [[int(round(v / UNIT)) for v in x]], "beats": beats, "fid": fid, "p": None,
        "loop": loop, "measures": measures, "monitor": {"db": spec["db"], "record": spec["record"], "start": spec["start"]},
    }
    print(f"{key:12s} {spec['db']}/{spec['record']}@{spec['start']} beats {len(beats)} hr {hr} qrs {qrs} fid {fid} loop {loop} range {x.min():.2f}..{x.max():.2f}")
    return doc


def main():
    want = sys.argv[1:] or [*NINGBO, *MONITOR]
    out_dir = os.path.join(ROOT, "public", "ecg", "records")
    thumbs_path = os.path.join(ROOT, "public", "ecg", "thumbs.json")
    thumbs = json.load(open(thumbs_path)) if os.path.exists(thumbs_path) else {}
    for key in want:
        doc = build_ningbo(key, NINGBO[key]) if key in NINGBO else build_monitor(key, MONITOR[key])
        with open(os.path.join(out_dir, f"{key}.json"), "w") as f:
            json.dump(doc, f, separators=(",", ":"))
        lead = doc["leads"][LEADS.index("II")] if len(doc["leads"]) == 12 else doc["leads"][0]
        thumbs[key] = lead[int(0.5 * FS) : int(4.5 * FS) : 2]
    with open(thumbs_path, "w") as f:
        json.dump(thumbs, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
