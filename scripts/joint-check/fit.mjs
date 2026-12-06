// 関節の回す中心（と連動の大きさ）を、骨の形から当てはめる（scripts/joints.mjs が使う）。
// 動く骨 A の関節の近くの点が、動かしても止まっている骨 B の面から安静位と同じすき間を保つ（めり込まない・離れない）ように決める。
// 骨の形は BodyParts3D（軟骨は無いので、安静位の骨と骨のすき間が関節の軟骨の厚さにあたる）
import { grid, withNormals } from "./gap.mjs";

const CELL = 0.006;

/** 4x4 行列（行優先 16） */
export const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return o;
}
export function rot(axis, deg) {
  const l = Math.hypot(...axis), [x, y, z] = axis.map((v) => v / l), t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  return [x * x * C + c, x * y * C - z * s, x * z * C + y * s, 0, y * x * C + z * s, y * y * C + c, y * z * C - x * s, 0, z * x * C - y * s, z * y * C + x * s, z * z * C + c, 0, 0, 0, 0, 1];
}
export const trans = (v) => [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1];
export const about = (pivot, axis, deg) => mul(trans(pivot), mul(rot(axis, deg), trans(pivot.map((v) => -v))));
export const apply = (m, p) => [0, 1, 2].map((i) => m[i * 4] * p[0] + m[i * 4 + 1] * p[1] + m[i * 4 + 2] * p[2] + m[i * 4 + 3]);

/** 動く骨の点（center から radius の中）と、止まっている骨の格子 */
export function prepare(moving, fixed, center, radius) {
  const pts = [];
  for (const m of moving) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      const q = [p[i], p[i + 1], p[i + 2]];
      if (Math.hypot(q[0] - center[0], q[1] - center[1], q[2] - center[2]) < radius) pts.push(q);
    }
  }
  // 点が多いと遅いので、間引いて 600 点ほどに（決まった間隔なので同じ入力なら同じ点）
  const stride = Math.max(1, Math.ceil(pts.length / 600));
  return { pts: pts.filter((_, i) => i % stride === 0), cells: grid(fixed.map(withNormals)) };
}

/** 行列 m で動かした A の点の、B の面からの符号つき距離（近い k 点の平均 contact と、いちばん小さい min） */
export function measure({ pts, cells }, m, reach = 0.03, k = 40) {
  const R = Math.ceil(reach / CELL);
  const found = [];
  for (const p0 of pts) {
    const [x, y, z] = apply(m, p0);
    const [cx, cy, cz] = [Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)];
    let best = null, bd = reach * reach;
    for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
      const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (!list) continue;
      for (const q of list) {
        const d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2;
        if (d < bd) { bd = d; best = q; }
      }
    }
    if (!best) continue;
    const s = (x - best[0]) * best[3] + (y - best[1]) * best[4] + (z - best[2]) * best[5];
    found.push(Math.sqrt(bd) * (s < 0 ? -1 : 1));
  }
  if (!found.length) return { min: reach, contact: reach };
  found.sort((a, b) => a - b);
  const near = found.slice(0, k);
  return { min: found[0], contact: near.reduce((s, v) => s + v, 0) / near.length };
}

/** Nelder–Mead（決まった手順なので、同じ入力なら同じ答え） */
export function minimize(f, x0, step, iterations = 120) {
  const n = x0.length;
  let simplex = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step[j] : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iterations; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const best = simplex[0], worst = simplex[n];
    const centroid = x0.map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const at = (t) => centroid.map((c, j) => c + t * (worst.x[j] - c));
    const r = { x: at(-1) }; r.f = f(r.x);
    if (r.f < best.f) {
      const e = { x: at(-2) }; e.f = f(e.x);
      simplex[n] = e.f < r.f ? e : r;
    } else if (r.f < simplex[n - 1].f) simplex[n] = r;
    else {
      const c = { x: at(0.5) }; c.f = f(c.x);
      if (c.f < worst.f) simplex[n] = c;
      else simplex = simplex.map((p, i) => (i === 0 ? p : (() => { const x = p.x.map((v, j) => best.x[j] + 0.5 * (v - best.x[j])); return { x, f: f(x) }; })()));
    }
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0];
}

/**
 * すき間が安静位のまま保たれるほど小さい値。poses は角度ごとの A の行列、rest は安静位の測り値。
 * 離れる（contact が増える）・めり込む（min が安静位より 1mm 以上小さい）ほど大きい
 */
export function cost(prep, poses, rest) {
  let sum = 0;
  for (const m of poses) {
    const g = measure(prep, m);
    sum += ((g.contact - rest.contact) * 1000) ** 2 + 4 * Math.max(0, (rest.min - g.min) * 1000 - 1) ** 2;
  }
  return sum / poses.length;
}

