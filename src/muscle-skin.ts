/**
 * 関節と筋の動きで、筋の形（BodyParts3D・Z-Anatomy の筋の面）を、筋の道すじ（起始→via→停止。
 * 計算と同じ付着の点）に沿って曲げる（docs/動きの図鑑.md「筋の形を動かす」「筋の形の作り直し」）。
 *
 * - 道すじは点を通るなめらかな曲線（sampleCurve）。頂点ごとに、曲線の上の位置 at（0〜1、道のり）とそこからのずれを覚える（bindSkin）。
 *   扇形の筋（道すじが何本もある）では、近い2本を混ぜる（境目で面が裂けない）。
 * - 動かすときは、動かしたあとの曲線の上の位置から同じずれを回して置く（deformSkin）。
 *   伸び縮みするのは筋腹だけで、腱（断面の細い所）は長さを変えずに曲線の上を滑る（stretchMap）。
 *   回し方は前後の点の骨の回り方の間（slerp）に、曲線の向きの変わった分を足したもの。両端は骨と一緒に動く。
 * - 付着の点（grips）の近くの頂点は、骨にくっついたまま動く（広い付着の筋が骨の上を滑らない）。
 * - 筋腹は、縮むと太く・伸びると細くなる（体積を保つ: 太さ ∝ 長さ^-1/2）。働いているほど少し張る。
 * - 長い骨（guards）の中に入った頂点は、骨の面まで押し出す（はじめから入っている分は除く。src/bone-guard.ts）。
 *
 * three.js の数学だけを使う（3Dの画面に依らないので tests/muscle-skin.test.ts で確かめる）
 */
import * as THREE from "three";

/** 動かす前の道すじ（点は体の座標 m） */
export interface SkinPathRest {
  points: THREE.Vector3[];
}

/** その時の道すじ: 点の位置と、点のある骨の回り方 */
export interface SkinPathPose {
  points: THREE.Vector3[];
  turns: THREE.Quaternion[];
}

/** 付着の点のまとまり（道すじ path の end 側〈0＝起始・1＝停止〉の点と同じ骨に付く。r はその点の広がり m） */
export interface SkinGrip {
  path: number;
  end: 0 | 1;
  points: { x: number; y: number; z: number; r: number }[];
}

export interface SkinBinding {
  count: number;
  paths: SkinPathRest[];
  /** 頂点ごとの、いちばん近い道すじと曲線の上の位置（0〜1） */
  path: Uint16Array;
  at: Float32Array;
  /** 太らせないずれ（筋の断面の真ん中までと、曲線の向きの分）と、太らせるずれ（断面の真ん中から外へ） */
  core: Float32Array;
  shell: Float32Array;
  /** 太らせる割合（筋腹の中ほどで 1、端と腱で 0） */
  bell: Float32Array;
  /** 2番めに近い道すじ（混ぜる割合 mix。0 なら使わない） */
  path2: Uint16Array;
  at2: Float32Array;
  core2: Float32Array;
  shell2: Float32Array;
  mix: Float32Array;
  /** くっつく骨（grips の番号＋1。0 は無し）と、くっつく割合 */
  grip: Uint8Array;
  hold: Float32Array;
  grips: SkinGrip[];
  positions: Float32Array;
  normals: Float32Array;
  curves: Curve[];
  /** 道すじごとの、区切りごとの伸び縮みの度合い（筋腹 1・腱 0 に近い） */
  give: Float32Array[];
  /** 道すじごとの筋腹の範囲（0〜1） */
  bellies: [number, number][];
  /** となりの頂点（面の番号があるとき）。頂点 i のとなりは list の start[i]〜start[i + 1]。押し出しをならすのに使う */
  links: { start: Uint32Array; list: Uint32Array; twin: Uint32Array } | null;
}

