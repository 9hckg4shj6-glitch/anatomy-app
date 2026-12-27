"""男女の骨盤（#/pelvis、docs/使えそうな素材とUI.md の④）: 立った姿勢の向きにそろえ、目印を測って scripts/pelvis/measure.json に書く。
  python3 scripts/pelvis/measure.py [確認の絵を書くフォルダー]   # 約5秒
元: BoneHub「Visible Human 3D models」（Hugging Face、CC BY 4.0）の CT から作った男性・女性の寛骨と仙骨（尾骨つき）。
  data-raw/bonehub/{m,f}/{hip-r,hip-l,sacrum}.stl（git の対象外。…/CT/Mesh/01_Male・02_Female の HIP_RIGHT・HIP_LEFT・SACRUM）
向き: x＝本人の左、y＝上、z＝前（mm）。上前腸骨棘と恥骨結節が同じ前頭面にくるまで前後に傾ける（立った姿勢の骨盤）。大きさは変えない
"""
import json, os, sys
import numpy as np
from PIL import ImageDraw
from scipy.optimize import brentq
from common import PARTS, RAW, ROOT, splat, stl

SHOW = sys.argv[1] if len(sys.argv) > 1 else None
unit = lambda v: v / np.linalg.norm(v)
out = {}
for sex in "mf":
    data = {p: stl(f"{RAW}/{sex}/{p}.stl") for p in PARTS}
    app = lambda q: np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1)
    points = {p: app(d[0].mean(1)) for p, d in data.items()}
    normals = {p: app(d[1]) for p, d in data.items()}
    hips = np.concatenate([points["hip-r"], points["hip-l"]])
    half = (hips[:, 1].min() + hips[:, 1].max()) / 2
    upper, lower = hips[hips[:, 1] > half], hips[hips[:, 1] < half - 20]
    turn = lambda t: np.array([[1, 0, 0], [0, np.cos(t), -np.sin(t)], [0, np.sin(t), np.cos(t)]])
    front = lambda q, t: (q @ turn(t).T)[:, 2].max()
    angle = brentq(lambda t: front(upper, t) - front(lower, t), -0.6, 0.6)
    R = turn(angle)
    hips = hips @ R.T
    # 左右のまん中は、恥骨結合の所の左右の骨の境
    low = [(points[p] @ R.T) for p in ("hip-r", "hip-l")]
    near = [q[(q[:, 1] < hips[:, 1].min() + 60) & (q[:, 2] > hips[:, 2].max() - 40)] for q in low]
    c = np.array([(near[0][:, 0].max() + near[1][:, 0].min()) / 2, hips[:, 1].min(), hips[:, 2].max()])
    P = {p: q @ R.T - c for p, q in points.items()}
    N = {p: q @ R.T for p, q in normals.items()}
    hr, hl, sa = P["hip-r"], P["hip-l"], P["sacrum"]
    H = np.concatenate([hr, hl])

    # 恥骨結合の上と下（まん中から 6mm 以内の寛骨）
    pubis = H[(np.abs(H[:, 0]) < 6) & (H[:, 2] > -45)]
    bottom = pubis[np.argmin(pubis[:, 1])]
    top = pubis[np.argmax(pubis[:, 1] - 0.4 * pubis[:, 2])]  # 後ろの上の縁
    apex = np.array([0, bottom[1], bottom[2]])

    # 恥骨下角: 恥骨下枝〜坐骨枝の内側の縁を高さごとに拾い、左右それぞれに当てた直線どうしの角（3次元）
    rays, edges = [], []
    for q, side in ((hr, -1), (hl, 1)):
        line = []
        for y in np.arange(bottom[1] - 4, 13, -1.0):
            band = q[(np.abs(q[:, 1] - y) < 0.8) & (q[:, 2] > -75)]
            if len(band):
                line.append(band[np.argmin(band[:, 0] * side)])
        line = np.array(line)
        d = np.linalg.svd(line - line.mean(0))[2][0]
        rays.append(d if d[1] < 0 else -d)
        edges.append(line)
    # 2本の線がまん中（x=0）を通る点の平均を、角の頂点にする
    apex = np.mean([e.mean(0) - d * (e.mean(0)[0] / d[0]) for e, d in zip(edges, rays)], 0)
    apex[0] = 0
    subpubic = np.degrees(np.arccos(np.clip(rays[0] @ rays[1], -1, 1)))
    flat = [unit(d[:2]) for d in rays]
    subpubic_front = np.degrees(np.arccos(flat[0] @ flat[1]))

    # 岬角: 仙骨の底の前の縁でいちばん前へ出た所（上の方のまん中）
    head = sa[(np.abs(sa[:, 0]) < 8) & (sa[:, 1] > sa[:, 1].max() - 60)]
    promontory = head[np.argmax(head[:, 2] + 0.25 * head[:, 1])]
    promontory = np.array([0, promontory[1], promontory[2]])
    top = np.array([0, top[1], top[2]])

    # 骨盤上口（分界線）: 岬角と恥骨結合の上を通る面の近くで、まわり360度のいちばん内側の点。
    # 弓状線は面より下にあることがある（岬角の高い人）ので、寛骨では下へ広く探す（坐骨棘までは下げない）
    ahead = unit(top - promontory)
    across = np.array([1.0, 0, 0])
    axis = np.cross(ahead, across)
    middle = (top + promontory) / 2
    everything = np.concatenate([H, sa])
    rel = everything - middle
    height, u, v = rel @ axis, rel @ across, rel @ ahead
    band = (height < 13) & (height > np.where(np.arange(len(height)) < len(H), -37, -20))
    theta, radius = np.degrees(np.arctan2(v[band], u[band])) % 360, np.hypot(u[band], v[band])
    ring3, level = everything[band], height[band]
    angles = np.arange(0, 360, 6)
    near_angle = [np.abs((theta - a + 180) % 360 - 180) < 3 for a in angles]
    pick = [np.argmin(np.where(gap, radius, 1e9)) for gap in near_angle]
    # 壁がまっすぐ立つ所では、いちばん内側の点の高さが上下に飛ぶ。高さをまわりの点でならし、その高さの近くで拾い直す
    for width, reach in ((5, 8), (3, 4)):
        flat_level = level[pick]
        flat_level = np.array([np.median(np.take(flat_level, range(i - width, i + width + 1), mode="wrap")) for i in range(len(angles))])
        flat_level = np.array([np.mean(np.take(flat_level, range(i - width, i + width + 1), mode="wrap")) for i in range(len(angles))])
        pick = [np.argmin(np.where(gap & (np.abs(level - flat_level[i]) < reach), radius, np.where(gap, 1e6 + np.abs(level - flat_level[i]), 1e9))) for i, gap in enumerate(near_angle)]
    ring = ring3[pick]
    ring = (np.roll(ring, 1, 0) + 2 * ring + np.roll(ring, -1, 0)) / 4
    ring = (np.roll(ring, 1, 0) + 2 * ring + np.roll(ring, -1, 0)) / 4  # 1点ごとのがたつきをならす
    uv = np.stack([(ring - middle) @ across, (ring - middle) @ ahead], 1)
    # 横径は、同じ前後の高さで左右の幅がいちばん広い所
    widths = []
    for t in np.linspace(-45, 45, 61):
        side = [uv[(uv[:, 0] * s > 0)] for s in (-1, 1)]
        x = [np.interp(t, q[np.argsort(q[:, 1])][:, 1], q[np.argsort(q[:, 1])][:, 0]) for q in side]
        widths.append((x[1] - x[0], t, x))
    transverse, at, ends = max(widths, key=lambda w: w[0])
    conjugate = np.linalg.norm(top - promontory)
    ends3 = [middle + across * e + ahead * at for e in ends]

    # 坐骨棘: 後ろの縁の、いちばん内側へ出た所
    spines = []
    for q, side in ((hr, -1), (hl, 1)):
        zone = q[(q[:, 1] > 55) & (q[:, 1] < 85) & (q[:, 2] < -92)]
        spines.append(zone[np.argmin(zone[:, 0] * side)])
    spinous = np.linalg.norm(spines[0] - spines[1])
    # 大坐骨切痕（左の寛骨を横から見た角）: いちばん深い所から、坐骨棘の先と腸骨の後ろの下の端へ引いた2本の線の角
    side_view = hl[:, [2, 1]]  # 前・上
    tip = spines[1]
    levels = np.arange(tip[1] + 8, tip[1] + 60, 1.0)
    rear = np.array([side_view[np.abs(side_view[:, 1] - y) < 0.8][:, 0].min() for y in levels])
    deep2 = np.array([rear.max(), levels[np.argmax(rear)]])
    down = np.array([tip[2], tip[1]]) - deep2
    ilium = hl[(hl[:, 2] < deep2[0] - 14) & (hl[:, 1] > deep2[1] - 25)]
    away = ilium[:, [2, 1]] - deep2
    spread = np.degrees(np.arccos(np.clip(away @ down / np.linalg.norm(away, axis=1) / np.linalg.norm(down), -1, 1)))
    notch, corner = spread.min(), ilium[np.argmin(spread)]
    edge = hl[(np.abs(hl[:, 1] - deep2[1]) < 1.5) & (hl[:, 2] < deep2[0] + 1.5)].mean(0)
    # 仙骨: 底の幅と、岬角から先（尾骨の先）までのまっすぐな長さ
    sacral = np.ptp(sa[:, 0])
    tail = sa[np.argmin(sa[:, 1])]

    r1 = lambda a: [round(float(x), 1) for x in a]
    out[sex] = {
        "rotate": [[round(float(x), 6) for x in row] for row in R], "origin": [round(float(x), 3) for x in c],
        "tilt": round(float(np.degrees(angle)), 1),
        "subpubic": round(float(subpubic)), "subpubicFront": round(float(subpubic_front)),
        "transverse": round(float(transverse)), "conjugate": round(float(conjugate)),
        "spinous": round(float(spinous)), "sacrum": round(float(sacral)), "sacrumLength": round(float(np.linalg.norm(tail - promontory))), "notch": round(float(notch)), "width": round(float(np.ptp(H[:, 0]))),
        "marks": {
            "apex": r1(apex), "rami": [r1(e[-1]) for e in edges], "inlet": [r1(p) for p in ring],
            "top": r1(top), "promontory": r1(promontory), "sides": [r1(p) for p in ends3], "spines": [r1(p) for p in spines],
            "notch": [r1(tip), r1(edge), r1(corner)], "tail": r1(tail),
        },
    }
    print(sex, {k: v for k, v in out[sex].items() if k not in ("rotate", "origin", "marks")})
    if SHOW:
        A, B = np.concatenate(list(P.values())), np.concatenate(list(N.values()))
        for tag, (right, up) in {"front": ((1, 0, 0), (0, 1, 0)), "inlet": (across, -ahead), "back": ((-1, 0, 0), (0, 1, 0)), "side": ((0, 0, -1), (0, 1, 0))}.items():
            image, px = splat(A, B, right, up, size=640, span=300, center={"inlet": (0, float(middle @ -ahead)), "side": (65, 105)}.get(tag, (0, 105)))
            d = ImageDraw.Draw(image)
            line = lambda a, b, color: d.line([*px(np.array(a)), *px(np.array(b))], fill=color, width=3)
            for e in out[sex]["marks"]["rami"]:
                line(apex, e, "orange")
            for i in range(len(ring)):
                line(ring[i - 1], ring[i], "cyan")
            line(top, promontory, "lime")
            line(*ends3, "lime")
            line(*spines, "magenta")
            line(tip, edge, "red"), line(edge, corner, "red"), line(promontory, tail, "white")
            image.save(f"{SHOW}/pelvis-{sex}-{tag}.png")
json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "measure.json"), "w"), ensure_ascii=False, indent=1)
