#!/usr/bin/env python3
"""筋の付着面（起始・停止）: 骨の上に「球の並び」で示していたものを、実際に付く範囲の1枚の面に作り直す。

球の並びのままだと、縁が泡のように波うち、細長い付着（粗線・腸骨稜など）は点々に途切れて見える。ここでは
  1. 元の形を骨の面に写す。Z-Anatomy の付着面があるもの（data-raw/areas/attach-patches.json。node scripts/za/attachments.mjs --patches）は
     その三角形を、無いもの（content/attachments.json の球）は、となりの球どうしを線で結んだ帯を、骨の面のいちばん近い点へ写す
  2. ふくらませてから縮めて（クロージング）、合わせ込みのずれで空いたすき間・切れ目をふさぐ。離れた小さなかけらは捨てる
  3. 縁をならし、縁からの距離（中が＋、m）を小さな立体の格子に書く。骨の長い範囲は、いくつかの格子に分ける（つなぎ目は見えない）
表示は面のピンと同じ仕組み（src/areas.ts・src/viewer.ts）。
使い方: python3 scripts/areas/attach.py [--only 筋の語ID@origin,…] [--jobs 8]   （先に node scripts/areas/export.mjs）
出力: data-raw/areas/attach/<筋の語ID>@<origin|insertion>.npz → python3 scripts/areas/pack_attach.py で詰める
"""
import argparse, json, os, sys, time
from concurrent.futures import ProcessPoolExecutor, as_completed
import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from areas import META, PINS, RAW, ROOT, TERMS, Surface, both_sides, elements_of, load, normals, refine, soften  # noqa: E402
from attach_rules import ADD, FILL, LINK, SHIFT, USE  # noqa: E402

OUT = os.path.join(RAW, "attach")
CLOSE = 0.0032  # すき間をふさぐために、いったんふくらませる幅（m）
KEEP = 0.0008   # 縮めたあとに残すふくらみ（元の面の縁の点が、骨の面では少し内に寄るぶん）
CELLS = 56000   # 1つの格子の点の数の上限


def sources():
    patches = json.load(open(os.path.join(RAW, "attach-patches.json")))
    own = json.load(open(os.path.join(ROOT, "content/attachments.json")))
    out = {}
    # 同じ付着面はまとめた語（回旋筋腱板など）にも出てくるので、形で覚えておいて、どちらにも同じ幅を付ける
    fill = {tuple(p["positions"][:6]): wide for key, wide in FILL.items() for p in patches[key]}
    for list_ in patches.values():
        for p in list_:
            p["fill"] = fill.get(tuple(p["positions"][:6]), 0)
    for key, list_ in patches.items():
        out[key] = [("patch", p) for p in list_]
    for muscle, entry in own.items():
        for kind, spots in entry.items():
            out[f"{muscle}@{kind}"] = [("ball", s) for s in spots]
    for key, use in USE.items():
        out[key] = [("pin", u) for u in use]
    for key, more in ADD.items():
        out[key] = [*out[key], *(item for other in more for item in out[other])]
    return out


def middle(element):
    """正中の骨（椎骨・胸骨・後頭骨など、左右で1つの部品）か"""
    lo, hi = META["parts"][element]["bounds"]
    return lo[0] < -0.004 and hi[0] > 0.004


def bone_part(bone, at):
    """まとめた骨の語（肋骨など）のうち、点 at にいちばん近い部品"""
    best, gap = None, 9
    for e in elements_of(bone, "all"):
        lo, hi = (np.array(x) for x in META["parts"][e]["bounds"])
        if np.linalg.norm(np.maximum(np.maximum(lo - at, at - hi), 0)) > min(gap, 0.02):
            continue
        d = cKDTree(load(e)[0]).query(at)[0]
        if d < gap:
            best, gap = e, d
    return best


def strands(balls, link=0):
    """球の中心を、近いものどうし結んだ点の並び（球の並びを帯にする）。link: これより近ければ、離れていても結ぶ"""
    c = np.array([b[1:4] for b in balls], float)
    r = np.array([b[4] for b in balls], float)
    pts, rad = [c], [r]
    done = {0}
    while len(done) < len(c):
        rest = [i for i in range(len(c)) if i not in done]
        d, a, b = min((np.linalg.norm(c[i] - c[j]), i, j) for i in done for j in rest)
        if d < max(3.6 * max(r[a], r[b]), link):
            t = np.linspace(0, 1, max(2, int(d / 0.001)))[:, None]
            pts.append(c[a] * (1 - t) + c[b] * t)
            rad.append(np.full(len(t), min(r[a], r[b])))
        done.add(b)
    return np.concatenate(pts), np.concatenate(rad)