const sub = (a, b) => a.map((v, i) => v - b[i]);
const crossV = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unitV = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };

/** 軸に直角な2つの向き */
export function plane(axis) {
  const a = unitV(axis);
  const ref = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = unitV(crossV(a, ref));
  return [u, crossV(a, u)];
}

/**
 * 蝶番の関節の回す中心を、軸に直角な面の中で当てはめる。angles（°）で動かしても、moving の関節の近くの点が fixed の面から
 * 安静位と同じすき間を保つように。返り値は新しい中心と、角度ごとのすき間（mm）
 */
export function fitHinge({ moving, fixed, center, radius, axis, pivot, angles, tilt = false }) {
  const prep = prepare(moving, fixed, center, radius);
  const rest = measure(prep, I());
  const [u, v] = plane(axis);
  const place = (x) => {
    const p = pivot.map((c, i) => c + x[0] * u[i] + x[1] * v[i]);
    const ax = tilt ? unitV(axis.map((c, i) => c + x[2] * u[i] + x[3] * v[i])) : axis;
    return { p, ax };
  };
  const f = (x) => {
    const { p, ax } = place(x);
    return cost(prep, angles.map((a) => about(p, ax, a)), rest);
  };
  const before = f(tilt ? [0, 0, 0, 0] : [0, 0]);
  const best = minimize(f, tilt ? [0, 0, 0, 0] : [0, 0], tilt ? [0.006, 0.006, 0.05, 0.05] : [0.006, 0.006], tilt ? 160 : 80);
  const { p, ax } = place(best.x);
  const report = angles.map((a) => {
    const g = measure(prep, about(p, ax, a));
    return [a, +(g.min * 1000).toFixed(1), +(g.contact * 1000).toFixed(1)];
  });
  return { pivot: p, axis: ax, before, after: best.f, rest: [+(rest.min * 1000).toFixed(1), +(rest.contact * 1000).toFixed(1)], report };
}

/**
 * 角度ごとに、回す角度（rotate(a)°・axis・中心 center）を決めた骨の位置（平行移動 2つの向き）を当てはめ、
 * extra(m, a) の値（靱帯の長さのずれ mm など）も小さくする。返り値は角度ごとの平行移動（m）
 */
export function fitGlide({ moving, fixed, near, radius, axis, center, angles, rotate, dirs, extra = () => 0 }) {
  const prep = prepare(moving, fixed, near, radius);
  const rest = measure(prep, I());
  let prev = dirs.map(() => 0);
  return angles.map((a) => {
    const pose = (x) => mul(trans(dirs.reduce((s, d, k) => s.map((v, i) => v + x[k] * d[i]), [0, 0, 0])), about(center, axis, rotate(a)));
    const f = (x) => {
      const m = pose(x);
      const g = measure(prep, m);
      return ((g.contact - rest.contact) * 1000) ** 2 + 4 * Math.max(0, (rest.min - g.min) * 1000 - 1) ** 2 + extra(m, a) ** 2;
    };
    const best = minimize(f, prev, dirs.map(() => 0.005), 80);
    prev = best.x;
    const g = measure(prep, pose(best.x));
    return { a, t: best.x, gap: [+(g.min * 1000).toFixed(1), +(g.contact * 1000).toFixed(1)], extra: +extra(pose(best.x), a).toFixed(1) };
  });
}

/** 多項式（定数項 0）の最小二乗。xs は ラジアン、ys は値。degree 次まで */
export function polyfit(xs, ys, degree) {
  const n = degree;
  const A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  for (let s = 0; s < xs.length; s++) {
    const row = Array.from({ length: n }, (_, k) => xs[s] ** (k + 1));
    for (let i = 0; i < n; i++) {
      b[i] += row[i] * ys[s];
      for (let j = 0; j < n; j++) A[i][j] += row[i] * row[j];
    }
  }
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  return [0, ...M.map((r, i) => r[n] / r[i])];
}

/** 部品の点のうち、center から r の中だけ（関節の面だけを当てはめに使う） */
export function region(meshes, center, r) {
  return meshes.map((m) => {
    const keep = [];
    for (let i = 0; i < m.positions.length; i += 3) {
      if (Math.hypot(m.positions[i] - center[0], m.positions[i + 1] - center[1], m.positions[i + 2] - center[2]) < r) keep.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    }
    return { ...m, positions: new Float32Array(keep) };
  });
}

/** 回転と平行移動だけの行列の逆 */
export function invert(m) {
  const R = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
  const t = [m[3], m[7], m[11]];
  const ti = R.map((row) => -(row[0] * t[0] + row[1] * t[1] + row[2] * t[2]));
  return [R[0][0], R[0][1], R[0][2], ti[0], R[1][0], R[1][1], R[1][2], ti[1], R[2][0], R[2][1], R[2][2], ti[2], 0, 0, 0, 1];
}
