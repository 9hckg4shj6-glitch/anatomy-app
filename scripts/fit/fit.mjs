// 形のめり込みを押し出すずらし（変位の場）を作る（docs/模型の点検.md）。組は scripts/fit/rules.mjs。
// 使い方: node scripts/fit/fit.mjs [組のID,…]（省くと全部。組を指定したときは、その組だけを書き換える）
// 出力: data-raw/fit/fields.json（組ごとの部品・格子）と fields.bin（Float32 の変位 m）。scripts/fit/index.mjs が読み、
// build-models.mjs と scripts/pins/geometry.mjs が部品の形に当てる。
//
// 考え方:
// - さまたげの形を 1mm のボクセルにし、面からの符号付き距離 φ（外で正、mm）を求める（ユークリッド距離変換）。
// - 組の部品の点 x が φ(x + D(x)) ≥ margin になるような、なめらかな変位の場 D を格子の上で求める:
//   めり込んだ点ごとに、φ の勾配の向きへ足りない分を格子へ配り、ガウスでならして D に足す、をくり返す。
//   ならす広さ sigma が、めり込んだ所のまわりを一緒に動かす広さ（管は断面ごと、肺は面のへこみとして動く）。
// - 元の形は NO_FIT で読む（この場を当てる前の形。何度作り直しても同じ結果になる）。
process.env.NO_FIT = "1";
import fs from "node:fs";
import path from "node:path";
import { loadDb, db } from "../pins/geometry.mjs";
import { loadModels } from "../model-audit/load.mjs";
import { baseName } from "../build-models.mjs";
import { GROUPS, BONE_GROUPS, MUSCLE_GROUPS, LATE_GROUPS, MARGIN } from "./rules.mjs";
import { displaceWith } from "./index.mjs";
import { vertexNormals } from "../za/read.mjs";
import { hullSolid, ORIGIN as VORIGIN, H as VH, NX as VNX, NY as VNY } from "../model-audit/voxel.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/fit");
const VOX = 0.001;
const only = process.argv.length > 2 ? process.argv.slice(2).join(" ").split(",").map((s) => s.trim()) : null;

const { parts: glb } = await loadModels();
await loadDb({ za: true });
const { elementNames, mesh } = db();
const ids = [...glb.keys()].filter((id) => glb.get(id).system !== "body");
const nameOf = (id) => (elementNames.get(id) ?? "").toLowerCase();

function select(specs) {
  const out = new Set();
  for (const spec of specs) {
    const before = out.size;
    if (spec.startsWith("sys:")) for (const id of ids) { if (glb.get(id).system === spec.slice(4)) out.add(id); }
    else if (spec.startsWith("re:")) { const re = new RegExp(spec.slice(3), "i"); for (const id of ids) if (re.test(nameOf(id)) || re.test(id)) out.add(id); }
    else if (spec.startsWith("za:")) { for (const id of ids) if (baseName(nameOf(id)) === spec.slice(3)) out.add(id); }
    else for (const id of ids) if (id === spec || nameOf(id) === spec.toLowerCase()) out.add(id);
    if (out.size === before) console.warn(`  「${spec}」に当たる部品がありません`);
  }
  return [...out];
}

// ---- 距離変換（Felzenszwalb）。f: 0 が元の点、BIG がそれ以外。2乗の距離（ボクセル）を返す
const BIG = 1e12;
function edt1(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}
function edt3(mask, [nx, ny, nz]) {
  const g = new Float64Array(nx * ny * nz);
  for (let i = 0; i < g.length; i++) g[i] = mask[i] ? 0 : BIG;
  const m = Math.max(nx, ny, nz);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  const pass = (n, stride, starts) => {
    for (const s of starts) {
      for (let i = 0; i < n; i++) f[i] = g[s + i * stride];
      edt1(f, n, d, v, z);
      for (let i = 0; i < n; i++) g[s + i * stride] = d[i];
    }
  };
  const startsX = [], startsY = [], startsZ = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) startsX.push(nx * (j + ny * k));
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) startsY.push(i + nx * ny * k);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) startsZ.push(i + nx * j);
  pass(nx, 1, startsX); pass(ny, nx, startsY); pass(nz, nx * ny, startsZ);
  return g;
}

