"""面のピンの規則（scripts/areas/areas.py が読む）。座標はモデル座標（m・上が +y・前が +z・本人の右が −x）。

指定（spec）: 札の種を置く所
  "pin"            その部位の球の中（seed 倍の半径）
  ((x,y,z), r)     その点から r の中
  {…}              書いた条件をすべて満たす所:
    cut: [(向き, 点), …] 面の表側   face: 向き, cos: なす角の余弦の下限（既定 0.7）
    near: [語か部品], gap: m       相手の形から gap より近い所（"auto" なら、ピンの所の近さ＋2mm）
    far: [語], beyond: m           相手の形から beyond より遠い所
    within: m                      ピンから m の中       beyond_pin: m  ピンから m より遠い所
    along: [点…], r: m             折れ線から r の中（細長い粗面など）   off: [点…], r: m  折れ線から r より遠い所
    hole: 点か "pin", r: m         穴の内側（中心の方を向いた面）   band: m  ピンの輪の面から ±m
RULES: 部位 → { in: [spec…], out: [spec…], kind, beta, size, soft, wrap, on, side, shell }。in を書かなければピンの球から自動で求める
  kind  up=根もとのくびれで切る  down=縁の稜で切る  both=どちらでも  none=形を見ない（種の間をなめらかに分ける）
  wrap  True なら面の向きを見ない（管の器官を1周ぐるりと塗る）
  fill  True なら、範囲の中に残った小さな穴を塗る
GROUPS: 同じ器官の部位を一度に分ける組。seeds: 部位 → [spec…]。"_" で始まる名前は残りの所（塗らない）
AUTO:  球から自動で求めた形が、丸の印より良くなった小さな部位
"""

UP, DOWN, FRONT, BACK, RIGHT, LEFT = (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1), (-1, 0, 0), (1, 0, 0)


def above(y):
    return ((0, 1, 0), (0, y, 0))


def below(y):
    return ((0, -1, 0), (0, y, 0))


def ahead(z):
    return ((0, 0, 1), (0, 0, z))


def behind(z):
    return ((0, 0, -1), (0, 0, z))


def rightof(x):
    """x より本人の右（x が小さい側）"""
    return ((-1, 0, 0), (x, 0, 0))


def leftof(x):
    return ((1, 0, 0), (x, 0, 0))


def cuts(*c):
    return {"cut": list(c)}


def between(axis, origin, a, b):
    """軸の向きに origin から a〜b の間"""
    n = sum(v * v for v in axis) ** 0.5
    u = [v / n for v in axis]
    p = lambda t: tuple(o + v * t for o, v in zip(origin, u))
    return cuts((tuple(u), p(a)), (tuple(-v for v in u), p(b)))


def contact(*terms, gap="auto", **more):
    return {"near": list(terms), "gap": gap, **more}


# 胃: 噴門切痕の高さより上が胃底。角切痕から大弯へ、胃の軸に直角な面で胃体と幽門洞を分ける
_NOTCH = 1.1365
_CARDIA = (0.0182, 1.124, 0.1165)  # 食道がつながる口の中心
_ANG = ((0.74, 0.67, 0), (0.0255, 1.084, 0.18))
_ANG_ = ((-0.74, -0.67, 0), (0.0245, 1.083, 0.18))
# 胆嚢の軸（底→頚）
_GB, _GB0 = (0.35, 0.64, -0.68), (-0.053, 1.054, 0.176)
# 寛骨: 寛骨臼の中で3つの骨が合う線の高さ
_ILIUM = ((0, 0.943, 0.333), (0, 0.8235, 0.0845))
_NOT_ILIUM = ((0, -0.943, -0.333), (0, 0.8215, 0.0845))
# 下顎骨: 体と枝の境。いちばん後ろの大臼歯のすぐ後ろ（枝の前の縁の下の端）から、下顎角の前のくぼみへ引いた面。
# 前は斜めの向きが逆で、筋突起の先まで「下顎体」「歯槽部」に入っていた
_RAMUS = ((0, 0.853, -0.522), (0, 1.4585, 0.1362))
_NOT_RAMUS = ((0, -0.853, 0.522), (0, 1.4575, 0.1368))
# 側頭骨: 鱗部と乳突部の境（頭頂切痕から外耳孔の後ろの縁へ、斜めに下りる線）
_SQUAMA, _MASTOID = ((0, 0.625, 0.78), (0, 1.5280, 0.0625)), ((0, -0.625, -0.78), (0, 1.5272, 0.0615))
# 舌: 分界溝（V字）
_V1, _V2 = ((0.72, 0, -1), (0, 0, 0.1235)), ((-0.72, 0, -1), (0, 0, 0.1235))
_V1_, _V2_ = ((-0.72, 0, 1), (0, 0, 0.1245)), ((0.72, 0, 1), (0, 0, 0.1245))

# 鳥距溝の底に沿う点（後頭極から、頭頂後頭溝と合う所まで。lines.py の calcarine-sulcus から）
_CALCARINE = [(-0.0027, 1.5435, -0.0037), (-0.0021, 1.546, 0.002), (-0.0016, 1.5478, 0.0075), (-0.0013, 1.5492, 0.0126), (-0.0011, 1.551, 0.018)]
_MEDIAL = ((-0.6, 0.8, 0), (-0.02, 1.572, 0))  # 帯状回より上・外側
# 菱形窩の4つの辺（中心の高さ 1.5075。k 倍に広げられる）
def _RHOMB(k):
    w, up, down = 0.0115 * k, 0.0185 * k, 0.0150 * k
    return [((-s / w, -v / h, 0), (s * w, 1.5075, 0)) for s in (-1, 1) for v, h in ((1, up), (-1, down))]


# 左だけにある部位（右の形で求めて、左へ写す）
LEFT_ONLY = {"broca-area", "wernicke-area"}