def pin_mask(s, pid):
    """面のピン（areas.py の格子）・区域・丸の範囲の中の点"""
    file = os.path.join(RAW, "fields", pid + ".npz")
    if os.path.exists(file):
        g = np.load(file)
        q = np.round((s.v - g["lo"]) / float(g["h"])).astype(int)
        ok = ((q >= 0) & (q < g["dims"])).all(1)
        m = np.zeros(len(s.v), bool)
        m[ok] = g["data"][tuple(q[ok].T)] > 128
        if np.linalg.norm(g["face"]) > 0:
            m &= s.n @ g["face"] > -0.3
        return m
    p = PINS[pid]
    if "region" in p:
        m = np.linalg.norm(s.v - np.array(p["region"]["c"]), axis=1) < p["region"]["r"]
        for x, y, z, w in p["region"]["cut"]:
            m &= s.v @ np.array([x, y, z]) + w > 0
        return m
    m = cKDTree(np.array(p["at"], float)).query(s.v)[0] < p["r"]
    return m & (s.n @ np.array(p["n"], float) > -0.3) if p.get("n") else m


def apart(element, items):
    """同じ骨に付く面のうち、向きが逆のもの（肩甲骨の前の肩甲下筋と後ろの棘下筋など）・離れたものを別々に作る組。
    一緒に作ると、薄い骨の表と裏が混ざって縁が欠け、離れているほど粗くなる"""
    patches = [i for i in items if i[0] == "patch"]
    rest = [i for i in items if i[0] != "patch"]
    if len(patches) < 2:
        return [items]
    v, f = load(element)[:2]
    tree, n = cKDTree(v), normals(v, f)
    fold = middle(element)
    groups = []
    for item in patches:
        p = np.array(item[1]["positions"], float).reshape(-1, 3)
        d, i = tree.query(p)
        if d.min() > 0.012:  # 反対側の骨に付く面
            continue
        face = n[i].mean(0)
        if fold:  # 正中の骨では、左の面を右へ写して、左右の組を1つにする（region が両側へ写す）
            side = np.sign(p[:, 0].mean()) or 1
            p, face = p * [-side, 1, 1], face * [-side, 1, 1]
        joined = [g for g in groups if any(d @ face > 0 and cKDTree(q).query(p)[0].min() < 0.009 for q, d, _ in g)]
        one = [(p, face, item)]
        for g in joined:
            one += g
            groups.remove(g)
        groups.append(one)
    out = [[item for _, _, item in g] for g in groups]
    return out + ([rest] if rest else [])


def regions(key, element, items):
    """1つの骨の上の範囲。面と、縁からの距離の組（正中の骨で、真ん中をまたがない付着は、右と左の2つ）"""
    mid = middle(element)
    pts, rad, pins = [], [], []
    for kind, x in items:
        if kind == "patch":
            v = np.array(x["positions"], float).reshape(-1, 3)
            f = np.array(x["indices"], int).reshape(-1, 3)
            v, f = refine(v, f, 0.0012, lambda m, l: np.ones(len(m), bool))
            v = np.concatenate([v, v[f].mean(1)]) if len(f) else v
            pts.append(v)
            rad.append(np.zeros(len(v)))
        elif kind == "pin":
            pins.append(x)
    balls = [x for kind, x in items if kind == "ball"]
    if balls:
        v, r = strands(balls, LINK.get(key, 0))
        pts.append(v)
        rad.append(np.maximum(r - 0.0012, 0.0022))
    if pins:
        for pid in pins:
            v = np.array(PINS[pid]["at"], float)
            file = os.path.join(RAW, "fields", pid + ".npz")
            r = float(np.load(file)["r"]) if os.path.exists(file) else PINS[pid].get("region", PINS[pid])["r"]
            c = np.load(file)["c"] if os.path.exists(file) else np.array(PINS[pid]["region"]["c"]) if "region" in PINS[pid] else v.mean(0)
            around = c + r * np.array([[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]])
            if not pts:
                pts.append(np.zeros((0, 3)))
                rad.append(np.zeros(0))
            pins_around = around
            pts_box = pins_around
    p, r = (np.concatenate(pts), np.concatenate(rad)) if pts else (np.zeros((0, 3)), np.zeros(0))
    if key in SHIFT:
        p = p + np.array(SHIFT[key])
    box = np.concatenate([p, pts_box]) if pins else p
    fill = max([x["fill"] for kind, x in items if kind == "patch"], default=0)
    if not mid:
        return [region(element, p, r, box, pins, False, fill)]
    # 正中の骨では、左右両側を同じように示す（元の形が片側だけ・両側のどちらでも）
    right = lambda x: np.stack([-np.abs(x[:, 0]), x[:, 1], x[:, 2]], 1)
    left = lambda x: right(x) * [-1, 1, 1]
    if box[:, 0].size and right(box)[:, 0].max() < -0.004:
        return [region(element, side(p), r, side(box), pins, True, fill) for side in (right, left)]
    return [region(element, np.concatenate([right(p), left(p)]), np.concatenate([r, r]), np.concatenate([right(box), left(box)]), pins, True, fill)]


