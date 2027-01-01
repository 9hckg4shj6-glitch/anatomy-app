import * as THREE from "three";
import { redCellGeometry } from "../viewer";
import { bolusAt, saturationAt, type Exchange, type Look, type ValveName } from "./looks";
import { VALVE_RADIUS, spanAt, type RidePath, type Span } from "./path";
import { cellMaterial, type Shared } from "./shaders";
import { lump, merged, pointAt, random, scatter, wallRadius } from "./shapes";

/** 管の中を流れるもの（赤血球・白血球・血小板・物質・食べ物）と、弁 */

const M = new THREE.Matrix4();
const F = new THREE.Matrix4();
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const COLOR = new THREE.Color();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

const DARK = new THREE.Color("#4a0718");
const BRIGHT = new THREE.Color("#f0301f");
/** 酸素飽和度（%）→ 血の色。60% で暗い赤、98% で明るい赤 */
export function bloodColor(sat: number, out: THREE.Color): THREE.Color {
  const k = Math.min(1, Math.max(0, (sat - 64) / 33));
  return out.copy(DARK).lerp(BRIGHT, k * k * (3 - 2 * k));
}

const isCapillary = (look: Look) => look.world === "tube" && look.alpha < 1;
const fraction = (span: Span, q: number) => span.from + (span.to - span.from) * Math.min(1, Math.max(0, (q - span.q0) / (span.q1 - span.q0)));

/** 毛細血管で赤血球がつぶれた形（おわん） */
function parachute(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  const outer = [[0.001, 0.62], [0.35, 0.56], [0.62, 0.4], [0.79, 0.12], [0.84, -0.22], [0.82, -0.5], [0.73, -0.62], [0.6, -0.56], [0.5, -0.32], [0.34, -0.06], [0.16, 0.06], [0.001, 0.1]];
  const curve = new THREE.SplineCurve(outer.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const p of curve.getPoints(30)) points.push(new THREE.Vector2(Math.max(0.0005, p.x), p.y));
  const geometry = new THREE.LatheGeometry(points.reverse(), 24);
  return geometry;
}

const CELLS = 420;
const WINDOW = { back: 6, ahead: 30 };
/** 毛細血管の中の赤血球の間 */
const SPACING = 2.35;

/** 血液の中の細胞。主役（あなた）の赤血球は heroQ の所 */
export class BloodFlow {
  readonly group = new THREE.Group();
  private readonly red: THREE.InstancedMesh;
  private readonly bent: THREE.InstancedMesh;
  private readonly white: THREE.InstancedMesh;
  private readonly platelets: THREE.InstancedMesh;
  private readonly hero: THREE.Mesh;
  private readonly heroBent: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  private readonly seeds: { q: number; a: number; rho: number; spin: THREE.Vector3; phase: number }[];
  private flow = 0;
  /** 主役の位置 */
  readonly heroAt = new THREE.Vector3();

  constructor(shared: Shared) {
    const r = random(5);
    const material = () => cellMaterial(shared, { wet: 0.7, grain: 0.06 });
    const geometry = redCellGeometry();
    const fine = redCellGeometry(26, 56);
    this.red = scatter(geometry, material(), Array.from({ length: CELLS }, () => HIDDEN));
    this.bent = scatter(parachute(), material(), Array.from({ length: 30 }, () => HIDDEN));
    (this.bent.material as THREE.Material).side = THREE.DoubleSide;
    this.white = scatter(lump(4, 0.05, 9, 4), cellMaterial(shared, { color: "#e9e2da", grain: 0.25, grainScale: 9, wet: 0.5 }), Array.from({ length: 5 }, () => HIDDEN));
    this.platelets = scatter(lump(2, 0.1, 3, 6), cellMaterial(shared, { color: "#e8cfa0", wet: 0.6 }), Array.from({ length: 46 }, () => HIDDEN));
    this.hero = new THREE.Mesh(fine, material());
    this.heroBent = new THREE.Mesh(this.bent.geometry, material());
    (this.heroBent.material as THREE.Material).side = THREE.DoubleSide;
    this.halo = new THREE.Mesh(fine, cellMaterial(shared, { color: "#ffd75a", alpha: 0.02, rim: 2.4, glow: 0.5, fogFree: true }));
    this.halo.renderOrder = 8;
    this.seeds = Array.from({ length: CELLS }, () => ({
      q: r() * (WINDOW.back + WINDOW.ahead), a: r() * Math.PI * 2, rho: Math.sqrt(r()) * 0.84, spin: new THREE.Vector3(r() * 6.28, r() * 6.28, 0.3 + r() * 0.9), phase: r(),
    }));
    for (const mesh of [this.hero, this.heroBent, this.halo]) mesh.frustumCulled = false;
    this.group.add(this.red, this.bent, this.white, this.platelets, this.hero, this.heroBent, this.halo);
  }