GROUPS = {
    # 甲状腺: 気管の側面（正中から 10.5mm）で峡部と葉を分け、峡部の上の縁より上の細い所が錐体葉（scripts/thyroid/thyroid.py の ISTHMUS_Y・PYRAMID_TOP）
    "thyroid-gland": {"on": ["thyroid-gland"], "side": "all", "kind": "none", "seeds": {
        "right-lobe-of-thyroid": [cuts(rightof(-0.0125))],
        "left-lobe-of-thyroid": [cuts(leftof(0.0110))],
        "isthmus-of-thyroid": [cuts(leftof(-0.0092), rightof(0.0078), below(1.3835))],
        "pyramidal-lobe": [cuts(leftof(-0.0040), rightof(0.0080), above(1.3862))],
    }},
    "stomach": {"on": ["stomach"], "seeds": {
        "cardia": [(_CARDIA, 0.0165)],
        "fundus-of-stomach": [{"cut": [above(_NOTCH + 0.0005)], "beyond_of": (_CARDIA, 0.0175)}],
        "body-of-stomach": [{"cut": [below(_NOTCH - 0.0005), _ANG], "beyond_of": (_CARDIA, 0.0175)}],
        "pyloric-antrum": [cuts(_ANG_, leftof(0.0025))],
        "pyloric-canal": [cuts(rightof(0.0015), leftof(-0.0175))],
        "pylorus": [cuts(rightof(-0.0185))]}},
    "duodenum": {"on": ["duodenum"], "seeds": {
        "superior-part-of-duodenum": [cuts(above(1.0565))],
        "descending-part-of-duodenum": [cuts(below(1.0555), above(1.0035), rightof(-0.044))],
        "horizontal-part-of-duodenum": [cuts(below(1.03), leftof(-0.0425), rightof(-0.0165)), cuts(below(0.994), rightof(-0.0165))],
        "ascending-part-of-duodenum": [cuts(leftof(-0.0155))]}},
    "pancreas": {"on": ["pancreas"], "seeds": {
        "uncinate-process": [cuts(below(1.0265), leftof(-0.0225))],
        "head-of-pancreas": [cuts(rightof(-0.0235)), cuts(rightof(-0.0125), above(1.0275))],
        "neck-of-pancreas": [cuts(leftof(-0.0115), rightof(0.0055), above(1.0275))],
        "body-of-pancreas": [cuts(leftof(0.0065), rightof(0.0465), above(1.0275))],
        "tail-of-pancreas": [cuts(leftof(0.0475))]}},
    "gallbladder": {"on": ["gallbladder"], "seeds": {
        "fundus-of-gallbladder": [between(_GB, _GB0, -1, 0.0085)],
        "body-of-gallbladder": [between(_GB, _GB0, 0.0095, 0.0345)],
        "neck-of-gallbladder": [between(_GB, _GB0, 0.0355, 1)]}},
    "bladder": {"on": ["XB_urinary_bladder"], "side": "all", "kind": "none", "seeds": {
        "apex-of-bladder": [cuts(ahead(0.1165))],
        "neck-of-bladder": [cuts(below(0.7955))],
        "fundus-of-bladder": [{"face": (0, -0.15, -1), "cos": 0.55, "cut": [behind(0.075), above(0.797)]}],
        "body-of-bladder": [cuts(behind(0.115), ahead(0.079), above(0.797)), {"face": UP, "cos": 0.6, "cut": [behind(0.115)]}]}},
    "liver": {"on": ["liver"], "side": "all", "kind": "down", "shell": True, "seeds": {
        "diaphragmatic-surface-of-liver": [{"face": (-0.2, 1, 0.5), "cos": 0.45}, {"face": RIGHT, "cos": 0.6}, {"face": FRONT, "cos": 0.6}, contact("diaphragm", gap=0.004)],
        "visceral-surface-of-liver": [{"face": (0.35, -0.75, -0.55), "cos": 0.72, "far": ["diaphragm"], "beyond": 0.012}]}},
    "right-lung": {"on": ["lung"], "kind": "down", "shell": True, "beta": 10, "soft": 0.006, "seeds": {
        "apex-of-lung": [cuts(above(1.327))],
        "base-of-lung": [{"face": DOWN, "cos": 0.3, "cut": [below(1.212)]}],
        "costal-surface-of-lung": [{"face": RIGHT, "cos": 0.55, "cut": [below(1.325)]}, {"face": BACK, "cos": 0.7, "cut": [below(1.325), rightof(-0.03)]}, {"face": FRONT, "cos": 0.8, "cut": [below(1.325), rightof(-0.03)]}],
        "mediastinal-surface-of-lung": [{"face": LEFT, "cos": 0.6, "cut": [below(1.325)]}]}},
    "heart": {"on": ["heart"], "side": "all", "shell": "hull", "thick": 0.0034, "kind": "none", "seeds": {
        "sternocostal-surface-of-heart": [{"face": (-0.1, 0.25, 1), "cos": 0.75}],
        "diaphragmatic-surface-of-heart": [{"face": (0, -1, -0.15), "cos": 0.72}],
        "left-pulmonary-surface-of-heart": [{"face": (1, 0.25, -0.1), "cos": 0.72}],
        "right-pulmonary-surface-of-heart": [{"face": (-1, 0.05, 0.1), "cos": 0.75}],
        "base-of-heart": [{"face": (0.05, 0.2, -1), "cos": 0.72, "cut": [above(1.203), rightof(0.046), leftof(-0.024)]}],
        "_vessels": [cuts(above(1.266)), cuts(above(1.257), rightof(-0.008), behind(0.13))],
        "_wall": [{"face": (0.8, 0, -1), "cos": 0.8, "cut": [leftof(0.052), below(1.24)]}]}},
    "tongue": {"on": ["tongue"], "seeds": {
        "root-of-tongue": [cuts(_V1), cuts(_V2)],
        "apex-of-tongue": [cuts(ahead(0.1605))],
        "body-of-tongue": [cuts(_V1_, _V2_, behind(0.1595))]}},
    "scapula-back": {"on": ["scapula"], "kind": "both", "beta": 16, "limit": 0.0016, "seeds": {
        "infraspinous-fossa": [{"face": (-0.25, 0.1, -1), "cos": 0.8, "cut": [((-0.3, -1, 0), (-0.061, 1.288, 0)), above(1.205), rightof(-0.066), ((0.79, 0.61, 0), (-0.122, 1.247, 0))]}],
        "supraspinous-fossa": ["pin", {"face": (0, 0.55, -0.8), "cos": 0.6, "cut": [((0.35, 1, 0), (-0.09, 1.3225, 0)), leftof(-0.128), below(1.342)]}],
        "spine-of-scapula": ["pin", ((-0.066, 1.302, 0.008), 0.006), ((-0.083, 1.309, 0.004), 0.007), ((-0.1, 1.316, 0.003), 0.007), ((-0.12, 1.323, 0.008), 0.007), ((-0.132, 1.331, 0.024), 0.006)],
        "_acromion": [cuts(rightof(-0.142))],
        "_coracoid": [cuts(ahead(0.0575), above(1.3185))],
        "_front": [{"face": (0.2, 0, 1), "cos": 0.45}]}},
    "hip-bones": {"on": ["hip-bone"], "seeds": {
        "ilium": [cuts(_ILIUM, behind(0.1015)), cuts(above(0.845))],
        "ischium": [cuts(_NOT_ILIUM, behind(0.0845))],
        "pubis": [cuts(_NOT_ILIUM, ahead(0.0855)), cuts(ahead(0.1035), below(0.843))]}},
    "temporal": {"on": ["temporal-bone"], "kind": "both", "beta": 10, "seeds": {
        "squamous-part-of-temporal-bone": [cuts(above(1.519), rightof(-0.053), _SQUAMA), {"face": RIGHT, "cos": 0.6, "cut": [above(1.513), _SQUAMA]}, cuts(ahead(0.1), leftof(-0.0545), above(1.5045))],
        "petrous-part-of-temporal-bone": [cuts(leftof(-0.0345), above(1.497)), {"face": (0.3, 1, 0), "cos": 0.6, "cut": [leftof(-0.05), behind(0.1), ahead(0.0675)]}, {"face": (0.7, 0, -0.7), "cos": 0.7, "cut": [leftof(-0.047), above(1.5), ahead(0.0675)]}],
        "tympanic-part-of-temporal-bone": [((-0.0485, 1.4965, 0.0875), 0.005)],
        "_mastoid": [cuts(_MASTOID, rightof(-0.047)), cuts(behind(0.0625)), cuts(below(1.493), behind(0.07))],
        "_styloid": [cuts(below(1.4935), ahead(0.079), leftof(-0.0465), rightof(-0.034))],
        "zygomatic-process-of-temporal-bone": [cuts(ahead(0.108), rightof(-0.0565))]}},
    "occipital": {"on": ["occipital-bone"], "side": "all", "seeds": {
        "basilar-part-of-occipital-bone": [cuts(ahead(0.0795))],
        "lateral-part-of-occipital-bone": [cuts(behind(0.0785), ahead(0.0425), below(1.505))],
        "squamous-part-of-occipital-bone": [cuts(behind(0.0415)), cuts(above(1.51), behind(0.075))]}},
    "sphenoid": {"on": ["sphenoid-bone"], "side": "all", "kind": "both", "beta": 8, "seeds": {
        "body-of-sphenoid": [cuts(rightof(0.011), leftof(-0.011), above(1.503), behind(0.129))],
        "lesser-wing-of-sphenoid": ["pin", cuts(above(1.5275), rightof(-0.012), leftof(-0.036), behind(0.132))],
        "greater-wing-of-sphenoid": [cuts(rightof(-0.0235), above(1.501), below(1.524)), cuts(rightof(-0.04), above(1.501))],
        "pterygoid-process": [cuts(below(1.4985), rightof(-0.004), leftof(-0.03))],
        "_left": [cuts(leftof(0.0135))]}},
    "maxilla": {"on": ["maxilla"], "kind": "both", "beta": 8, "seeds": {
        "frontal-process-of-maxilla": [cuts(above(1.5045), leftof(-0.0165), ahead(0.16))],
        "zygomatic-process-of-maxilla": [cuts(rightof(-0.0395))],
        "palatine-process-of-maxilla": [cuts(leftof(-0.0145), behind(0.1665), below(1.484))],
        "alveolar-process": [cuts(below(1.4725), rightof(-0.0165)), cuts(below(1.4725), ahead(0.168))],
        "body-of-maxilla": [cuts(above(1.4805), rightof(-0.0185), leftof(-0.0375))]}},
    "mandible": {"on": ["mandible"], "side": "all", "seeds": {
        "ramus-of-mandible": [cuts(_RAMUS)],
        "body-of-mandible": [cuts(_NOT_RAMUS)]}},
    "rib": {"on": ["body-of-rib"], "seeds": {
        "head-of-rib": [cuts(leftof(-0.0205))],
        "neck-of-rib": [cuts(rightof(-0.0215), leftof(-0.0325))],
        "tubercle-of-rib": [{"cut": [rightof(-0.0335), leftof(-0.0445)], "face": (-0.1, 0.2, -1), "cos": -0.1}],
        "body-of-rib": [cuts(rightof(-0.0455))],
        "_under": [{"cut": [rightof(-0.0335), leftof(-0.0445)], "face": (0, -0.2, 1), "cos": 0.35}]}},
    "epididymis": {"on": ["epididymis"], "seeds": {
        "head-of-epididymis": [cuts(above(0.7165))],
        "body-of-epididymis": [cuts(below(0.7155), above(0.7065))],
        "tail-of-epididymis": [cuts(below(0.7055))]}},
    "kidney-faces": {"on": ["ZK_cortex_r", "ZK_cortex_l"], "side": "all", "kind": "none", "one": False, "seeds": {
        "anterior-surface-of-kidney": [{"face": (-0.35, 0.1, 1), "cos": 0.55, "cut": [rightof(0)]}, {"face": (0.35, 0.1, 1), "cos": 0.55, "cut": [leftof(0)]}],
        "posterior-surface-of-kidney": [{"face": (0.35, 0.1, -1), "cos": 0.55, "cut": [rightof(0)]}, {"face": (-0.35, 0.1, -1), "cos": 0.55, "cut": [leftof(0)]}]}},
    # 男性の尿道: 前立腺の尖（高さ 0.7768）と、尿道球へ入る所（前後 0.109）で分ける
    "urethra": {"on": ["FJ3148"], "side": "all", "kind": "none", "seeds": {
        "prostatic-urethra": [cuts(above(0.7771), behind(0.095))],
        "membranous-urethra": [cuts(below(0.7763), behind(0.1085))],
        "spongy-urethra": [cuts(ahead(0.1095))]}},
    "cerebellum": {"on": ["cerebellum"], "kind": "up", "beta": 8, "seeds": {
        "flocculus": ["pin"],
        "tonsil-of-cerebellum": ["pin", ((-0.012, 1.4905, 0.05), 0.006)],
        "cerebellar-hemisphere": [cuts(rightof(-0.0165), below(1.6), behind(0.046)), cuts(rightof(-0.031))],
        "vermis-of-cerebellum": [cuts(leftof(-0.0065), above(1.5)), cuts(leftof(-0.0045))]}},
    # 脳の回: Allen の脳地図（人が1つずつ区分けした3D。HRA の brain-male.glb）を大脳の形に合わせて写した札を種にする（brain.py）
    "gyri": {"on": ["cerebrum"], "shell": True, "kind": "up", "beta": 8, "limit": 0.0021, "labels": "brain", "seeds": {
        "precuneus": ["label:precuneus"],
        "cuneus": ["label:cuneus"],
        "lingual-gyrus": ["label:lingual_gyrus_medial_occipitotemporal_gyrus"],
        "paracentral-lobule": ["label:paracentral_lobule_rostral_part", "label:paracentral_lobule_caudal_part"],
        "straight-gyrus": ["label:gyrus_rectus_straight_gyrus"],
        "opercular-part-of-inferior-frontal-gyrus": ["pin", "label:inferior_frontal_gyrus_opercular_part", ((-0.0565, 1.572, 0.1115), 0.007)],
        "triangular-part-of-inferior-frontal-gyrus": ["pin", "label:inferior_frontal_gyrus_triangular_part"],
        "occipital-pole": ["label:occipital_pole"],
        "transverse-temporal-gyri": ["label:transverse_temporal_gyrus_Heschls_gyrus"],
        "_rest": ["label:*"]}},
    # 大脳皮質の野（ブロードマンの野）: Allen の回の札から。一次運動野＝中心前回と中心傍小葉の前、一次体性感覚野＝中心後回と中心傍小葉の後ろ、
    # 運動前野＝その前の上・中前頭回の外側面（中心前回から 14mm）、ブローカ野＝弁蓋部と三角部、ウェルニッケ野＝上側頭回の後ろ3分の1と側頭平面、
    # 一次聴覚野＝横側頭回、一次視覚野＝鳥距溝の上下 8mm。ブローカ野・ウェルニッケ野は左だけ（LEFT_ONLY）
    "cortex-areas": {"on": ["cerebrum"], "shell": True, "kind": "up", "beta": 5, "limit": 0.0021, "labels": "brain",
                     # 側脳室の壁（内側の奥の面）へはみ出さないように
                     "clip": {"broca-area": [rightof(-0.031)], "primary-auditory-cortex": [rightof(-0.03)], "wernicke-area": [rightof(-0.035)],
                              "primary-motor-cortex": [_MEDIAL], "primary-somatosensory-cortex": [_MEDIAL], "premotor-cortex": [_MEDIAL]}, "seeds": {
        "primary-visual-cortex": [((x, y, z), 0.0075) for x, y, z in _CALCARINE],
        "primary-motor-cortex": ["label:primary_motor_cortex", "label:paracentral_lobule_rostral_part"],
        "primary-somatosensory-cortex": ["label:postcentral_gyrus", "label:paracentral_lobule_caudal_part"],
        "premotor-cortex": [{"label": ["superior_frontal_gyrus", "middle_frontal_gyrus"], "near_label": ("primary_motor_cortex", 0.014), "cut": [rightof(-0.014)]}],
        "broca-area": ["label:inferior_frontal_gyrus_opercular_part", "label:inferior_frontal_gyrus_triangular_part", ((-0.0565, 1.572, 0.1115), 0.007)],
        "primary-auditory-cortex": ["label:transverse_temporal_gyrus_Heschls_gyrus"],
        "wernicke-area": [{"label": ["superior_temporal_gyrus"], "cut": [behind(0.074)]}, {"label": ["planum_temporale"], "cut": [behind(0.072)]}],
        "_rest": ["label:*"]}},
}

