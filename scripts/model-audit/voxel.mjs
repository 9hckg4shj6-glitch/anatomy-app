// 部品の中身をボクセルに（z 向きの光線の偶奇）。共通の格子の番号（整数）を小さい順に並べた Int32Array で返す。
// 閉じていない形は、交点の数が奇数の列が出る（odd の割合を返す。多いものは中身が当てにならない）。
export const H = 0.0015;
export const ORIGIN = [-0.4, -0.15, -0.12];
export const NX = 540, NY = 1240, NZ = 280;

export function voxelize(part, h = H, { hull = false } = {}) {
  const q = part.positions, f = part.indices;
  const s = h / H; // 粗い格子は共通の格子の s 倍（整数）
  const [lo, hi] = part.bounds;
  const x0 = Math.floor((lo[0] - ORIGIN[0]) / h), x1 = Math.ceil((hi[0] - ORIGIN[0]) / h);
  const y0 = Math.floor((lo[1] - ORIGIN[1]) / h), y1 = Math.ceil((hi[1] - ORIGIN[1]) / h);
  const w = x1 - x0 + 1, hgt = y1 - y0 + 1;
  const cols = new Map();
  for (let t = 0; t < f.length; t += 3) {
    const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
    const ax = q[a], ay = q[a + 1], az = q[a + 2], bx = q[b], by = q[b + 1], bz = q[b + 2], cx = q[c], cy = q[c + 1], cz = q[c + 2];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-14) continue;
    const i0 = Math.ceil((Math.min(ax, bx, cx) - ORIGIN[0]) / h - 0.5), i1 = Math.floor((Math.max(ax, bx, cx) - ORIGIN[0]) / h - 0.5);
    const j0 = Math.ceil((Math.min(ay, by, cy) - ORIGIN[1]) / h - 0.5), j1 = Math.floor((Math.max(ay, by, cy) - ORIGIN[1]) / h - 0.5);
    for (let j = j0; j <= j1; j++) {
      // 列の中心を少しずらす（頂点・辺にちょうど当たるのを避ける）
      const py = ORIGIN[1] + (j + 0.5) * h + 1.3e-7;
      for (let i = i0; i <= i1; i++) {
        const px = ORIGIN[0] + (i + 0.5) * h + 0.7e-7;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * az + w1 * bz + w2 * cz;
        const k = (j - y0) * w + (i - x0);
        let list = cols.get(k);
        if (!list) cols.set(k, (list = []));
        list.push(z);
      }
    }
  }
  const keys = [];
  let odd = 0;
  for (const [k, list] of cols) {
    if (list.length % 2 && !hull) { odd++; continue; }
    list.sort((u, v) => u - v);
    // hull: 列のいちばん手前といちばん奥の間を全部中身にする（皮膚のように厚みのある殻の中を埋める）
    if (hull) list.splice(1, list.length - 2);
    const i = (k % w) + x0, j = Math.floor(k / w) + y0;
    for (let n = 0; n < list.length; n += 2) {
      const za = Math.ceil((list[n] - ORIGIN[2]) / h - 0.5), zb = Math.floor((list[n + 1] - ORIGIN[2]) / h - 0.5);
      for (let z = za; z <= zb; z++) {
        // 共通の格子へ（粗い格子は s×s×s のかたまりの角の番号）
        const I = i * s, J = j * s, Z = z * s;
        if (I < 0 || J < 0 || Z < 0 || I >= NX || J >= NY || Z >= NZ) continue;
        keys.push(I + NX * (J + NY * Z));
      }
    }
  }
  const out = Int32Array.from(keys).sort();
  return { keys: out, odd: cols.size ? odd / cols.size : 0, cols: cols.size };
}

/** 並べた番号どうしの共通の数 */
export function intersectCount(a, b) {
  let i = 0, j = 0, n = 0;
  while (i < a.length && j < b.length) {
    if (a[i] < b[j]) i++;
    else if (a[i] > b[j]) j++;
    else { n++; i++; j++; }
  }
  return n;
}