/** 曲線を何点で表すか（その間は線形に補う） */
const SAMPLES = 48;
/** 道すじの点の間を、曲線にするとき何等分するか */
const STEPS = 6;
/** 筋の端からこの割合までで、曲線の向きの変わった分を 0 から足していく */
const END = 0.2;
/** 筋腹の断面の真ん中と太さを求める区切り */
const BINS = 16;
/** 2本の道すじを混ぜる範囲（近さの差が、2本までの距離の和のこの割合より小さい所を混ぜる） */
const BLEND = 0.6;
/** 付着の点から、骨にくっつく割合が 1 → 0 になる距離（m。点の広がりを引いたあと） */
const HOLD_NEAR = 0.002;
const HOLD_FAR = 0.05;
/** くっつく幅は、筋の長さのこの割合まで（短い筋で、起始と停止の幅が重ならないように） */
const HOLD_PART = 0.5;
/** 腱も少しは伸びる（区切りの伸び縮みの度合いの下の限り） */
const TENDON_GIVE = 0.06;
/** 筋腹がこれより短く縮むときは、残りを腱も受け持つ */
const SHORTEST = 0.45;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
};

/** 点を通るなめらかな曲線（細かい折れ線）。at は折れ線の点までの道のり、knots は元の点までの道のり */
interface Curve {
  points: Float32Array;
  at: Float32Array;
  knots: Float32Array;
  length: number;
}

/** 点を通る曲線（向心の Catmull-Rom。重なった点があっても乱れない）を、細かい折れ線にする */
export function sampleCurve(points: THREE.Vector3[]): Curve {
  const n = points.length;
  const steps = n === 2 ? 1 : STEPS;
  const total = (n - 1) * steps + 1;
  const out = new Float32Array(total * 3);
  const at = new Float32Array(total);
  const knots = new Float32Array(n);
  const gap = (a: THREE.Vector3, b: THREE.Vector3) => Math.max(1e-4, Math.sqrt(a.distanceTo(b)));
  let w = 0;
  const put = (x: number, y: number, z: number) => {
    out[3 * w] = x;
    out[3 * w + 1] = y;
    out[3 * w + 2] = z;
    if (w) at[w] = at[w - 1] + Math.hypot(x - out[3 * w - 3], y - out[3 * w - 2], z - out[3 * w - 1]);
    w++;
  };
  put(points[0].x, points[0].y, points[0].z);
  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (steps > 1) {
      const d1 = gap(p1, p2);
      const p0 = points[i - 1];
      const p3 = points[i + 2];
      const d0 = p0 ? gap(p0, p1) : d1;
      const d2 = p3 ? gap(p2, p3) : d1;
      // 端の点の外側は、端の区間をまっすぐ延ばす
      const tangent = (axis: "x" | "y" | "z"): [number, number] => {
        const a = p1[axis], b = p2[axis];
        const m1 = p0 ? ((a - p0[axis]) / d0 - (b - p0[axis]) / (d0 + d1) + (b - a) / d1) * d1 : b - a;
        const m2 = p3 ? ((b - a) / d1 - (p3[axis] - a) / (d1 + d2) + (p3[axis] - b) / d2) * d1 : b - a;
        return [m1, m2];
      };
      const [mx1, mx2] = tangent("x");
      const [my1, my2] = tangent("y");
      const [mz1, mz2] = tangent("z");
      for (let s = 1; s < steps; s++) {
        const t = s / steps, t2 = t * t, t3 = t2 * t;
        const h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2;
        put(h0 * p1.x + h1 * mx1 + h2 * p2.x + h3 * mx2, h0 * p1.y + h1 * my1 + h2 * p2.y + h3 * my2, h0 * p1.z + h1 * mz1 + h2 * p2.z + h3 * mz2);
      }
    }
    put(p2.x, p2.y, p2.z);
    knots[i + 1] = at[w - 1];
  }
  return { points: out, at, knots, length: Math.max(at[w - 1], 1e-6) };
}

