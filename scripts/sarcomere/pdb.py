"""PDB（mmCIF）の原子を読む。骨格筋の収縮の模型（docs/骨格筋と胎児循環.md）の分子の形を作るのに使う。"""
import gzip
from pathlib import Path
import numpy as np

RAW = Path(__file__).resolve().parents[2] / "data-raw/sarcomere/pdb"


def read(pdb: str):
    """原子ごとの 鎖・残基番号・原子名・元素・座標（nm）。水素は除く"""
    cols, rows = [], []
    for line in gzip.open(RAW / f"{pdb}.cif.gz", "rt"):
        if line.startswith("_atom_site."):
            cols.append(line.strip().split(".")[1])
        elif line.startswith(("ATOM", "HETATM")):
            rows.append(line.split())
    c = {k: i for i, k in enumerate(cols)}
    first = rows[0][c["pdbx_PDB_model_num"]]
    rows = [r for r in rows if r[c["type_symbol"]] != "H" and r[c["pdbx_PDB_model_num"]] == first]
    return {
        "chain": np.array([r[c["auth_asym_id"]] for r in rows]),
        "res": np.array([int(r[c["auth_seq_id"]]) for r in rows]),
        "atom": np.array([r[c["label_atom_id"]].strip('"') for r in rows]),
        "element": np.array([r[c["type_symbol"]] for r in rows]),
        "comp": np.array([r[c["label_comp_id"]] for r in rows]),
        "xyz": np.array([[float(r[c[f"Cartn_{k}"]]) for k in "xyz"] for r in rows]) / 10,
    }


def fit(a, b):
    """点の組 a を b に重ねる回転 R と移動 t（b ≈ a @ R.T + t）"""
    ca, cb = a.mean(0), b.mean(0)
    u, _, vt = np.linalg.svd((a - ca).T @ (b - cb))
    d = np.sign(np.linalg.det(vt.T @ u.T))
    r = vt.T @ np.diag([1, 1, d]) @ u.T
    return r, cb - r @ ca


def screw(r, t):
    """回転 r・移動 t のらせんの軸（向き・通る点）・1回の回転（度）・進み（nm）"""
    angle = np.arccos(np.clip((np.trace(r) - 1) / 2, -1, 1))
    axis = np.array([r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1]]) / (2 * np.sin(angle))
    rise = axis @ t
    point = np.linalg.lstsq(np.eye(3) - r, t - axis * rise, rcond=None)[0]
    return axis, point, np.degrees(angle), rise
