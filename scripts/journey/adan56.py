# Copyright 2015-2026 INSIGNEO Institute for in silico Medicine（openBF の solver と ADAN56 の設定）
# Licensed under the Apache License, Version 2.0（http://www.apache.org/licenses/LICENSE-2.0）。
# 変更: Julia から Python（numpy）へ書き直し、ADAN56 で使わない粘弾性・吻合・ファイル出力を省き、区間の中央の流速・流量・圧だけを書く。
#
# 全身の動脈の血液の流れ（1次元モデル）を計算し、動脈ごとの血液の速さ（1拍の変化）を書く。
# 式と値は openBF（INSIGNEO Institute、Apache License 2.0、https://github.com/INSIGNEO/openBF）の solver と、
# その models/boileau2015/adan56（ADAN56: Blanco ら 2014 の解剖学的な動脈網を56本・77区間にしたもの。Boileau ら 2015 の比較の基準）を
# numpy に移したもの。openBF は Julia で書かれているので、同じ有限体積法（MUSCL・2段の予測子修正子）・分岐と接続の Newton 法・
# 入口の流量と出口の3要素ウィンドケッセルをここに書き直した（粘弾性と吻合は ADAN56 では使わないので省いた）。
#
# 元データ: data-raw/journey/openbf/（scripts/fetch-sources.sh。openBF の master の tarball）
# 使い方: python3 scripts/journey/adan56.py → data-raw/journey/adan56.json（区間ごとの長さ・半径・1拍 100 点の速さ〈中央の断面の平均流速〉・圧）
import glob
import json
import math
import os
import sys
import time

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = glob.glob(os.path.join(ROOT, "data-raw", "journey", "openbf", "*", "models", "boileau2015", "adan56"))
if not SRC:
    sys.exit("data-raw/journey/openbf が無い（scripts/fetch-sources.sh を流す）")
SRC = SRC[0]
OUT = os.path.join(ROOT, "data-raw", "journey", "adan56.json")


def load_yaml(path):
    """adan56.yaml の network（- label: … の並び）と blood・solver を読む（この形だけに対応した小さな読み手）"""
    config = {"network": [], "blood": {}, "solver": {}}
    section = None
    item = None
    for raw in open(path):
        line = raw.rstrip()
        if not line or line.lstrip().startswith("#"):
            continue
        if not line.startswith(" "):
            key, _, value = line.partition(":")
            section = key.strip()
            if value.strip():
                config[section] = value.strip().strip('"')
            continue
        text = line.strip()
        if text.startswith("- "):
            item = {}
            config[section].append(item)
            text = text[2:]
        key, _, value = text.partition(":")
        value = value.strip().strip('"')
        try:
            parsed = float(value) if any(c in value for c in ".e") else int(value)
        except ValueError:
            parsed = value
        if section == "network":
            item[key.strip()] = parsed
        else:
            config[section][key.strip()] = parsed
    return config


config = load_yaml(os.path.join(SRC, "adan56.yaml"))
RHO = float(config["blood"]["rho"])
MU = float(config["blood"]["mu"])
inlet = np.loadtxt(os.path.join(SRC, "adan56_inlet.dat"))
PERIOD = float(inlet[-1, 0])
CCFL = float(config["solver"]["Ccfl"])