_TUBE = {"wrap": True, "kind": "none"}


def tube(r, **more):
    """管の器官の曲がり角など: ピンから r までをぐるりと塗る"""
    return {**_TUBE, "in": [{"within": r * 0.92}], "out": [{"beyond_pin": r * 1.08}], **more}


def face(d, cos=0.6, out=0.25, **more):
    """面全体: 向き d の所を塗り、それ以外の向きを外にする"""
    c = more.pop("cut", [])
    return {"in": [{"face": d, "cos": cos, "cut": c}], "out": [{"face": tuple(-v for v in d), "cos": -out}], "kind": more.pop("kind", "down"), **more}


def touch(*terms, **more):
    """関節面・圧痕: 相手の形に近い所"""
    lo, hi = more.pop("gap", ("auto", "auto+"))
    w = more.pop("within", None)
    out = [{"far": list(terms), "beyond": hi}]
    if w:
        out.append({"beyond_pin": w})
    return {"in": [{"near": list(terms), "gap": lo, **({"within": w * 0.95} if w else {})}], "out": out, "kind": more.pop("kind", "down"), **more}


def strip(points, r, **more):
    """細長い所: 折れ線から r の中"""
    return {"in": [{"along": points, "r": r * 0.92}], "out": [{"off": points, "r": r * 1.08}], "kind": "none", "size": r * 1.6, "face": None, "thick": 0.0016, **more}


def slab(inner, outer, **more):
    """面で切った所をぐるりと塗る: inner の条件の中、outer のどれかに当たれば外"""
    return {**_TUBE, "in": [cuts(*inner)], "out": [cuts(c) for c in outer], **more}


def ends(toward, a, b, **more):
    """骨ごとの端（底・頭など）: 長い軸の a〜b（0〜1。toward の側が 1）をぐるりと塗る"""
    gap = 0.015
    out = [{"part_t": (-9, a - gap), "toward": toward}] if a > 0 else []
    out += [{"part_t": (b + gap, 9), "toward": toward}] if b < 1 else []
    return {**_TUBE, "in": [{"part_t": (a, b), "toward": toward}], "out": out, "parts_all": True, **more}


def hole(r, center="pin", cos=0.35, **more):
    """孔: 中心の方を向いた、ふちの内側の面"""
    return {"in": [{"hole": center, "r": r, "cos": cos + 0.15}], "out": [{"hole_out": center, "r": r * 1.12, "cos": cos - 0.1}], "kind": "none", "wrap": True, **more}