// ---- ボクセル（z 向きの光線の偶奇）。lo: 箱の角、n: 数
// 切って作った部品（子宮の底・体・頚など）は切り口が開いているので、1つずつでは中身が数えられない。
// 開いた列の多い形は、あとでまとめて1つの形として数える（切り口どうしが合わさって閉じる）
function solid(meshes, lo, n) {
  const out = new Uint8Array(n[0] * n[1] * n[2]);
  const open = [];
  for (const m of meshes) if (fill([m], lo, n, out) > 0.05) open.push(m);
  if (open.length) fill(open, lo, n, out);
  return out;
}

/** meshes をまとめて1つの形として、中身を out に塗る。返り値は開いた（交点の数が奇数の）列の割合 */
function fill(meshes, lo, n, out) {
  const [nx, ny, nz] = n;
  const cols = new Map();
  for (const m of meshes) {
    const q = m.positions, f = m.indices;
    for (let t = 0; t < f.length; t += 3) {
      const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
      const ax = q[a], ay = q[a + 1], az = q[a + 2], bx = q[b], by = q[b + 1], bz = q[b + 2], cx = q[c], cy = q[c + 1], cz = q[c + 2];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-14) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - lo[0]) / VOX - 0.5)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - lo[0]) / VOX - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - lo[1]) / VOX - 0.5)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - lo[1]) / VOX - 0.5));
      for (let j = j0; j <= j1; j++) {
        const py = lo[1] + (j + 0.5) * VOX + 1.3e-7;
        for (let i = i0; i <= i1; i++) {
          const px = lo[0] + (i + 0.5) * VOX + 0.7e-7;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
          const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
          if (w0 < 0 || w1 < 0 || w0 + w1 > 1) continue;
          const zz = w0 * az + w1 * bz + (1 - w0 - w1) * cz;
          const k = i + nx * j;
          let list = cols.get(k);
          if (!list) cols.set(k, (list = []));
          list.push(zz);
        }
      }
    }
  }
  let odd = 0;
  for (const [k, list] of cols) {
    if (list.length % 2) { odd++; continue; } // 閉じていない列は使わない
    list.sort((u, v) => u - v);
    for (let p = 0; p < list.length; p += 2) {
      const za = Math.max(0, Math.ceil((list[p] - lo[2]) / VOX - 0.5)), zb = Math.min(nz - 1, Math.floor((list[p + 1] - lo[2]) / VOX - 0.5));
      for (let zz = za; zz <= zb; zz++) out[k + nx * ny * zz] = 1;
    }
  }
  return cols.size ? odd / cols.size : 0;
}

// ---- 格子の値の三線形補間
function sampler(data, lo, h, [nx, ny, nz], comps = 1) {
  return (x, y, z, out) => {
    let fx = (x - lo[0]) / h - 0.5, fy = (y - lo[1]) / h - 0.5, fz = (z - lo[2]) / h - 0.5;
    fx = Math.min(Math.max(fx, 0), nx - 1.001); fy = Math.min(Math.max(fy, 0), ny - 1.001); fz = Math.min(Math.max(fz, 0), nz - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    const u = fx - i, v = fy - j, w = fz - k;
    for (let c = 0; c < comps; c++) {
      let s = 0;
      for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const wt = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
        s += wt * data[((i + dx) + nx * ((j + dy) + ny * (k + dz))) * comps + c];
      }
      out[c] = s;
    }
    return out;
  };
}