class Vessel:
    def __init__(self, c):
        self.label = c["label"]
        self.sn, self.tn = c["sn"], c["tn"]
        L = c["L"]
        M = max(c.get("M", 5), 5, math.ceil(L * 1e3))
        self.L, self.M = L, M
        self.dx = L / M
        Rp = c.get("Rp", c.get("R0"))
        Rd = c.get("Rd", Rp)
        E = c["E"]
        self.Pext = c.get("Pext", 0.0)
        sigma = 0.5
        slope = (Rd - Rp) / (M - 1)
        self.tapered = not abs(Rd - Rp) <= 1e-4
        ah, bh, ch, dh = 0.2802, -5.053e2, 0.1324, -0.1114e2
        i = np.arange(M)
        R0 = slope * i * self.dx + Rp
        h0 = R0 * (ah * np.exp(bh * R0) + ch * np.exp(dh * R0))
        self.R0 = R0
        self.A0 = np.pi * R0 * R0
        self.dA0dx = 2 * np.pi * R0 * slope
        self.dTaudx = np.sqrt(np.pi) * E * slope * 1.3 * (h0 / R0 + R0 * (ah * bh * np.exp(bh * R0) + ch * dh * np.exp(dh * R0)))
        self.beta = np.sqrt(np.pi / self.A0) * h0 * E / (1 - sigma ** 2)
        g = self.beta / (3 * RHO * R0 * np.sqrt(np.pi))
        self.gamma = np.concatenate([[g[0]], g, [g[-1]]])
        self.gamma_profile = c.get("gamma_profile", 2)
        self.A = self.A0.copy()
        self.Q = np.zeros(M)
        self.u = np.zeros(M)
        self.U00A, self.UM1A = self.A0[0], self.A0[-1]
        self.U00Q = self.UM1Q = 0.0
        cw = wave_speed(self.A[-1], self.gamma[-2])
        self.W1M0 = self.u[-1] - 4 * cw
        self.W2M0 = self.u[-1] + 4 * cw
        self.Rt = c.get("Rt", 0.0)
        self.R1 = c.get("R1", 0.0)
        self.R2 = c.get("R2", 0.0)
        self.Cc = c.get("Cc", 0.0)
        if self.R2 == 0.0:
            self.R2 = self.R1 - RHO * wave_speed(self.A0[-1], self.gamma[-2]) / self.A0[-1]
        self.usewk3 = self.R2 != 0.0
        self.Pc = 0.0
        self.Pout = c.get("Pout", 0.0)


def wave_speed(A, gamma):
    return np.sqrt(1.5 * gamma * np.sqrt(A))


def pressure(A, A0, beta, Pext):
    return Pext + beta * (np.sqrt(A / A0) - 1.0)


vessels = [Vessel(c) for c in config["network"]]
by_edge = {(v.sn, v.tn): k for k, v in enumerate(vessels)}
children = {k: [by_edge[e] for e in by_edge if e[0] == v.tn] for k, v in enumerate(vessels)}
parents = {k: [by_edge[e] for e in by_edge if e[1] == v.sn] for k, v in enumerate(vessels)}
assert all(len(p) <= 1 for p in parents.values()), "吻合は無いはず"
inlet_ids = [k for k in parents if not parents[k]]
assert inlet_ids == [0]

# ---- 全部の区間を1本の配列に詰める（区間ごとに前後の幽霊セル1つずつ）
N = len(vessels)
sizes = np.array([v.M + 2 for v in vessels])
start = np.concatenate([[0], np.cumsum(sizes)[:-1]])
TOTAL = int(sizes.sum())
cell = np.concatenate([start[k] + 1 + np.arange(v.M) for k, v in enumerate(vessels)])  # 詰めた配列での本物のセルの位置
first = start + 1
last = start + sizes - 2
gamma_all = np.concatenate([v.gamma for v in vessels])
dx_all = np.concatenate([np.full(v.M + 2, v.dx) for v in vessels])
inv_dx = 1.0 / dx_all
half_dx = 0.5 * dx_all
interior = np.ones(TOTAL, bool)
interior[start] = False
interior[start + sizes - 1] = False
beta_c = np.concatenate([v.beta for v in vessels])
A0_c = np.concatenate([v.A0 for v in vessels])
dA0dx_c = np.concatenate([v.dA0dx for v in vessels])
dTaudx_c = np.concatenate([v.dTaudx for v in vessels])
taper_c = np.concatenate([np.full(v.M, v.tapered) for v in vessels])
gp_c = np.concatenate([np.full(v.M, v.gamma_profile) for v in vessels])
dx_c = np.concatenate([np.full(v.M, v.dx) for v in vessels])
gamma_c = np.concatenate([v.gamma[1:-1] for v in vessels])
# セルどうしの流束（区間ごとに M+1 個）: 詰めた位置 p と p+1 の間。p は start..start+M
flux_left = np.concatenate([start[k] + np.arange(v.M + 1) for k, v in enumerate(vessels)])