def filled(s, q, qn, fill):
    """点の並び q を、面の向きへ平らにした図の上でふさぐ（幅 fill まで）。骨の面の上でふさぐと、骨の縁の近くの範囲まで縮んでしまうので"""
    from scipy.ndimage import distance_transform_edt as edt
    up = qn.mean(0) / np.linalg.norm(qn.mean(0))
    a = np.cross(up, [0, 1, 0] if abs(up[1]) < 0.9 else [1, 0, 0])
    a /= np.linalg.norm(a)
    flat = np.stack([a, np.cross(up, a)], 1)
    step = 0.0005
    lo = (q @ flat).min(0) - 2 * fill
    n = np.ceil(((q @ flat).max(0) + 2 * fill - lo) / step).astype(int) + 1
    grid = np.ones(n, bool)
    grid[tuple(np.round((q @ flat - lo) / step).astype(int).T)] = False
    shape = edt(edt(grid) * step < fill) * step > fill - 0.001
    at = np.round((s.v @ flat - lo) / step).astype(int)
    ok = ((at >= 0) & (at < n)).all(1) & (s.n @ up > 0.1) & (cKDTree(q).query(s.v)[0] < 2 * fill)
    out = np.zeros(len(s.v), bool)
    out[ok] = shape[tuple(at[ok].T)]
    # ここで決めた範囲は、このあと縮める分だけ先に広げておく
    edge = cKDTree(s.v[out]).query(s.v)[0]
    return edge < CLOSE - KEEP


def region(element, p, r, box, pins, mid, fill=0):
    center = (box.min(0) + box.max(0)) / 2
    reach = np.linalg.norm(box - center, axis=1).max() + CLOSE + 0.006
    span = max(reach * 2, 0.01)
    s = Surface([element], center, reach, float(np.clip(span / 70, 0.0004, 0.0013)), None)
    inside = np.zeros(len(s.v), bool)
    if len(p):
        # 骨の面のいちばん近い点へ写す。薄い骨（肩甲骨・腸骨）の裏へ回らないように、写した点と同じ向きの面だけに広げる
        d, i = cKDTree(s.v).query(p)
        ok = d < 0.012
        q, qn, qr = s.v[i[ok]], s.n[i[ok]], r[ok]
        if not len(q):
            return s, None
        tree = cKDTree(q)
        near, j = tree.query(s.v, k=min(12, len(q)))
        near, j = near.reshape(len(s.v), -1), j.reshape(len(s.v), -1)
        facing = np.einsum("ij,ikj->ik", s.n, qn[j]) > 0.1
        gap = np.where(facing, near - qr[j], 9).min(1)
        inside |= gap < CLOSE
        if fill:
            inside |= filled(s, q, qn, fill)
    for pid in pins:
        inside |= pin_mask(s, pid) | (mid and pin_mask_mirror(s, pid))
    if not inside.any():
        return s, None
    wide = s.border(np.where(inside, 1e-3, -1e-3)) if len(p) else None
    value = wide - (CLOSE - KEEP) if len(p) else s.border(np.where(inside, 1e-3, -1e-3))
    if not (value > 0).any():
        value = wide - CLOSE * 0.4
    value = soften(s, value, max(0.0011, s.limit * 1.4))
    if wide is not None and ((value > 0).sum() < inside.sum() * 0.12 or value.max() < 0.0009):
        # 細い骨（舌骨など）では、ふくらませた範囲が骨を1周して縮め戻しで消えるので、縮める幅を小さくする
        value = soften(s, wide - wide.max() * 0.45, 0.0011)
    return s, clean(s, value)


