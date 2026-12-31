# 拍動する心臓の4つの弁を、弁の輪（BodyParts3D）から作る（docs/拍動する心臓.md「弁」）。scripts/heartbeat/build.py が使う。単位は mm。
# BodyParts3D の半月弁の「尖」は弁洞までふくらんだ袋で、房室弁は開いた形のまま動かせない。
# そこで、輪の位置・大きさ・交連（尖と尖の境）の向きだけを元の形から取り、尖は閉じた形と開いた形の2つを式で作る。
#   半月弁: 3枚のポケット。閉じると真ん中で3枚が合わさり（上から見て Y 字）、開くと壁に沿って立つ
#   房室弁: 輪から心室へ下がる幕。閉じると合わせ目で5mm ほど重なって下を向き、開くと心室の壁の方へ垂れる
# 返り値の部品はどれも (閉じた形の点, 開いたときのずれ, 三角形)
import numpy as np


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def smooth01(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def sheet_normals(G, wrap):
    du = np.roll(G, -1, 0) - np.roll(G, 1, 0) if wrap else np.gradient(G, axis=0)
    dv = np.gradient(G, axis=1)
    return unit(np.cross(du, dv))


def solid(closed, opened, thick, wrap=False):
    """格子の面（nu, nv, 3）2つに厚み（nu, nv）を付けて閉じた形にする"""
    nu, nv = closed.shape[:2]
    layers = []
    for G in (closed, opened):
        N = sheet_normals(G, wrap)
        layers.append(np.concatenate([(G + N * thick[..., None] / 2).reshape(-1, 3), (G - N * thick[..., None] / 2).reshape(-1, 3)]))
    n = nu * nv
    F = []
    at = lambda i, j: (i % nu) * nv + j
    for i in range(nu if wrap else nu - 1):
        for j in range(nv - 1):
            a, b, c, d = at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)
            F += [[a, b, c], [a, c, d], [n + a, n + c, n + b], [n + a, n + d, n + c]]
        for j, flip in ((0, 1), (nv - 1, 0)):
            a, b = at(i, j), at(i + 1, j)
            q = [[a, b, n + b], [a, n + b, n + a]]
            F += [f[::-1] for f in q] if not flip else q
    if not wrap:
        for i, flip in ((0, 0), (nu - 1, 1)):
            for j in range(nv - 1):
                a, b = at(i, j), at(i, j + 1)
                q = [[a, b, n + b], [a, n + b, n + a]]
                F += [f[::-1] for f in q] if not flip else q
    return layers[0], layers[1] - layers[0], np.array(F)


def semilunar(center, axis, radius, commissures, plane_u, plane_v):
    """半月弁（3枚の尖）。axis は血液の流れる向き、commissures は3つの交連の角度"""
    R = radius
    HC = 0.95 * R  # 交連の高さ
    parts = []
    com = np.sort(np.mod(commissures, 2 * np.pi))
    pt = lambda ang, r, h: center + (np.cos(ang)[..., None] * plane_u + np.sin(ang)[..., None] * plane_v) * np.asarray(r)[..., None] + axis * np.asarray(h)[..., None]
    nu, nv = 29, 13
    for k in range(3):
        a, b = com[k], com[(k + 1) % 3] + (2 * np.pi if k == 2 else 0)
        s = np.linspace(0, 1, nu)[:, None] * np.ones((1, nv))
        t = np.linspace(0, 1, nv)[None, :] * np.ones((nu, 1))
        w = np.abs(2 * s - 1)
        ang = a + (b - a) * s
        hinge = pt(ang, np.full_like(s, R * 0.99), HC * w ** 2)
        near = np.where(s < 0.5, a, b)
        # 閉じた縁: 交連から真ん中へ（となりの尖と合わさる線）
        gap = 0.25  # 合わせ目のすき間（mm。厚みどうしが重ならないように尖の側へ寄せる）
        mid = (a + b) / 2
        ec = pt(near, R * w, HC * (0.60 + 0.40 * w ** 1.6)) + pt(np.full_like(s, mid), np.full_like(s, gap), np.zeros_like(s)) - center
        closed = hinge + (ec - hinge) * t[..., None]
        # ポケットのふくらみ（心室の側へ）
        closed = closed - axis * (0.30 * R * np.sin(np.pi * t) ** 1.0 * (1 - w ** 2))[..., None]
        # 開いた縁: 壁の近くに立つ（口は丸みのある三角）
        eo = pt(ang, R * (0.99 - 0.17 * np.sin(np.pi * s)), HC * (1.0 + 0.10 * np.sin(np.pi * s)))
        opened = hinge + (eo - hinge) * t[..., None]
        opened = opened - (pt(ang, np.ones_like(s), np.zeros_like(s)) - center) * (0.06 * R * np.sin(np.pi * t) * (1 - w ** 2))[..., None]
        thick = 0.55 + 0.5 * smooth01((t - 0.8) / 0.2) + 0.7 * np.exp(-((s - 0.5) / 0.06) ** 2) * smooth01((t - 0.8) / 0.2)
        parts.append(solid(closed, opened, thick))
    return parts