class State:
    pass


S = State()
S.A = np.concatenate([v.A for v in vessels])
S.Q = np.concatenate([v.Q for v in vessels])
S.u = np.concatenate([v.u for v in vessels])
S.U00A = np.array([v.U00A for v in vessels])
S.U00Q = np.array([v.U00Q for v in vessels])
S.UM1A = np.array([v.UM1A for v in vessels])
S.UM1Q = np.array([v.UM1Q for v in vessels])
# 区間 k の i 番目のセル（0 から）が S.A の何番目か
offset = np.concatenate([[0], np.cumsum([v.M for v in vessels])[:-1]])


def ci(k, i):
    return offset[k] + (i if i >= 0 else vessels[k].M + i)


def limit(U):
    a = np.zeros(TOTAL)
    b = np.zeros(TOTAL)
    a[1:] = (U[1:] - U[:-1])
    b[:-1] = (U[1:] - U[:-1])
    a *= inv_dx
    b *= inv_dx
    t1 = np.maximum(np.minimum(a, 2 * b), np.minimum(2 * a, b))
    t2 = np.minimum(np.maximum(a, 2 * b), np.maximum(2 * a, b))
    s = np.where(a > 0, np.where(b > 0, t1, 0.0), np.where(b < 0, t2, 0.0)) * half_dx
    s[~interior] = 0.0
    return s


def halfstep(vA, vQ, dxDt_all):
    sA = limit(vA)
    sQ = limit(vQ)
    Al, Ar = vA + sA, vA - sA
    Ql, Qr = vQ + sQ, vQ - sQ
    Fl = Ql * Ql / Al + gamma_all * Al * np.sqrt(Al)
    Fr = Qr * Qr / Ar + gamma_all * Ar * np.sqrt(Ar)
    p = flux_left
    d = dxDt_all[p]
    fA = np.zeros(TOTAL)
    fQ = np.zeros(TOTAL)
    fA[p] = 0.5 * (Qr[p + 1] + Ql[p] - d * (Ar[p + 1] - Al[p]))
    fQ[p] = 0.5 * (Fr[p + 1] + Fl[p] - d * (Qr[p + 1] - Ql[p]))
    return fA, fQ


def muscl(dt):
    dxDt_all = dx_all / dt
    invDxDt = 1.0 / dxDt_all
    vA = np.empty(TOTAL)
    vQ = np.empty(TOTAL)
    vA[cell] = S.A
    vQ[cell] = S.Q
    vA[start] = S.U00A
    vQ[start] = S.U00Q
    vA[start + sizes - 1] = S.UM1A
    vQ[start + sizes - 1] = S.UM1Q
    fA, fQ = halfstep(vA, vQ, dxDt_all)
    # 予測子: 本物のセル c（詰めた位置）に (f[c-1] - f[c]) を足す
    vA[cell] += invDxDt[cell] * (fA[cell - 1] - fA[cell])
    vQ[cell] += invDxDt[cell] * (fQ[cell - 1] - fQ[cell])
    vA[start] = vA[first]
    vQ[start] = vQ[first]
    vA[start + sizes - 1] = vA[last]
    vQ[start + sizes - 1] = vQ[last]
    fA, fQ = halfstep(vA, vQ, dxDt_all)
    # 修正子: Julia の A[i] = 0.5 (A[i] + vA[i+1] + (flux[i] - flux[i+1]) / dxDt)。flux[i] は詰めた位置 c-1 と c の間
    A = 0.5 * (S.A + vA[cell] + invDxDt[cell] * (fA[cell - 1] - fA[cell]))
    Q = 0.5 * (S.Q + vQ[cell] + invDxDt[cell] * (fQ[cell - 1] - fQ[cell]))
    Q -= 2 * (gp_c + 2) * np.pi * MU * Q / (A * RHO) * dt
    tq = taper_c
    Q[tq] += dt * 0.5 * beta_c[tq] * np.sqrt(A[tq]) * A[tq] / (A0_c[tq] * RHO) * dA0dx_c[tq]
    Q[tq] -= dt * (A[tq] / RHO) * (np.sqrt(A[tq] / A0_c[tq]) - 1.0) * dTaudx_c[tq]
    S.A, S.Q = A, Q
    S.u = Q / A


