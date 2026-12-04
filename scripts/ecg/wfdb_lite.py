# WFDB の記録（形式 212・16）と注釈（MIT 形式の .atr）を numpy で読む（wfdb のライブラリは使わない）。
# 心室頻拍・心室細動の見本（MIT-BIH Malignant Ventricular Ectopy Database・CU Ventricular Tachyarrhythmia Database。
# どちらも PhysioNet、ODC-By 1.0）と、2度房室ブロックの見本（Chapman・紹興・寧波の 12誘導、CC BY 4.0）に使う。docs/心電図の追加.md
from __future__ import annotations

import numpy as np


def read_header(base: str) -> dict:
    lines = [line for line in open(base + ".hea", encoding="utf-8").read().splitlines() if line.strip()]
    comments = [line[1:].strip() for line in lines if line.startswith("#")]
    lines = [line for line in lines if not line.startswith("#")]
    head = lines[0].split()
    n_sig, fs = int(head[1]), float(head[2].split("/")[0])
    n = int(head[3]) if len(head) > 3 else None
    sigs = []
    for line in lines[1 : 1 + n_sig]:
        parts = line.split()
        gain_text = parts[2].split("/")[0]
        if "(" in gain_text:
            gain_s, base_s = gain_text.rstrip(")").split("(")
            gain, baseline = float(gain_s), float(base_s)
        else:
            gain, baseline = float(gain_text), float(parts[4]) if len(parts) > 4 else 0.0
        sigs.append({"file": parts[0], "fmt": int(parts[1].split("x")[0].split(":")[0]), "gain": gain or 200.0, "baseline": baseline, "name": parts[-1] if len(parts) > 8 else f"ch{len(sigs)}"})
    return {"n_sig": n_sig, "fs": fs, "n": n, "sigs": sigs, "comments": comments}


def read_signals(base: str) -> tuple[np.ndarray, float, list[str]]:
    """(サンプル数 × 誘導 の mV, 周波数, 誘導名)。1つのファイルに全部の誘導が入っている記録だけ"""
    h = read_header(base)
    fmt = h["sigs"][0]["fmt"]
    n_sig = h["n_sig"]
    path = base.rsplit("/", 1)[0] + "/" + h["sigs"][0]["file"] if "/" in base else h["sigs"][0]["file"]
    if fmt == 16:
        raw = np.fromfile(path, dtype="<i2").reshape(-1, n_sig).astype(np.float64)
    elif fmt == 212:
        b = np.fromfile(path, dtype=np.uint8)
        b = b[: len(b) // 3 * 3].reshape(-1, 3).astype(np.int32)
        s0 = b[:, 0] | ((b[:, 1] & 0x0F) << 8)
        s1 = b[:, 2] | ((b[:, 1] & 0xF0) << 4)
        s0 = np.where(s0 > 2047, s0 - 4096, s0)
        s1 = np.where(s1 > 2047, s1 - 4096, s1)
        flat = np.empty(len(b) * 2, dtype=np.int32)
        flat[0::2] = s0
        flat[1::2] = s1
        raw = flat[: len(flat) // n_sig * n_sig].reshape(-1, n_sig).astype(np.float64)
    else:
        raise ValueError(f"形式 {fmt} は読めない")
    if h["n"]:
        raw = raw[: h["n"]]
    data = np.empty_like(raw)
    for k, s in enumerate(h["sigs"]):
        data[:, k] = (raw[:, k] - s["baseline"]) / s["gain"]
    return data, h["fs"], [s["name"] for s in h["sigs"]]


# 拍の注釈の記号（MIT 形式の型の番号）
CODES = {1: "N", 2: "L", 3: "R", 4: "a", 5: "V", 6: "F", 7: "J", 8: "A", 9: "S", 10: "E", 11: "j", 12: "/", 13: "Q", 14: "~",
         16: "|", 18: "s", 19: "T", 20: "*", 21: "D", 22: '"', 23: "=", 24: "p", 25: "B", 26: "^", 27: "t", 28: "+", 29: "u",
         30: "?", 31: "!", 32: "[", 33: "]", 34: "e", 35: "n", 36: "@", 37: "x", 38: "f", 39: "(", 40: ")", 41: "r"}


def read_annotations(path: str) -> list[tuple[int, str, str]]:
    """MIT 形式の注釈 → [(サンプル, 記号, 補足の文字)]。リズムの変わり目は記号 '+' と補足 '(VT' など"""
    b = np.fromfile(path, dtype="<u2")
    out: list[tuple[int, str, str]] = []
    t = 0
    i = 0
    while i < len(b):
        w = int(b[i])
        a, d = w >> 10, w & 0x3FF
        i += 1
        if a == 0 and d == 0:
            break
        if a == 59:  # SKIP: 次の 2 語が 32 ビットの間隔
            t += (int(b[i]) << 16) | int(b[i + 1])
            i += 2
            continue
        if a in (60, 61, 62):  # NUM・SUB・CHN
            continue
        if a == 63:  # AUX: d バイトの文字（偶数にそろえる）
            n = d
            raw = b[i : i + (n + 1) // 2].tobytes()[:n]
            i += (n + 1) // 2
            if out:
                s, c, _ = out[-1]
                out[-1] = (s, c, raw.decode("latin-1").rstrip("\x00"))
            continue
        t += d
        out.append((t, CODES.get(a, str(a)), ""))
    return out