/** ガウスでならす（部分の箱 [lo, hi)（格子の番号）の中だけ。外は 0 のまま） */
function blur(data, [nx, ny, nz], comps, sigmaCells, box = [[0, 0, 0], [nx, ny, nz]]) {
  const r = Math.ceil(sigmaCells * 3);
  const ker = [];
  for (let i = -r; i <= r; i++) ker.push(Math.exp(-(i * i) / (2 * sigmaCells * sigmaCells)));
  const dims = [nx, ny, nz];
  const strides = [1, nx, nx * ny];
  const [b0, b1] = box;
  let src = data;
  for (let ax = 0; ax < 3; ax++) {
    const dst = new Float32Array(data.length);
    const n = dims[ax], st = strides[ax];
    for (let k = b0[2]; k < b1[2]; k++) for (let j = b0[1]; j < b1[1]; j++) for (let i = b0[0]; i < b1[0]; i++) {
      const idx = i + nx * (j + ny * k);
      const coord = ax === 0 ? i : ax === 1 ? j : k;
      const t0 = Math.max(-r, b0[ax] - coord), t1 = Math.min(r, b1[ax] - 1 - coord);
      for (let c = 0; c < comps; c++) {
        let s = 0;
        for (let t = t0; t <= t1; t++) s += ker[t + r] * src[(idx + t * st) * comps + c];
        dst[idx * comps + c] = s;
      }
    }
    src = dst;
  }
  return { out: src, peak: ker[r] ** 3 };
}

// 形の点と、大きな三角形の面の上に 1.5mm おきに置いた点（粗い形は、点が外でも面がさまたげを横切る）
function surfacePoints(meshes) {
  const pts = [];
  for (const m of meshes) {
    const q = m.positions, f = m.indices;
    for (let i = 0; i < q.length; i += 3) pts.push(q[i], q[i + 1], q[i + 2]);
    for (let t = 0; t < f.length; t += 3) {
      const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
      const e = Math.max(Math.hypot(q[a] - q[b], q[a + 1] - q[b + 1], q[a + 2] - q[b + 2]), Math.hypot(q[b] - q[c], q[b + 1] - q[c + 1], q[b + 2] - q[c + 2]), Math.hypot(q[c] - q[a], q[c + 1] - q[a + 1], q[c + 2] - q[a + 2]));
      const n = Math.ceil(e / 0.0015);
      if (n < 2) continue;
      for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
        const k = n - i - j;
        if (i === n || j === n || k === n) continue; // 角は点そのもの
        for (let ax = 0; ax < 3; ax++) pts.push((i * q[a + ax] + j * q[b + ax] + k * q[c + ax]) / n);
      }
    }
  }
  return Float32Array.from(pts);
}

/** 符号付き距離（mm、外で正）の格子 */
function signedField(occ, n) {
  const dOut = edt3(occ, n);
  const free = new Uint8Array(occ.length);
  for (let i = 0; i < occ.length; i++) free[i] = occ[i] ? 0 : 1;
  const dIn = edt3(free, n);
  const phi = new Float32Array(occ.length);
  for (let i = 0; i < occ.length; i++) phi[i] = occ[i] ? -(Math.sqrt(dIn[i]) - 0.5) * VOX * 1000 : (Math.sqrt(dOut[i]) - 0.5) * VOX * 1000;
  return phi;
}

// 殻（皮膚）の中身（3つの軸の向きの多数決、scripts/model-audit/voxel.mjs の hullSolid。1.5mm の共通の格子）
const skinCache = new Map();
function skinBits(id) {
  if (!skinCache.has(id)) skinCache.set(id, hullSolid(mesh(id)));
  return skinCache.get(id);
}

// さまたげの形には、先に求めた組（と前の結果に残した組）のずらしを当てる
const movedCache = new Map();
function moved(id) {
  const done = results.find((r) => r.ids.includes(id));
  if (!done) return mesh(id);
  if (!movedCache.has(id)) {
    const m = mesh(id);
    const positions = displaceWith(done, m.positions);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], positions[i]); hi[i % 3] = Math.max(hi[i % 3], positions[i]); }
    movedCache.set(id, { ...m, positions, normals: vertexNormals(positions, m.indices), bounds: [lo, hi] });
  }
  return movedCache.get(id);
}

