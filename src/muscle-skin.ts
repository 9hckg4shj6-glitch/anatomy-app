/**
 * 関節と筋の動きで、筋の形（BodyParts3D・Z-Anatomy の筋の面）を、筋の道すじ（起始→via→停止の折れ線。
 * MyoSuite の計算と同じ付着の点）に沿って曲げる（docs/動きの図鑑.md「筋の形を動かす」）。
 *
 * - 頂点ごとに、いちばん近い道すじの区間と、その上の位置 t（0〜1）・そこからのずれを覚える（bindSkin）。
 * - 動かすときは、区間の両端の点（それぞれの骨と一緒に動く）を結んだ線の上の同じ位置から、同じずれを回して置く（deformSkin）。
 *   回し方は両端の骨の回り方の間（slerp）に、線の向きの変わった分を足したもの。筋の両端に近いほど足す分を減らし、
 *   起始・停止の所はそれぞれの骨と一緒に動く（骨にくっついたまま）。
 * - 筋腹（いちばん長い区間）は、縮むと太く・伸びると細くなる（体積を保つ: 太さ ∝ 長さ^-1/2）。働いているほど少し張る。
 *   太らせるのは区間の中ほどだけで、筋の断面の真ん中のまわりに広げる（道すじが骨の面を通っていても、筋の形のまま太る）。
 *
 * three.js の数学だけを使う（3Dの画面に依らないので tests/muscle-skin.test.ts で確かめる）
 */
import * as THREE from "three";

/**
 * 動かす前の道すじ（点は体の座標 m）。belly は筋腹の区間の番号の範囲 [初め, 終わり]
 * （関節のそばに足した経由点で、筋腹の区間がいくつかに分かれることがある）。数1つなら その区間だけ
 */
export interface SkinPathRest {
  points: THREE.Vector3[];
  belly: number | [number, number];
}

const bellyRange = (belly: SkinPathRest["belly"]): [number, number] => (typeof belly === "number" ? [belly, belly] : belly);

/** その時の道すじ: 点の位置と、点のある骨の回り方 */
export interface SkinPathPose {
  points: THREE.Vector3[];
  turns: THREE.Quaternion[];
}

export interface SkinBinding {
  count: number;
  paths: SkinPathRest[];
  /** 頂点ごとの道すじ・区間・区間の上の位置 */
  path: Uint16Array;
  seg: Uint16Array;
  t: Float32Array;
  /** 太らせないずれ（筋の断面の真ん中までと、区間の向きの分）と、太らせるずれ（断面の真ん中から外へ） */
  core: Float32Array;
  shell: Float32Array;
  /** 太らせる割合（筋腹の中ほどで 1、端と腱で 0） */
  bell: Float32Array;
  normals: Float32Array;
  /** 道すじごとの区間の長さと、その区間までの長さの和（筋の端からの割合を出す） */
  lengths: number[][];
  starts: number[][];
  totals: number[];
  /** 道すじごとの筋腹の区間の範囲と、その長さ */
  bellies: [number, number][];
  bellyLengths: number[];
}

/** 1区間の回し方を何点で求めるか（その間は行列を線形に補う） */
const SAMPLES = 16;
/** 筋の端からこの割合までで、線の向きの変わった分を 0 から足していく */
const END = 0.22;
/** 筋腹の断面の真ん中を求める区切り */
const BINS = 8;

const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

/**
 * 頂点（positions・normals は体の座標の xyz を並べたもの）を、いちばん近い道すじの区間に結びつける。
 * 道すじは2点以上。区間の長さが 0 のものは使わない
 */