def pin_mask_mirror(s, pid):
    t = type("Mirror", (), {})()
    t.v, t.n = s.v * [-1, 1, 1], s.n * [-1, 1, 1]
    return pin_mask(t, pid)


def clean(s, value):
    """離れた小さなかけらを捨て、囲まれて残った穴をうめる"""
    import scipy.sparse as sp
    mask = value > 0
    if not mask.any():
        return None
    sel = mask[s.e[:, 0]] & mask[s.e[:, 1]]
    n = len(s.v)
    g = sp.coo_matrix((np.ones(sel.sum()), (s.e[sel, 0], s.e[sel, 1])), shape=(n, n))
    _, lab = sp.csgraph.connected_components(g, directed=False)
    tri = np.linalg.norm(np.cross(s.v[s.f[:, 1]] - s.v[s.f[:, 0]], s.v[s.f[:, 2]] - s.v[s.f[:, 0]]), axis=1) / 2
    whole = mask[s.f].all(1)
    size = np.bincount(lab[s.f[whole, 0]], tri[whole], minlength=lab.max() + 1)
    small = (size < size.max() * 0.06) | (size < 4e-6)
    small[size.argmax()] = False
    value = np.where(mask & small[lab], np.minimum(-value, -1e-3), value)
    hole = s.holes(value > 0)
    if hole.any():
        value = s.border(np.where((value > 0) | hole, 1e-3, -1e-3))
        value = soften(s, value, max(0.0009, s.limit))
    return value


def size_of(s, value):
    """格子の1目の大きさ"""
    tri = np.linalg.norm(np.cross(s.v[s.f[:, 1]] - s.v[s.f[:, 0]], s.v[s.f[:, 2]] - s.v[s.f[:, 0]]), axis=1) / 2
    area = tri[(value > 0)[s.f].any(1)].sum()
    return area, float(np.clip(area ** 0.5 / 34, 0.0004, 0.0011))


def together(found):
    """左右の2つが1つの格子に入る大きさなら、まとめる（アプリが1度に塗れる格子の数に限りがあるので）"""
    if len(found) < 2:
        return found
    (a, x), (b, y) = found
    t = type("Both", (), {})()
    t.v, t.n = np.concatenate([a.v, b.v]), np.concatenate([a.n, b.n])
    t.f, t.limit = np.concatenate([a.f, b.f + len(a.v)]), max(a.limit, b.limit)
    # 左右の面は真ん中で重なる。同じ場所に「中」と「外」の両方の値が残ると、混ざって範囲が消えるので、大きい方にそろえる
    def shared(v, mine, other_v, other):
        d, i = cKDTree(other_v).query(v)
        return np.where(d < t.limit, np.maximum(mine, other[i]), mine)
    value = np.concatenate([shared(a.v, x, b.v, y), shared(b.v, y, a.v, x)])
    box = np.ptp(t.v[value > 0], axis=0) + 0.0048
    return [(t, value)] if np.prod(np.ceil(box / 0.0005) + 1) < CELLS else found