RULES = {
    # 胃・腸・直腸・気管
    "pyloric-part": {**_TUBE, "in": [cuts(_ANG_)], "out": [cuts(_ANG)], "size": 0.02},
    "duodenal-bulb": {**_TUBE, "in": [cuts(above(1.058), leftof(-0.0425))], "out": [cuts(rightof(-0.0435))], "size": 0.012},
    "superior-duodenal-flexure": tube(0.0135),
    "inferior-duodenal-flexure": tube(0.0145),
    "duodenojejunal-flexure": tube(0.0125),
    "left-colic-flexure": tube(0.03), "right-colic-flexure": tube(0.033),
    "rectal-ampulla": {**_TUBE, "in": [cuts(above(0.7865), below(0.8115))], "out": [cuts(below(0.7855)), cuts(above(0.8125))], "size": 0.02},
    "perineal-flexure-of-rectum": tube(0.014),
    "tracheal-bifurcation": tube(0.015),
    "temporal-pole": {"shell": True, "size": 0.015, "kind": "none", "seed": 0.8, "out": 1.2},
    "orbital-part-of-inferior-frontal-gyrus": {"shell": True, "size": 0.012, "kind": "up"},
    "frontal-pole": {"shell": True, "size": 0.014, "kind": "none", "seed": 0.8, "out": 1.2},
    "membranous-wall-of-trachea": face(BACK, 0.75, -0.55, kind="none", size=0.012),
    # 肝臓・肺の圧痕（触れている器官までの近さ）
    "gastric-impression": {**touch("stomach", within=0.07), "shell": True, "size": 0.03},
    "colic-impression": {**touch("colon", within=0.045), "shell": True, "size": 0.018},
    "duodenal-impression": {**touch("duodenum", within=0.03), "shell": True, "size": 0.012},
    "renal-impression": {**touch("ZK_cortex_r", within=0.055), "shell": True, "size": 0.024},
    "suprarenal-impression": {**touch("FJ3129", "FJ3130", within=0.025), "shell": True, "size": 0.01},
    # 食道: 模型では尾状葉にも近いので、尾状葉の側（x < 0.0115）を外して左葉の溝だけにする
    "esophageal-impression": {"in": [{**cuts(leftof(0.0115)), "near": ["esophagus"], "gap": 0.014, "within": 0.0145}], "out": [cuts(rightof(0.0105)), {"far": ["esophagus"], "beyond": 0.0155}, {"beyond_pin": 0.016}], "kind": "none", "shell": True, "size": 0.009},
    "fossa-for-gallbladder": {**touch("gallbladder", within=0.035), "shell": True, "size": 0.012},
    "groove-for-vena-cava": {**touch("inferior-vena-cava", within=0.03, gap=("auto:0.004", "auto:0.007")), "shell": True, "size": 0.012, "fill": True},
    "porta-hepatis": {"size": 0.018, "wrap": True},
    "cardiac-impression": {**touch("epicardium", within=0.06), "shell": True, "size": 0.03},
    "hilum-of-lung": {"shell": True, "size": 0.022, "kind": "none", "seed": 0.8, "out": 1.15},
    # 泌尿・生殖
    "base-of-prostate": face(UP, 0.7, 0, cut=[above(0.784)], size=0.011),
    "apex-of-prostate": {**_TUBE, "in": [cuts(below(0.7765))], "out": [cuts(above(0.7775))], "size": 0.007},
    "root-of-penis": {**_TUBE, "in": [cuts(behind(0.0985))], "out": [cuts(ahead(0.0995))], "size": 0.03, "side": "all", "parts_all": True},
    "body-of-penis": {**_TUBE, "in": [cuts(ahead(0.1005))], "out": [cuts(behind(0.0995))], "size": 0.03, "side": "all", "parts_all": True},
    "crus-of-penis": {**_TUBE, "in": [cuts(behind(0.0935))], "out": [cuts(ahead(0.0945))], "size": 0.012},
    "bulb-of-penis": {**_TUBE, "in": [cuts(behind(0.0935))], "out": [cuts(ahead(0.0945))], "size": 0.012},
    # 舌・口蓋
    "dorsum-of-tongue": {"in": [{"face": UP, "cos": 0.62}], "out": [{"face": UP, "cos": -1, "max": 0.3}], "kind": "none", "size": 0.02},
    # 口蓋突起（上顎骨）と水平板（口蓋骨）の下の面。口蓋骨の錐体突起の下の面は入れない
    "bony-palate": {"in": [{"face": DOWN, "cos": 0.72, "cut": [above(1.4655), below(1.487), behind(0.171), ahead(0.1405)]}, {"face": DOWN, "cos": 0.6, "cut": [above(1.4715), below(1.487), behind(0.153), leftof(-0.0155), rightof(0.0155)]}],
                    "out": [{"face": UP, "cos": -0.1}, cuts(below(1.4635)), cuts(rightof(-0.0170), behind(0.1385)), cuts(leftof(0.0170), behind(0.1385))], "kind": "down", "size": 0.016, "side": "all", "also": [(0.0063, 1.4775, 0.1550), (-0.0080, 1.4785, 0.1400), (0.0080, 1.4785, 0.1400)]},
    # 肩甲骨・鎖骨
    "subscapular-fossa": {"in": [{"face": (0.25, 0, 1), "cos": 0.8, "cut": [below(1.325), above(1.2), leftof(-0.128), rightof(-0.064)]}],
                          "out": [{"face": BACK, "cos": 0.1}, cuts(rightof(-0.137)), cuts(ahead(0.066)), cuts(above(1.345)), cuts(below(1.19))], "kind": "down", "beta": 16, "size": 0.034},
    "costal-surface-of-scapula": {"in": [{"face": (0.25, 0, 1), "cos": 0.75, "cut": [leftof(-0.134)]}], "out": [{"face": BACK, "cos": 0.2}, cuts(rightof(-0.139)), cuts(ahead(0.07))], "kind": "down", "size": 0.034},
    "posterior-surface-of-scapula": {"in": [{"face": (-0.2, 0.1, -1), "cos": 0.7, "cut": [leftof(-0.138)]}], "out": [{"face": FRONT, "cos": 0.25}, cuts(rightof(-0.143))], "kind": "down", "size": 0.034},
    # 寛骨・仙骨
    "acetabulum": {"size": 0.027},
    "acetabular-fossa": {"size": 0.011},
    "lunate-surface": {**touch("femur", within=0.024, gap=("auto:0.003", "auto:0.0048")), "size": 0.02, "wrap": True, "parts_all": True},
    "iliac-fossa": {"size": 0.036, "seed": 0.6},
    "ala-of-ilium": {**_TUBE, "in": [cuts(above(0.8565))], "out": [cuts(below(0.8555))], "size": 0.034},
    "gluteal-surface-of-ilium": {"in": [{"face": (-1, 0, -0.1), "cos": 0.7, "cut": [above(0.862), below(0.945)]}], "out": [{"face": LEFT, "cos": 0.15}, cuts(below(0.852))], "kind": "down", "size": 0.034},
    "sacropelvic-surface": {"in": ["pin", {"near": ["sacrum"], "gap": "auto", "within": 0.04}], "out": [{"face": RIGHT, "cos": 0.1}, {"beyond_pin": 0.034}], "kind": "down", "size": 0.024},
    "auricular-surface-of-ilium": {**touch("sacrum", within=0.03), "size": 0.018},
    "auricular-surface-of-sacrum": {**touch("hip-bone", within=0.024), "size": 0.018},
    "symphysial-surface": {**touch("ZA_Interpubic_disc", within=0.03), "size": 0.014, "soft": 0.28},
    # 消化管の曲がり・狭窄、大動脈洞、心耳、左肺小舌、横隔膜の脚
    "sacral-flexure-of-rectum": slab([above(0.8005), below(0.8415)], [below(0.7995), above(0.8425)], size=0.02),
    "pharyngoesophageal-constriction": slab([above(1.3785)], [below(1.3775)], size=0.01, on=["FJ2563"], side="all"),
    "bronchoaortic-constriction": slab([above(1.2825), below(1.2985)], [below(1.2815), above(1.2995)], size=0.01, on=["FJ2563-thoracic"], side="all"),
    "diaphragmatic-constriction": slab([above(1.1475), below(1.1625)], [below(1.1465), above(1.1635)], size=0.01, on=["FJ2563-thoracic"], side="all"),
    "aortic-sinus": slab([below(1.2475)], [above(1.2485)], size=0.013),
    "right-auricle": slab([ahead(0.1375), ((0.86, 0.51, 0), (-0.014, 1.245, 0)), above(1.2285)], [behind(0.1365), ((-0.86, -0.51, 0), (-0.0148, 1.2445, 0)), below(1.2275)], size=0.018, on=["HT_ra"], side="all"),
    "left-auricle": slab([leftof(0.0415), ahead(0.1125)], [rightof(0.0405), behind(0.1115)], size=0.018, on=["HT_la"], side="all"),
    "lingula": slab([rightof(0.066), below(1.189)], [leftof(0.067), above(1.190)], size=0.02, on=["ZL_s5_l"], side="all"),
    "right-crus-of-diaphragm": strip([(-0.0075, 0.986, 0.112), (-0.0125, 1.0122, 0.110), (-0.0175, 1.0362, 0.1055), (-0.0145, 1.0652, 0.1005), (-0.010, 1.092, 0.103)], 0.011, wrap=True, size=0.016),
    "left-crus-of-diaphragm": strip([(0.014, 1.022, 0.1065), (0.0175, 1.05, 0.1015), (0.0165, 1.0721, 0.0995), (0.012, 1.092, 0.102)], 0.010, wrap=True, size=0.016),
    "splenic-hilum": strip([(0.0635, 1.0828, 0.0825), (0.0667, 1.0787, 0.0937), (0.0728, 1.0761, 0.1068)], 0.006, size=0.012),
    # 鼻中隔・篩骨・口蓋骨の板
    "bony-nasal-septum": slab([leftof(-0.0035), rightof(0.0029), below(1.5205)], [rightof(-0.0039), leftof(0.0033), above(1.5215)], size=0.03, side="all", parts_all=True),
    "perpendicular-plate-of-ethmoid": slab([leftof(-0.0035), rightof(0.0029), below(1.5205)], [rightof(-0.0039), leftof(0.0033), above(1.5215)], size=0.02, side="all"),
    "orbital-plate-of-ethmoid": {"in": [{"face": RIGHT, "cos": 0.6, "cut": [rightof(-0.0115), above(1.503)]}], "out": [{"face": RIGHT, "cos": -1, "max": 0.15}, cuts(leftof(-0.0105)), cuts(below(1.501))], "kind": "down", "size": 0.012},
    "horizontal-plate-of-palatine-bone": slab([below(1.4798), leftof(-0.0142)], [above(1.4808), rightof(-0.0150)], size=0.011),
    "perpendicular-plate-of-palatine-bone": slab([above(1.4812), ahead(0.114)], [below(1.4802), behind(0.113)], size=0.014),
    # 脳幹: 菱形窩は、正中を軸にした菱形
    "rhomboid-fossa": {"in": [{"face": (0, 0.25, -1), "cos": 0.45, "cut": _RHOMB(1.0)}], "out": [{"face": BACK, "cos": -1, "max": 0.15}, *[cuts(tuple([tuple(-v for v in n), p])) for n, p in _RHOMB(1.07)]], "kind": "none", "size": 0.012, "side": "all", "parts_all": True},
    "middle-cerebellar-peduncle": slab([((-1, 0, -0.7), (-0.0165, 1.517, 0.0785))], [((1, 0, 0.7), (-0.0160, 1.517, 0.0788))], size=0.009),
    # 粗面・板
    "deltoid-tuberosity": strip([(-0.2068, 1.171, 0.0755), "pin", (-0.2040, 1.208, 0.0785)], 0.0072, size=0.013),
    "gluteal-tuberosity": strip([(-0.1235, 0.753, 0.0578), "pin", (-0.1150, 0.704, 0.0715)], 0.0052, size=0.011),
    "pes-anserinus": strip([(-0.0597, 0.333, 0.0975), "pin", (-0.0668, 0.302, 0.0995)], 0.008, size=0.014),
    "lateral-part-of-sacrum": slab([((-1, -0.167, 0), (-0.0280, 0.874, 0)), above(0.8285)], [((1, 0.167, 0), (-0.0272, 0.874, 0)), below(0.8275)], size=0.026, side="all"),
    "neck-of-mandible": slab([above(1.4855), below(1.4932), behind(0.1125)], [below(1.4847), above(1.4940), ahead(0.1133)], size=0.010, thick=0.0040),
    "neck-of-scapula": {**_TUBE, "in": [{"band": 0.0045, "cut": [below(1.3265), leftof(-0.1385)]}], "out": [{"band_out": 0.0053}, cuts(above(1.3275)), cuts(rightof(-0.1393))], "size": 0.016},
    # 骨の突起・弓・枝を、つけ根の面で切る
    "anterior-arch-of-atlas": {**_TUBE, "in": [cuts(ahead(0.0765), leftof(-0.0115), rightof(0.0115))], "out": [cuts(behind(0.0755)), cuts(rightof(-0.0125)), cuts(leftof(0.0125))], "size": 0.012, "side": "all"},
    "posterior-arch-of-atlas": {**_TUBE, "in": [cuts(behind(0.0555))], "out": [cuts(ahead(0.0565))], "size": 0.014, "side": "all"},
    "lateral-mass-of-atlas": {**_TUBE, "in": [cuts(ahead(0.0575), behind(0.0875), rightof(-0.0135), leftof(-0.0265))], "out": [cuts(behind(0.0565)), cuts(leftof(-0.0125)), cuts(rightof(-0.0275))], "size": 0.012},
    "greater-horn-of-hyoid-bone": {**_TUBE, "in": [cuts(rightof(-0.0125))], "out": [cuts(leftof(-0.0115))], "size": 0.014},
    "costal-process": {**_TUBE, "in": [cuts(rightof(-0.0235))], "out": [cuts(leftof(-0.0225))], "size": 0.012},
    "alveolar-part-of-mandible": {**_TUBE, "in": [cuts(above(1.4425), ahead(0.1350), _NOT_RAMUS)], "out": [cuts(below(1.4415)), cuts(behind(0.1340)), cuts(_RAMUS)], "size": 0.026, "side": "all"},
    "lamina-of-cricoid-cartilage": {**_TUBE, "in": [cuts(behind(0.1065))], "out": [cuts(ahead(0.1075))], "size": 0.011},
    "arch-of-cricoid-cartilage": {**_TUBE, "in": [cuts(ahead(0.1095))], "out": [cuts(behind(0.1085))], "size": 0.011},
    "frontal-process-of-zygomatic-bone": {**_TUBE, "in": [cuts(above(1.5105))], "out": [cuts(below(1.5095))], "size": 0.01},
    "temporal-process-of-zygomatic-bone": {**_TUBE, "in": [cuts(behind(0.1355))], "out": [cuts(ahead(0.1365))], "size": 0.01},
    "clivus": {"in": [{"face": (0, 0.75, -0.65), "cos": 0.6, "cut": [ahead(0.081)]}], "out": [{"face": (0, -0.75, 0.65), "cos": 0.0}, cuts(behind(0.077))], "kind": "down", "size": 0.011},
    "superior-pubic-ramus": {**_TUBE, "in": [{"cut": [ahead(0.0935), above(0.8), below(0.834), rightof(-0.034), leftof(-0.066)], "beyond_of": ("acetabulum", 0.031)}], "out": [cuts(behind(0.0915)), cuts(below(0.798)), cuts(leftof(-0.0325)), cuts(rightof(-0.069)), cuts(above(0.837)), ("acetabulum", 0.0295)], "size": 0.02},
    "inferior-pubic-ramus": {**_TUBE, "in": [cuts(ahead(0.0895), below(0.787))], "out": [cuts(behind(0.0885)), cuts(above(0.789))], "size": 0.018},
    "ramus-of-ischium": {**_TUBE, "in": [cuts(behind(0.0875), ahead(0.0635), below(0.7745))], "out": [cuts(ahead(0.0885)), cuts(behind(0.0615)), cuts(above(0.7765))], "size": 0.018},
    "articular-circumference-of-radius": {**_TUBE, "in": [{"band": 0.0032}], "out": [{"band_out": 0.0038}], "size": 0.01},
    "superior-pole-of-kidney": tube(0.0165, on=["ZK_cortex_r", "ZK_cortex_l"], parts_all=True, size=0.02), "inferior-pole-of-kidney": tube(0.0165, on=["ZK_cortex_r", "ZK_cortex_l"], parts_all=True, size=0.02),
    "central-tendon-of-diaphragm": tube(0.027, size=0.03, soft=0.25), "bare-area-of-liver": tube(0.019, shell=True, size=0.02),
    "vertebral-foramen": hole(0.0175, cos=0.25, size=0.015),
    "promontory": tube(0.0058, size=0.007),
    # 第1仙椎の椎体の上の面と、左右の仙骨翼の上の面（間の仙骨管の入り口・上関節突起・仙骨管の後ろの壁は入れない）
    "base-of-sacrum": {"in": [{"face": (0, 1, 0.2), "cos": 0.5, "cut": [above(0.885), ahead(0.0505)]}, {"face": (0, 1, 0.2), "cos": 0.5, "cut": [above(0.885), ahead(0.0425), rightof(-0.031)]}, {"face": (0, 1, 0.2), "cos": 0.5, "cut": [above(0.885), ahead(0.0425), leftof(0.031)]}],
                       "out": [{"face": (0, 1, 0.2), "cos": -1.1, "max": 0.2}, cuts(behind(0.0490), leftof(-0.0290), rightof(0.0290)), cuts(behind(0.0410)), cuts(below(0.880))], "kind": "down", "size": 0.026, "side": "all"},
    # 大腿骨・脛骨・腓骨
    "bone-diaphysis": {**_TUBE, "in": [cuts(above(0.4305), below(0.7295))], "out": [cuts(below(0.4295)), cuts(above(0.7305))], "size": 0.08},
    "bone-epiphysis": {**_TUBE, "in": [cuts(below(0.4125)), cuts(((0.75, 0.66, 0), (-0.0950, 0.8045, 0)), above(0.78)), cuts(((-0.51, 0.86, 0), (-0.1180, 0.8030, 0)), rightof(-0.1165), above(0.7))],
                      "out": [cuts(above(0.4135), below(0.778)), cuts(((-0.75, -0.66, 0), (-0.0956, 0.8038, 0)), leftof(-0.1155), above(0.6)), cuts(((0.51, -0.86, 0), (-0.1177, 0.8022, 0)), rightof(-0.1150), above(0.6))], "size": 0.09, "parts_all": True},
    "patellar-surface": {"in": [contact("XB_articular_cartilage_of_right_femur", gap=0.0012, cut=[ahead(0.0885), above(0.3835)])], "out": [{"far": ["XB_articular_cartilage_of_right_femur"], "beyond": 0.0016}, cuts(below(0.3825)), cuts(behind(0.0875))], "kind": "none", "size": 0.02},
    "popliteal-surface": {"in": [{"face": BACK, "cos": 0.8, "cut": [above(0.415), below(0.468)]}], "out": [{"face": BACK, "cos": -1, "max": 0.35}, cuts(below(0.408)), cuts(above(0.482))], "kind": "both", "size": 0.024},
    "intercondylar-fossa": {"size": 0.013, "kind": "down"},
    "inferior-articular-surface-of-tibia": {**touch("talus", within=0.024, face=None), "size": 0.014},
    "articular-facet-of-medial-malleolus": {**touch("talus", within=0.013), "size": 0.009},
    "articular-facet-of-lateral-malleolus": {**touch("talus", within=0.018), "size": 0.011},
    "fibular-notch": {**touch("fibula", within=0.018), "size": 0.011},
    "fibular-articular-facet": {**touch("fibula", within=0.012), "size": 0.008},
    "articular-facet-of-head-of-fibula": {**touch("tibia", within=0.012), "size": 0.008},
    "medial-surface-of-tibia": {"in": [{"face": (0.75, 0, 0.66), "cos": 0.8, "cut": [above(0.03), below(0.325)]}], "out": [{"face": (-0.75, 0, -0.66), "cos": -0.1}, cuts(above(0.34)), cuts(below(0.018))], "kind": "down", "beta": 18, "size": 0.05},
    # 足
    "trochlea-of-talus": {"in": [contact("tibia", within=0.03, face=UP, cos=0.55)], "out": [{"far": ["tibia"], "beyond": "auto+"}, {"face": UP, "cos": -1, "max": 0.3}], "kind": "down", "size": 0.015},
    "lateral-malleolar-surface-of-talus": {"in": [contact("fibula", within=0.016, face=RIGHT, cos=0.5)], "out": [{"far": ["fibula"], "beyond": "auto+"}, {"face": RIGHT, "cos": -1, "max": 0.2}, {"beyond_pin": 0.018}], "kind": "down", "size": 0.01},
    "medial-malleolar-surface-of-talus": {"in": [contact("tibia", within=0.013, face=LEFT, cos=0.5)], "out": [{"far": ["tibia"], "beyond": "auto+"}, {"face": LEFT, "cos": -1, "max": 0.2}, {"beyond_pin": 0.014}], "kind": "down", "size": 0.009},
    "posterior-talar-articular-surface": {**touch("talus", within=0.02), "size": 0.013},
    "middle-talar-articular-surface": {**touch("talus", within=0.011), "size": 0.008},
    "anterior-talar-articular-surface": {**touch("talus", within=0.01), "size": 0.007},
    # 上腕骨・橈骨・尺骨
    "olecranon-fossa": {"size": 0.011}, "coronoid-fossa": {"size": 0.008}, "radial-fossa": {"size": 0.006},
    "trochlear-notch": {**touch("humerus", within=0.021, gap=("auto:0.003", "auto:0.0055")), "size": 0.013},
    "radial-notch": {**touch("radius", within=0.012), "size": 0.008},
    "ulnar-notch-of-radius": {**touch("ulna", within=0.012), "size": 0.008},
    "occipital-condyle": {**touch("atlas", within=0.022), "size": 0.013, "soft": 0.2},
    # 茎状突起は、つけ根から先まで。頚静脈孔の前の板（鼓室部の鞘状突起）は入れない
    "styloid-process-of-temporal-bone": slab([below(1.4915), ahead(0.0775), leftof(-0.0480), ((0, -0.384, -0.923), (0, 1.4865, 0.0880))], [above(1.4922), behind(0.0768), rightof(-0.0488), ((0, 0.384, 0.923), (0, 1.4868, 0.0886))], size=0.009),
    "base-of-patella": face(UP, 0.5, -0.2, cut=[above(0.3900)], size=0.016),
    # 距骨頚: 滑車の前の縁と、距骨頭の関節面の後ろの縁の間を1周
    "neck-of-talus": slab([((-0.316, 0, 0.949), (-0.068, 0, 0.0892)), ((0.233, 0, -0.972), (-0.070, 0, 0.0965))], [((0.316, 0, -0.949), (-0.068, 0, 0.0886)), ((-0.233, 0, 0.972), (-0.070, 0, 0.0971))], size=0.014),
    # 顆間隆起: 内側・外側の顆間結節と、その間
    "intercondylar-eminence": slab([above(0.3692), rightof(-0.0592), leftof(-0.0808), ahead(0.0710), behind(0.0868)], [below(0.3685), leftof(-0.0586), rightof(-0.0814), behind(0.0704), ahead(0.0874)], size=0.012, soft=0.3),
    "tibial-tuberosity": strip([(-0.0872, 0.3470, 0.1140), (-0.0868, 0.3315, 0.1140)], 0.0092, size=0.013),
    "iliac-tuberosity": strip([(-0.0365, 0.8975, 0.0125), (-0.0400, 0.9165, 0.0320)], 0.0088, size=0.013),
    "lesser-trochanter": {"size": 0.0115, "kind": "up"},
    "head-of-ulna": {**_TUBE, "in": [cuts(below(0.8165), rightof(-0.2405)), cuts(below(0.8165), ahead(0.1165))], "out": [cuts(above(0.8185)), cuts(leftof(-0.2390), behind(0.1148))], "size": 0.009},
    "surgical-neck": {**_TUBE, "in": [{"band": 0.006}], "out": [{"band_out": 0.0068}], "size": 0.016},
    "neck-of-fibula": {**_TUBE, "in": [{"band": 0.006}], "out": [{"band_out": 0.0068}], "size": 0.01},
    "neck-of-radius": {**_TUBE, "in": [{"band": 0.0055}], "out": [{"band_out": 0.0063}], "size": 0.01},
    # 胸骨・肋骨・椎骨
    "clavicular-notch": {**touch("clavicle", within=0.018), "size": 0.011},
    "facet-for-dens": {**touch("axis", within=0.01), "size": 0.007},
    "superior-articular-facet-of-atlas": {**touch("occipital-bone", within=0.018), "size": 0.011},
    "inferior-articular-facet-of-atlas": {**touch("axis", within=0.015), "size": 0.01},
    "superior-articular-facet-of-axis": {**touch("atlas", within=0.0105), "size": 0.01},
    "superior-costal-facet": {**touch("ribs", within=0.009), "size": 0.006},
    "inferior-costal-facet": {**touch("ribs", within=0.009), "size": 0.006},
    "transverse-costal-facet": {**touch("ribs", within=0.009), "size": 0.006},
    # 頭蓋
    "mandibular-fossa": {**touch("mandible", within=0.016), "size": 0.011},
    "orbit": {"in": [{"hole": "eye", "r": 0.034, "cos": 0.5, "cut": [behind(0.171)]}], "out": [{"hole_out": "eye", "r": 0.037, "cos": 0.12}, cuts(ahead(0.176))], "kind": "none", "wrap": True, "size": 0.03, "parts_all": True},
    "orbital-part-of-frontal-bone": {"in": [{"face": (0, -1, 0.15), "cos": 0.6, "cut": [behind(0.168), rightof(-0.012)]}], "out": [{"face": UP, "cos": -0.05}, cuts(leftof(-0.008)), cuts(ahead(0.176))], "kind": "down", "size": 0.016},
    "squamous-part-of-frontal-bone": {**_TUBE, "in": [cuts(above(1.5535))], "out": [cuts(below(1.5505))], "size": 0.03, "side": "all"},
    "hypophysial-fossa": {"size": 0.006}, "sella-turcica": {"size": 0.008},
    "temporal-fossa": {"in": [{"face": RIGHT, "cos": 0.72, "within": 0.026}], "out": [{"beyond_pin": 0.034}, {"face": LEFT, "cos": 0.0}], "kind": "none", "size": 0.02, "shell": True},
    # 離れた丸いくつかで示していた部位（2026-12-28 の第3弾）。実際の範囲を塗る
    # 歯冠と歯根: 上下の第1大臼歯の歯頚の高さで分ける
    "crown-of-tooth": slab([above(1.4524), below(1.4642)], [below(1.4517), above(1.4649)], size=0.008, parts_all=True),
    "root-of-tooth": {**_TUBE, "in": [cuts(below(1.4517)), cuts(above(1.4649))], "out": [cuts(above(1.4524), below(1.4642))], "size": 0.01, "parts_all": True},
    # 手足の骨の底・頭・末節骨粗面: 骨ごとに長い軸の割合で切る
    "base-of-metacarpal": ends((0, -1, 0.1), -1, 0.21, size=0.012),
    "head-of-metacarpal": ends((0, -1, 0.1), 0.79, 2, size=0.012),
    "base-of-metatarsal": ends((0, 0, 1), -1, 0.19, size=0.012),
    "head-of-metatarsal": ends((0, 0, 1), 0.81, 2, size=0.012),
    "tuberosity-of-distal-phalanx-of-hand": ends((0, -1, 0.3), 0.72, 2, size=0.006),
    # 後頭鱗の上部: インカ骨＝外後頭隆起の上を横に走る縫合からラムダ縫合まで。頭頂間骨＝ラムダのすぐ下
    "inca-bone": {"in": [{"cut": [((0.309, 0.951, 0), (0, 1.5570, 0))], "face": (0, 0.3, -1), "cos": 0.1}, {"cut": [((-0.309, 0.951, 0), (0, 1.5570, 0))], "face": (0, 0.3, -1), "cos": 0.1}],
                  "out": [cuts(((-0.309, -0.951, 0), (0, 1.5556, 0)), ((0.309, -0.951, 0), (0, 1.5556, 0))), {"face": (0, -0.3, 1), "cos": 0.2}], "kind": "none", "size": 0.03, "side": "all", "parts_all": True, "face": None, "thick": 0.0016},
    "interparietal-bone": {"in": [cuts(((-0.42, 0.907, 0), (0, 1.5735, 0)), ((0.42, 0.907, 0), (0, 1.5735, 0)))], "out": [cuts(((0.42, -0.907, 0), (0, 1.5722, 0))), cuts(((-0.42, -0.907, 0), (0, 1.5722, 0)))], "kind": "none", "wrap": True, "size": 0.012, "side": "all", "parts_all": True},
    # 切歯骨: 切歯窩から側切歯と犬歯の間へ向かう線の前
    "incisive-bone": {"in": [{"cut": [((0.417, 0, 0.909), (-0.001, 0, 0.1636)), below(1.4745)], "face": DOWN, "cos": 0.3}], "out": [cuts(((-0.417, 0, -0.909), (-0.001, 0, 0.1629))), cuts(above(1.4753)), {"face": DOWN, "cos": -1, "max": 0.05}], "kind": "none", "size": 0.009},
    # 変異の骨: 第7頚椎の横突起の前の部分・第1腰椎の肋骨突起
    "lumbar-rib": slab([rightof(-0.0235)], [leftof(-0.0227)], size=0.012),
    # 糸状乳頭: 分界溝より前の舌背の全体
    "filiform-papillae": {"in": [{"face": UP, "cos": 0.6, "cut": [((-0.72, 0, 1), (0, 0, 0.1265)), ((0.72, 0, 1), (0, 0, 0.1265)), behind(0.1630)]}], "out": [cuts(((0.72, 0, -1), (0, 0, 0.1255))), cuts(((-0.72, 0, -1), (0, 0, 0.1255))), {"face": UP, "cos": -1, "max": 0.35}, cuts(ahead(0.1642))], "kind": "none", "size": 0.018, "side": "all"},
    # 翼状突起の外側板・内側板、側頭下窩（大翼の下の面と外側板の外の面）
    "lateral-plate-of-pterygoid-process": {**_TUBE, "in": [cuts(below(1.4990), rightof(-0.0212), ahead(0.108))], "out": [cuts(above(1.5000)), cuts(leftof(-0.0202)), cuts(behind(0.107))], "size": 0.009},
    "medial-plate-of-pterygoid-process": {**_TUBE, "in": [cuts(below(1.4990), leftof(-0.0180), rightof(-0.009), ahead(0.108))], "out": [cuts(above(1.5000)), cuts(rightof(-0.0190)), cuts(behind(0.107))], "size": 0.009},
    "infratemporal-fossa": hole(0.0185, (-0.0365, 1.4930, 0.1195), cos=0.25, size=0.014, on=["sphenoid-bone", "maxilla"], parts_all=True),
    # 口峡の輪（軟口蓋の下の縁・口蓋垂・舌の縁）、肛門（括約筋の輪の下の縁）、上鼻道
    "fauces": strip([(-0.0170, 1.4527, 0.1234), (-0.0139, 1.4703, 0.1149), (-0.0082, 1.4667, 0.1084), (-0.0011, 1.4542, 0.1079), (0.0064, 1.4666, 0.1084), (0.0121, 1.4702, 0.1149), (0.0154, 1.4531, 0.1232)],
                    0.0034, size=0.012, on=["MO_soft_palate", "MO_uvula", "MO_tongue"], side="all", parts_all=True, wrap=True),
    "anus": {**_TUBE, "in": [cuts(((0, -1, -0.54), (0, 0.7612, 0.0280)))], "out": [cuts(((0, 1, 0.54), (0, 0.7620, 0.0280)))], "size": 0.012, "side": "all", "parts_all": True},
    "superior-nasal-meatus": strip([(-0.0080, 1.5102, 0.1290), "pin", (-0.0082, 1.5103, 0.1420)], 0.0030, size=0.008, wrap=True),
    "internal-occipital-protuberance": {"size": 0.008, "kind": "none"},
    # 尺骨の関節環状面（橈骨の尺骨切痕と向き合う面）
    "articular-circumference-of-ulna": {**touch("radius", within=0.011), "size": 0.007},
    # 椎弓板・後鼻孔
    "haustra-of-colon": {**_TUBE, "in": [{"within": 0.0175}], "out": [{"beyond_pin": 0.0195}], "size": 0.018, "side": "all", "parts_all": True},
    # 椎弓板: 上下の関節突起の間。下は下関節突起のつけ根まで
    "lamina-of-vertebral-arch": {"in": [{"face": (-0.2, 0.1, -1), "cos": 0.35, "cut": [above(0.9815), below(0.9945), rightof(-0.0045), leftof(-0.0140)]}],
                                 "out": [{"face": FRONT, "cos": 0.3}, cuts(below(0.9790)), cuts(above(0.9985)), cuts(leftof(-0.0025)), cuts(rightof(-0.0165))], "kind": "none", "size": 0.011},
    # 細長い粗面・窩: 折れ線に沿った帯
    "pronator-tuberosity": strip([(-0.2555, 0.9330, 0.0865), "pin", (-0.2560, 0.9080, 0.0870)], 0.0045, size=0.012),
    "submandibular-fossa": strip([(-0.0345, 1.4455, 0.1160), "pin", (-0.0240, 1.4430, 0.1370)], 0.0052, size=0.013),
    "sublingual-fossa": strip([(-0.0185, 1.4455, 0.1475), "pin", (-0.0090, 1.4440, 0.1585)], 0.0042, size=0.01),
    # 手根溝: 舟状骨・大菱形骨の結節（外側の壁）と、豆状骨・有鈎骨鈎（内側の壁）の間の底
    "carpal-groove": {"in": [{"face": FRONT, "cos": 0.4, "cut": [rightof(-0.2435), leftof(-0.2655), behind(0.1288), above(0.7840), below(0.8110)]}],
                      "out": [{"face": FRONT, "cos": -1.1, "max": 0.15}, cuts(ahead(0.1305)), cuts(rightof(-0.2675)), cuts(leftof(-0.2415)), cuts(below(0.7825)), cuts(above(0.8125))],
                      "kind": "none", "size": 0.012, "on": ["carpal-bones"], "shell": True, "parts_all": True},
    "pyramid-of-medulla-oblongata": strip([(-0.0038, 1.4850, 0.0760), "pin", (-0.0038, 1.5035, 0.0850)], 0.0036, size=0.012),
    "middle-nasal-concha": strip([(-0.0097, 1.5045, 0.1555), "pin", (-0.0099, 1.5050, 0.1330)], 0.0050, size=0.012, wrap=True),
    "superior-nasal-concha": strip([(-0.0110, 1.5160, 0.1385), "pin", (-0.0113, 1.5160, 0.1285)], 0.0035, size=0.008, wrap=True),
}

