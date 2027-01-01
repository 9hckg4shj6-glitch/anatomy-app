"""「からだの旅」のシナプスに並べる受容体の形を、PDB の実測構造（CC0）から作る（docs/からだの旅.md「受容体」）。
使い方: python3 -E scripts/journey/molecules.py → data-raw/journey-molecules/raw.json・raw.bin（nm）。続けて node scripts/journey/molecules.mjs
元の構造: data-raw/journey-molecules/pdb/<ID>.cif.gz（https://files.rcsb.org/download/<ID>.cif.gz）

ampa: 5WEO（AMPA 型グルタミン酸受容体 GluA2。グルタミン酸が付いて開いた形。ラット。クライオ電顕 4.2 Å）
nachr: 7QL5（筋型のニコチン性アセチルコリン受容体。ニコチンが付いた形。シビレエイ。クライオ電顕 2.5 Å）
向き: 穴の軸を y（細胞の外が上）、膜の外側の面を y = 0
"""
import sys
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sarcomere"))
sys.path.insert(0, str(ROOT))
import pdb as cif
from isosurface import Writer, density, surface_nets

cif.RAW = ROOT.parent / "data-raw/journey-molecules/pdb"
AMINO = set("ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL".split())
out = Writer(cif.RAW.parent)


def build(name, pdb, chains, pore, outside, top, keep=None):
    """pore: 膜を貫く穴の所の残基・outside: 細胞の外の残基・top: 膜の外側の面が、穴の所の真ん中から何 nm 上か"""
    d = cif.read(pdb)
    s = np.isin(d["comp"], list(AMINO)) & np.isin(d["chain"], chains)
    if keep:
        s &= (d["res"] >= keep[0]) & (d["res"] <= keep[1])
    d = {k: v[s] for k, v in d.items()}
    ca = d["atom"] == "CA"
    def middle(lo, hi):
        return np.mean([d["xyz"][ca & (d["chain"] == c) & (d["res"] >= lo) & (d["res"] <= hi)].mean(0) for c in chains], 0)
    a, b = middle(*pore), middle(*outside)
    y = (b - a) / np.linalg.norm(b - a)
    x = np.cross(y, [0, 0, 1.0])
    x /= np.linalg.norm(x)
    frame = np.stack([x, y, np.cross(x, y)])
    xyz = (d["xyz"] - a) @ frame.T - [0, top, 0]
    f, lo = density(xyz, 0.16, 0.34)
    v, t = surface_nets(f, lo, 0.16, 0.3 * np.percentile(f[f > f.max() * 0.05], 90))
    out.add(name, position=v, index=t)
    print(name, len(xyz), "原子", len(t), "三角形", "幅と高さ（nm）", v.min(0).round(1), v.max(0).round(1), "鎖", {c: (int(d["res"][d["chain"] == c].min()), int(d["res"][d["chain"] == c].max())) for c in chains})


# GluA2: 膜を貫く M3 の穴側（残基 600〜620 の前後）。7QL5: M2（α の 243〜261 に当たる所）
build("ampa", "5WEO", list("ABCD"), (596, 622), (10, 380), 1.6, keep=(1, 830))
build("nachr", "7QL5", list("ABCDE"), (244, 264), (10, 200), 1.7)
out.save()
