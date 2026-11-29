"""臓器の図「心臓と消化管の発生」の平面図の元の図を作る。
Wikimedia Commons の自由なライセンスの教科書・論文の図（OpenStax『Anatomy & Physiology』など）から、
焼き込まれた英語の文字と引き出し線を消し（scripts/diagrams/tissue-art.py の erase_ink）、要る所だけを切り出して content/diagrams/*.png に書く。
胎齢（日・週）だけは図の下に日本語で書き入れる（ラベルにしない、問いにならない添え書き）。
使い方: python3 scripts/diagrams/development-art.py [図ID…]（無ければ全部）
"""
import importlib.util
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

_spec = importlib.util.spec_from_file_location("tissue_art", Path(__file__).with_name("tissue-art.py"))
ta = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ta)

FONT = "/System/Library/Fonts/ヒラギノ角ゴシック W5.ttc"


def caption(a, texts, size=46, color=(70, 70, 70)):
    """(x, y, 文字) を中央そろえで書き入れる"""
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype(FONT, size)
    for x, y, text in texts:
        w = draw.textlength(text, font=font)
        draw.text((x - w / 2, y), text, font=font, fill=color)
    return np.asarray(im).astype(np.float32)


# 引き出し線（Commons の表示 2072 幅での座標。× 2267/2072 で元の図へ）
HEART_TUBE_LINES = [
    (283, 308, 450, 292), (355, 545, 450, 535), (720, 282, 878, 275), (808, 240, 878, 275), (1192, 293, 1275, 283),
    (1632, 212, 1750, 140), (1655, 245, 1750, 240), (1650, 353, 1750, 340), (1680, 425, 1750, 425),
    (755, 742, 900, 705), (760, 780, 910, 775), (775, 858, 890, 867), (765, 903, 890, 925), (760, 925, 890, 975),
    (1075, 705, 1215, 725), (1045, 775, 1158, 793), (1235, 851, 1345, 848), (1285, 897, 1345, 905), (1220, 930, 1345, 960),
    (1528, 736, 1600, 746), (1690, 668, 1813, 637), (1700, 690, 1813, 637), (1710, 708, 1813, 637), (1675, 742, 1812, 740),
    (1712, 805, 1812, 840), (1695, 897, 1812, 900),
]


def openstax_segs(lines, offset, shown=2072, width=2267):
    k = width / shown
    return [(x0 * k - offset[0], y0 * k - offset[1], x1 * k - offset[0], y1 * k - offset[1]) for x0, y0, x1, y1 in lines]


def heart_tube():
    # OpenStax 図19.36 の上の枠（胎齢18日の胚盤〜35日）。枠の線と題を消す
    a = ta.load("2037 Embryonic Development of Heart.jpg")[22:1210, 28:2245]
    # 図の中の文字の切れ端（引き出し線の付いた語の、図の近くに残る1字）は四角で消す
    leftovers = [(942, 319), (1501, 284), (1476, 367), (1258, 565), (988, 1049), (1483, 1025), (1573, 780), (194, 1074), (189, 873)]
    a = ta.erase_ink(a, max_len=600, segs=openstax_segs(HEART_TUBE_LINES, (28, 22)),
                     force=[(x - 28, y - 34, x + 28, y + 34) for x, y in leftovers])
    a = caption(a, [(256, 1112, "胎齢18日"), (820, 590, "20日"), (1285, 590, "21日"), (1785, 590, "22日"),
                    (800, 1112, "23日"), (1325, 1112, "24日"), (1780, 1112, "35日")], size=66)
    ta.save(a, "heart-tube-art")


def heart_partitioning():
    # OpenStax 図19.36 の下の枠（4つの部屋への分かれ方。胎齢28日と8週）
    a = ta.load("2037 Embryonic Development of Heart.jpg")[1275:1935, 28:2245]
    a = ta.erase_ink(a, max_len=600, segs=openstax_segs(PARTITION_LINES, (28, 1275)),
                     force=[(x - 28, y - 34, x + 28, y + 34) for x, y in [(876, 482), (1071, 440)]])
    # 2つの心臓のあいだの広い余白を詰める
    left, right, gap, margin = a[:, 370:745], a[:, 1395:1800], 140, 40
    out = ta.canvas(margin * 2 + left.shape[1] + gap + right.shape[1], a.shape[0])
    ta.paste(out, left, (0, 0, left.shape[1], left.shape[0]), (margin, 0))
    ta.paste(out, right, (0, 0, right.shape[1], right.shape[0]), (margin + left.shape[1] + gap, 0))
    out = caption(out, [(margin + left.shape[1] / 2, 590, "胎齢28日"), (margin + left.shape[1] + gap + right.shape[1] / 2, 585, "8週")], size=64)
    ta.save(out, "heart-partitioning")


# 4つの部屋への分かれ方の引き出し線（同じく Commons の表示の座標）
PARTITION_LINES = [
    (340, 1333, 535, 1345), (210, 1403, 455, 1403), (245, 1480, 500, 1535), (338, 1563, 530, 1563),
    (740, 1335, 510, 1445), (740, 1335, 565, 1440), (740, 1565, 540, 1470),
    (1745, 1305, 1515, 1340), (1218, 1383, 1390, 1383), (1745, 1390, 1580, 1375), (1270, 1470, 1430, 1460),
    (1745, 1480, 1550, 1462), (1218, 1583, 1425, 1570), (1745, 1567, 1585, 1535),
]


