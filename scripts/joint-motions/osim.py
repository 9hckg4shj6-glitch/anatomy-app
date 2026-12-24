"""OpenSim の模型（.osim）をそのまま読んで、筋の活動を静的最適化で求める（solve.py が使う。docs/動きの図鑑.md「体幹と首の動き」）。

- 首と頭: Mortensen・Vasavada・Merryweather 2018 の HYOID モデル（MIT。頭と頚椎・舌骨の筋 72）。頚椎は上（頭〜第2頚椎）と下（第2頚椎〜第1胸椎）の
  2つに分けて曲がり、その間の椎骨は連動する
- 股関節の回旋: OpenSim の gait2392（CC BY 3.0。Delp ら 1990 から）。MyoLeg に無い大腿方形筋・双子筋がある

筋の力は、腱を伸びないものとした Hill 型（Thelen 2003 と同じ形の長さ‐張力・速さ‐張力）。受動の張力は入れない（動く範囲の端だけで効くので）。
"""
from __future__ import annotations

import math

import numpy as np
import opensim
from scipy.optimize import lsq_linear

opensim.Logger.setLevelString("Off")
G = 9.81


def force_length(n: np.ndarray) -> np.ndarray:
    """長さ‐張力（最適な長さを 1）"""
    return np.exp(-((n - 1) ** 2) / 0.45)


def force_velocity(v: np.ndarray) -> np.ndarray:
    """速さ‐張力（v は最大の短縮の速さ 10 lopt/s を 1。負＝縮む）。縮みながらは小さく、伸ばされながらは 1.4 まで"""
    v = np.clip(v, -1, 1)
    return np.where(v <= 0, (1 + v) / (1 - v / 0.25), (1 + v * 1.4 * 5.25 / 0.35 * 0.25) / (1 + v * 5.25 / 0.35 * 0.25))


class Osim:
    def __init__(self, path: str, muscles: dict[str, str], bodies: list[str]):
        """muscles は模型の筋の名前 → アプリの筋の語（左は語のあとに @l）、bodies は重さを数える体の部分"""
        self.model = opensim.Model(path)
        self.state = self.model.initSystem()
        self.coordinates = {c.getName(): c for c in self.model.getCoordinateSet()}
        self.muscles = [m for m in self.model.getMuscles() if m.getName() in muscles]
        self.names = [m.getName() for m in self.muscles]
        self.terms = [muscles[n] for n in self.names]
        self.fmax = np.array([m.getMaxIsometricForce() for m in self.muscles])
        self.lopt = np.array([m.getOptimalFiberLength() for m in self.muscles])
        self.slack = np.array([m.getTendonSlackLength() for m in self.muscles])
        self.penn = np.array([m.getPennationAngleAtOptimalFiberLength() for m in self.muscles])
        self.bodies = [self.model.getBodySet().get(b) for b in bodies]
        self.free = [n for n, c in self.coordinates.items() if not c.isDependent(self.state)]

    def pose(self, angles: dict[str, float]) -> None:
        for n in self.free:
            self.coordinates[n].setValue(self.state, math.radians(angles.get(n, 0.0)), False)
        self.model.assemble(self.state)
        self.model.realizePosition(self.state)

    def lengths(self) -> np.ndarray:
        return np.array([m.getLength(self.state) for m in self.muscles])

    def potential(self, gravity: np.ndarray, loads: list[tuple[str, tuple, np.ndarray]]) -> float:
        V = 0.0
        for b in self.bodies:
            p = b.findStationLocationInGround(self.state, b.getMassCenter())
            V -= b.getMass() * float(gravity @ np.array([p.get(i) for i in range(3)]))
        for body, local, f in loads:
            p = self.model.getBodySet().get(body).findStationLocationInGround(self.state, opensim.Vec3(*local))
            V -= float(f @ np.array([p.get(i) for i in range(3)]))
        return V

    def capacity(self, L: np.ndarray, speed: np.ndarray) -> np.ndarray:
        """活動 1 のときの力（N）。L は筋と腱の長さ（m）、speed はその変わる速さ（m/s）"""
        h = self.lopt * np.sin(self.penn)
        along = np.maximum(L - self.slack, 0.2 * self.lopt)
        fiber = np.sqrt(along**2 + h**2)
        cos = along / fiber
        return self.fmax * force_length(fiber / self.lopt) * force_velocity(speed * cos / (10 * self.lopt)) * cos

    def solve(self, times: np.ndarray, poses: list[dict[str, float]], gravities: list[np.ndarray], balance: list[str],
              torques: list[dict[str, float]], loads: list[tuple[str, tuple, np.ndarray]] = (), reserve: dict[str, float] | None = None) -> dict:
        """reserve は関節 → 模型に無いもの（靱帯・関節包・舌骨の筋）が受けるトルクの目安（N·m。これだけ出すと、筋1つを全力にするのと同じ重さに数える）"""
        n = len(poses)
        dt = times[1] - times[0]
        lengths = []
        for a in poses:
            self.pose(a)
            lengths.append(self.lengths())
        Ls = np.array(lengths)
        speed = (np.roll(Ls, -1, axis=0) - np.roll(Ls, 1, axis=0)) / (2 * dt)
        act = np.zeros_like(Ls)
        resid = np.zeros(n)
        for k, a in enumerate(poses):
            tau = np.zeros(len(balance))
            R = np.zeros((len(balance), len(self.muscles)))
            for c, name in enumerate(balance):
                side = []
                for sign in (1, -1):
                    self.pose(dict(a, **{name: a.get(name, 0.0) + sign * 0.4}))
                    side.append((self.potential(gravities[k], loads), self.lengths()))
                rad = math.radians(0.8)
                tau[c] = (side[0][0] - side[1][0]) / rad - torques[k].get(name, 0.0)
                R[c] = -(side[0][1] - side[1][1]) / rad
            B = R * self.capacity(Ls[k], speed[k])
            w = math.sqrt(1.0e3)
            nm = B.shape[1]
            extra = np.diag([(reserve or {}).get(c, 0.0) for c in balance])
            B = np.hstack([B, extra])
            lo, hi = np.concatenate([np.zeros(nm), np.full(len(balance), -3.0)]), np.concatenate([np.ones(nm), np.full(len(balance), 3.0)])
            sol = lsq_linear(np.vstack([w * B, np.eye(B.shape[1])]), np.concatenate([w * tau, np.zeros(B.shape[1])]), bounds=(lo, hi), method="bvls")
            act[k] = sol.x[:nm]
            resid[k] = float(np.max(np.abs(B @ sol.x - tau)))
        return {"act": act, "speed": speed, "resid": resid, "names": self.names, "terms": self.terms, "fmax": self.fmax}
