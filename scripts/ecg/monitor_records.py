# モニターだけの見本（12誘導の無い記録）の共通部分。docs/心電図の追加.md
from __future__ import annotations

import numpy as np
from scipy import signal


def clean_monitor(x: np.ndarray, fs: float) -> np.ndarray:
    """見せるための波形（1つの誘導）: 0.5 Hz より下のゆれを引き（細動の波はゆがめない）、40 Hz より上を落とす"""
    b, a = signal.butter(2, 0.5 / (fs / 2), "high")
    y = signal.filtfilt(b, a, x)
    b, a = signal.butter(3, min(40, fs / 2 - 1) / (fs / 2), "low")
    return signal.filtfilt(b, a, y)
