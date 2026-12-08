// 道すじの管（docs/模型とピンの欠け.md 段階2）の形の道具: 点の列 → なめらかな曲線 → 太さを持つ管（閉じた形）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。

const sub = (a, b) => a.map((v, k) => v - b[k]);
const add = (a, b) => a.map((v, k) => v + b[k]);
const mul = (a, s) => a.map((v) => v * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));

/**
 * 点の列を通る曲線（centripetal Catmull-Rom）を、step（m）ごとの点にする。
 * 両端は端の点をのばした仮の点で受ける
 */
export function smooth(points, step = 0.001) {
  if (points.length < 2) throw new Error("道すじの点が2つ未満");
  const P = [add(points[0], sub(points[0], points[1])), ...points, add(points.at(-1), sub(points.at(-1), points.at(-2)))];
  const out = [points[0]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    const knot = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(...sub(b, a))));
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    const n = Math.max(1, Math.ceil(Math.hypot(...sub(p2, p1)) / step));
    for (let j = 1; j <= n; j++) {
      const t = t1 + ((t2 - t1) * j) / n;
      const lerp = (a, b, ta, tb) => add(mul(a, (tb - t) / (tb - ta)), mul(b, (t - ta) / (tb - ta)));
      const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
      out.push(lerp(b1, b2, t1, t2));
    }
  }
  return out;
}

/**
 * 曲線に沿った管。radius は太さ（m）、taper は終わりの太さの割合（枝の先を細く）。
 * 輪の向きは前の輪から少しずつ回す（parallel transport）のでねじれない。両端はふたをする
 */
export function tube(line, radius, { around = 10, taper = 1, start = 1 } = {}) {
  const positions = [], indices = [];
  const n = line.length;
  const tangents = line.map((_, i) => unit(sub(line[Math.min(n - 1, i + 1)], line[Math.max(0, i - 1)])));
  // 最初の輪の向き: 接線にもっとも直交に近い軸から
  const t0 = tangents[0];
  const axis = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].sort((a, b) => Math.abs(dot(a, t0)) - Math.abs(dot(b, t0)))[0];
  let normal = unit(sub(axis, mul(t0, dot(axis, t0))));
  const rings = [];
  for (let i = 0; i < n; i++) {
    const t = tangents[i];
    normal = unit(sub(normal, mul(t, dot(normal, t))));
    const binormal = cross(t, normal);
    const f = n === 1 ? 1 : i / (n - 1);
    const r = radius * (start + (taper - start) * f);
    const ring = [];
    for (let k = 0; k < around; k++) {
      const a = (2 * Math.PI * k) / around;
      ring.push(positions.length / 3);
      positions.push(...add(line[i], add(mul(normal, Math.cos(a) * r), mul(binormal, Math.sin(a) * r))));
    }
    rings.push(ring);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = rings[i], b = rings[i + 1];
    for (let k = 0; k < around; k++) {
      const k2 = (k + 1) % around;
      indices.push(a[k], b[k], b[k2], a[k], b[k2], a[k2]);
    }
  }
  // ふた（端の点を1つ足して扇に）
  for (const [i, flip] of [[0, true], [n - 1, false]]) {
    const c = positions.length / 3;
    positions.push(...line[i]);
    const ring = rings[i];
    for (let k = 0; k < around; k++) {
      const k2 = (k + 1) % around;
      if (flip) indices.push(c, ring[k2], ring[k]);
      else indices.push(c, ring[k], ring[k2]);
    }
  }
  return { positions, indices };
}

export function merge(shapes) {
  const positions = [], indices = [];
  for (const s of shapes) {
    const offset = positions.length / 3;
    positions.push(...s.positions);
    for (const i of s.indices) indices.push(i + offset);
  }
  return { positions, indices };
}

export { sub, add, mul, dot, cross, unit };