  /** drift は、まわりの血がカメラより速く（遅く）流れた長さ。time は画面の時間 */
  update(path: RidePath, camera: number, eye: THREE.Vector3, heroQ: number, drift: number, time: number): void {
    this.flow += drift;
    const size = WINDOW.back + WINDOW.ahead;
    const low = camera - WINDOW.back;
    const wrap = (q: number) => low + ((((q - low) % size) + size) % size);
    this.seeds.forEach((seed, i) => {
      // 真ん中ほど速い（放物線の流れ）
      const q = wrap(seed.q + this.flow * (1.25 - seed.rho * seed.rho * 1.1));
      const span = spanAt(path, q);
      const wall = wallRadius(path, q);
      const near = Math.hypot(q - heroQ, seed.rho * wall * 2);
      if (isCapillary(span.look) || q < 1 || q > path.length - 1 || (near < 1.1)) {
        this.red.setMatrixAt(i, HIDDEN);
        return;
      }
      const a = seed.a + Math.sin(time * 0.3 + seed.phase * 9) * 0.1;
      pointAt(path, q, a, seed.rho * wall * 0.8, P);
      // カメラのすぐ前は空けておく（1つの細胞で画面がふさがらないように）
      const close = Math.min(1, Math.max(0, (P.distanceTo(eye) - 0.75) / 0.6));
      E.set(seed.spin.x + time * seed.spin.z * 0.7, seed.spin.y + time * 0.35 * seed.spin.z, 0);
      M.compose(P, Q.setFromEuler(E), S.setScalar(0.17 * close));
      this.red.setMatrixAt(i, M);
      this.red.setColorAt(i, bloodColor(saturationAt(span.id, fraction(span, q)), COLOR));
    });
    // 毛細血管: 1列
    let n = 0;
    for (let k = Math.ceil((low - heroQ) / SPACING); k * SPACING + heroQ < camera + WINDOW.ahead && n < 30; k++) {
      const q = heroQ + k * SPACING;
      const span = spanAt(path, q);
      if (k === 0 || q < 1 || !isCapillary(span.look)) continue;
      pointAt(path, q, 0, 0, P, F);
      const wall = wallRadius(path, q);
      M.copy(F).scale(S.set(wall * 0.94, 0.94, wall * 0.94)).setPosition(P);
      this.bent.setMatrixAt(n, M);
      this.bent.setColorAt(n++, bloodColor(saturationAt(span.id, fraction(span, q)), COLOR));
    }
    this.bent.count = n;
    for (let i = 0; i < this.white.count; i++) {
      const q = wrap(i * 7.3 + 3 + this.flow * 0.12);
      const span = spanAt(path, q);
      const wall = wallRadius(path, q);
      if (isCapillary(span.look) || span.look.wall === "chamber") this.white.setMatrixAt(i, HIDDEN);
      else {
        pointAt(path, q, 2.1 + i * 1.3, wall * 0.9 - 0.25, P);
        const close = Math.min(1, Math.max(0, (P.distanceTo(eye) - 1.3) / 1.2));
        E.set(time * 0.2 + i, i * 2, q * 1.5);
        this.white.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), S.setScalar(0.27 * close)));
      }
    }
    for (let i = 0; i < this.platelets.count; i++) {
      const q = wrap(i * 3.77 + this.flow * 0.6);
      if (isCapillary(spanAt(path, q).look)) this.platelets.setMatrixAt(i, HIDDEN);
      else {
        pointAt(path, q, i * 2.4, wallRadius(path, q) * 0.78, P);
        E.set(i, time * 0.5 + i, 0);
        this.platelets.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), S.set(0.055, 0.03, 0.055)));
      }
    }
    // 主役
    const span = spanAt(path, heroQ);
    const narrow = isCapillary(span.look);
    const wall = wallRadius(path, heroQ);
    pointAt(path, heroQ, 2.6, narrow ? 0 : 0.14 * wall + 0.05 * Math.sin(time * 1.3), P, F);
    this.heroAt.copy(P);
    const color = bloodColor(saturationAt(span.id, fraction(span, heroQ)), COLOR);
    for (const mesh of [this.hero, this.heroBent]) ((mesh.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color).copy(color);
    this.hero.visible = !narrow;
    this.heroBent.visible = narrow;
    const mesh = narrow ? this.heroBent : this.hero;
    if (narrow) mesh.matrix.copy(F).scale(S.set(wall * 0.94, 0.94, wall * 0.94)).setPosition(P);
    else mesh.matrix.compose(P, Q.setFromEuler(E.set(0.9 + time * 0.5, time * 0.3, 0.4)), S.setScalar(0.3));
    mesh.matrixAutoUpdate = false;
    this.halo.geometry = mesh.geometry;
    this.halo.matrixAutoUpdate = false;
    this.halo.matrix.copy(mesh.matrix).scale(S.setScalar(1.13));
    for (const item of [this.red, this.bent, this.white, this.platelets]) {
      item.instanceMatrix.needsUpdate = true;
      if (item.instanceColor) item.instanceColor.needsUpdate = true;
    }
  }
}