export function bindSkin(positions: ArrayLike<number>, normals: ArrayLike<number>, paths: SkinPathRest[]): SkinBinding {
  const count = Math.floor(positions.length / 3);
  const binding: SkinBinding = {
    count, paths,
    path: new Uint16Array(count), seg: new Uint16Array(count), t: new Float32Array(count),
    core: new Float32Array(count * 3), shell: new Float32Array(count * 3), bell: new Float32Array(count),
    normals: Float32Array.from(normals),
    lengths: [], starts: [], totals: [], bellies: [], bellyLengths: [],
  };
  for (const { points, belly } of paths) {
    const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
    let sum = 0;
    binding.starts.push(lengths.map((length) => (sum += length) - length));
    binding.lengths.push(lengths);
    binding.totals.push(Math.max(sum, 1e-6));
    const range = bellyRange(belly);
    binding.bellies.push(range);
    binding.bellyLengths.push(Math.max(1e-6, lengths.slice(range[0], range[1] + 1).reduce((a, b) => a + b, 0)));
  }
  const v = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const offsets = new Float32Array(count * 3);
  // 区間ごと・区切りごとの、ずれ（区間に垂直な分）の和と数
  const sums = paths.map(({ points }) => points.slice(1).map(() => Array.from({ length: BINS }, () => ({ x: 0, y: 0, z: 0, n: 0 }))));
  for (let i = 0; i < count; i++) {
    v.set(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
    let best = Infinity;
    for (let p = 0; p < paths.length; p++) {
      const { points } = paths[p];
      for (let s = 0; s < points.length - 1; s++) {
        const length = binding.lengths[p][s];
        if (length < 1e-6) continue;
        ab.subVectors(points[s + 1], points[s]);
        const t = Math.min(1, Math.max(0, v.clone().sub(points[s]).dot(ab) / (length * length)));
        foot.copy(points[s]).addScaledVector(ab, t);
        const d = foot.distanceToSquared(v);
        if (d < best) {
          best = d;
          binding.path[i] = p;
          binding.seg[i] = s;
          binding.t[i] = t;
        }
      }
    }
    const p = binding.path[i];
    const s = binding.seg[i];
    const t = binding.t[i];
    const { points } = paths[p];
    ab.subVectors(points[s + 1], points[s]);
    foot.copy(points[s]).addScaledVector(ab, t);
    const d = v.clone().sub(foot);
    offsets.set([d.x, d.y, d.z], 3 * i);
    // 筋腹の中ほどだけを太らせる（端に向かって 0 へ。筋腹の外にはみ出した頂点も 0）
    const [from, to] = binding.bellies[p];
    if (s >= from && s <= to) {
      const u = (binding.starts[p][s] + t * binding.lengths[p][s] - binding.starts[p][from]) / binding.bellyLengths[p];
      binding.bell[i] = Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.8;
    }
    const u = ab.clone().normalize();
    const perp = d.clone().addScaledVector(u, -d.dot(u));
    const bin = sums[p][s][Math.min(BINS - 1, Math.floor(t * BINS))];
    bin.x += perp.x;
    bin.y += perp.y;
    bin.z += perp.z;
    bin.n++;
  }
  // 断面の真ん中（区切りごとのずれの平均。区切りの間は線形に補う）
  const centers = sums.map((segs) => segs.map((bins) => bins.map(({ x, y, z, n }) => (n ? new THREE.Vector3(x / n, y / n, z / n) : null))));
  for (const segs of centers) {
    for (const bins of segs) {
      // 頂点の無い区切りは、となりの区切りの値で埋める（無ければ 0）
      for (let k = 0; k < BINS; k++) {
        if (bins[k]) continue;
        let near: THREE.Vector3 | null = null;
        for (let r = 1; r < BINS && !near; r++) near = bins[k - r] ?? bins[k + r] ?? null;
        bins[k] = near ? near.clone() : new THREE.Vector3();
      }
    }
  }
  const center = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const p = binding.path[i];
    const s = binding.seg[i];
    const t = binding.t[i];
    const { points } = paths[p];
    const u = points[s + 1].clone().sub(points[s]).normalize();
    const x = Math.min(BINS - 1, Math.max(0, t * BINS - 0.5));
    const k = Math.floor(x);
    const bins = centers[p][s];
    center.copy(bins[k]!).lerp(bins[Math.min(BINS - 1, k + 1)]!, x - k);
    const d = v.set(offsets[3 * i], offsets[3 * i + 1], offsets[3 * i + 2]);
    const along = d.dot(u);
    const perp = d.clone().addScaledVector(u, -along);
    const shell = perp.sub(center);
    // 太らせない分: 断面の真ん中まで ＋ 区間の向きの分（区間の端からはみ出した所）
    binding.core.set([center.x + u.x * along, center.y + u.y * along, center.z + u.z * along], 3 * i);
    binding.shell.set([shell.x, shell.y, shell.z], 3 * i);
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
 * 筋の形を、その時の道すじ（poses。bindSkin の paths と同じ並び）に合わせて曲げ、outPositions・outNormals に入れる。
 * levels は道すじごとの活動（0〜1）。戻り値は道すじごとの筋腹の太さの倍率
 */
export function deformSkin(binding: SkinBinding, poses: SkinPathPose[], levels: number[], outPositions: Float32Array, outNormals: Float32Array): number[] {
  // 区間ごとに、SAMPLES+1 点の回し方（3×3 の行列を並べたもの）
  const turns: Float32Array[][] = [];
  const bulges: number[] = [];
  const q = new THREE.Quaternion();
  const fix = new THREE.Quaternion();
  const none = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const dir0 = new THREE.Vector3();
  const dir1 = new THREE.Vector3();
  const turned = new THREE.Vector3();
  for (let p = 0; p < binding.paths.length; p++) {
    const rest = binding.paths[p];
    const pose = poses[p];
    const total = binding.totals[p];
    const [from, to] = binding.bellies[p];
    let bellyNow = 0;
    for (let s = from; s <= to; s++) bellyNow += pose.points[s + 1].distanceTo(pose.points[s]);
    bulges.push(bulgeOf(bellyNow / binding.bellyLengths[p], levels[p] ?? 0));
    const segs: Float32Array[] = [];
    for (let s = 0; s < rest.points.length - 1; s++) {
      const samples = new Float32Array((SAMPLES + 1) * 9);
      dir0.subVectors(rest.points[s + 1], rest.points[s]).normalize();
      dir1.subVectors(pose.points[s + 1], pose.points[s]);
      if (dir1.lengthSq() < 1e-12) dir1.copy(dir0).applyQuaternion(pose.turns[s]);
      dir1.normalize();
      for (let j = 0; j <= SAMPLES; j++) {
        const t = j / SAMPLES;
        q.slerpQuaternions(pose.turns[s], pose.turns[s + 1], t);
        turned.copy(dir0).applyQuaternion(q);
        fix.setFromUnitVectors(turned, dir1);
        // 筋の端に近いほど、線の向きの変わった分を減らす（起始・停止は骨と一緒に動く）
        const along = (binding.starts[p][s] + t * binding.lengths[p][s]) / total;
        const weight = smooth(along / END) * smooth((1 - along) / END);
        fix.slerpQuaternions(none, fix, weight);
        m.makeRotationFromQuaternion(fix.multiply(q));
        const e = m.elements;
        // 列優先の 3×3
        samples.set([e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]], j * 9);
      }
      segs.push(samples);
    }
    turns.push(segs);
  }
  const { core, shell, bell, normals } = binding;
  for (let i = 0; i < binding.count; i++) {
    const p = binding.path[i];
    const s = binding.seg[i];
    const t = binding.t[i];
    const a = poses[p].points[s];
    const b = poses[p].points[s + 1];
    const samples = turns[p][s];
    const x = t * SAMPLES;
    const j = Math.min(SAMPLES - 1, Math.floor(x));
    const f = x - j;
    const o0 = j * 9;
    const o1 = o0 + 9;
    const r = (k: number) => samples[o0 + k] + (samples[o1 + k] - samples[o0 + k]) * f;
    const r0 = r(0), r1 = r(1), r2 = r(2), r3 = r(3), r4 = r(4), r5 = r(5), r6 = r(6), r7 = r(7), r8 = r(8);
    const k = 1 + (bulges[p] - 1) * bell[i];
    const lx = core[3 * i] + shell[3 * i] * k;
    const ly = core[3 * i + 1] + shell[3 * i + 1] * k;
    const lz = core[3 * i + 2] + shell[3 * i + 2] * k;
    outPositions[3 * i] = a.x + (b.x - a.x) * t + r0 * lx + r3 * ly + r6 * lz;
    outPositions[3 * i + 1] = a.y + (b.y - a.y) * t + r1 * lx + r4 * ly + r7 * lz;
    outPositions[3 * i + 2] = a.z + (b.z - a.z) * t + r2 * lx + r5 * ly + r8 * lz;
    const nx = normals[3 * i], ny = normals[3 * i + 1], nz = normals[3 * i + 2];
    outNormals[3 * i] = r0 * nx + r3 * ny + r6 * nz;
    outNormals[3 * i + 1] = r1 * nx + r4 * ny + r7 * nz;
    outNormals[3 * i + 2] = r2 * nx + r5 * ny + r8 * nz;
  }
  return bulges;
}