AUTO = set("""
crista-galli cribriform-plate dorsum-sellae
infra-orbital-foramen mental-foramen mental-protuberance carotid-canal
laryngeal-prominence superior-horn-of-thyroid-cartilage inferior-horn-of-thyroid-cartilage
superior-articular-process inferior-articular-process mammillary-process pedicle-of-vertebral-arch
olive infraglenoid-tubercle supraglenoid-tubercle
conoid-tubercle lateral-process-of-talus uncus-of-body carotid-tubercle
apex-of-petrous-part external-acoustic-opening 
anterior-clinoid-process posterior-clinoid-process pterygoid-fossa
foliate-papillae body-of-hyoid-bone sacral-hiatus
radial-tuberosity ulnar-tuberosity masseteric-tuberosity pterygoid-tuberosity tuberosity-for-serratus-anterior sacral-cornu lesser-horn-of-hyoid-bone
""".split())

# 寄る向きを手で決めたもの（views.mjs は見える割合だけで選ぶので、習う向きと違うことがある）
VIEWS = {"jugular-notch": [0, 0.45, 1], "superior-orbital-fissure": [-0.4, 0.05, 1], "primary-fissure": [0, 1, -0.45], "superior-nasal-concha": [0, -0.4, -1]}

# 線のピン（lines.py）。kind up=稜の頂 down=溝の底 none=点の間をまっすぐ／seam=(語, 語) 2つの骨の境／w 帯の半分の幅（m）
#   shell 部品のすき間のある器官／loop 輪にする／cut これより離れた点はつながない／order 点の順につなぐ／add 足す点／face 通る面の向き
#   cord 面を塗らずに1本のひもで描く（すき間の上は塗る面が無く、途切れるので）／mid 体の真ん中の線（左右に折り返さない）
#   points この順の点だけを通る（pin・add の代わり。骨の縁・溝の底を形から測った点）
#   pairs points のうち、つなぐ番号の組（枝分かれのある形）／rings 孔のふちを1周する輪: (中心, 向き, ふちを探す半径) を孔の数だけ
#   away・toward 頭蓋の外の面だけ・内の面だけを通る（向きを測る頭の真ん中の点）／miss 左でつながらない所をこの数まで許す（まっすぐ結ぶ）
_UP, _DOWN = {"kind": "up"}, {"kind": "down"}
_SULCUS = {"kind": "cleft", "shell": "hull", "side": "right", "w": 0.0028, "pull": 1.0, "reach": 0.014, "lift": 0.0}