/** 曲線の道のり dist の点を out（3つの数）に入れる。from は探し始める折れ線の番号（戻り値を次に渡すと速い） */
function pointAt(curve: Curve, dist: number, out: Float32Array, o: number, from = 0): number {
  const { at, points } = curve;
  const last = at.length - 1;
  let k = from;
  while (k < last - 1 && at[k + 1] < dist) k++;
  const span = at[k + 1] - at[k];
  const t = span > 1e-9 ? clamp01((dist - at[k]) / span) : 0;
  for (let c = 0; c < 3; c++) out[o + c] = points[3 * k + c] + (points[3 * k + 3 + c] - points[3 * k + c]) * t;
  return k;
}

/** 曲線をいちばん近い所へ下ろす（道のりの割合と、距離の2乗） */
function project(curve: Curve, x: number, y: number, z: number): { at: number; d2: number } {
  const { points, at, length } = curve;
  let best = Infinity;
  let where = 0;
  for (let k = 0; k < at.length - 1; k++) {
    const ax = points[3 * k], ay = points[3 * k + 1], az = points[3 * k + 2];
    const ux = points[3 * k + 3] - ax, uy = points[3 * k + 4] - ay, uz = points[3 * k + 5] - az;
    const uu = ux * ux + uy * uy + uz * uz;
    const t = uu > 1e-14 ? clamp01(((x - ax) * ux + (y - ay) * uy + (z - az) * uz) / uu) : 0;
    const d2 = (ax + ux * t - x) ** 2 + (ay + uy * t - y) ** 2 + (az + uz * t - z) ** 2;
    if (d2 < best) {
      best = d2;
      where = at[k] + (at[k + 1] - at[k]) * t;
    }
  }
  return { at: where / length, d2: best };
}

/** 区切りの値をならす（となりと 1:2:1 で times 回） */
function blur(values: Float32Array, times: number): Float32Array {
  let from = values;
  for (let i = 0; i < times; i++) {
    const to = new Float32Array(from.length);
    for (let k = 0; k < from.length; k++) to[k] = (from[Math.max(0, k - 1)] + 2 * from[k] + from[Math.min(from.length - 1, k + 1)]) / 4;
    from = to;
  }
  return from;
}