function fitGroup(group) {
  const soft = select(group.parts);
  const softSet = new Set(soft);
  if (!soft.length) return null;
  const meshes = soft.map((id) => mesh(id));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.bounds[0][k]); hi[k] = Math.max(hi[k], m.bounds[1][k]); }
  const pad = group.cap + 3 * group.sigma + 0.004;
  const blo = lo.map((v) => v - pad), bhi = hi.map((v) => v + pad);
  const obstacles = select(group.obstacles).filter((id) => !softSet.has(id) && glb.get(id).bounds[0].every((v, k) => v < bhi[k]) && glb.get(id).bounds[1].every((v, k) => v > blo[k]));
  const n = blo.map((v, k) => Math.ceil((bhi[k] - v) / VOX));
  const occ = solid(obstacles.map((id) => moved(id)), blo, n);
  // inside: 殻（皮膚）の部品ID。殻の外もさまたげにする（皮膚の外へ出た筋・靱帯・静脈を中へ入れる）
  if (group.inside) {
    const bits = skinBits(group.inside);
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
      const g = [blo[0] + (i + 0.5) * VOX, blo[1] + (j + 0.5) * VOX, blo[2] + (k + 0.5) * VOX].map((v, a) => Math.floor((v - VORIGIN[a]) / VH));
      const key = g[0] + VNX * (g[1] + VNY * g[2]);
      if (!((bits[key >>> 5] >>> (key & 31)) & 1)) occ[i + n[0] * (j + n[1] * k)] = 1;
    }
  }
  // 符号付き距離（mm）: 外で正
  const sPhi = sampler(signedField(occ, n), blo, VOX, n);
  // 変位の格子
  const h = group.spacing;
  const gn = blo.map((v, k) => Math.ceil((bhi[k] - v) / h) + 1);
  const G = gn[0] * gn[1] * gn[2];
  const D = new Float32Array(G * 3);
  const sD = sampler(D, blo, h, gn, 3);
  const pieces = meshes.map((m) => surfacePoints([m]));
  const P = new Float32Array(pieces.reduce((a, q) => a + q.length, 0));
  const ends = [];
  pieces.reduce((at, q) => { P.set(q, at); ends.push((at + q.length) / 3); return at + q.length; }, 0);
  const N = P.length / 3;
  const margin = (group.margin ?? MARGIN) * 1000;
  const d = [0, 0, 0], tmp = [0], gp = [0], gm = [0];
  const depth = (x, y, z) => sPhi(x, y, z, tmp)[0];
  const grad = (x, y, z) => {
    const e = VOX * 0.75;
    const gx = sPhi(x + e, y, z, gp)[0] - sPhi(x - e, y, z, gm)[0];
    const gy = sPhi(x, y + e, z, gp)[0] - sPhi(x, y - e, z, gm)[0];
    const gz = sPhi(x, y, z + e, gp)[0] - sPhi(x, y, z - e, gm)[0];
    const l = Math.hypot(gx, gy, gz);
    return l > 1e-9 ? [gx / l, gy / l, gz / l] : null;
  };
  const count = () => {
    let bad = 0, worst = 0;
    for (let i = 0; i < N; i++) {
      sD(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], d);
      const c = depth(P[i * 3] + d[0], P[i * 3 + 1] + d[1], P[i * 3 + 2] + d[2]);
      if (c < 0) { bad++; worst = Math.min(worst, c); }
    }
    return { bad, worst };
  };
  // 三線形で格子へ配る
  const splat = (C, W, px, py, pz, amt, g) => {
    let fx = (px - blo[0]) / h - 0.5, fy = (py - blo[1]) / h - 0.5, fz = (pz - blo[2]) / h - 0.5;
    fx = Math.min(Math.max(fx, 0), gn[0] - 1.001); fy = Math.min(Math.max(fy, 0), gn[1] - 1.001); fz = Math.min(Math.max(fz, 0), gn[2] - 1.001);
    const i0 = Math.floor(fx), j0 = Math.floor(fy), k0 = Math.floor(fz);
    const u = fx - i0, v = fy - j0, w = fz - k0;
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const wt = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
      const node = (i0 + dx) + gn[0] * ((j0 + dy) + gn[1] * (k0 + dz));
      W[node] += wt;
      for (let k = 0; k < 3; k++) C[node * 3 + k] += wt * amt * g[k];
    }
  };
  // hold: [{ at: [x, y, z], inner, r }] の球の中（中心から inner まで）は動かさない（ほかの部品とつながる端。r から外はふつうに動く）
  const holds = group.hold ?? [];
  const holdAt = (x, y, z) => {
    let f = 1;
    for (const { at, inner = 0, r } of holds) {
      const t = Math.min(1, Math.max(0, (Math.hypot(x - at[0], y - at[1], z - at[2]) - inner) / (r - inner)));
      f *= t * t * (3 - 2 * t);
    }
    return f;
  };
  const before = count();
  // shift: 押し出さず、決めた変位を置く（頚部の気管・喉頭を前へ）
  if (group.shift) {
    for (let k = 0; k < gn[2]; k++) for (let j = 0; j < gn[1]; j++) for (let i = 0; i < gn[0]; i++) {
      const v = group.shift(blo[0] + (i + 0.5) * h, blo[1] + (j + 0.5) * h, blo[2] + (k + 0.5) * h);
      D.set(v, (i + gn[0] * (j + gn[1] * k)) * 3);
    }
  }
  const sigmaCells = group.sigma / h;
  for (let it = 0; it < (group.shift ? 0 : 60); it++) {
    const C = new Float32Array(G * 3), W = new Float32Array(G);
    let viol = 0;
    for (let i = 0; i < N; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      sD(x, y, z, d);
      const px = x + d[0], py = y + d[1], pz = z + d[2];
      const c = depth(px, py, pz);
      if (c >= margin) continue;
      // 動かせる量を超えたら、それ以上は押さない。動かさない所（hold）も押さない
      if (Math.hypot(...d) > group.cap) continue;
      if (holds.length && holdAt(px, py, pz) < 0.05) continue;
      const g = grad(px, py, pz);
      if (!g) continue;
      viol++;
      splat(C, W, px, py, pz, ((margin - c) / 1000) * 1.1, g);
    }
    if (!viol) break;
    // めり込んだ点のある範囲（ならす広さだけ広げる）の中だけをならす
    const r = Math.ceil(sigmaCells * 3) + 1;
    const b0 = [Infinity, Infinity, Infinity], b1 = [-Infinity, -Infinity, -Infinity];
    for (let node = 0; node < G; node++) {
      if (!W[node]) continue;
      const c = [node % gn[0], Math.floor(node / gn[0]) % gn[1], Math.floor(node / (gn[0] * gn[1]))];
      for (let k = 0; k < 3; k++) { b0[k] = Math.min(b0[k], c[k]); b1[k] = Math.max(b1[k], c[k]); }
    }
    const box = [b0.map((v) => Math.max(0, v - r)), b1.map((v, k) => Math.min(gn[k], v + r + 1))];
    const { out: Cb, peak } = blur(C, gn, 3, sigmaCells, box);
    const { out: Wb } = blur(W, gn, 1, sigmaCells, box);
    for (let kk = box[0][2]; kk < box[1][2]; kk++) for (let j = box[0][1]; j < box[1][1]; j++) for (let i = box[0][0]; i < box[1][0]; i++) {
      const node = i + gn[0] * (j + gn[1] * kk);
      const div = Math.max(Wb[node], peak);
      const keep = holds.length ? holdAt(blo[0] + (i + 0.5) * h, blo[1] + (j + 0.5) * h, blo[2] + (kk + 0.5) * h) : 1;
      for (let k = 0; k < 3; k++) D[node * 3 + k] += (keep * Cb[node * 3 + k]) / div;
      // 動かす量は cap まで
      const l = Math.hypot(D[node * 3], D[node * 3 + 1], D[node * 3 + 2]);
      if (l > group.cap) for (let k = 0; k < 3; k++) D[node * 3 + k] *= group.cap / l;
    }
  }
  const after = count();
  // FIT_DEBUG=1: 部品ごとに、残っためり込みの点の数と深さ
  if (process.env.FIT_DEBUG) {
    let at = 0;
    for (const [k, end] of ends.entries()) {
      let bad = 0, worst = 0;
      for (let i = at; i < end; i++) {
        sD(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], d);
        const c = depth(P[i * 3] + d[0], P[i * 3 + 1] + d[1], P[i * 3 + 2] + d[2]);
        if (c < 0) { bad++; worst = Math.min(worst, c); }
      }
      if (bad) console.log(`  ${soft[k]} ${nameOf(soft[k])}: ${bad}/${end - at}（${(-worst).toFixed(1)}mm）`);
      at = end;
    }
  }
  let maxMove = 0;
  for (let i = 0; i < N; i++) { sD(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], d); maxMove = Math.max(maxMove, Math.hypot(...d)); }
  return { soft, obstacles: obstacles.length, before, after, maxMove, origin: blo, spacing: h, dims: gn, D };
}