/** 番号の集まりを1つの並びに（重なりは1つ） */
export function union(list) {
  const all = new Int32Array(list.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of list) { all.set(a, o); o += a.length; }
  all.sort();
  let n = 0;
  for (let i = 0; i < all.length; i++) if (i === 0 || all[i] !== all[i - 1]) all[n++] = all[i];
  return all.slice(0, n);
}

export const decode = (k) => [ORIGIN[0] + ((k % NX) + 0.5) * H, ORIGIN[1] + ((Math.floor(k / NX) % NY) + 0.5) * H, ORIGIN[2] + (Math.floor(k / (NX * NY)) + 0.5) * H];

/** 番号の集まりをビットの並びに（大きな集まりとの共通を速く数える） */
export function bitset(keys) {
  const bits = new Uint32Array(Math.ceil((NX * NY * NZ) / 32));
  for (const k of keys) bits[k >>> 5] |= 1 << (k & 31);
  return bits;
}
export function countIn(keys, bits) {
  let n = 0;
  for (const k of keys) if (bits[k >>> 5] & (1 << (k & 31))) n++;
  return n;
}

/**
 * 殻（皮膚）の中身を、3つの軸の向きの列ごとに「いちばん手前と奥の交点の間」として求め、2つ以上の向きで中にある所を中身とする
 * （共通の格子のビット列）。z の向きだけだと、目・耳・口の穴やくぼみを通る列で、奥の殻までが外になってしまう。
 */
export function hullSolid(part) {
  const q = part.positions, f = part.indices;
  const votes = new Uint8Array(NX * NY * NZ);
  const dims = [NX, NY, NZ];
  const key = (c) => c[0] + NX * (c[1] + NY * c[2]);
  // 列の向き ax、面の2つの軸 u・v
  for (const [ax, u, v] of [[2, 0, 1], [0, 1, 2], [1, 2, 0]]) {
    const cols = new Map();
    for (let t = 0; t < f.length; t += 3) {
      const P = [f[t] * 3, f[t + 1] * 3, f[t + 2] * 3].map((o) => [q[o], q[o + 1], q[o + 2]]);
      const [A, B, C] = P;
      const area = (B[u] - A[u]) * (C[v] - A[v]) - (B[v] - A[v]) * (C[u] - A[u]);
      if (Math.abs(area) < 1e-14) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(A[u], B[u], C[u]) - ORIGIN[u]) / H - 0.5)), i1 = Math.min(dims[u] - 1, Math.floor((Math.max(A[u], B[u], C[u]) - ORIGIN[u]) / H - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(A[v], B[v], C[v]) - ORIGIN[v]) / H - 0.5)), j1 = Math.min(dims[v] - 1, Math.floor((Math.max(A[v], B[v], C[v]) - ORIGIN[v]) / H - 0.5));
      for (let j = j0; j <= j1; j++) {
        const pv = ORIGIN[v] + (j + 0.5) * H + 1.3e-7;
        for (let i = i0; i <= i1; i++) {
          const pu = ORIGIN[u] + (i + 0.5) * H + 0.7e-7;
          const w0 = ((B[u] - pu) * (C[v] - pv) - (B[v] - pv) * (C[u] - pu)) / area;
          const w1 = ((C[u] - pu) * (A[v] - pv) - (C[v] - pv) * (A[u] - pu)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * A[ax] + w1 * B[ax] + w2 * C[ax];
          const k = j * dims[u] + i;
          const r = cols.get(k);
          if (!r) cols.set(k, [z, z]);
          else { if (z < r[0]) r[0] = z; if (z > r[1]) r[1] = z; }
        }
      }
    }
    const c = [0, 0, 0];
    for (const [k, [za, zb]] of cols) {
      c[u] = k % dims[u]; c[v] = Math.floor(k / dims[u]);
      const a0 = Math.max(0, Math.ceil((za - ORIGIN[ax]) / H - 0.5)), a1 = Math.min(dims[ax] - 1, Math.floor((zb - ORIGIN[ax]) / H - 0.5));
      for (let a = a0; a <= a1; a++) { c[ax] = a; votes[key(c)]++; }
    }
  }
  const bits = new Uint32Array(Math.ceil((NX * NY * NZ) / 32));
  for (let k = 0; k < votes.length; k++) if (votes[k] >= 2) bits[k >>> 5] |= 1 << (k & 31);
  return bits;
}
