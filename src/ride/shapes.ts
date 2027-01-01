import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { readBase, readPath, type RidePath } from "./path";

/** 「中から見る」で使う形と、道の上の置き方 */

/** 種を決めた乱数（同じ場面はいつも同じ形になるように） */
export function random(seed: number): () => number {
  let s = (seed * 16807 + 11) % 2147483647;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const C = new THREE.Vector3();
const N = new THREE.Vector3();
const B = new THREE.Vector3();
const T = new THREE.Vector3();

/** 道の q の所の、角度 angle（ラジアン。0 が N）・中心から rho の点。frame に向きの枠を入れる */
export function pointAt(path: RidePath, q: number, angle: number, rho: number, out: THREE.Vector3, frame?: THREE.Matrix4): THREE.Vector3 {
  readPath(path, path.c, q, C);
  readPath(path, path.n, q, N);
  readPath(path, path.b, q, B);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  out.copy(C).addScaledVector(N, rho * cos).addScaledVector(B, rho * sin);
  if (frame) {
    readPath(path, path.t, q, T);
    T.normalize();
    // x: 外向き・y: 進む向き・z: まわりの向き
    const radial = N.multiplyScalar(cos).addScaledVector(B, sin).normalize();
    frame.makeBasis(radial, T, B.crossVectors(radial, T).normalize());
  }
  return out;
}

export const wallRadius = readBase;

/** 道にそった管（軸索・筋の線維・血管など）。offset は道の中心からの角度と距離 */
export function sweep(path: RidePath, q0: number, q1: number, radius: (q: number) => number, angle: number, rho: number | ((q: number) => number), step = 0.3, around = 12, shade?: (q: number) => number): THREE.BufferGeometry {
  const rings = Math.max(2, Math.ceil((q1 - q0) / step));
  const position = new Float32Array((rings + 1) * (around + 1) * 3);
  const normal = new Float32Array(position.length);
  const color = shade ? new Float32Array(position.length) : null;
  const center = new THREE.Vector3();
  const frame = new THREE.Matrix4();
  const x = new THREE.Vector3();
  const z = new THREE.Vector3();
  const y = new THREE.Vector3();
  let k = 0;
  for (let i = 0; i <= rings; i++) {
    const q = q0 + ((q1 - q0) * i) / rings;
    pointAt(path, q, angle, typeof rho === "function" ? rho(q) : rho, center, frame);
    frame.extractBasis(x, y, z);
    const r = radius(q);
    const s = shade?.(q) ?? 1;
    for (let j = 0; j <= around; j++, k += 3) {
      const a = (j / around) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      for (let c = 0; c < 3; c++) {
        const n = x.getComponent(c) * cos + z.getComponent(c) * sin;
        normal[k + c] = n;
        position[k + c] = center.getComponent(c) + n * r;
        if (color) color[k + c] = s;
      }
    }
  }
  const index: number[] = [];
  for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) {
    const a = i * (around + 1) + j;
    const b = a + around + 1;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  if (color) geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geometry.setIndex(index);
  return geometry;
}

/** でこぼこの玉（細胞・食べ物） */
export function lump(detail: number, bump: number, scale: number, seed: number): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const p = geometry.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const r = random(seed);
  const waves = Array.from({ length: 7 }, () => [new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(scale * (0.6 + r())), r() * 6.28] as const);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let h = 0;
    for (const [dir, phase] of waves) h += Math.sin(v.dot(dir) + phase);
    v.multiplyScalar(1 + (bump * h) / 3);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return welded(geometry);
}

/** 面ごとにばらばらの点の法線を、同じ所の点でならす（角ばって見えないように） */
function welded(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal as THREE.BufferAttribute;
  const sums = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) {
    const sum = sums.get(key(i)) ?? new THREE.Vector3();
    sum.add(new THREE.Vector3().fromBufferAttribute(n, i));
    sums.set(key(i), sum);
  }
  for (let i = 0; i < p.count; i++) {
    const v = sums.get(key(i))!.clone().normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return geometry;
}

/** 曲がった枝（先ほど細い） */
export function branch(points: THREE.Vector3[], r0: number, r1: number, around = 7, along = 14): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, along, 1, around);
  const p = geometry.attributes.position as THREE.BufferAttribute;
  const n = geometry.attributes.normal;
  const center = new THREE.Vector3();
  for (let i = 0; i <= along; i++) {
    curve.getPointAt(i / along, center);
    const r = r0 + (r1 - r0) * Math.pow(i / along, 0.7);
    for (let j = 0; j <= around; j++) {
      const k = i * (around + 1) + j;
      p.setXYZ(k, center.x + n.getX(k) * r, center.y + n.getY(k) * r, center.z + n.getZ(k) * r);
    }
  }
  return geometry;
}

export function merged(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const plain = list.map((geometry) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    geometry.dispose();
    return g;
  });
  const out = mergeGeometries(plain)!;
  for (const g of plain) g.dispose();
  return out;
}

/**
 * 錐体細胞（大脳皮質）。上へ太い樹状突起が伸びて先で枝分かれし、根もとから横へ細い樹状突起、下へ軸索。
 * star は四方へ枝を出す細胞（星状膠細胞・脊髄のニューロン）
 */
export function neuron(seed: number, star = false): THREE.BufferGeometry {
  const r = random(seed);
  const parts: THREE.BufferGeometry[] = [];
  const soma = new THREE.SphereGeometry(0.42, 14, 10);
  const p = soma.attributes.position as THREE.BufferAttribute;
  if (!star) for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = y > 0 ? 1 - y * 1.1 : 1;
    p.setXYZ(i, p.getX(i) * k, y * 1.5, p.getZ(i) * k);
  }
  soma.computeVertexNormals();
  parts.push(soma);
  const limb = (from: THREE.Vector3, dir: THREE.Vector3, length: number, r0: number, depth: number) => {
    const points = [from.clone()];
    const d = dir.clone().normalize();
    const at = from.clone();
    for (let i = 0; i < 4; i++) {
      d.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.42)).normalize();
      at.addScaledVector(d, length / 4);
      points.push(at.clone());
    }
    parts.push(branch(points, r0, r0 * 0.35, 6, 9));
    if (depth > 0) for (let i = 0; i < 2; i++) limb(points[2 + i], d.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.7)), length * 0.62, r0 * 0.5, depth - 1);
  };
  const O = new THREE.Vector3();
  if (star) for (let i = 0; i < 7; i++) limb(O, new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5), 1.9 + r(), 0.13, 1);
  else {
    limb(new THREE.Vector3(0, 0.4, 0), new THREE.Vector3(0, 1, 0), 3.2, 0.13, 0);
    for (let i = 0; i < 4; i++) limb(new THREE.Vector3(0, 3.0, 0), new THREE.Vector3(r() - 0.5, 0.8, r() - 0.5), 1.2, 0.06, 1);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.28 + r();
      limb(new THREE.Vector3(Math.cos(a) * 0.2, -0.3, Math.sin(a) * 0.2), new THREE.Vector3(Math.cos(a), -0.35, Math.sin(a)), 1.5, 0.08, 1);
    }
    limb(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0, -1, 0), 3.4, 0.055, 0);
  }
  return merged(parts);
}

/** 同じ形をたくさん並べる */
export function scatter(geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], colors?: THREE.Color[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length));
  mesh.count = matrices.length;
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  colors?.forEach((c, i) => mesh.setColorAt(i, c));
  mesh.frustumCulled = false;
  return mesh;
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
    (mesh as THREE.InstancedMesh).isInstancedMesh && (mesh as THREE.InstancedMesh).dispose();
  });
}
