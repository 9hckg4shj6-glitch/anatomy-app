"""臓器の図の平面図の元の図を作る（2026-12-27 に足した、はたらきの語の図）: 大脳皮質の機能局在・神経筋接合部・運動単位・関節の種類・神経管と体節・筋紡錘・中脳の横断。
Wikimedia Commons の自由なライセンスの図（OpenStax『Anatomy & Physiology』など）から、焼き込まれた英語の文字と引き出し線を消し、
要る所だけを並べ直して content/diagrams/*.png に書く（消し方は scripts/diagrams/tissue-art.py）。SVG の図は scripts/diagrams/function-art.mjs。
使い方: python3 scripts/diagrams/function-art.py [図ID…]（無ければ全部）
"""
import importlib.util
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

_spec = importlib.util.spec_from_file_location("development_art", Path(__file__).with_name("development-art.py"))
dev = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dev)
ta = dev.ta


def stroke(a, points, wide, edge, narrow, core):
    """縁のある帯（膜・輪郭）を、点を通るなめらかな線で描き足す（枠や矢印の下に隠れていた所）"""
    p = np.array(points, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    curve = []
    for i in range(1, len(p) - 2):
        for t in np.linspace(0, 1, 60, endpoint=False):
            curve.append(tuple(0.5 * (2 * p[i] + (p[i + 1] - p[i - 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t * t
                                      + (3 * p[i] - p[i - 1] - 3 * p[i + 1] + p[i + 2]) * t ** 3)))
    curve.append(tuple(p[-2]))
    k = 4
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    big = im.resize((im.width * k, im.height * k), Image.BICUBIC)
    draw = ImageDraw.Draw(big)
    for w, c in ((wide, edge), (narrow, core)):
        for x, y in curve:
            r = w * k / 2
            draw.ellipse((x * k - r, y * k - r, x * k + r, y * k + r), fill=tuple(int(v) for v in c))
    done = np.asarray(big.resize(im.size, Image.LANCZOS)).astype(np.float32)
    near = np.zeros(a.shape[:2], bool)
    for q0, q1 in zip(curve, curve[1:]):
        ta.line_mask(near, np.array(q0), np.array(q1), wide / 2 + 1, extend=0)
    out = a.copy()
    out[near] = done[near]
    return out


def along(a, mask, angles, reach=26):
    """mask の点を、決めた向き（度）だけで両側から補う（細い線が横切る所。どの向きも選べると白地どうしがつながって線が切れる）"""
    out = a.copy()
    ys, xs = np.nonzero(mask)
    for y, x in zip(ys, xs):
        best = None
        for ang in angles:
            d = np.array([np.cos(np.radians(ang)), np.sin(np.radians(ang))])
            ends = []
            for sgn in (1, -1):
                for t in range(1, reach):
                    q = np.round(np.array([x, y]) + sgn * t * d).astype(int)
                    if 0 <= q[1] < mask.shape[0] and 0 <= q[0] < mask.shape[1] and not mask[q[1], q[0]]:
                        ends.append((t, a[q[1], q[0]]))
                        break
            if len(ends) == 2:
                (ta_, ca), (tb, cb) = ends
                score = np.abs(ca - cb).sum() - 0.5 * (765 - ca.sum())
                if best is None or score < best[0]:
                    best = (score, (ca * tb + cb * ta_) / (ta_ + tb))
        if best:
            out[y, x] = best[1]
    return out


def cortex_areas():
    # OpenStax 図14.? 皮質の領野。引き出し線と、広い連合野を囲む破線を消す。ブローカ野・ウェルニッケ野を囲む線は残す
    a = ta.load("1604 Types of Cortical Areas-02.jpg")
    lines = [(395, 73, 873, 153), (430, 113, 766, 159), (395, 160, 609, 171), (250, 365, 572, 365),
             (1029, 122, 1390, 111), (1163, 211, 1392, 157), (1093, 357, 1392, 197), (1158, 368, 1368, 342),
             (1264, 427, 1368, 436), (1189, 449, 1368, 509), (891, 361, 1368, 589), (877, 377, 1368, 659)]
    dash = [(928, 590), (912, 560), (900, 525), (895, 490), (895, 460), (900, 425), (908, 390), (914, 350), (918, 310), (924, 280), (935, 250), (955, 218), (985, 197),
            (1020, 191), (1060, 195), (1100, 212), (1130, 238), (1148, 270), (1153, 310), (1156, 360), (1155, 420), (1154, 508)]
    segs = [(*p, True) for p in lines] + [(*p, *q, False) for p, q in zip(dash, dash[1:])]
    a = ta.erase_ink(a, lines=False, segs=segs, half=5, specks=0)
    # 聴覚野の所に残る線の切れ端を消し、破線と引き出し線で欠けたウェルニッケ野の線を描き直す
    bits = np.zeros(a.shape[:2], bool)
    bits[325:425, 875:1100] = (a.max(-1) < 105)[325:425, 875:1100]
    a = ta.dir_inpaint(a, ndimage.binary_dilation(bits, iterations=3), reach=26)
    t = np.linspace(0, 2 * np.pi, 41)
    ex, ey, r = 73 * np.cos(t), 42 * np.sin(t), np.radians(-11)
    a = stroke(a, list(zip(1020 + ex * np.cos(r) - ey * np.sin(r), 372 + ex * np.sin(r) + ey * np.cos(r))), 4.2, (10, 10, 10), 3, (10, 10, 10))
    a = ta.fill(a, [(0, 0, 421, 989), (1322, 0, 1915, 989)])
    ta.save(a[0:989, 410:1335], "cortex-areas", scale=1.5)


def neuromuscular():
    # OpenStax 図10.6 のまん中の図。四角の枠と、その中にかけられた白いおおいを取り、引き出し線・矢印を消す
    a = ta.load("1009 Motor End Plate and Innervation.jpg")
    x0, y0, x1, y1 = 682, 1096, 979, 1430
    k = 0.374  # おおいの濃さ（枠のすぐ内と外の塗りの色を比べた値）
    box = a[y0 + 3:y1 - 2, x0 + 3:x1 - 2]
    a[y0 + 3:y1 - 2, x0 + 3:x1 - 2] = np.clip((box - 255 * k) / (1 - k), 0, 255)
    # 輪郭の線はおおいの下でもっと薄くなっているので、黒に戻す
    inner = a[y0 + 3:y1 - 2, x0 + 3:x1 - 2]
    ink = (inner.max(-1) < 105) & (inner.max(-1) - inner.min(-1) < 40)
    inner[ink] = inner[ink] * 0.35
    mask = np.zeros(a.shape[:2], bool)
    for p, q in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
        ta.line_mask(mask, np.array(p, float), np.array(q, float), 6)
    for p, q in (((497, 949), (729, 1140)), ((439, 1105), (527, 1151)), ((371, 1232), (646, 1232)), ((397, 1416), (701, 1357)), ((889, 965), (1207, 965))):
        ta.line_mask(mask, np.array(p, float), np.array(q, float), 6)
    before = a
    a = ta.dir_inpaint(a, mask, reach=22)
    # 小胞と受容体にかかっていた所は、左右（受容体は点対称）の反対側から写す
    ys, xs = np.nonzero(mask)
    for cx, cy, r, turn in ((740.5, 1143.5, 37, False), (954, 1160, 37, False), (705.5, 1271, 21, True)):
        near = np.hypot(xs - cx, ys - cy) <= r
        yy, xx = ys[near], xs[near]
        mx = np.round(2 * cx - xx).astype(int)
        my = np.round(2 * cy - yy).astype(int) if turn else yy
        ok = ~mask[my, mx]
        a[yy[ok], xx[ok]] = before[my[ok], mx[ok]]
    # 下へのびる灰色の矢印（下のひだの膜を横切る）と、枠の線が重なっていた輪郭は、消してから描き足す
    arrow = Image.new("L", (a.shape[1], a.shape[0]))
    ImageDraw.Draw(arrow).polygon([(855, 1348), (864, 1348), (877, 1368), (889, 1392), (901, 1440), (920, 1490), (873, 1490), (875, 1440), (872, 1405), (864, 1375)], fill=1)
    a = ta.dir_inpaint(a, np.asarray(arrow) > 0, reach=44)
    a = stroke(a, [(846, 1387), (855, 1391.5), (865, 1393), (875, 1391.5), (884, 1387), (892, 1380)], 12, (25, 22, 24), 7.5, (253, 246, 232))
    a = stroke(a, [(706, 1088), (691, 1107), (680, 1128), (674, 1147), (672.5, 1163), (675, 1181), (681, 1197), (690, 1211), (703, 1226)], 11.5, (25, 22, 24), 7, (232, 185, 48))
    a = ta.fill(a, [(0, 0, 523, 2575), (1214, 0, 1531, 2575), (0, 0, 1531, 950)])
    ta.save(a[940:1478, 515:1222], "neuromuscular-junction", scale=1.6)


def motor_unit():
    # 引き出し線は神経の線と同じ色なので、線にそって消す
    a = ta.load("Motor unit.png")
    a = ta.fill(a, [(80, 238, 268, 262), (80, 235, 212, 368), (385, 325, 560, 360), (560, 0, 780, 36), (585, 490, 960, 720)])
    for p, q, bend, angles in (((212, 253), (267, 253), (303, 296), range(118, 150, 4)), ((212, 298), (264, 298), (295, 331), range(100, 134, 4)), ((210, 344), (256, 344), (291, 375), range(90, 124, 4))):
        p, q, bend = (np.array(v, float) for v in (p, q, bend))
        u = (bend - q) / np.hypot(*(bend - q))
        white = np.zeros(a.shape[:2], bool)
        ta.line_mask(white, p, q, 3, extend=2)
        ta.line_mask(white, q, bend - u * 8, 3, extend=2)
        a[white] = 255
        # 神経の線に着く所は、神経の線の向きにそって補う
        end = np.zeros(a.shape[:2], bool)
        ta.line_mask(end, bend - u * 9, bend, 3, extend=2)
        a = along(a, end, angles)
    # 運動神経を囲む輪（黒い線）
    hi = a.max(-1)
    ring = np.zeros(a.shape[:2], bool)
    ring[262:318, 358:410] = ((hi < 175) & (hi - a.min(-1) < 60))[262:318, 358:410]
    a = along(a, ndimage.binary_dilation(ring, iterations=2), (-8, -5, -2, 0, 2, 5))
    # 引き出し線の着いていた所で切れた神経の線をつなぐ
    for points, color in (([(286, 312), (281, 319)], (243, 113, 74)), ([(267.5, 346), (264.3, 361)], (243, 113, 74)), ([(282.8, 351), (277.8, 368)], (39, 112, 153))):
        a = stroke(a, points, 2.6, color, 2.6, color)
    a = ta.fill(a, [(390, 305, 424, 334)])
    ta.save(a[20:720, 50:910], "motor-unit", scale=1.8)


def joint_types():
    # OpenStax 図9.8 の周りの6つの模型を、2段に並べ直す
    a = ta.load("909 Types of Synovial Joints.jpg")
    # となりの文字と太い矢印の切れ端
    a = ta.fill(a, [(1700, 130, 1786, 260), (1700, 560, 1812, 745), (384, 1090, 420, 1180), (1480, 2170, 1680, 2280)])
    pieces = [((1770, 0, 2100, 745), 1), ((0, 830, 400, 1475), 1), ((1960, 870, 2345, 1600), 1),
              ((105, 1815, 905, 2430), 1), ((225, 180, 745, 590), 1), ((1480, 1855, 2165, 2265), 1)]
    # 上の段: 球関節・蝶番関節・楕円関節、下の段: 鞍関節・車軸関節・平面関節
    out = ta.canvas(2200, 1560)
    cx = (420, 1160, 1850)
    for n, ((x0, y0, x1, y1), _) in enumerate(pieces):
        w, h = x1 - x0, y1 - y0
        top = 30 + (760 - h) // 2 if n < 3 else 850 + (640 - h) // 2
        ta.paste(out, a, (x0, y0, x1, y1), (cx[n % 3] - w // 2, top))
        print(n, "左上", (cx[n % 3] - w // 2, top), "元", (x0, y0))
    ta.save(out, "joint-types", scale=1600 / 2200)


def neurulation():
    # OpenStax 図28.? の4つの段を2段2列に。題・説明・矢印を消す
    a = ta.load("2912 Neurulation-02.jpg")
    lines = [(293, 50, 293, 155), (655, 50, 655, 155), (893, 50, 893, 180), (818, 364, 662, 308), (722, 425, 526, 337), (772, 634, 614, 584),
             (844, 1030, 844, 1130), (312, 1240, 420, 1207), (787, 1511, 562, 1408), (258, 1775, 434, 2050), (726, 1706, 594, 1770), (818, 1780, 500, 1943),
             (804, 2115, 586, 1980), (266, 2200, 284, 2043), (266, 2200, 657, 2057)]
    a = ta.erase_ink(a, max_len=520, segs=lines, half=4.5, specks=0, whiten=True)
    # 段のあいだの灰色の矢印
    hi, lo = a.max(-1), a.min(-1)
    gray = np.zeros(a.shape[:2], bool)
    for x0, y0, x1, y1 in ((250, 510, 800, 582), (440, 960, 620, 1052), (440, 400, 620, 500)):
        gray[y0:y1, x0:x1] = ((hi - lo < 14) & (lo < 250))[y0:y1, x0:x1]
    a[ndimage.binary_dilation(gray, iterations=2) & (hi - lo < 30)] = 255
    # 引き出し線の先に残る白いふち
    ends = np.zeros(a.shape[:2], bool)
    for x0, y0, x1, y1 in lines:
        ta.line_mask(ends, np.array([x1 - 1, y1 - 1], float), np.array([x1 + 1, y1 + 1], float), 9, extend=8)
    a = ta.dir_inpaint(a, ends & ((lo > 205) | (hi < 60)), reach=26)
    steps = [(150, 110, 960, 395), (280, 545, 790, 950), (140, 1035, 1000, 1600), (120, 1710, 960, 2140)]
    out = ta.canvas(1900, 1290)
    spots = [(40, 150), (1150, 60), (30, 610), (1000, 690)]
    for (box, at) in zip(steps, spots):
        ta.paste(out, a, box, at)
    out = dev.caption(out, [(445, 20, "① 神経板"), (1405, 0, "② 神経溝"), (460, 1190, "③ 神経管が閉じる"), (1420, 1190, "④ 体節ができる")], size=44)
    ta.save(out, "neurulation")


def muscle_spindle():
    # 番号と引き出し線を消す（右へ出ていく神経の線は残す）
    a = ta.load("Мышечное веретено.jpg")
    a = ta.fill(a, [(322, 44, 345, 68), (28, 146, 50, 172), (122, 536, 150, 566), (356, 488, 385, 516), (308, 586, 335, 616), (404, 0, 977, 685)])
    mask = np.zeros(a.shape[:2], bool)
    for x0, y0, x1, y1 in ((267, 56, 326, 56), (46, 158, 136, 157), (135, 492, 135, 540), (340, 501, 366, 503), (297, 594, 312, 602)):
        ta.line_mask(mask, np.array([x0, y0], float), np.array([x1, y1], float), 3.2, extend=1)
    a = ta.dir_inpaint(a, mask, reach=14)
    a[(a.min(-1) > 236)] = 255
    ta.save(a[12:636, 12:408], "muscle-spindle", scale=2.2)


def midbrain():
    # Gray 図710（中脳の横断の模式図）。右の半分には番号の線が多いので、左の半分だけを使い、正中で折り返して両側にする
    a = ta.load("Gray710.png")
    # 白地の上の番号・文字と点線
    a = ta.fill(a, [(294, 93, 309, 120), (296, 312, 312, 332), (274, 346, 312, 366), (70, 168, 91, 192), (0, 246, 31, 300), (98, 424, 122, 452), (205, 428, 226, 452)])
    # 色の中の点線と e
    mask = np.zeros(a.shape[:2], bool)
    for x0, y0, x1, y1 in ((24, 259, 62, 259), (24, 295, 147, 295), (107, 366, 109, 424), (215, 380, 216, 430), (91, 209, 119, 230)):
        ta.line_mask(mask, np.array([x0, y0], float), np.array([x1, y1], float), 3, extend=1)
    mask[216:236, 67:82] = True
    out = a.copy()
    ys, xs = np.nonzero(mask)
    for y, x in zip(ys, xs):
        for d in (6, -6, 8, -8, 10, -10, 13, -13):
            yy, xx = (y + d, x) if not (360 < y and 100 < x) else (y, x + d)
            if 0 <= yy < a.shape[0] and 0 <= xx < a.shape[1] and not mask[yy, xx] and np.abs(a[yy, xx] - np.median(a[max(0, y - 5):y + 6, max(0, x - 5):x + 6].reshape(-1, 3), 0)).sum() < 260:
                out[y, x] = a[yy, xx]
                break
    a = out
    # 点の模様の中の番号: 大きな黒いかたまりだけを、近くの同じ模様で置きかえる
    dark = a.max(-1) < 150
    label, n = ndimage.label(dark, np.ones((3, 3)))
    size = ndimage.sum(dark, label, range(n + 1))
    glyph = np.zeros(a.shape[:2], bool)
    for x0, y0, x1, y1 in ((208, 13, 226, 52), (136, 124, 204, 198)):
        box = np.zeros(a.shape[:2], bool)
        box[y0:y1, x0:x1] = True
        glyph |= box & dark & (size[label] > 7)
    glyph[13:52, 215:221] = True
    for x0, y0, x1, y1 in ((139, 134, 154, 141), (141, 196, 160, 182), (171, 142, 176, 166)):
        ta.line_mask(glyph, np.array([x0, y0], float), np.array([x1, y1], float), 3)
    glyph = ndimage.binary_dilation(glyph, iterations=1)
    glyph[:15] = False
    out = a.copy()
    ys, xs = np.nonzero(glyph)
    for y, x in zip(ys, xs):
        for dx, dy in ((24, 0), (-24, 0), (0, 44), (48, 0), (24, 40), (60, -30)):
            if not glyph[y + dy, x + dx] and np.ptp(a[y + dy, x + dx]) < 50:
                out[y, x] = a[y + dy, x + dx]
                break
    a = out
    a[a.min(-1) > 238] = 255
    mid = 302
    half = a[4:432, 20:mid]
    ta.save(np.concatenate([half, half[:, ::-1]], 1), "midbrain-section", scale=2.6)


STEPS = {"cortex-areas": cortex_areas, "neuromuscular-junction": neuromuscular, "motor-unit": motor_unit, "joint-types": joint_types, "neurulation": neurulation,
         "muscle-spindle": muscle_spindle, "midbrain-section": midbrain}

if __name__ == "__main__":
    only = sys.argv[1:]
    for key, step in STEPS.items():
        if not only or key in only:
            step()