/** 面のとなりの頂点。同じ場所の頂点（法線の境目で分かれたもの）は twin の1つにまとめる */
function linksOf(positions: ArrayLike<number>, count: number, index: ArrayLike<number>): NonNullable<SkinBinding["links"]> {
  const twin = new Uint32Array(count);
  const seen = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(positions[3 * i] * 2e4)},${Math.round(positions[3 * i + 1] * 2e4)},${Math.round(positions[3 * i + 2] * 2e4)}`;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    twin[i] = first ?? i;
  }
  const near: Set<number>[] = Array.from({ length: count }, () => new Set());
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [twin[index[t]], twin[index[t + 1]], twin[index[t + 2]]];
    if (a !== b) near[a].add(b), near[b].add(a);
    if (b !== c) near[b].add(c), near[c].add(b);
    if (c !== a) near[c].add(a), near[a].add(c);
  }
  const start = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++) start[i + 1] = start[i] + near[i].size;
  const list = new Uint32Array(start[count]);
  for (let i = 0; i < count; i++) list.set([...near[i]], start[i]);
  return { start, list, twin };
}

const binAt = (values: Float32Array, at: number, width = 1, c = 0) => {
  const bins = values.length / width;
  const x = Math.min(bins - 1, Math.max(0, at * bins - 0.5));
  const k = Math.floor(x);
  const n = Math.min(bins - 1, k + 1);
  return values[k * width + c] + (values[n * width + c] - values[k * width + c]) * (x - k);
};

/**
 * 頂点（positions・normals は体の座標の xyz を並べたもの）を、道すじの曲線に結びつける。道すじは2点以上。
 * grips があれば、その付着の点の近くの頂点を骨にくっつける
 */
export function bindSkin(positions: ArrayLike<number>, normals: ArrayLike<number>, paths: SkinPathRest[], grips: SkinGrip[] = [], index?: ArrayLike<number> | null): SkinBinding {
  const count = Math.floor(positions.length / 3);
  const curves = paths.map((path) => sampleCurve(path.points));
  const binding: SkinBinding = {
    count, paths, curves, grips,
    path: new Uint16Array(count), at: new Float32Array(count), core: new Float32Array(count * 3), shell: new Float32Array(count * 3), bell: new Float32Array(count),
    path2: new Uint16Array(count), at2: new Float32Array(count), core2: new Float32Array(count * 3), shell2: new Float32Array(count * 3), mix: new Float32Array(count),
    grip: new Uint8Array(count), hold: new Float32Array(count),
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), give: [], bellies: [], links: index ? linksOf(positions, count, index) : null,
  };
  // いちばん近い道すじと、その次に近い道すじ
  for (let i = 0; i < count; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    let d1 = Infinity, d2 = Infinity;
    for (let p = 0; p < curves.length; p++) {
      const hit = project(curves[p], x, y, z);
      const d = Math.sqrt(hit.d2);
      if (d < d1) {
        d2 = d1;
        binding.path2[i] = binding.path[i];
        binding.at2[i] = binding.at[i];
        d1 = d;
        binding.path[i] = p;
        binding.at[i] = hit.at;
      } else if (d < d2) {
        d2 = d;
        binding.path2[i] = p;
        binding.at2[i] = hit.at;
      }
    }
    if (Number.isFinite(d2)) binding.mix[i] = 0.5 * (1 - smooth((d2 - d1) / (d1 + d2 + 1e-4) / BLEND));
  }
  // 道すじごとの、区切りごとの断面の真ん中（曲線からのずれの平均）と太さ
  const centers = curves.map(() => new Float32Array(BINS * 3));
  const widths = curves.map(() => new Float32Array(BINS));
  const base = new Float32Array(3);
  const ahead = new Float32Array(3);
  const offset = (p: number, at: number, i: number): { x: number; y: number; z: number; along: number; ux: number; uy: number; uz: number } => {
    const curve = curves[p];
    // 動かすときと同じ点（SAMPLES の間は線形）を基準にする
    const s = Math.min(SAMPLES - 1, Math.floor(at * SAMPLES));
    pointAt(curve, (curve.length * s) / SAMPLES, base, 0);
    pointAt(curve, (curve.length * (s + 1)) / SAMPLES, ahead, 0);
    const f = at * SAMPLES - s;
    let ux = ahead[0] - base[0], uy = ahead[1] - base[1], uz = ahead[2] - base[2];
    const x = positions[3 * i] - (base[0] + ux * f), y = positions[3 * i + 1] - (base[1] + uy * f), z = positions[3 * i + 2] - (base[2] + uz * f);
    const l = Math.hypot(ux, uy, uz) || 1;
    ux /= l;
    uy /= l;
    uz /= l;
    return { x, y, z, along: x * ux + y * uy + z * uz, ux, uy, uz };
  };
  const sums = curves.map(() => new Float32Array(BINS));
  for (let i = 0; i < count; i++) {
    const p = binding.path[i];
    const o = offset(p, binding.at[i], i);
    const k = Math.min(BINS - 1, Math.floor(binding.at[i] * BINS));
    sums[p][k]++;
    centers[p][3 * k] += o.x - o.ux * o.along;
    centers[p][3 * k + 1] += o.y - o.uy * o.along;
    centers[p][3 * k + 2] += o.z - o.uz * o.along;
  }
  /** 頂点の無い区切りを、いちばん近い区切りの値で埋める */
  const fill = (values: Float32Array, width: number, n: Float32Array) => {
    for (let k = 0; k < BINS; k++) {
      if (n[k]) continue;
      for (let r = 1; r < BINS; r++) {
        const from = n[k - r] ? k - r : n[k + r] ? k + r : -1;
        if (from < 0) continue;
        for (let c = 0; c < width; c++) values[k * width + c] = values[from * width + c];
        break;
      }
    }
  };
  for (let p = 0; p < curves.length; p++) {
    for (let k = 0; k < BINS; k++) if (sums[p][k]) for (let c = 0; c < 3; c++) centers[p][3 * k + c] /= sums[p][k];
    fill(centers[p], 3, sums[p]);
  }
  const split = (p: number, at: number, i: number, core: Float32Array, shell: Float32Array): number => {
    const o = offset(p, at, i);
    const cx = binAt(centers[p], at, 3, 0), cy = binAt(centers[p], at, 3, 1), cz = binAt(centers[p], at, 3, 2);
    core[3 * i] = cx + o.ux * o.along;
    core[3 * i + 1] = cy + o.uy * o.along;
    core[3 * i + 2] = cz + o.uz * o.along;
    shell[3 * i] = o.x - core[3 * i];
    shell[3 * i + 1] = o.y - core[3 * i + 1];
    shell[3 * i + 2] = o.z - core[3 * i + 2];
    return Math.hypot(shell[3 * i], shell[3 * i + 1], shell[3 * i + 2]);
  };
  for (let i = 0; i < count; i++) {
    const p = binding.path[i];
    widths[p][Math.min(BINS - 1, Math.floor(binding.at[i] * BINS))] += split(p, binding.at[i], i, binding.core, binding.shell);
    if (binding.mix[i] > 0) split(binding.path2[i], binding.at2[i], i, binding.core2, binding.shell2);
  }
  // 筋腹と腱: 断面の太さが、いちばん太い所の 2〜5 割の間で 0 → 1
  for (let p = 0; p < curves.length; p++) {
    for (let k = 0; k < BINS; k++) if (sums[p][k]) widths[p][k] /= sums[p][k];
    fill(widths[p], 1, sums[p]);
    const width = blur(widths[p], 1);
    const most = Math.max(...width, 1e-6);
    const flesh = width.map((v) => smooth((v / most - 0.2) / 0.3));
    let from = flesh.findIndex((v) => v > 0.5);
    let to = BINS - 1;
    while (to > from && flesh[to] <= 0.5) to--;
    if (from < 0) [from, to] = [0, BINS - 1];
    binding.bellies.push([from / BINS, (to + 1) / BINS]);
    binding.give.push(Float32Array.from({ length: SAMPLES }, (_, s) => TENDON_GIVE + (1 - TENDON_GIVE) * binAt(flesh, (s + 0.5) / SAMPLES)));
  }
  for (let i = 0; i < count; i++) {
    const p = binding.path[i];
    const [from, to] = binding.bellies[p];
    binding.bell[i] = Math.sin(Math.PI * clamp01((binding.at[i] - from) / Math.max(1e-3, to - from))) ** 0.8;
  }
  // 付着の点の近くは骨にくっつく
  for (const [g, grip] of grips.entries()) {
    const far = Math.max(HOLD_NEAR + 0.004, Math.min(HOLD_FAR, curves[grip.path].length * HOLD_PART));
    for (let i = 0; i < count; i++) {
      const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
      let near = Infinity;
      for (const point of grip.points) near = Math.min(near, Math.hypot(point.x - x, point.y - y, point.z - z) - point.r);
      // 2乗で減らす: 伸びが付着のすぐ先に集まらず、筋の中ほどまで広がる
      const hold = (1 - clamp01((near - HOLD_NEAR) / (far - HOLD_NEAR))) ** 2;
      if (hold > binding.hold[i]) {
        binding.hold[i] = hold;
        binding.grip[i] = g + 1;
      }
    }
  }
  return binding;
}

/**
 * 筋腹の太さの倍率。長さの比 ratio（今の長さ / 動かす前の長さ）で体積を保ち（ratio^-1/2）、
 * 活動 level（0〜1）で少し張る。0.8〜1.4 に収める
 */
export function bulgeOf(ratio: number, level: number): number {
  return Math.min(1.4, Math.max(0.8, (1 / Math.sqrt(Math.max(ratio, 0.3))) * (1 + 0.08 * Math.min(1, Math.max(0, level)))));
}

/**
 * 曲線の長さが length から now に変わったとき、動かす前の区切り（同じ長さの give.length 個）の境目が、
 * 動かしたあとの曲線のどこ（道のり）に来るか。伸び縮みは give（筋腹 1・腱 0 に近い）に比例して受け持つ
 */
export function stretchMap(give: ArrayLike<number>, length: number, now: number): Float32Array {
  const n = give.length;
  const step = length / n;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += give[i];
  // 筋腹だけでは縮みきれないときは、足りない分だけ腱にも分ける
  let even = 0;
  const need = (length - now) / ((1 - SHORTEST) * step);
  if (need > sum && sum < n) even = Math.min(1, (need - sum) / (n - sum));
  sum += (n - sum) * even;
  const k = (now - length) / (step * Math.max(sum, 1e-6));
  const out = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) out[i + 1] = out[i] + step * Math.max(0.05, 1 + k * (give[i] + (1 - give[i]) * even));
  // 下の限りで切った分のずれを戻す（終わりは必ず曲線の終わり）
  const fix = now / Math.max(out[n], 1e-9);
  for (let i = 1; i <= n; i++) out[i] *= fix;
  return out;
}

/** 道すじ1本の、区切りごとの位置と回し方 */
interface Track {
  points: Float32Array;
  turns: Float32Array;
  bulge: number;
}

const q = new THREE.Quaternion();
const fix = new THREE.Quaternion();
const NONE = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const dir0 = new THREE.Vector3();
const dir1 = new THREE.Vector3();

function trackOf(binding: SkinBinding, p: number, pose: SkinPathPose, level: number): Track {
  const rest = binding.curves[p];
  const curve = sampleCurve(pose.points);
  const map = stretchMap(binding.give[p], rest.length, curve.length);
  const points = new Float32Array((SAMPLES + 1) * 3);
  const before = new Float32Array((SAMPLES + 1) * 3);
  let a = 0, b = 0;
  for (let s = 0; s <= SAMPLES; s++) {
    a = pointAt(rest, (rest.length * s) / SAMPLES, before, 3 * s, a);
    b = pointAt(curve, map[s], points, 3 * s, b);
  }
  const turns = new Float32Array((SAMPLES + 1) * 9);
  let knot = 0;
  for (let s = 0; s <= SAMPLES; s++) {
    const lo = 3 * Math.max(0, s - 1), hi = 3 * Math.min(SAMPLES, s + 1);
    dir0.set(before[hi] - before[lo], before[hi + 1] - before[lo + 1], before[hi + 2] - before[lo + 2]).normalize();
    dir1.set(points[hi] - points[lo], points[hi + 1] - points[lo + 1], points[hi + 2] - points[lo + 2]);
    // 骨の回り方: 動かしたあとの曲線の上で、前後の点の骨の間
    while (knot < curve.knots.length - 2 && curve.knots[knot + 1] < map[s]) knot++;
    const span = curve.knots[knot + 1] - curve.knots[knot];
    q.slerpQuaternions(pose.turns[knot], pose.turns[knot + 1], span > 1e-9 ? clamp01((map[s] - curve.knots[knot]) / span) : 0);
    dir0.applyQuaternion(q);
    if (dir1.lengthSq() < 1e-14) dir1.copy(dir0);
    fix.setFromUnitVectors(dir0, dir1.normalize());
    // 筋の端に近いほど、向きの変わった分を減らす（起始・停止は骨と一緒に動く）
    const u = s / SAMPLES;
    fix.slerpQuaternions(NONE, fix.clone(), smooth(u / END) * smooth((1 - u) / END));
    const e = m4.makeRotationFromQuaternion(fix.multiply(q)).elements;
    // 列優先の 3×3
    turns.set([e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]], s * 9);
  }
  const [from, to] = binding.bellies[p];
  const lo = Math.round(from * SAMPLES), hi = Math.max(lo + 1, Math.round(to * SAMPLES));
  return { points, turns, bulge: bulgeOf((map[hi] - map[lo]) / ((rest.length * (hi - lo)) / SAMPLES), level) };
}

/** 骨の中に入った頂点を押し出す（src/bone-guard.ts） */
export interface SkinGuard {
  /** 調べる頂点の番号 */
  readonly near: Uint32Array;
  push(positions: Float32Array, out: Float32Array): boolean;
}

/** 押し出しをならす回数 */
const EASE = 3;
/** 使い回す入れ物（筋ごとに作り直さない） */
let pushed = new Float32Array(0);
let eased = new Float32Array(0);
const zones = new WeakMap<SkinBinding, { all: Uint32Array; single: Uint32Array }>();

/** 骨の中に入った頂点を面まで押し出す。押し出す分は面のとなりとならす（1か所だけがとげのように出ないように） */
function pushOut(binding: SkinBinding, guards: SkinGuard[], positions: Float32Array): void {
  const { links } = binding;
  let zone = zones.get(binding);
  if (!zone) {
    // 骨のそばの頂点と、同じ場所の頂点を1つにまとめたもの（まとめた先が外にあれば入れる）
    const all = new Set<number>();
    for (const guard of guards) for (const i of guard.near) all.add(i).add(links ? links.twin[i] : i);
    const list = Uint32Array.from(all).sort();
    zone = { all: list, single: links ? list.filter((i) => links.twin[i] === i) : list };
    zones.set(binding, zone);
  }
  const { all, single } = zone;
  const clear = (values: Float32Array) => {
    for (let k = 0; k < all.length; k++) {
      const i = 3 * all[k];
      values[i] = values[i + 1] = values[i + 2] = 0;
    }
  };
  if (pushed.length < positions.length) {
    pushed = new Float32Array(positions.length);
    eased = new Float32Array(positions.length);
  }
  for (let pass = 0; pass < 2; pass++) {
    let any = false;
    for (const guard of guards) any = guard.push(positions, pushed) || any;
    if (!any) return;
    // 2度めは、ならして足りなくなった分だけをそのまま足す
    if (links && pass === 0) {
      const { start, list, twin } = links;
      for (let step = 0; step < EASE; step++) {
        for (let m = 0; m < single.length; m++) {
          const i = single[m];
          const a = start[i], b = start[i + 1];
          let x = 0, y = 0, z = 0;
          for (let k = a; k < b; k++) {
            const j = 3 * list[k];
            x += pushed[j];
            y += pushed[j + 1];
            z += pushed[j + 2];
          }
          const n = b > a ? 0.5 / (b - a) : 0;
          eased[3 * i] = pushed[3 * i] * 0.5 + x * n;
          eased[3 * i + 1] = pushed[3 * i + 1] * 0.5 + y * n;
          eased[3 * i + 2] = pushed[3 * i + 2] * 0.5 + z * n;
        }
        [pushed, eased] = [eased, pushed];
      }
      for (let k = 0; k < all.length; k++) {
        const i = 3 * all[k], j = 3 * twin[all[k]];
        if (j === i) continue;
        pushed[i] = pushed[j];
        pushed[i + 1] = pushed[j + 1];
        pushed[i + 2] = pushed[j + 2];
      }
    }
    for (let k = 0; k < all.length; k++) {
      const i = 3 * all[k];
      positions[i] += pushed[i];
      positions[i + 1] += pushed[i + 1];
      positions[i + 2] += pushed[i + 2];
    }
    // 入れ物は、いつも全部 0 に戻しておく（次の筋が使う）
    clear(pushed);
    clear(eased);
  }
}

/**
 * 筋の形を、その時の道すじ（poses。bindSkin の paths と同じ並び）に合わせて曲げ、outPositions・outNormals に入れる。
 * levels は道すじごとの活動（0〜1）。戻り値は道すじごとの筋腹の太さの倍率
 */
export function deformSkin(binding: SkinBinding, poses: SkinPathPose[], levels: number[], outPositions: Float32Array, outNormals: Float32Array, guards: SkinGuard[] = []): number[] {
  const tracks = poses.map((pose, p) => trackOf(binding, p, pose, levels[p] ?? 0));
  const grips = binding.grips.map(({ path, end }) => {
    const k = end ? poses[path].points.length - 1 : 0;
    const e = m4.makeRotationFromQuaternion(poses[path].turns[k]).elements;
    const rest = binding.paths[path].points[k];
    const now = poses[path].points[k];
    return [
      e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10],
      now.x - (e[0] * rest.x + e[4] * rest.y + e[8] * rest.z),
      now.y - (e[1] * rest.x + e[5] * rest.y + e[9] * rest.z),
      now.z - (e[2] * rest.x + e[6] * rest.y + e[10] * rest.z),
    ];
  });
  const { path, at, core, shell, path2, at2, core2, shell2, bell, normals, positions, mix, hold, grip } = binding;
  for (let i = 0; i < binding.count; i++) {
    const i3 = 3 * i;
    const nx = normals[i3], ny = normals[i3 + 1], nz = normals[i3 + 2];
    let px = 0, py = 0, pz = 0, mx = 0, my = 0, mz = 0;
    const w2 = mix[i];
    for (let turn = 0; turn < 2; turn++) {
      const w = turn ? w2 : 1 - w2;
      if (w <= 0) break;
      const track = tracks[turn ? path2[i] : path[i]];
      const cores = turn ? core2 : core, shells = turn ? shell2 : shell;
      const x = (turn ? at2[i] : at[i]) * SAMPLES;
      const j = Math.min(SAMPLES - 1, Math.floor(x));
      const f = x - j, g = 1 - f;
      const t = track.turns, c = track.points;
      const o = j * 9, p = j * 3;
      const k = 1 + (track.bulge - 1) * bell[i];
      const lx = cores[i3] + shells[i3] * k, ly = cores[i3 + 1] + shells[i3 + 1] * k, lz = cores[i3 + 2] + shells[i3 + 2] * k;
      const r0 = t[o] * g + t[o + 9] * f, r1 = t[o + 1] * g + t[o + 10] * f, r2 = t[o + 2] * g + t[o + 11] * f;
      const r3 = t[o + 3] * g + t[o + 12] * f, r4 = t[o + 4] * g + t[o + 13] * f, r5 = t[o + 5] * g + t[o + 14] * f;
      const r6 = t[o + 6] * g + t[o + 15] * f, r7 = t[o + 7] * g + t[o + 16] * f, r8 = t[o + 8] * g + t[o + 17] * f;
      px += w * (c[p] * g + c[p + 3] * f + r0 * lx + r3 * ly + r6 * lz);
      py += w * (c[p + 1] * g + c[p + 4] * f + r1 * lx + r4 * ly + r7 * lz);
      pz += w * (c[p + 2] * g + c[p + 5] * f + r2 * lx + r5 * ly + r8 * lz);
      mx += w * (r0 * nx + r3 * ny + r6 * nz);
      my += w * (r1 * nx + r4 * ny + r7 * nz);
      mz += w * (r2 * nx + r5 * ny + r8 * nz);
    }
    if (hold[i] > 0.001) {
      const g = grips[grip[i] - 1];
      const h = hold[i];
      const x = positions[i3], y = positions[i3 + 1], z = positions[i3 + 2];
      px += (g[0] * x + g[3] * y + g[6] * z + g[9] - px) * h;
      py += (g[1] * x + g[4] * y + g[7] * z + g[10] - py) * h;
      pz += (g[2] * x + g[5] * y + g[8] * z + g[11] - pz) * h;
      mx += (g[0] * nx + g[3] * ny + g[6] * nz - mx) * h;
      my += (g[1] * nx + g[4] * ny + g[7] * nz - my) * h;
      mz += (g[2] * nx + g[5] * ny + g[8] * nz - mz) * h;
    }
    outPositions[i3] = px;
    outPositions[i3 + 1] = py;
    outPositions[i3 + 2] = pz;
    outNormals[i3] = mx;
    outNormals[i3 + 1] = my;
    outNormals[i3 + 2] = mz;
  }
  if (guards.length) pushOut(binding, guards, outPositions);
  return tracks.map((track) => track.bulge);
}