/** 物質の粒の形: O₂ は玉2つ・CO₂ は玉3つ・ほかは玉1つか2つ */
function molecule(name: string): THREE.BufferGeometry {
  const ball = (x: number, r: number) => new THREE.SphereGeometry(r, 10, 8).translate(x, 0, 0);
  if (name === "O₂") return merged([ball(-0.55, 0.8), ball(0.55, 0.8)]);
  if (name === "CO₂") return merged([ball(-1.05, 0.66), ball(0, 0.85), ball(1.05, 0.66)]);
  return lump(2, 0.14, 3, 3);
}

/** 壁を通って出入りする物質 */
export class Exchanges {
  readonly group = new THREE.Group();
  private sets: { mesh: THREE.InstancedMesh; span: Span; item: Exchange; seeds: [number, number, number, number][] }[] = [];

  constructor(private readonly shared: Shared) {}

  build(path: RidePath): void {
    for (const { mesh } of this.sets) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.group.clear();
    this.sets = [];
    for (const span of path.spans) for (const item of span.look.exchange ?? []) {
      const r = random(this.sets.length + 21);
      const mesh = scatter(molecule(item.name), cellMaterial(this.shared, { color: item.color, glow: 0.85, wet: 0.8 }), Array.from({ length: 54 }, () => HIDDEN));
      this.sets.push({ mesh, span, item, seeds: Array.from({ length: 54 }, () => [r(), r(), r(), r()]) });
      this.group.add(mesh);
    }
  }

