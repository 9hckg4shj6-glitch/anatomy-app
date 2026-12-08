// 三角形の集まりを x = X の面で切った輪郭（scripts/swallow/slice.mjs・scripts/breathing/slice.mjs で共有）。点は [z, y]
export function sliceLoops(part, X) {
  const p = part.points, t = part.triangles;
  const segs = [];
  for (let i = 0; i < t.length; i += 3) {
    const v = [t[i], t[i + 1], t[i + 2]].map((k) => [p[k * 3] - X, p[k * 3 + 1], p[k * 3 + 2]]);
    const pts = [];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      if ((a[0] < 0) !== (b[0] < 0)) { const s = a[0] / (a[0] - b[0]); pts.push([a[2] + (b[2] - a[2]) * s, a[1] + (b[1] - a[1]) * s]); }
    }
    if (pts.length === 2) segs.push(pts);
  }
  // つなぐ
  const key = (q) => `${Math.round(q[0] * 1e6)},${Math.round(q[1] * 1e6)}`;
  const adj = new Map();
  segs.forEach((s, i) => { for (const q of s) { const k = key(q); if (!adj.has(k)) adj.set(k, []); adj.get(k).push(i); } });
  const used = new Uint8Array(segs.length);
  const loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = [segs[i][0], segs[i][1]];
    for (;;) {
      const k = key(loop[loop.length - 1]);
      const next = (adj.get(k) ?? []).find((j) => !used[j]);
      if (next === undefined) break;
      used[next] = 1;
      const s = segs[next];
      loop.push(key(s[0]) === k ? s[1] : s[0]);
    }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}