fs.mkdirSync(OUT, { recursive: true });
const headerFile = path.join(OUT, "fields.json"), binFile = path.join(OUT, "fields.bin");
let kept = [];
if (only && fs.existsSync(headerFile)) {
  // 指定しなかった組は前の結果を残す
  const old = JSON.parse(fs.readFileSync(headerFile, "utf8"));
  const bin = fs.readFileSync(binFile);
  kept = old.groups.filter((g) => !only.includes(g.id)).map((g) => ({ ...g, D: new Float32Array(bin.buffer.slice(bin.byteOffset + g.offset, bin.byteOffset + g.offset + g.length * 4)) }));
}
const results = [...kept];
for (const group of [...GROUPS, ...BONE_GROUPS, ...MUSCLE_GROUPS, ...LATE_GROUPS]) {
  if (only && !only.includes(group.id)) continue;
  const t = Date.now();
  const r = fitGroup(group);
  if (!r) { console.log(`${group.id}: 部品がありません`); continue; }
  console.log(`${group.id}: 部品 ${r.soft.length}・さまたげ ${r.obstacles}  めり込んだ点 ${r.before.bad}（最深 ${(-r.before.worst).toFixed(1)}mm）→ ${r.after.bad}（${(-r.after.worst).toFixed(1)}mm）  最大の移動 ${(r.maxMove * 1000).toFixed(1)}mm  ${((Date.now() - t) / 1000).toFixed(1)}秒`);
  results.push({ id: group.id, ids: r.soft, origin: r.origin, spacing: r.spacing, dims: r.dims, D: r.D, before: r.before, after: r.after, maxMove: r.maxMove });
}
// 1つの部品が2つの組に入っていないか
const seen = new Map();
for (const r of results) for (const id of r.ids) {
  if (seen.has(id)) throw new Error(`${id} が ${seen.get(id)} と ${r.id} の両方に入っています`);
  seen.set(id, r.id);
}
let offset = 0;
const header = { version: 1, groups: [] };
const chunks = [];
for (const r of results) {
  header.groups.push({ id: r.id, ids: r.ids, origin: r.origin, spacing: r.spacing, dims: r.dims, offset, length: r.D.length, before: r.before, after: r.after, maxMove: r.maxMove });
  chunks.push(Buffer.from(r.D.buffer, r.D.byteOffset, r.D.byteLength));
  offset += r.D.byteLength;
}
fs.writeFileSync(binFile, Buffer.concat(chunks));
fs.writeFileSync(headerFile, `${JSON.stringify(header, null, 1)}\n`);
console.log(`${headerFile}: ${header.groups.length} 組`);
