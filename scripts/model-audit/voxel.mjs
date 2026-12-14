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