def seam(a, b, w=0.002):
    return {"seam": (a, b), "w": w, "pull": 1.4}


def suture(a, b, w=0.002):
    return {"away": _HEAD, **seam(a, b, w), "cord": True}


_HEAD = (0, 1.555, 0.07)  # 頭蓋の真ん中

# 肺葉（区域の部品）
_LOWER = [f"ZL_s{n}_r" for n in (6, 7, 8, 9, 10)] + [f"ZL_s{n}_l" for n in (6, 7, 8, 9, 10)]
_MIDDLE = ["ZL_s4_r", "ZL_s5_r"]
_UPPER = ["ZL_s1_r", "ZL_s2_r", "ZL_s3_r", "ZL_s1_2_l", "ZL_s3_l", "ZL_s4_l", "ZL_s5_l"]

LINES = {
    # 大きな孔は、ふちを1周する輪で示す（面で塗ると、上のふちが欠けたり、片側の切れ端だけになったりする）
    # 仙骨孔は4対。前（骨盤の側）と後ろの口のふち
    "anterior-sacral-foramina": {"w": 0.0014, "cord": True, "rings": [((-0.0228, 0.8872, 0.0405), (0, -0.5, 0.87), 0.007), ((-0.0175, 0.8738, 0.0243), (0, -0.5, 0.87), 0.008), ((-0.0168, 0.8570, 0.0112), (0, -0.3, 0.95), 0.009), ((-0.0158, 0.8383, 0.0108), (0, -0.4, 0.92), 0.005)]},
    "posterior-sacral-foramina": {"w": 0.0014, "cord": True, "rings": [((-0.0226, 0.8905, 0.0340), (0, 0.5, -0.87), 0.007), ((-0.0172, 0.8772, 0.0182), (0, 0.45, -0.89), 0.008), ((-0.0162, 0.8583, 0.0083), (-0.15, 0.3, -0.94), 0.009), ((-0.0165, 0.8395, 0.0050), (-0.35, 0.45, -0.82), 0.0045)]},
    "choanae": {"w": 0.0015, "loop": True, "cord": True, "snap": 0.25, "rounds": 10, "on": ["vomer", "sphenoid-bone", "palatine-bone"], "reach": 0.01, "shell": True, "points": [
        (-0.0016, 1.4782, 0.1266), (-0.0010, 1.4844, 0.1233), (-0.0011, 1.4924, 0.1200), (-0.0013, 1.5005, 0.1142), (-0.0030, 1.5060, 0.1125), (-0.0065, 1.5085, 0.1120), (-0.0105, 1.5080, 0.1105), (-0.0138, 1.5050, 0.1085),
        (-0.0160, 1.5010, 0.1105), (-0.0152, 1.4950, 0.1162), (-0.0147, 1.4900, 0.1184), (-0.0143, 1.4840, 0.1196), (-0.0146, 1.4780, 0.1255), (-0.0135, 1.4763, 0.1314), (-0.0105, 1.4766, 0.1317), (-0.0066, 1.4769, 0.1303), (-0.0035, 1.4775, 0.1275)]},
    "obturator-foramen": {"w": 0.0019, "loop": True, "cord": True, "snap": 0.15, "rounds": 12, "points": [
        (-0.0517, 0.7894, 0.0652), (-0.0479, 0.7806, 0.0602), (-0.0412, 0.7745, 0.0626), (-0.0377, 0.7737, 0.0728), (-0.0347, 0.7750, 0.0797), (-0.0326, 0.7758, 0.0821), (-0.0287, 0.7773, 0.0871), (-0.0262, 0.7805, 0.0945), (-0.0269, 0.7883, 0.1015),
        (-0.0348, 0.7955, 0.1073), (-0.0427, 0.8003, 0.1071), (-0.0526, 0.8012, 0.1083), (-0.0575, 0.8019, 0.1032), (-0.0605, 0.8019, 0.0955), (-0.0560, 0.8000, 0.0840), (-0.0534, 0.7962, 0.0736)]},
    # 離れた丸いくつかで示していた細長い部位（2026-12-28 の第3弾）
    "oral-fissure": {"w": 0.0014, **{"kind": "down"}, "snap": 0.5},
    "bipartite-zygomatic-bone": {"w": 0.0013, "snap": 0.2},
    "groove-for-vertebral-artery": {**{"kind": "down"}, "w": 0.0022, "add": [(-0.0195, 1.4712, 0.0555)]},
    "inferior-orbital-fissure": {**seam("sphenoid-bone", "maxilla", 0.0024), "add": [(-0.0420, 1.5080, 0.1440)], "shell": True},
    "optic-canal": {"w": 0.0018},
    "cervical-rib": {"w": 0.0032, "snap": 0.3},
    "fungiform-papillae": {"w": 0.0026, "add": [(-0.0065, 1.4580, 0.1665), (0.0080, 1.4580, 0.1650), (-0.0145, 1.4615, 0.1500), (0.0140, 1.4610, 0.1495)]},
    "sternal-angle": {**{"kind": "up"}, "w": 0.0026, "add": [(-0.0160, 1.2895, 0.1755), (0.0140, 1.2895, 0.1755)], "face": (0, 0, 1)},
    "malleolar-groove-of-fibula": {**{"kind": "down"}, "w": 0.0022, "add": [(-0.0968, 0.0040, 0.0497), (-0.0968, -0.0150, 0.0510)], "face": (0, 0, -1)},
    "malleolar-groove-of-tibia": {**{"kind": "down"}, "w": 0.0022, "add": [(-0.0511, 0.0245, 0.0660), (-0.0511, 0.0045, 0.0670)], "face": (0.28, 0, -1)},
    "carotid-sulcus": {**{"kind": "down"}, "w": 0.0020, "add": [(-0.0150, 1.5130, 0.0965), (-0.0125, 1.5220, 0.1110)]},
    "mastoid-notch": {**{"kind": "down"}, "w": 0.0020, "add": [(-0.0432, 1.4969, 0.0540), (-0.0440, 1.4975, 0.0380)], "face": DOWN},
    "obturator-groove": {**{"kind": "down"}, "w": 0.0024, "add": [(-0.0520, 0.8060, 0.0975), (-0.0415, 0.8000, 0.1095)]},
    "groove-for-fibularis-longus": {**{"kind": "down"}, "w": 0.0022, "add": [(-0.0905, -0.0510, 0.1040), (-0.1030, -0.0450, 0.0985)]},
    # 心臓・胃・肝臓・肺・腎臓・腸間膜
    "anterior-interventricular-sulcus": {**_DOWN, "shell": "hull", "w": 0.0032, "reach": 0.024}, "posterior-interventricular-sulcus": {**_DOWN, "shell": "hull", "w": 0.0032},
    "coronary-sulcus": {**_DOWN, "shell": "hull", "w": 0.0032, "loop": True},
    "acute-margin": {**_UP, "shell": "hull", "w": 0.0032}, "obtuse-margin": {**_UP, "shell": "hull", "w": 0.0032},
    "greater-curvature": {"w": 0.0045}, "lesser-curvature": {"w": 0.0045},
    "coronary-ligament-of-liver": {"shell": True, "w": 0.0025}, "falciform-ligament": {"shell": True, "w": 0.0025},
    "fissure-for-ligamentum-venosum": {**_DOWN, "shell": True, "w": 0.0025},
    "root-of-mesentery": {"w": 0.0045},
    "anterior-border-of-lung": {**_UP, "shell": "hull", "w": 0.0032, "pull": 0.6, "cord": True, "rounds": 40, "miss": 1}, "inferior-border-of-lung": {**_UP, "shell": "hull", "w": 0.0032, "cut": 0.1, "cord": True},
    "oblique-fissure": {"seam": (_LOWER, _UPPER + _MIDDLE), "shell": "hull", "w": 0.0028, "cut": 0.12, "reach": 0.03, "pull": 1.4, "cord": True},
    "horizontal-fissure": {"seam": (_UPPER, _MIDDLE), "shell": "hull", "w": 0.0028, "reach": 0.02, "pull": 1.4, "cord": True},
    "lateral-border-of-kidney": {"w": 0.0045, "on": ["ZK_cortex_r", "ZK_cortex_l"], "reach": 0.02}, "medial-border-of-kidney": {"w": 0.0045, "on": ["ZK_cortex_r", "ZK_cortex_l"], "reach": 0.02},
    # 舌・喉頭
    "median-sulcus-of-tongue": {**_DOWN, "w": 0.0013}, "terminal-sulcus-of-tongue": {**_DOWN, "w": 0.0013},
    "oblique-line-of-thyroid-cartilage": {**_UP, "w": 0.0014},
    # 脳
    "horizontal-fissure-of-cerebellum": {**_DOWN, "w": 0.002}, "primary-fissure": {**_DOWN, "w": 0.002},
    **{i: _SULCUS for i in """calcarine-sulcus central-sulcus cingulate-sulcus collateral-sulcus inferior-frontal-sulcus intraparietal-sulcus
       olfactory-sulcus parieto-occipital-sulcus postcentral-sulcus precentral-sulcus superior-frontal-sulcus superior-temporal-sulcus""".split()},
    "lateral-sulcus": {**_SULCUS, "w": 0.003},
    # 頭蓋の縫合
    "coronal-suture": {"away": _HEAD, **seam("frontal-bone", "parietal-bone"), "to": ["bregma", "pterion"], "cut": 0.09, "cord": True}, "sagittal-suture": {"away": _HEAD, **seam("FJ3380", "FJ3274"), "on": ["parietal-bone"], "to": ["bregma"], "order": True, "cord": True, "mid": True},
    "lambdoid-suture": {"away": _HEAD, **seam("occipital-bone", "parietal-bone"), "to": ["lambda", "asterion"], "cut": 0.09, "cord": True, "snap": 0.3}, "squamous-suture": suture("temporal-bone", "parietal-bone"),
    "occipitomastoid-suture": suture("occipital-bone", "temporal-bone"), "parietomastoid-suture": suture("parietal-bone", "temporal-bone"),
    "sphenofrontal-suture": suture("sphenoid-bone", "frontal-bone", 0.0016), "sphenoparietal-suture": suture("sphenoid-bone", "parietal-bone", 0.0016),
    "sphenosquamous-suture": suture("sphenoid-bone", "temporal-bone", 0.0016),
    "transverse-palatine-suture": seam("maxilla", "palatine-bone", 0.0012), "median-palatine-suture": {"w": 0.0012, "shell": True},
    # 頭蓋の稜・溝・縁
    "frontal-crest": {**_UP, "w": 0.002}, "supra-orbital-margin": {**_UP, "w": 0.0025, "snap": 0.4, "points": [(-0.0165, 1.5388, 0.1712), (-0.0196, 1.5400, 0.1707), (-0.0277, 1.5438, 0.1697), (-0.0356, 1.5415, 0.1668), (-0.0405, 1.5400, 0.1642), (-0.0444, 1.5378, 0.1612), (-0.0484, 1.5345, 0.1573)]}, "infra-orbital-margin": {**_UP, "w": 0.0025},
    "infra-orbital-groove": {**_DOWN, "w": 0.0018}, "piriform-aperture": {**_UP, "w": 0.0018},
    "base-of-mandible": {"w": 0.003, "snap": 0.3, "rounds": 30, "points": [(-0.0002, 1.4220, 0.1660), (-0.0075, 1.4218, 0.1650), (-0.0115, 1.4225, 0.1598), (-0.0195, 1.4245, 0.1534), (-0.0276, 1.4283, 0.1447), (-0.0355, 1.4347, 0.1350), (-0.0395, 1.4411, 0.1231), (-0.0410, 1.4455, 0.1135)]}, "mylohyoid-line": {**_UP, "w": 0.0018}, "mylohyoid-groove": {**_DOWN, "w": 0.0013},
    "external-occipital-crest": {**_UP, "w": 0.002}, "highest-nuchal-line": {"w": 0.0018, "rounds": 40}, "superior-nuchal-line": {**_UP, "w": 0.0022, "snap": 0.3, "pull": 0.5, "rounds": 60}, "inferior-nuchal-line": {**_UP, "w": 0.0022},
    "groove-for-transverse-sinus": {**_DOWN, "w": 0.004, "snap": 0.4, "pull": 0.5}, "groove-for-sigmoid-sinus": {**_DOWN, "w": 0.0035},
    "groove-for-superior-petrosal-sinus": {"w": 0.0013, "snap": 0.25, "rounds": 40, "points": [(-0.0390, 1.5198, 0.0785), (-0.0338, 1.5172, 0.0808), (-0.0285, 1.5146, 0.0832), (-0.0235, 1.5130, 0.0860), (-0.0186, 1.5122, 0.0886)]}, "groove-for-inferior-petrosal-sinus": {**_DOWN, "w": 0.0015},
    "groove-for-superior-sagittal-sinus": {**_DOWN, "w": 0.0032, "pull": 0.6, "cord": True, "toward": _HEAD}, "grooves-for-arteries": {**_DOWN, "w": 0.0015},
    "inferior-temporal-line": {"w": 0.0018, "shell": True}, "superior-temporal-line": {"w": 0.0018, "shell": True},
    "superior-border-of-petrous-part": {**_UP, "w": 0.0018}, "prechiasmatic-sulcus": {**_DOWN, "w": 0.0014, "mid": True, "add": [(0.0058, 1.5312, 0.1148)]},
    # 体幹・上肢の骨
    "costal-groove": {**_DOWN, "w": 0.002}, "groove-for-subclavian-artery": {**_DOWN, "w": 0.0025}, "groove-for-subclavian-vein": {**_DOWN, "w": 0.0022},
    "median-sacral-crest": {**_UP, "w": 0.003, "mid": True}, "intermediate-sacral-crest": {**_UP, "w": 0.0022}, "lateral-sacral-crest": {"w": 0.0025, "snap": 0.4},
    "trapezoid-line": {"w": 0.0025, "snap": 0.4},
    # 肩甲骨の3つの縁は、後ろから見た輪郭の点を通る（上縁は棘上窩の中を通っていた）
    "lateral-border-of-scapula": {**_UP, "w": 0.0032, "snap": 0.3, "pull": 0.6, "rounds": 40, "points": [(-0.1358, 1.275, 0.0499), (-0.1306, 1.265, 0.0419), (-0.1279, 1.255, 0.0344), (-0.1244, 1.245, 0.0271), (-0.1196, 1.235, 0.0233), (-0.1160, 1.225, 0.0198), (-0.1132, 1.215, 0.0174), (-0.1110, 1.205, 0.0163), (-0.1071, 1.195, 0.0128)]},
    "medial-border-of-scapula": {**_UP, "w": 0.0032, "snap": 0.3, "pull": 0.6, "rounds": 40, "points": [(-0.0836, 1.195, -0.0012), (-0.0780, 1.205, -0.0024), (-0.0729, 1.215, -0.0028), (-0.0692, 1.225, -0.0020), (-0.0628, 1.245, 0.0018), (-0.0587, 1.265, 0.0066), (-0.0576, 1.285, 0.0082), (-0.0572, 1.305, 0.0122), (-0.0597, 1.315, 0.0151), (-0.0648, 1.325, 0.0220), (-0.0710, 1.335, 0.0256)]},
    "superior-border-of-scapula": {**_UP, "w": 0.0025, "snap": 0.4, "pull": 0.6, "rounds": 30, "points": [(-0.0780, 1.3380, 0.0299), (-0.0840, 1.3337, 0.0368), (-0.0880, 1.3305, 0.0412), (-0.0920, 1.3282, 0.0442), (-0.0960, 1.3262, 0.0475), (-0.1000, 1.3244, 0.0508), (-0.1040, 1.3219, 0.0523)]},
    "anatomical-neck": {**_DOWN, "w": 0.0025, "loop": True}, # 上腕骨を 5mm ごとに輪切りにして、いちばんへこむ所（溝）と、その両わきの角（大結節稜・小結節稜）を通す
    "crest-of-greater-tubercle": {"w": 0.0026, "snap": 0.3, "rounds": 30, "points": [(-0.1810, 1.3030, 0.0886), (-0.1813, 1.2990, 0.0883), (-0.1854, 1.2900, 0.0873), (-0.1866, 1.2800, 0.0866), (-0.1867, 1.2700, 0.0868), (-0.1875, 1.2600, 0.0872)]},
    "crest-of-lesser-tubercle": {"w": 0.0023, "snap": 0.3, "rounds": 30, "points": [(-0.1655, 1.3030, 0.0950), (-0.1668, 1.2980, 0.0920), (-0.1672, 1.2940, 0.0900), (-0.1683, 1.2890, 0.0885), (-0.1690, 1.2820, 0.0862), (-0.1703, 1.2740, 0.0847)]},
    "intertubercular-sulcus": {"w": 0.0026, "snap": 0.3, "rounds": 30, "points": [(-0.1746, 1.3250, 0.0908), (-0.1741, 1.3150, 0.0912), (-0.1746, 1.3050, 0.0908), (-0.1744, 1.2950, 0.0887), (-0.1759, 1.2850, 0.0869), (-0.1785, 1.2750, 0.0862), (-0.1800, 1.2680, 0.0863)]}, "radial-groove": {**_DOWN, "w": 0.0035, "pull": 0.4, "rounds": 60},
    "lateral-supracondylar-ridge": {**_UP, "w": 0.0025}, "medial-supracondylar-ridge": {**_UP, "w": 0.0025},
    "interosseous-border-of-radius": {**_UP, "w": 0.002}, "interosseous-border-of-ulna": {**_UP, "w": 0.002}, "posterior-border-of-ulna": {**_UP, "w": 0.002},
    "supinator-crest": {**_UP, "w": 0.0018},
    # 切痕（縁のくぼみ）・横隔膜・肺間膜・眼窩など（2026-12-28 の第2弾）
    "greater-sciatic-notch": {"w": 0.0028, "snap": 0.2, "rounds": 24, "points": [(-0.0478, 0.8652, 0.0300), (-0.0462, 0.8638, 0.0330), (-0.0459, 0.8629, 0.0365), (-0.0461, 0.8628, 0.0395), (-0.0470, 0.8637, 0.0440), (-0.0560, 0.8650, 0.0500), (-0.0670, 0.8620, 0.0525), (-0.0685, 0.8570, 0.0520), (-0.0660, 0.8520, 0.0497), (-0.0662, 0.8440, 0.0464), (-0.0609, 0.8360, 0.0434), (-0.0520, 0.8280, 0.0404), (-0.0476, 0.8215, 0.0346)]},
    "lesser-sciatic-notch": {**_UP, "w": 0.0028, "to": ["ischial-spine"], "add": [(-0.062, 0.776, 0.031)]},
    "mandibular-notch": {**_UP, "w": 0.002, "add": [(-0.0447, 1.4900, 0.1310), (-0.0450, 1.4950, 0.0985)]},
    "jugular-notch": {**_UP, "w": 0.0028, "add": [(-0.0105, 1.3240, 0.1385), (0.0140, 1.3240, 0.1385)]},
    "superciliary-arch": {**_UP, "w": 0.0035, "pull": 0.5},
    "cardiac-notch": {**_UP, "w": 0.0032, "cord": True, "shell": True, "pull": 0.6, "add": [(0.0337, 1.2194, 0.1891), (0.0422, 1.2035, 0.1904), (0.0395, 1.1779, 0.1918)]},
    "medial-arcuate-ligament": {"w": 0.0025}, "pulmonary-ligament": {"w": 0.0025, "shell": True}, "fissure-for-round-ligament": {**_DOWN, "w": 0.0022, "shell": True},
    "transverse-ridges-of-sacrum": {**_UP, "w": 0.0016, "cut": 0.0145, "pull": 0.4, "snap": 0.35, "add": [(s * x, y, z) for x, y, z in ((0.0130, 0.8800, 0.0515), (0.0120, 0.8680, 0.0280), (0.0110, 0.8535, 0.0165), (0.0100, 0.8340, 0.0122)) for s in (-1, 1)]},
    "cruciform-eminence": {"w": 0.0025, "points": [(-0.0003, 1.5555, -0.0107), (-0.0006, 1.5188, -0.0027), (-0.0001, 1.5103, 0.0073), (-0.0267, 1.5252, -0.0050), (0.0255, 1.5252, -0.0050)], "pairs": [(0, 1), (1, 2), (1, 3), (1, 4)], "face": (0, 0.1, 1), "pull": 0.1, "snap": 0.2},
    "superior-orbital-fissure": {"w": 0.0018},
    "groove-for-ulnar-nerve": {**_DOWN, "w": 0.0025, "add": [(-0.187, 1.056, 0.0635), (-0.187, 1.039, 0.063)]},
    # 下肢の骨
    "iliac-crest": {**_UP, "w": 0.0045}, "arcuate-line-of-ilium": {**_UP, "w": 0.0025, "pull": 0.4}, "pecten-pubis": {**_UP, "w": 0.0022},
    "anterior-gluteal-line": {"w": 0.002}, "inferior-gluteal-line": {"w": 0.002}, "posterior-gluteal-line": {"w": 0.002},
    "intercondylar-line": {"w": 0.0018}, "intertrochanteric-crest": {**_UP, "w": 0.0035, "snap": 0.2, "pull": 0.4, "rounds": 60}, "intertrochanteric-line": {**_UP, "w": 0.0025, "snap": 0.2, "pull": 0.4, "rounds": 60},
    "linea-aspera": {**_UP, "w": 0.0032}, "lateral-lip-of-linea-aspera": {"w": 0.0016}, "medial-lip-of-linea-aspera": {"w": 0.0016},
    "lateral-supracondylar-line": {**_UP, "w": 0.002}, "medial-supracondylar-line": {**_UP, "w": 0.002}, "pectineal-line-of-femur": {**_UP, "w": 0.002},
    "anterior-border-of-tibia": {**_UP, "w": 0.0028, "pull": 0.6, "rounds": 60}, "interosseous-border-of-tibia": {**_UP, "w": 0.002, "cut": 0.07}, "soleal-line": {**_UP, "w": 0.0022},
    "anterior-border-of-fibula": {**_UP, "w": 0.0016, "pull": 0.6, "rounds": 40}, 
    # 骨間縁は、骨間膜の付く線（前縁のすぐ内側）。その後ろの、内側へ強く張り出す稜が内側稜
    "interosseous-border-of-fibula": {"w": 0.0016, "snap": 0.3, "rounds": 40, "points": [(-0.1010, 0.2400, 0.0672), (-0.1002, 0.2100, 0.0663), (-0.0991, 0.1800, 0.0652), (-0.0976, 0.1500, 0.0641), (-0.0958, 0.1200, 0.0645), (-0.0941, 0.0900, 0.0646)]},
    "medial-crest-of-fibula": {"w": 0.0016, "snap": 0.3, "rounds": 40, "points": [(-0.0991, 0.2400, 0.0565), (-0.0973, 0.2100, 0.0576), (-0.0955, 0.1800, 0.0594), (-0.0935, 0.1500, 0.0612), (-0.0929, 0.1200, 0.0614)]}, "posterior-border-of-fibula": {**_UP, "w": 0.0016, "cut": 0.09},
}
