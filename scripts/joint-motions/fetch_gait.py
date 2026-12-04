"""歩行周期（動きの図鑑の「歩く」）のもとのデータを取る: Fukuchi・Fukuchi・Duarte「A public data set of overground and treadmill walking
kinematics and kinetics of healthy individuals」（PeerJ 2018、figshare doi:10.6084/m9.figshare.5722711、CC BY 4.0）。

WBDSascii.zip（約 690 MB）から、地面をふつうの速さで歩いたときの関節の角度（*walkOCang.txt）と関節のトルク（*walkOCknt.txt）だけを、
HTTP の Range で zip の中から取り出して data-raw/gait/wbds に置く（全体は落とさない）。被験者の表 WBDSinfo.csv も。

使い方: python3 scripts/joint-motions/fetch_gait.py（scripts/fetch-sources.sh から呼ぶ）
"""
from __future__ import annotations

import io
import os
import re
import sys
import urllib.error
import urllib.request
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
OUT = os.path.join(ROOT, "data-raw/gait/wbds")
ZIP = "https://ndownloader.figshare.com/files/68194516"
INFO = "https://ndownloader.figshare.com/files/68504641"


class HttpFile(io.RawIOBase):
    """Range で読むファイル（figshare は署名つきの S3 へ飛ばし、時間がたつと 403 になるので、そのときは引き直す）"""

    def __init__(self, url: str):
        self.src = url
        self.resolve()
        self.pos = 0

    def resolve(self) -> None:
        with urllib.request.urlopen(urllib.request.Request(self.src, method="HEAD"), timeout=60) as r:
            self.url = r.geturl()
            self.size = int(r.headers["Content-Length"])

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, off: int, whence: int = 0) -> int:
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def readinto(self, b) -> int:
        n = min(len(b), self.size - self.pos)
        if n <= 0:
            return 0
        for attempt in range(2):
            try:
                req = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{self.pos + n - 1}"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    data = r.read()
                break
            except urllib.error.HTTPError:
                if attempt:
                    raise
                self.resolve()
        b[:len(data)] = data
        self.pos += len(data)
        return len(data)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    with urllib.request.urlopen(INFO, timeout=120) as r:
        open(os.path.join(OUT, "WBDSinfo.csv"), "wb").write(r.read())
    z = zipfile.ZipFile(io.BufferedReader(HttpFile(ZIP), buffer_size=1 << 20))
    names = [n for n in z.namelist() if re.search(r"walkOC(ang|knt)\.txt$", n)]
    for name in names:
        path = os.path.join(OUT, os.path.basename(name))
        if not os.path.exists(path):
            open(path, "wb").write(z.read(name))
    print(f"data-raw/gait/wbds: {len(names)} ファイル")


if __name__ == "__main__":
    sys.exit(main())