def resample(loop, n):
    P = np.vstack([loop, loop[:1]]) if np.linalg.norm(loop[0] - loop[-1]) > 1e-6 else loop
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    q = np.linspace(0, s[-1], n, endpoint=False)
    return np.stack([np.interp(q, s, P[:, k]) for k in range(3)], -1)


def atrioventricular(loop, axis, labels, shift, coapt=5.0, lean=14.0, dome=0.0):
    """
    房室弁。loop は弁の輪（N 点）、axis は心室へ向かう向き、labels は輪の点ごとの尖の番号、
    shift は合わせ目の真ん中を輪の中心からずらす量（mm のベクトル）。返り値 (部品, 縁の閉じた点, 縁の開いた点, 腹の点)
    """
    N = len(loop)
    c = loop.mean(0)
    # 交連（尖の番号が変わる所）
    cuts = [i for i in range(N) if labels[i] != labels[i - 1]]
    C = c + shift + axis * 5.0
    closed_edge = np.zeros((N, 3))
    for i, i0 in enumerate(cuts):
        i1 = cuts[(i + 1) % len(cuts)]
        m = (i1 - i0) % N
        ka = loop[i0] + 0.22 * (C - loop[i0]) + axis * 1.5
        kb = loop[i1 % N] + 0.22 * (C - loop[i1 % N]) + axis * 1.5
        for j in range(m):
            f = j / m
            p = ka + (C - ka) * (2 * f) if f < 0.5 else C + (kb - C) * (2 * f - 1)
            # 真ん中の角を丸める（2枚の弁は、なだらかな弧の合わせ目に）
            if len(cuts) == 2:
                p = (1 - f) ** 2 * ka + 2 * f * (1 - f) * (2 * C - (ka + kb) / 2) + f * f * kb
            closed_edge[(i0 + j) % N] = p
    for _ in range(2 if len(cuts) == 2 else 1):
        closed_edge = (np.roll(closed_edge, 1, 0) + 2 * closed_edge + np.roll(closed_edge, -1, 0)) / 4
    inward = unit(c - loop - ((c - loop) @ axis)[:, None] * axis)
    # 尖の側へ少し寄せて、合わせ目で重ならないように
    closed_edge = closed_edge - inward * 0.45
    reach = np.linalg.norm(closed_edge - loop, axis=1)
    # 交連の近くでは合わせ目の重なりを短く
    hang = coapt * smooth01(reach / 9.0)
    length = reach + hang
    nv = 16
    t = np.linspace(0, 1, nv)
    closed = np.zeros((N, nv, 3))
    opened = np.zeros((N, nv, 3))
    al = np.radians(lean)
    for j, tj in enumerate(t):
        d = tj * length  # 輪からの道のり
        f = np.clip(d / reach, 0, 1)
        over = np.maximum(0, d - reach)
        # 閉じた形: 輪から合わせ目へ、わずかに心室の側へたわみ、合わせ目から先は下を向く
        sag = 0.10 * reach * np.sin(np.pi * f)
        closed[:, j] = loop + (closed_edge - loop) * f[:, None] + axis * (sag + over)[:, None]
        bend = al * (1.0 - 0.6 * tj)
        opened[:, j] = loop + axis * (d * np.cos(bend))[:, None] + inward * (d * np.sin(bend) + 0.6)[:, None]
    thick = np.broadcast_to(1.0 + 0.5 * smooth01((t - 0.75) / 0.25), (N, nv))
    return solid(closed, opened, thick, wrap=True), closed, opened, cuts


def chordae(tips, closed, opened, picks, radius=0.42, sides=6, segs=9):
    """腱索: 乳頭筋の先（tips）から尖の縁・腹へ。picks は (輪の番号, 尖の上の番号)"""
    Ps, Os, Fs, base = [], [], [], 0
    q = np.linspace(0, 1, segs)
    for i, j in picks:
        end = closed[i, j]
        tip = tips[np.argmin(np.linalg.norm(tips - end, axis=1))]
        move = opened[i, j] - closed[i, j]
        line = tip + (end - tip) * q[:, None]
        d = unit(end - tip)
        u = unit(np.cross(d, [0.31, 0.87, 0.38]))
        v = np.cross(d, u)
        # 弁が開くと、ゆるんで少したわむ
        slack = u * (1.6 * np.sin(np.pi * q))[:, None]
        rr = radius * (1.25 - 0.45 * q)
        for k in range(sides):
            ang = 2 * np.pi * k / sides
            off = (u * np.cos(ang) + v * np.sin(ang))
            Ps.append(line + off * rr[:, None])
            Os.append(move * q[:, None] + slack)
        for s_ in range(segs - 1):
            for k in range(sides):
                a, b = base + k * segs + s_, base + ((k + 1) % sides) * segs + s_
                Fs += [[a, b, b + 1], [a, b + 1, a + 1]]
        base += sides * segs
    return np.vstack(Ps), np.vstack(Os), np.array(Fs)
