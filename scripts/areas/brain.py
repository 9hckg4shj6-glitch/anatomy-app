"""Allen の脳地図の区分（回・核）を、このアプリの大脳の形へ写す（scripts/areas/areas.py の gyri・scripts/brain-nuclei/ が使う）。

合わせ方: 本人の右の半球の外の面どうしを、箱の大きさで粗く合わせてから、いちばん近い点への最小二乗（アフィン）を繰り返し、
最後に面の近くの点のずれをならした場でゆるく曲げる（回の位置は人で違うので、溝へは areas.py が形を見て寄せる）。
"""
import json, os
import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.abspath(os.path.join(HERE, "../../data-raw/areas"))
CORTEX_NOT = ("caudate", "putamen", "accumbens", "globus", "claustrum", "basal_forebrain", "septal", "amygdal", "nucle", "stria", "thalamus", "HTH", "pineal", "zona", "white_matter",
              "commissure", "callosum", "fornix", "tract", "ventricle", "cerebell", "pretectal", "nigra", "colliculus", "peduncle", "aqueduct", "pons", "pontine", "medulla", "olive", "radiation",
              "hippocampus", "olfactory", "piriform", "insular", "insula", "periaqueductal", "red_", "cortical_nucleus")
_all = None


def allen():
    global _all
    if _all is None:
        meta = json.load(open(os.path.join(RAW, "allen.json")))
        raw = np.memmap(os.path.join(RAW, "allen.bin"), dtype=np.uint8, mode="r")
        _all = {}
        for name, p in meta.items():
            a, n = p["points"]
            b, m = p["indices"]
            _all[name] = (np.frombuffer(raw[a:a + n * 4].tobytes(), np.float32).reshape(-1, 3).astype(float),
                          np.frombuffer(raw[b:b + m * 4].tobytes(), np.uint32).reshape(-1, 3).astype(np.int64))
    return _all


# 名前と場所が合わない部品（前頭極が後ろに、傍帯状回が前頭極の位置にあるなど。HRA の書き出しの誤りとみて使わない）
WRONG = ("frontal_pole", "frontomarginal_gyrus", "paracingulate_gyrus", "perirhinal_gyrus_rostral_part_of_FuGt")


def cortex(side="L"):
    """このアプリの右（x < 0）にある半球の回。HRA の名前では _L"""
    out = {}
    for name, (v, f) in allen().items():
        if name.endswith("_" + side) and not any(k in name for k in CORTEX_NOT) and name[:-2] not in WRONG:
            out[name[:-2]] = v
    return out


def fit(target, seed=0):
    """Allen の半球 → 大脳（右）のアフィン（A, t）。target は大脳の外の面の点"""
    file = os.path.join(RAW, "allen-fit.npz")
    if os.path.exists(file):
        g = np.load(file)
        return g["a"], g["t"], float(g["err"])
    src = np.concatenate(list(cortex().values()))
    rng = np.random.default_rng(seed)
    src = src[rng.permutation(len(src))[:30000]]
    lo, hi = np.percentile(src, 1, axis=0), np.percentile(src, 99, axis=0)
    a0, a1 = np.percentile(target, 1, axis=0), np.percentile(target, 99, axis=0)
    a = np.diag((a1 - a0) / (hi - lo))
    t = (a0 + a1) / 2 - a @ ((lo + hi) / 2)
    tree = cKDTree(target)
    for k in range(60):
        p = src @ a.T + t
        d, i = tree.query(p)
        e, j = cKDTree(p).query(target[::3])
        ok = d < np.percentile(d, 85)
        ok2 = e < np.percentile(e, 85)
        x = np.concatenate([src[ok], src[j[ok2]]])
        y = np.concatenate([target[i[ok]], target[::3][ok2]])
        h = np.c_[x, np.ones(len(x))]
        sol, *_ = np.linalg.lstsq(h, y, rcond=None)
        a, t = sol[:3].T, sol[3]
    err = float(np.median(tree.query(src @ a.T + t)[0]))
    np.savez(file, a=a, t=t, err=err)
    return a, t, err


def labels(points):
    """点ごとの回の名前（いちばん近い Allen の回）と、境から離れているか"""
    a, t, err = fit(points)
    parts = cortex()
    names = list(parts)
    p = np.concatenate([parts[n] for n in names]) @ a.T + t
    who = np.concatenate([np.full(len(parts[n]), k) for k, n in enumerate(names)])
    d, i = cKDTree(p).query(points, k=12)
    lab = np.array([np.bincount(row, minlength=len(names)).argmax() for row in who[i]])
    lab[d[:, 0] > 0.012] = -1
    # まわり 4mm の点がほとんど同じ札なら「中」
    near = cKDTree(points).query(points, k=24)[1]
    deep = (lab[near] == lab[:, None]).mean(1) > 0.92
    print(f"  脳: 合わせのずれ {err * 1000:.1f}mm・{len(names)}回")
    return names, lab, deep