def inlet_flow(t):
    tm = t % PERIOD
    return float(np.interp(tm, inlet[:, 0], inlet[:, 1]))


def riemann(k, i):
    j = ci(k, i)
    c = math.sqrt(1.5 * vessels[k].gamma[(i if i >= 0 else vessels[k].M + i) + 1] * math.sqrt(S.A[j]))
    return S.u[j] - 4 * c, S.u[j] + 4 * c


def inbc(t, dt):
    k = 0
    v = vessels[k]
    j0, j1 = ci(k, 0), ci(k, 1)
    S.Q[j0] = inlet_flow(t)
    W11, W21 = riemann(k, 0)
    W12, W22 = riemann(k, 1)
    W11 += (W12 - W11) * (math.sqrt(1.5 * v.gamma[1] * math.sqrt(S.A[j0])) - S.u[j0]) * dt / v.dx
    W21 = 2 * S.Q[j0] / S.A[j0] - W11
    S.u[j0] = 0.5 * (W11 + W21)
    S.A[j0] = S.Q[j0] / S.u[j0]


def wk3(k, dt):
    v = vessels[k]
    j = ci(k, -1)
    A_end, u_end = S.A[j], S.u[j]
    v.Pc += dt / v.Cc * (A_end * u_end - (v.Pc - v.Pout) / v.R2)
    ssAl = math.sqrt(math.sqrt(A_end))
    sgamma = 2 * math.sqrt(6 * v.gamma[-2])
    sA0 = math.sqrt(v.A0[-1])
    bA0 = v.beta[-1] / sA0
    As = A_end
    for _ in range(10):
        f = As * v.R1 * (u_end + sgamma * (ssAl - math.sqrt(math.sqrt(As)))) - (v.Pext + bA0 * (math.sqrt(As) - sA0)) + v.Pc
        df = v.R1 * (u_end + sgamma * (ssAl - 1.25 * math.sqrt(math.sqrt(As)))) - bA0 * 0.5 / math.sqrt(As)
        As -= f / df
    us = (pressure(As, v.A0[-1], v.beta[-1], v.Pext) - v.Pout) / (As * v.R1)
    S.A[j] = As
    S.u[j] = us


def conj(k1, k2):
    v1, v2 = vessels[k1], vessels[k2]
    a, b = ci(k1, -1), ci(k2, 0)
    k = (math.sqrt(1.5 * v1.gamma[-1]), math.sqrt(1.5 * v2.gamma[0]))
    U = np.array([S.u[a], S.u[b], S.A[a] ** 0.25, S.A[b] ** 0.25])
    W = (U[0] + 4 * k[0] * U[2], U[1] - 4 * k[1] * U[3])
    b1, b2 = v1.beta[-1], v2.beta[0]
    s1, s2 = math.sqrt(v1.A0[-1]), math.sqrt(v2.A0[0])

    def F(U):
        return np.array([
            U[0] + 4 * k[0] * U[2] - W[0],
            U[1] - 4 * k[1] * U[3] - W[1],
            U[0] * U[2] ** 4 - U[1] * U[3] ** 4,
            0.5 * RHO * U[0] ** 2 + b1 * (U[2] ** 2 / s1 - 1) - (0.5 * RHO * U[1] ** 2 + b2 * (U[3] ** 2 / s2 - 1)),
        ])

    def J(U):
        return np.array([
            [1, 0, 4 * k[0], 0],
            [0, 1, 0, -4 * k[1]],
            [U[2] ** 4, -U[3] ** 4, 4 * U[0] * U[2] ** 3, -4 * U[1] * U[3] ** 3],
            [RHO * U[0], -RHO * U[1], 2 * b1 * U[2] / s1, -2 * b2 * U[3] / s2],
        ])

    f = F(U)
    for _ in range(30):
        if np.linalg.norm(f) <= 1e-5:
            break
        U = U + np.linalg.solve(J(U), -f)
        f = F(U)
    S.u[a], S.u[b] = U[0], U[1]
    S.A[a], S.A[b] = U[2] ** 4, U[3] ** 4
    S.Q[a], S.Q[b] = S.u[a] * S.A[a], S.u[b] * S.A[b]


