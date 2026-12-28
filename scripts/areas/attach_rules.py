"""筋の付着面（attach.py）の、手で決める所。

USE    Z-Anatomy の付着面が実際より狭い・場所が違うもの。代わりに骨の部位の面のピン（content/pins.json・areas.json）の範囲を使う
ADD    足りない所を、ほかの筋（同じ筋の部分）の付着から足す
LINK   球と球の間が空いていても、この距離（m）までは1本の帯に結ぶ（骨の縁に沿って続く付着）
SHIFT  付着面を骨に写す前にずらす量（m）
"""
USE = {
    # 側頭窩の全体（Z-Anatomy の面は前の方だけ）
    "temporalis@origin": ["temporal-fossa"],
}
ADD = {
    # Z-Anatomy の面は後頭骨だけ。第7頚椎〜第12胸椎の棘突起を足す
    "trapezius@origin": ["transverse-part-of-trapezius@origin", "ascending-part-of-trapezius@origin"],
}
LINK = {
    "flexor-digitorum-profundus@origin": 0.055,
    # 仙骨の正中仙骨稜に続く付着
    **{f"{m}@origin": 0.036 for m in ("iliocostalis-lumborum", "longissimus", "longissimus-thoracis", "multifidus")},
    **{f"{m}-intercostal@{k}": 0.035 for m in ("external", "internal") for k in ("origin", "insertion")},
}
SHIFT = {}

# 元の形の縁に深い切れこみがあり、虫食いに見えるもの: すき間をふさぐ幅（m）
# 肩甲下筋の起始は、筋の中の腱の板のあいだが切れこみになっている。教科書の図と同じく、肩甲下窩いっぱいの1枚にする
FILL = {"subscapularis@origin": 0.012}