  update(path: RidePath, heroQ: number, time: number, away: number): void {
    for (const { mesh, span, item, seeds } of this.sets) {
      seeds.forEach(([a, b, c, d], i) => {
        const turn = time * (0.16 + 0.1 * d) + a;
        const cycle = Math.floor(turn);
        const u = turn - cycle;
        const cell = Math.round(((b * 17 + cycle * 5.3) % 17) - 5);
        // 赤血球の所をねらって出入りする
        const q = heroQ + cell * SPACING * 0.55 + (c - 0.5) * 1.2;
        if (q < span.q0 + 1.5 || q > span.q1 - 0.5) {
          mesh.setMatrixAt(i, HIDDEN);
          return;
        }
        const way = item.way === "in" ? 1 - u : u;
        const rho = 0.55 + way * way * 2.6;
        const angle = away + (d - 0.5) * 3.0 + Math.sin(time * 0.8 + i) * 0.12;
        pointAt(path, q + Math.sin(time + i * 2) * 0.12, angle, rho, P);
        const show = Math.min(1, u * 6, (1 - u) * 6);
        E.set(time + i, time * 0.7 + i * 2, 0);
        mesh.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), S.setScalar(0.085 * show)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** 弁（心臓の4つの弁・静脈弁）。open は 0（閉）〜1（開） */
export class Valve {
  readonly group = new THREE.Group();
  private readonly leaves: THREE.Mesh[] = [];
  private readonly cords: THREE.InstancedMesh | null = null;
  private readonly tips: { rest: THREE.Vector3; leaf: number; index: number }[] = [];
  private open = -1;
  private readonly count: number;
  private readonly U = 16;
  private readonly V = 10;

  constructor(shared: Shared, path: RidePath, readonly q: number, readonly name: ValveName | "vein") {
    this.count = name === "mitral" || name === "vein" ? 2 : 3;
    const material = cellMaterial(shared, { color: name === "vein" ? "#e0b9ae" : "#f1ddc4", grain: 0.18, grainScale: 5, wet: 0.9, side: THREE.DoubleSide });
    for (let i = 0; i < this.count; i++) {
      const geometry = new THREE.PlaneGeometry(1, 1, this.U, this.V);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.leaves.push(mesh);
      this.group.add(mesh);
    }
    pointAt(path, q, 0, 0, P, F);
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(F).setPosition(P);
    this.group.matrixWorldNeedsUpdate = true;
    if (name === "tricuspid" || name === "mitral") {
      const sites: { rest: THREE.Vector3; leaf: number; index: number }[] = [];
      for (let leaf = 0; leaf < this.count; leaf++) for (let k = 2; k <= this.U - 2; k += 2) {
        // 乳頭筋の先: 尖と尖の境の下
        const border = ((leaf + (k < this.U / 2 ? 0 : 1)) / this.count) * Math.PI * 2;
        sites.push({ rest: new THREE.Vector3(Math.cos(border) * 1.25, 3.6, Math.sin(border) * 1.25), leaf, index: this.V * (this.U + 1) + k });
      }
      this.tips = sites;
      this.cords = scatter(new THREE.CylinderGeometry(0.016, 0.02, 1, 5).translate(0, 0.5, 0), cellMaterial(shared, { color: "#f4e6d2", wet: 0.9 }), sites.map(() => HIDDEN));
      this.group.add(this.cords);
      // 乳頭筋
      const papillary = scatter(lump(3, 0.06, 3, 12), cellMaterial(shared, { color: "#a8403c", grain: 0.25 }), Array.from({ length: this.count }, (_, i) => {
        const a = (i / this.count) * Math.PI * 2;
        return new THREE.Matrix4().makeScale(0.34, 1.15, 0.34).setPosition(Math.cos(a) * 1.3, 4.5, Math.sin(a) * 1.3);
      }));
      this.group.add(papillary);
    }
  }

  set(open: number): void {
    if (Math.abs(open - this.open) < 0.004) return;
    this.open = open;
    const R = this.name === "vein" ? 0.97 : VALVE_RADIUS * 1.02;
    const ease = open * open * (3 - 2 * open);
    const back = this.name === "pulmonary" || this.name === "aortic" || this.name === "vein" ? -0.45 : -0.28;
    const long = (this.count === 2 ? 1.35 : 1.15) * R;
    this.leaves.forEach((mesh, leaf) => {
      const p = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const from = (leaf / this.count) * Math.PI * 2;
      const wide = (Math.PI * 2) / this.count;
      for (let v = 0, k = 0; v <= this.V; v++) for (let u = 0; u <= this.U; u++, k++) {
        const a = from + (wide * u) / this.U;
        const f = v / this.V;
        const side = Math.sin((Math.PI * u) / this.U);
        // 閉じた形: 尖の先が真ん中で合わさり、手前（上流）へふくらむ
        const gap = 0.02;
        const flat = Math.cos(wide / 2) / Math.max(0.35, Math.cos(Math.abs(((u / this.U) - 0.5) * wide)));
        const rc = R * (1 - f * (1 - gap) * (this.count === 2 ? 1 : 0.55 + 0.45 * Math.max(flat, side)));
        const yc = back * Math.sin(Math.PI * f) * side + 0.12 * f;
        // 開いた形: 流れに押されて壁ぎわへ倒れる
        const ro = R * (0.97 - 0.2 * f * side - 0.06 * f);
        const yo = long * f * (0.35 + 0.65 * side);
        const mid = Math.sin(Math.PI * ease) * 0.25 * f;
        const r = rc + (ro - rc) * ease;
        const y = yc + (yo - yc) * ease + mid;
        p.setXYZ(k, Math.cos(a) * r, y, Math.sin(a) * r);
      }
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    });
    if (this.cords) {
      const up = new THREE.Vector3(0, 1, 0);
      const to = new THREE.Vector3();
      this.tips.forEach(({ rest, leaf, index }, i) => {
        to.fromBufferAttribute(this.leaves[leaf].geometry.attributes.position, index);
        const length = to.distanceTo(rest);
        to.sub(rest).divideScalar(length);
        this.cords!.setMatrixAt(i, M.compose(rest, Q.setFromUnitVectors(up, to), S.set(1, length, 1)));
      });
      this.cords.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
  }
}

const CRUMBS = 90;
/** 食べ物。口では大きなかたまり、胃で粥状、小腸で液、大腸で便になる */
export class Bolus {
  readonly group = new THREE.Group();
  readonly heroAt = new THREE.Vector3();
  private readonly main: THREE.Mesh;
  private readonly crumbs: THREE.InstancedMesh;
  private readonly seeds: [number, number, number, number][];
  private firm = 0.9;
  private readonly color = new THREE.Color("#dcae70");
  private fresh = true;

  constructor(shared: Shared) {
    const r = random(77);
    this.main = new THREE.Mesh(lump(5, 0.1, 4.2, 2), cellMaterial(shared, { grain: 0.5, grainScale: 7, wet: 1.1 }));
    this.main.matrixAutoUpdate = false;
    this.main.frustumCulled = false;
    this.crumbs = scatter(lump(2, 0.16, 3, 7), cellMaterial(shared, { grain: 0.35, grainScale: 4, wet: 1.3 }), Array.from({ length: CRUMBS }, () => HIDDEN));
    this.seeds = Array.from({ length: CRUMBS }, () => [r(), r(), r(), r()]);
    this.group.add(this.main, this.crumbs);
  }

  update(path: RidePath, heroQ: number, time: number, dt: number): void {
    const span = spanAt(path, heroQ);
    const target = bolusAt(span.id);
    const ease = this.fresh ? 1 : 1 - Math.exp(-dt * 0.8);
    this.fresh = false;
    this.firm += (target.firm - this.firm) * ease;
    this.color.lerp(COLOR.set(target.color), ease);
    const wall = wallRadius(path, heroQ);
    const sac = span.look.wall === "stomach";
    const fill = Math.min(1, wall) * (sac ? 0.9 : 0.62);
    const size = fill * Math.max(0, (this.firm - 0.3) / 0.7) ** 0.6;
    // 床（体の下の側）へ少し寄る
    pointAt(path, heroQ, Math.PI, wall * (sac ? 0.45 : 0.12), P, F);
    this.heroAt.copy(P);
    this.main.visible = size > 0.05;
    const wobble = Math.sin(time * 2.1) * 0.04;
    this.main.matrix.copy(F).scale(S.set(size * (1 + wobble), size * (1.35 - wobble * 2), size * (1 + wobble))).setPosition(P);
    for (const mesh of [this.main, this.crumbs]) ((mesh.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color).copy(this.color);
    const loose = 1 - this.firm;
    const shown = Math.round(CRUMBS * Math.min(1, loose * 1.5));
    this.seeds.forEach(([a, b, c, d], i) => {
      if (i >= shown) {
        this.crumbs.setMatrixAt(i, HIDDEN);
        return;
      }
      const q = heroQ + (a - 0.42) * (sac ? 9 : 6) + Math.sin(time * 0.6 + b * 9) * 0.35;
      const swirl = sac ? time * (0.25 + d * 0.3) : Math.sin(time * 0.5 + c * 8) * 0.5;
      const w = wallRadius(path, q);
      pointAt(path, q, Math.PI + (b - 0.5) * (sac ? 5 : 2.6) + swirl, w * (sac ? 0.25 + 0.5 * c : 0.2 + 0.42 * c), P);
      const k = (0.05 + 0.13 * d * d) * (sac ? 1.9 : 1) * (0.6 + this.firm * 0.9);
      E.set(time * 0.4 + i, i, time * 0.3);
      this.crumbs.setMatrixAt(i, M.compose(P, Q.setFromEuler(E), S.setScalar(k)));
    });
    this.crumbs.instanceMatrix.needsUpdate = true;
  }
}