def bif(k1, k2, k3):
    v1, v2, v3 = vessels[k1], vessels[k2], vessels[k3]
    a, b, c = ci(k1, -1), ci(k2, 0), ci(k3, 0)
    k = (math.sqrt(1.5 * v1.gamma[-1]), math.sqrt(1.5 * v2.gamma[0]), math.sqrt(1.5 * v3.gamma[0]))
    U = np.array([S.u[a], S.u[b], S.u[c], S.A[a] ** 0.25, S.A[b] ** 0.25, S.A[c] ** 0.25])
    W = (U[0] + 4 * k[0] * U[3], U[1] - 4 * k[1] * U[4], U[2] - 4 * k[2] * U[5])
    b1, b2, b3 = v1.beta[-1], v2.beta[0], v3.beta[0]
    s1, s2, s3 = math.sqrt(v1.A0[-1]), math.sqrt(v2.A0[0]), math.sqrt(v3.A0[0])

    def F(U):
        p1 = b1 * (U[3] ** 2 / s1 - 1)
        return np.array([
            U[0] + 4 * k[0] * U[3] - W[0],
            U[1] - 4 * k[1] * U[4] - W[1],
            U[2] - 4 * k[2] * U[5] - W[2],
            U[0] * U[3] ** 4 - U[1] * U[4] ** 4 - U[2] * U[5] ** 4,
            p1 - b2 * (U[4] ** 2 / s2 - 1),
            p1 - b3 * (U[5] ** 2 / s3 - 1),
        ])

    def J(U):
        m = np.zeros((6, 6))
        m[0, 0] = m[1, 1] = m[2, 2] = 1.0
        m[0, 3] = 4 * k[0]
        m[1, 4] = -4 * k[1]
        m[2, 5] = -4 * k[2]
        m[3, 0], m[3, 1], m[3, 2] = U[3] ** 4, -U[4] ** 4, -U[5] ** 4
        m[3, 3], m[3, 4], m[3, 5] = 4 * U[0] * U[3] ** 3, -4 * U[1] * U[4] ** 3, -4 * U[2] * U[5] ** 3
        m[4, 3] = 2 * b1 * U[3] / s1
        m[4, 4] = -2 * b2 * U[4] / s2
        m[5, 3] = 2 * b1 * U[3] / s1
        m[5, 5] = -2 * b3 * U[5] / s3
        return m

    f = F(U)
    for _ in range(30):
        if np.linalg.norm(f) <= 1e-5:
            break
        U = U + np.linalg.solve(J(U), -f)
        f = F(U)
    S.u[a], S.u[b], S.u[c] = U[0], U[1], U[2]
    S.A[a], S.A[b], S.A[c] = U[3] ** 4, U[4] ** 4, U[5] ** 4
    for j in (a, b, c):
        S.Q[j] = S.u[j] * S.A[j]


def outcompat(k, dt):
    v = vessels[k]
    W1M1, W2M1 = riemann(k, -2)
    W1M, W2M = riemann(k, -1)
    j = ci(k, -1)
    W2M += (W2M1 - W2M) * (S.u[j] + math.sqrt(1.5 * v.gamma[-2] * math.sqrt(S.A[j]))) * dt / v.dx
    W1M = v.W1M0 - v.Rt * (W2M - v.W2M0)
    S.u[j] = 0.5 * (W1M + W2M)
    S.Q[j] = S.A[j] * S.u[j]


