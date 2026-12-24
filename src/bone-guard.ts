/**
 * 長い骨（上腕骨・橈骨・尺骨・大腿骨・脛骨・腓骨）の中に入った筋の頂点を、骨の面まで押し出す（docs/動きの図鑑.md「筋の形の作り直し」）。
 *
 * 骨の形を、骨の長軸のまわりの円柱の座標（長軸の上の位置 × まわりの角度 → 面までの半径）の表にしておくと、
 * 頂点ごとに表を引くだけで中か外かが分かる（スマホでも1コマの中で済む）。長軸から見て面が1つに決まる骨幹だけに使い、
 * 骨頭・顆のある両端では押し出しを弱める。動かす前から骨に入っている頂点は、その分だけは押し出さない（付着の所）。
 */
import * as THREE from "three";

/** 長軸の上の区切りと、まわりの区切り */
const ROWS = 48;
const COLS = 24;
/** 押し出しを 0 → 1 にする長さ（骨の長さに対する割合） */
const FADE = 0.1;
/** 面からこれだけ外へ（m） */
const SKIN = 0.0006;
/** 1つの骨で押し出す長さの限り（m。これより深いのは、反対側へ抜けるなど、骨の面では決められない所） */
const LIMIT = 0.01;
/** 動かす前に、骨のいちばん太い所からこれより遠い頂点は調べない（m） */
const NEAR = 0.025;

export interface BoneShape {
  origin: THREE.Vector3;
  axis: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  length: number;
  /** 骨のいちばん太い所の半径（遠い頂点を早く飛ばす） */
  reach: number;
  radius: Float32Array;
  /** 長軸の区切りごとの、いちばん太い所の半径の2乗（となりの区切りも含む。これより外の頂点は角度を調べずに飛ばす） */
  bound: Float32Array;
  /** 骨幹の範囲（長軸の上の割合） */
  shaft: [number, number];
}

const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

/**
 * 骨の面（体の座標の点と三角形）から、長軸のまわりの半径の表を作る。
 * 太さが真ん中の値の thick 倍を超える両端（上腕骨・大腿骨の骨頭と顆）では押し出さない
 */