def tiles(s, value, fold, element):
    """範囲を、1つ CELLS 点までの格子に分けて書く"""
    inside = value > 0
    v = s.v[inside]
    area, h = size_of(s, value)
    if type(s).__name__ == "Both":
        h = max(h, 0.0005)
    pad = 0.0024
    out = []
    # 左の骨の面にも同じ範囲を写しておく（areas.py の both_sides）
    m, worth = both_sides(s, value, [element]) if fold else (s, value)
    v = m.v[worth > 0]

    def cut(lo, hi):
        got = ((v >= lo) & (v <= hi)).all(1)
        if not got.any():
            return
        lo, hi = np.maximum(lo, v[got].min(0) - pad), np.minimum(hi, v[got].max(0) + pad)
        dims = np.ceil((hi - lo) / h).astype(int) + 1
        if np.prod(dims) > CELLS or dims.max() > 250:
            k = int(dims.argmax())
            m = (lo[k] + hi[k]) / 2
            a, b = hi.copy(), lo.copy()
            a[k], b[k] = m + h, m - h
            cut(lo, a)
            cut(b, hi)
            return
        out.append(one(lo, np.maximum(dims, 2)))

    def one(lo, dims):
        hi = lo + h * (dims - 1)
        here = (worth > 0) & (m.v >= lo - h).all(1) & (m.v <= hi + h).all(1)
        face = m.n[here].mean(0)
        length = np.linalg.norm(face)
        face = face / length if length > 0.6 else None
        use = (m.v > lo - 4 * h).all(1) & (m.v < hi + 4 * h).all(1)
        if face is not None:
            use &= m.n @ face > -0.25
        g = np.stack(np.meshgrid(*[lo[k] + h * np.arange(dims[k]) for k in range(3)], indexing="ij"), -1).reshape(-1, 3)
        dist, idx = cKDTree(m.v[use]).query(g, k=4)
        w = 1 / (dist + h * 0.15) ** 2
        x = (worth[use][idx] * w).sum(1) / w.sum(1)
        limit = max(4 * h, 0.0032)
        far = dist[:, 0] > max(1.9 * h, s.limit * 1.15)
        q = np.clip(np.round(x / limit * 127) + 128, 1, 255).astype(np.uint8)
        q[far] = 1
        c = (m.v[here].min(0) + m.v[here].max(0)) / 2
        r = np.linalg.norm(m.v[here] - c, axis=1).max()
        return dict(lo=lo, h=h, dims=dims, limit=limit, data=q.reshape(dims), c=c, r=r, face=np.zeros(3) if face is None else face, fold=fold, area=area)

    cut(v.min(0) - pad, v.max(0) + pad)
    return out


def job(item):
    key, items = item
    t = time.time()
    try:
        by = {}
        for kind, x in items:
            es = x["elements"] if kind == "patch" else [bone_part(x[0], np.array(x[1:4]))] if kind == "ball" else elements_of(TERMS[x]["of"] if x in TERMS and TERMS[x].get("of") else x)
            if kind == "pin":
                es = [bone_part(TERMS[x]["of"], np.array(PINS[x]["at"][0]))]
            for e in es:
                if e:
                    by.setdefault(e, []).append((kind, x))
        got, notes, size = [], [], 0
        for e, list_ in by.items():
            for group in apart(e, list_):
                found = [(s, x) for s, x in regions(key, e, group) if x is not None and (x > 0).any()]
                if not found:
                    notes.append(f"{e} に範囲が無い")
                for s, value in together(found):
                    part = tiles(s, value, not middle(e), e)
                    size += part[0]["area"]
                    got += part
        if not got:
            return f"✗ {key}: 範囲が無い {notes}"
        os.makedirs(OUT, exist_ok=True)
        np.savez_compressed(os.path.join(OUT, key + ".npz"), n=len(got), **{f"{k}_{i}": v for i, g in enumerate(got) for k, v in g.items()})
        return f"{key}: 骨 {len(by)}・格子 {len(got)}・{size * 1e6:.0f}mm² {time.time() - t:.1f}s {' '.join(notes)}"
    except Exception as e:  # 1つの失敗で止めない
        import traceback
        return f"✗ {key}: {type(e).__name__} {e} {traceback.format_exc().splitlines()[-3]}"


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--only")
    a.add_argument("--jobs", type=int, default=6)
    o = a.parse_args()
    items = sources()
    if o.only:
        items = {k: v for k, v in items.items() if k in o.only.split(",")}
    elif os.path.isdir(OUT):
        for f in os.listdir(OUT):
            os.remove(os.path.join(OUT, f))
    t = time.time()
    with ProcessPoolExecutor(o.jobs) as ex:
        for done in as_completed([ex.submit(job, i) for i in sorted(items.items(), key=lambda i: -len(i[1]))]):
            print(done.result(), flush=True)
    print(f"{len(items)}件 {time.time() - t:.0f}秒")


if __name__ == "__main__":
    main()