def dt_of():
    c = np.sqrt(1.5 * gamma_c * np.sqrt(S.A))
    speed = np.abs(S.u + c)
    out = 1.0
    for k in range(N):
        sl = slice(offset[k], offset[k] + vessels[k].M)
        out = min(out, vessels[k].dx / np.nanmax(speed[sl]))
    return out * CCFL


def solve(t, dt):
    for k in range(N):
        if k == 0:
            inbc(t, dt)
        ch = children[k]
        if not ch:
            if vessels[k].usewk3:
                wk3(k, dt)
            else:
                outcompat(k, dt)
        elif len(ch) == 1:
            conj(k, ch[0])
        else:
            bif(k, ch[0], ch[1])
    muscl(dt)
    S.U00A = S.A[offset]
    S.U00Q = S.Q[offset]
    lasts = offset + np.array([v.M for v in vessels]) - 1
    S.UM1A = S.A[lasts]
    S.UM1Q = S.Q[lasts]


def main():
    mids = np.array([ci(k, vessels[k].M // 2) for k in range(N)])
    samples = 100
    t = 0.0
    cycle = 0
    began = time.time()
    prev = None
    max_cycles = int(config["solver"].get("cycles", 10))
    while True:
        rec_u = np.zeros((samples, N))
        rec_p = np.zeros((samples, N))
        rec_q = np.zeros((samples, N))
        next_sample = 0
        t0 = cycle * PERIOD
        while t < t0 + PERIOD:
            dt = dt_of()
            solve(t, dt)
            while next_sample < samples and t >= t0 + next_sample * PERIOD / samples:
                rec_u[next_sample] = S.u[mids]
                rec_q[next_sample] = S.Q[mids]
                rec_p[next_sample] = [pressure(S.A[m], A0_c[m], beta_c[m], vessels[k].Pext) for k, m in enumerate(mids)]
                next_sample += 1
            t += dt
        cycle += 1
        err = None if prev is None else float(np.sqrt(np.mean((rec_p - prev) ** 2, axis=0)).max() / 133.332)
        print(f"拍 {cycle}: 経過 {time.time() - began:.0f} 秒・大動脈弓の圧 {rec_p[:, 0].min() / 133.332:.0f}〜{rec_p[:, 0].max() / 133.332:.0f} mmHg" + (f"・前の拍との差 {err:.2f} mmHg" if err is not None else ""), flush=True)
        prev = rec_p
        if (err is not None and err < float(config["solver"]["convergence_tolerance"])) or cycle >= max_cycles:
            break
    out = {
        "source": "openBF ADAN56（Apache-2.0）を numpy に移して計算",
        "period": PERIOD,
        "samples": samples,
        "cycles": cycle,
        "vessels": [],
    }
    for k, v in enumerate(vessels):
        out["vessels"].append({
            "label": v.label,
            "length": round(v.L, 4),
            "radius": [round(float(v.R0[0]), 5), round(float(v.R0[-1]), 5)],
            "u": [round(float(x), 4) for x in rec_u[:, k]],
            "q_ml": [round(float(x) * 1e6, 3) for x in rec_q[:, k]],
            "p_mmHg": [round(float(x) / 133.332, 1) for x in rec_p[:, k]],
        })
        print(f"{v.label:28s} 平均 {rec_u[:, k].mean() * 100:6.1f} cm/s  最大 {rec_u[:, k].max() * 100:6.1f}  最小 {rec_u[:, k].min() * 100:6.1f}  圧 {rec_p[:, k].min() / 133.332:4.0f}〜{rec_p[:, k].max() / 133.332:4.0f}")
    with open(OUT, "w") as f:
        json.dump(out, f, ensure_ascii=False)
    print("→", OUT)


if __name__ == "__main__":
    main()