export function boneShape(positions: ArrayLike<number>, index: ArrayLike<number> | null, thick = 1.5): BoneShape {
  const count = positions.length / 3;
  // 長軸: 点の広がりのいちばん大きい向き（共分散の行列に何度も掛ける）
  const mean = new THREE.Vector3();
  for (let i = 0; i < count; i++) mean.add(new THREE.Vector3(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]));
  mean.divideScalar(count);
  const c = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const x = positions[3 * i] - mean.x, y = positions[3 * i + 1] - mean.y, z = positions[3 * i + 2] - mean.z;
    c[0] += x * x; c[1] += x * y; c[2] += x * z; c[3] += y * y; c[4] += y * z; c[5] += z * z;
  }
  const axis = new THREE.Vector3(0.1, 1, 0.1).normalize();
  for (let k = 0; k < 40; k++) axis.set(c[0] * axis.x + c[1] * axis.y + c[2] * axis.z, c[1] * axis.x + c[3] * axis.y + c[4] * axis.z, c[2] * axis.x + c[4] * axis.y + c[5] * axis.z).normalize();
  const u = new THREE.Vector3(1, 0, 0).addScaledVector(axis, -axis.x);
  if (u.lengthSq() < 0.1) u.set(0, 0, 1).addScaledVector(axis, -axis.z);
  u.normalize();
  const v = new THREE.Vector3().crossVectors(axis, u);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < count; i++) {
    const s = (positions[3 * i] - mean.x) * axis.x + (positions[3 * i + 1] - mean.y) * axis.y + (positions[3 * i + 2] - mean.z) * axis.z;
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  const origin = mean.clone().addScaledVector(axis, lo);
  const length = hi - lo;
  const radius = new Float32Array(ROWS * COLS);
  let reach = 0;
  const put = (x: number, y: number, z: number) => {
    x -= origin.x;
    y -= origin.y;
    z -= origin.z;
    const s = x * axis.x + y * axis.y + z * axis.z;
    const a = x * u.x + y * u.y + z * u.z;
    const b = x * v.x + y * v.y + z * v.z;
    const r = Math.hypot(a, b);
    const row = Math.min(ROWS - 1, Math.max(0, Math.floor((s / length) * ROWS)));
    const col = Math.floor((Math.atan2(b, a) / (2 * Math.PI) + 1) * COLS) % COLS;
    const k = row * COLS + col;
    if (r > radius[k]) radius[k] = r;
    if (r > reach) reach = r;
  };
  // 三角形の上に細かく点を打つ（骨の点の間が区切りより広くても、表に穴があかない）
  const corner = (k: number, o: THREE.Vector3) => o.set(positions[3 * k], positions[3 * k + 1], positions[3 * k + 2]);
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const triangles = (index ? index.length : count) / 3;
  for (let t = 0; t < triangles; t++) {
    corner(index ? index[3 * t] : 3 * t, p0);
    corner(index ? index[3 * t + 1] : 3 * t + 1, p1);
    corner(index ? index[3 * t + 2] : 3 * t + 2, p2);
    const n = Math.min(24, Math.max(1, Math.ceil(Math.max(p0.distanceTo(p1), p1.distanceTo(p2), p2.distanceTo(p0)) / 0.0015)));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const a = i / n, b = j / n, d = 1 - a - b;
      put(p0.x * d + p1.x * a + p2.x * b, p0.y * d + p1.y * a + p2.y * b, p0.z * d + p1.z * a + p2.z * b);
    }
  }
  // 骨幹: 真ん中から両端へたどって、太くなり始める所まで
  const rows = Array.from({ length: ROWS }, (_, row) => Math.max(...radius.subarray(row * COLS, (row + 1) * COLS)));
  const usual = [...rows].sort((a, b) => a - b)[ROWS >> 1] * thick;
  let from = ROWS >> 1, to = ROWS >> 1;
  while (from > 1 && rows[from - 1] < usual) from--;
  while (to < ROWS - 2 && rows[to + 1] < usual) to++;
  const bound = Float32Array.from(rows, (r, row) => Math.max(r, rows[row - 1] ?? 0, rows[row + 1] ?? 0) ** 2);
  return { origin, axis, u, v, length, reach, radius, bound, shaft: [from / ROWS, (to + 1) / ROWS] };
}

/** 点（骨の動かす前の座標）の、面から外への距離（負は中）と、長軸から外への向き・押し出しの重み。遠ければ null */
function look(shape: BoneShape, x: number, y: number, z: number, out: Float32Array): boolean {
  const { origin, axis, u, v, length, radius } = shape;
  x -= origin.x;
  y -= origin.y;
  z -= origin.z;
  const s = (x * axis.x + y * axis.y + z * axis.z) / length;
  if (s <= shape.shaft[0] || s >= shape.shaft[1]) return false;
  const along = s * length;
  const r2 = x * x + y * y + z * z - along * along;
  if (r2 > shape.bound[Math.min(ROWS - 1, Math.floor(s * ROWS))] || r2 < 1e-10) return false;
  const r = Math.sqrt(r2);
  const a = x * u.x + y * u.y + z * u.z;
  const b = x * v.x + y * v.y + z * v.z;
  // 表を2つの向きに線形に補う
  const row = Math.min(ROWS - 1.001, Math.max(0, s * ROWS - 0.5));
  const col = (Math.atan2(b, a) / (2 * Math.PI) + 1) * COLS - 0.5;
  const i = Math.floor(row), j = Math.floor(col), fi = row - i, fj = col - j;
  const j0 = ((j % COLS) + COLS) % COLS, j1 = (j0 + 1) % COLS;
  const at = (radius[i * COLS + j0] * (1 - fj) + radius[i * COLS + j1] * fj) * (1 - fi) + (radius[(i + 1) * COLS + j0] * (1 - fj) + radius[(i + 1) * COLS + j1] * fj) * fi;
  out[0] = r - at;
  out[1] = (a * u.x + b * v.x) / r;
  out[2] = (a * u.y + b * v.y) / r;
  out[3] = (a * u.z + b * v.z) / r;
  out[4] = smooth((s - shape.shaft[0]) / FADE) * smooth((shape.shaft[1] - s) / FADE);
  return true;
}