def atrial_septation():
    # Yahia Mokhtar の図（7週はじめの心房中隔。CC BY-SA 4.0）。半分に縮めてから、色の文字（英語とアラビア語）を白く塗り、引き出し線を消す
    im = Image.open(ta.ART / "Septum_primum_and_Septum_secundum_-_early_7th_week.jpg").convert("RGB")
    im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    k = 3840 / 2297 / 2  # Commons の表示（2297 幅）から縮めた画像へ
    sc = lambda box: tuple(round(v * k) for v in box)
    texts = [(290, 20, 745, 128), (370, 195, 655, 308), (1615, 55, 1875, 182), (1935, 125, 2195, 230), (1878, 282, 2245, 405),
             (0, 568, 658, 692), (1872, 642, 2297, 768), (298, 768, 658, 884), (318, 1282, 655, 1402), (1878, 1262, 2155, 1372), (328, 1478, 745, 1596)]
    a = ta.fill(a, [sc(b) for b in texts])
    lines = [(750, 72, 1010, 140), (668, 255, 970, 388), (1620, 120, 1475, 308), (1865, 352, 1510, 465), (668, 637, 1375, 435),
             (1865, 700, 1400, 575), (668, 822, 1255, 630), (668, 1340, 1128, 1068), (1865, 1310, 1490, 1078), (762, 1540, 1052, 1503),
             (1935, 200, 1562, 338)]
    a = ta.erase_ink(a, lines=False, segs=[sc(l) for l in lines], half=4, whiten=False)
    ta.save(a, "atrial-septation-art")


def pancreas():
    # Mehta ほか（2023、CC BY 4.0）の図1。英語の文字・矢印の線・A〜C を消し、胎齢を書き入れる
    a = ta.load("Development_of_the_Pancreas.jpg")
    a = ta.fill(a, [(80, 215, 150, 245), (405, 318, 430, 345), (455, 550, 480, 578)])
    a = ta.erase_ink(a, max_len=700, force=[(280, 360, 385, 388)], segs=[
        (105, 350, 105, 238), (205, 470, 70, 482), (70, 482, 70, 578), (415, 420, 415, 318), (465, 462, 465, 572),
        (1160, 520, 1160, 230), (1160, 230, 1098, 230), (1240, 512, 1265, 512), (1265, 512, 1265, 590)], half=3)
    a = np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((1397 * 2, 643 * 2), Image.LANCZOS)).astype(np.float32)
    a = caption(a, [(611, 1205, "① 胎齢5〜6週"), (1519, 1205, "② 7週"), (2445, 1200, "③ 合わさったあと")], size=76)
    ta.save(a, "pancreas-development-art")


def midgut_rotation():
    # Danowitz・Solounias（2016、CC BY 4.0）の図6。A〜E の文字を消し、胎齢と起こることを書き入れる
    a = ta.load("Rotation of the midgut around the superior mesenteric artery.png")
    a = ta.erase_ink(a, lines=False, force=[(105, 385, 160, 430), (520, 385, 575, 430), (90, 800, 140, 845), (500, 800, 550, 845), (270, 1215, 325, 1260)])
    a = np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((a.shape[1] * 2, a.shape[0] * 2), Image.LANCZOS)).astype(np.float32)
    a = caption(a, [(250, 30, "① 5週"), (214, 925, "③ 10週"), (1310, 2440, "⑤ 盲腸が右下へ")], size=72)
    a = caption(a, [(1085, 40, "② 6週・90°"), (1050, 930, "④ 11週・180°")], size=62)  # 長い2つは、となりの図の線にかからない大きさで
    ta.save(a, "midgut-rotation")


def gut_mesentery():
    # Gray's Anatomy（1918、パブリックドメイン）図985。英語の文字を白く塗り、引き出し線を消して3倍に
    a = ta.load("Gray985.png")
    a = ta.fill(a, [(396, 36, 440, 56), (396, 98, 444, 117), (396, 119, 482, 151), (391, 159, 472, 178), (376, 196, 438, 217),
                    (376, 235, 499, 268), (365, 290, 432, 309), (307, 382, 463, 403), (274, 419, 324, 439), (35, 380, 82, 401),
                    (107, 225, 177, 244), (19, 102, 152, 123), (318, 420, 342, 440)])
    a = ta.erase_ink(a, lines=False, half=1.5, segs=[
        (397, 46, 345, 46), (397, 107, 330, 107), (397, 134, 315, 135), (392, 167, 327, 172), (377, 206, 270, 205),
        (377, 250, 318, 247), (367, 300, 280, 300), (309, 392, 245, 390), (276, 427, 215, 410), (80, 390, 107, 367),
        (175, 237, 200, 237), (150, 112, 190, 112)], whiten=False)
    ta.save(a, "gut-mesentery", scale=3)


def gut_diverticula():
    # Danowitz・Solounias（2016、CC BY 4.0）の図1（文字は無い）。大きくするだけ
    a = ta.load("Lateral view of the developing embryo depicting the yolk sac, gastrointestinal tract and diverticula.png")
    ta.save(a, "gut-tube-art", scale=2)


def embryo_folding():
    # OpenStax 図28.12（胚の折りたたみ）。凡例の枠と文字を消す
    a = ta.load("2913 Embryonic Folding.jpg")
    a = ta.fill(a, [(40, 1450, 450, 1735)])
    a = ta.erase_ink(a, max_len=500)[:1640, :1590]
    ta.save(a, "embryo-folding")


STEPS = {
    "heart-tube": heart_tube,
    "heart-partitioning": heart_partitioning,
    "atrial-septation": atrial_septation,
    "pancreas-development": pancreas,
    "midgut-rotation": midgut_rotation,
    "gut-tube": gut_diverticula,
    "gut-mesentery": gut_mesentery,
    "embryo-folding": embryo_folding,
}

if __name__ == "__main__":
    only = sys.argv[1:]
    for key, step in STEPS.items():
        if not only or key in only:
            step()
