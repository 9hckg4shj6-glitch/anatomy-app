# PTB-XL（CC BY 4.0）と PTB-XL+（CC BY 4.0）の読み書き（scripts/ecg/ の共通部分）。
# 波形は WFDB（.hea と .dat）を numpy で読む（wfdb のライブラリは使わない）。取ったものは data-raw/ecg/ に置く（git の対象外）。
from __future__ import annotations

import ast
import csv
import os
import urllib.request

import numpy as np
from scipy import signal

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "data-raw", "ecg")
S3 = "https://physionet-open.s3.amazonaws.com"
PTBXL = f"{S3}/ptb-xl/1.0.3"
PLUS = f"{S3}/ptb-xl-plus/1.0.1"
LEADS = ["I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6"]


def fetch(url: str, dest: str) -> str:
    """url を dest に取る（もうあれば取らない）"""
    if not os.path.exists(dest) or os.path.getsize(dest) == 0:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as res, open(dest + ".part", "wb") as out:
            out.write(res.read())
        os.replace(dest + ".part", dest)
    return dest


def database() -> list[dict]:
    """ptbxl_database.csv（scp_codes は辞書に）"""
    path = fetch(f"{PTBXL}/ptbxl_database.csv", os.path.join(RAW, "ptbxl_database.csv"))
    rows = list(csv.DictReader(open(path, encoding="utf-8")))
    for row in rows:
        row["codes"] = ast.literal_eval(row["scp_codes"])
        row["id"] = int(row["ecg_id"])
    return rows


def features() -> dict[int, dict]:
    """PTB-XL+ の 12SL（GE Healthcare の解析）の計測値。ecg_id → 列名 → 値"""
    path = fetch(f"{PLUS}/features/12sl_features.csv", os.path.join(RAW, "12sl_features.csv"))
    out = {}
    keep = None
    with open(path, encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            if keep is None:
                # 全体の計測値と、誘導ごとの ST・Q・R・S・T の高さだけ（全部の列を持つとメモリが足りない）
                keep = [k for k in row if k.endswith("_Global") or k.split("_")[0] in ("ST", "Q", "R", "S", "T") and "_Amp_" in k]
            out[int(float(row["ecg_id"]))] = {k: row[k] for k in keep}
    return out


def read_wfdb(base: str) -> tuple[np.ndarray, int, list[str]]:
    """WFDB の記録を読む → (サンプル数 × 誘導 の mV, 周波数, 誘導名)。形式 16・32 だけ"""
    lines = [line for line in open(base + ".hea", encoding="utf-8").read().splitlines() if line and not line.startswith("#")]
    head = lines[0].split()
    n_sig, fs, n = int(head[1]), int(float(head[2])), int(head[3])
    specs = []
    for line in lines[1 : 1 + n_sig]:
        parts = line.split()
        fmt = int(parts[1])
        gain_text = parts[2].split("/")[0]
        if "(" in gain_text:
            gain_s, base_s = gain_text.rstrip(")").split("(")
            gain, baseline = float(gain_s), float(base_s)
        else:
            gain, baseline = float(gain_text), 0.0
        specs.append((fmt, gain or 200.0, baseline, parts[-1]))
    fmt = specs[0][0]
    dtype = {16: "<i2", 32: "<i4"}[fmt]
    raw = np.fromfile(base + ".dat", dtype=dtype).reshape(-1, n_sig)[:n].astype(np.float64)
    data = np.empty_like(raw)
    for k, (_, gain, baseline, _) in enumerate(specs):
        data[:, k] = (raw[:, k] - baseline) / gain
    names = [spec[3] for spec in specs]
    # 誘導の並びを LEADS にそろえる（PTB-XL は aVR・aVL・aVF を AVR などと書く）
    index = [[name.upper() for name in names].index(lead.upper()) for lead in LEADS]
    return data[:, index], fs, LEADS


def record(row: dict) -> tuple[np.ndarray, int]:
    """10 秒の 12誘導（500 Hz）"""
    rel = row["filename_hr"]
    base = os.path.join(RAW, rel)
    for ext in (".hea", ".dat"):
        fetch(f"{PTBXL}/{rel}{ext}", base + ext)
    data, fs, _ = read_wfdb(base)
    return data, fs


def median_beat(ecg_id: int, qrs_on_ms: float | None = None) -> tuple[np.ndarray, int]:
    """PTB-XL+ の 12SL の代表の1拍（1.2 秒・500 Hz、mV）。
    ファイルの値は見出しの「/mV」のとおりに割ると µV なので 1000 で割る（10 秒の記録の振れ幅と合うことを確かめた）。
    基線がずれているので、QRS の始まりの直前（PQ の終わり、30〜10 ms 前）の高さを 0 にする（qrs_on_ms が無いときははじめの 40 ms）"""
    folder = f"{(ecg_id // 1000) * 1000:05d}"
    rel = f"median_beats/12sl/{folder}/{ecg_id:05d}_medians"
    base = os.path.join(RAW, "plus", rel)
    for ext in (".hea", ".dat"):
        fetch(f"{PLUS}/{rel}{ext}", base + ext)
    data, fs, _ = read_wfdb(base)
    data = data / 1000.0
    if qrs_on_ms is not None:
        a, b = int((qrs_on_ms - 30) * fs / 1000), int((qrs_on_ms - 10) * fs / 1000)
    else:
        a, b = 0, int(0.04 * fs)
    return data - data[a:b].mean(axis=0), fs


def clean(data: np.ndarray, fs: int) -> np.ndarray:
    """見せるための波形: 基線のゆれを2段のメディアンフィルター（0.2 秒と 0.6 秒）で引き、40 Hz より上（電源の 50 Hz など）を落とす。
    ST の高さは変えない（高域通過のフィルターは ST をゆがめるので使わない）"""
    out = np.empty_like(data)
    k1 = int(fs * 0.2) | 1
    k2 = int(fs * 0.6) | 1
    b, a = signal.butter(3, 40 / (fs / 2), "low")
    for i in range(data.shape[1]):
        x = data[:, i]
        base = signal.medfilt(signal.medfilt(x, k1), k2)
        out[:, i] = signal.filtfilt(b, a, x - base)
    return out