const hit = new Float32Array(5);

/** 筋1つと骨1つの組。rest は筋の動かす前の点（体の座標） */
export class BoneGuard {
  /** 調べる頂点（動かす前に骨から NEAR までにある点だけ。動いてもそれより遠くから骨の中まで来ることはほとんど無い） */
  readonly near: Uint32Array;
  /** 動かす前の、面から外への距離（中なら負。外なら 0） */
  private readonly depth: Float32Array;
  private readonly now = new THREE.Matrix4();
  private readonly back = new THREE.Matrix4();

  constructor(private readonly shape: BoneShape, rest: ArrayLike<number>) {
    const near: number[] = [];
    const depth: number[] = [];
    const p = new THREE.Vector3();
    const reach = shape.reach + NEAR;
    for (let i = 0; i < rest.length / 3; i++) {
      p.set(rest[3 * i], rest[3 * i + 1], rest[3 * i + 2]).sub(shape.origin);
      const s = p.dot(shape.axis);
      if (s < -NEAR || s > shape.length + NEAR || p.lengthSq() - s * s > reach * reach) continue;
      near.push(i);
      depth.push(look(shape, rest[3 * i], rest[3 * i + 1], rest[3 * i + 2], hit) ? Math.min(0, hit[0]) : 0);
    }
    this.near = Uint32Array.from(near);
    this.depth = Float32Array.from(depth);
  }

  /** 調べる頂点があるか */
  get used(): boolean {
    return this.near.length > 0;
  }

  /** 骨の今の動き（動かす前 → 今） */
  pose(matrix: THREE.Matrix4): this {
    this.now.copy(matrix);
    this.back.copy(matrix).invert();
    return this;
  }

  /** 押し出す分を out に足す（positions は変えない）。押し出す頂点があれば true */
  push(positions: Float32Array, out: Float32Array): boolean {
    let any = false;
    const b = this.back.elements;
    const n = this.now.elements;
    const { origin, axis, length, bound, shaft } = this.shape;
    // 今の骨の長軸（体の座標）: 遠い頂点は、骨の座標に直す前に飛ばす
    const ox = n[0] * origin.x + n[4] * origin.y + n[8] * origin.z + n[12], oy = n[1] * origin.x + n[5] * origin.y + n[9] * origin.z + n[13], oz = n[2] * origin.x + n[6] * origin.y + n[10] * origin.z + n[14];
    const ax = n[0] * axis.x + n[4] * axis.y + n[8] * axis.z, ay = n[1] * axis.x + n[5] * axis.y + n[9] * axis.z, az = n[2] * axis.x + n[6] * axis.y + n[10] * axis.z;
    const lo = shaft[0] * length, hi = shaft[1] * length, rows = ROWS / length;
    for (let k = 0; k < this.near.length; k++) {
      const i = this.near[k];
      const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
      const dx = x - ox, dy = y - oy, dz = z - oz;
      const s = dx * ax + dy * ay + dz * az;
      if (s <= lo || s >= hi || dx * dx + dy * dy + dz * dz - s * s > bound[Math.min(ROWS - 1, Math.floor(s * rows))]) continue;
      if (!look(this.shape, b[0] * x + b[4] * y + b[8] * z + b[12], b[1] * x + b[5] * y + b[9] * z + b[13], b[2] * x + b[6] * y + b[10] * z + b[14], hit)) continue;
      const need = Math.min(SKIN, this.depth[k] + SKIN) - hit[0];
      if (need <= 0) continue;
      // 深すぎる所は、押し出しをゆっくり 0 へ（向きが定まらず、とげになるので）
      const push = need * hit[4] * (1 - smooth((need - LIMIT) / LIMIT));
      out[3 * i] += (n[0] * hit[1] + n[4] * hit[2] + n[8] * hit[3]) * push;
      out[3 * i + 1] += (n[1] * hit[1] + n[5] * hit[2] + n[9] * hit[3]) * push;
      any = true;
      out[3 * i + 2] += (n[2] * hit[1] + n[6] * hit[2] + n[10] * hit[3]) * push;
    }
    return any;
  }
}
