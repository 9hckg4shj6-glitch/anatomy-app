import * as THREE from "three";
import type { Look } from "./looks";
import { cellMaterial, type Shared } from "./shaders";
import { branch, disposeTree, merged, neuron, random, scatter } from "./shapes";

/**
 * 道にそって進まない場面（シナプス・大脳皮質・筋紡錘・絨毛・眼・網膜）。f（0〜1）で場面が進む。
 * 大きさの比は見やすさのために変えてある（docs/からだの旅.md）
 */
export interface Still {
  group: THREE.Group;
  /** 旅をするものの位置 */
  hero: THREE.Vector3;
  update(f: number, time: number): void;
  /** カメラの位置と、見る所 */
  camera(f: number, time: number, at: THREE.Vector3, to: THREE.Vector3): void;
  tags: { at: THREE.Vector3; text: string; from: number; to: number }[];
}

/** 分子の形（scripts/journey/molecules.py。PDB の実測構造。穴の軸が y、膜の外側の面が y = 0）。読めなければ作り物の形 */
export type Molecules = Partial<Record<"ampa" | "nachr", THREE.BufferGeometry>>;

const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const C = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const step = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const lathe = (points: [number, number][], around = 48) => new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(60).map((p) => new THREE.Vector2(Math.max(0.0005, p.x), p.y)), around);

// ---------------------------------------------------------------- シナプス

export function synapseStill(shared: Shared, look: Look, molecules: Molecules): Still {
  const group = new THREE.Group();
  const r = random(13);
  const muscle = look.synapse === "muscle";
  const inhibit = look.synapse === "inhibit";
  const message = muscle ? "#8ff0c8" : inhibit ? "#7fc8ff" : "#ffd24a";
  // 前の細胞の終わり（シナプス終末）と、後ろの細胞
  const pre = new THREE.Mesh(lathe([[0, 0.62], [1.6, 0.62], [2.7, 0.66], [3.3, 1.2], [3.4, 2.3], [2.7, 3.7], [1.4, 4.9], [0.75, 6.4], [0.65, 9], [0.65, 13]]), cellMaterial(shared, { color: "#86a9e0", alpha: 0.16, rim: 0.75, side: THREE.DoubleSide, wet: 1 }));
  pre.renderOrder = 7;
  const axonGlow = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), cellMaterial(shared, { color: "#fff0a8", glow: 2, wet: 0 }));
  let fold: (x: number, z: number) => number = (x, z) => -0.62 - 0.02 * (x * x + z * z);
  let post: THREE.Mesh;
  if (muscle) {
    // 筋の膜は深いひだ（接合部ひだ）になっている
    fold = (x) => -0.62 - 1.15 * Math.pow(0.5 + 0.5 * Math.cos(x * 3.3), 5);
    const plane = new THREE.PlaneGeometry(22, 14, 240, 10).rotateX(-Math.PI / 2);
    const p = plane.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, fold(p.getX(i), p.getZ(i)) - 0.012 * (p.getX(i) ** 2 + p.getZ(i) ** 2) * 0.6);
    plane.computeVertexNormals();
    post = new THREE.Mesh(plane, cellMaterial(shared, { color: "#b9574c", grain: 0.3, grainScale: 2, side: THREE.DoubleSide }));
  } else post = new THREE.Mesh(lathe([[0, -0.62], [1.7, -0.64], [2.9, -0.8], [3.5, -1.5], [3.3, -2.8], [2.2, -4.2], [1.4, -6], [1.3, -13]].map(([x, y]) => [x, y] as [number, number]).reverse() as [number, number][]), cellMaterial(shared, { color: inhibit ? "#5f9f8d" : "#8b78c4", grain: 0.3, grainScale: 2.4, wet: 0.7, side: THREE.DoubleSide }));
  group.add(pre, post, axonGlow);

  // シナプス小胞
  const COUNT = 46;
  const vesicles = Array.from({ length: COUNT }, (_, i) => {
    const docked = i < 11;
    const a = r() * 6.28;
    const d = docked ? 0.35 + 1.75 * Math.sqrt(r()) : 2.3 * Math.sqrt(r());
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, y: docked ? 0.92 : 1.3 + r() * 2.1, docked, late: r() * 0.14 };
  });
  const balls = scatter(new THREE.SphereGeometry(0.25, 18, 12), cellMaterial(shared, { color: "#f2d9b0", alpha: 0.5, rim: 0.5, wet: 1 }), vesicles.map(() => ZERO));
  balls.renderOrder = 3;
  // 中の伝達物質（小胞の中にあるうちは小さく、開くと散る）
  const PER = 16;
  const grains = scatter(new THREE.SphereGeometry(0.055, 8, 6), cellMaterial(shared, { color: message, glow: 1.2, wet: 0.3 }), Array.from({ length: COUNT * PER }, () => ZERO));
  const jitter = Array.from({ length: COUNT * PER }, () => [r() - 0.5, r() - 0.5, r() - 0.5, r()]);
  // ミトコンドリア
  const mito = scatter(new THREE.CapsuleGeometry(0.36, 0.95, 8, 16), cellMaterial(shared, { color: "#d98b6a", grain: 0.5, grainScale: 5, stripes: 4 }), [[-1.5, 3.1, -0.5, 1.1], [1.35, 3.0, 0.3, -0.9]].map(([x, y, z, t]) => M.compose(v3(x, y, z), Q.setFromEuler(E.set(0.2, 0, t)), S.setScalar(1)).clone()));
  // 受容体
  const real = muscle ? molecules.nachr : inhibit ? undefined : molecules.ampa;
  const apart = real ? (muscle ? 0.46 : 0.66) : 0.4;
  const spots: THREE.Vector3[] = [];
  for (let i = 0; i < 400 && spots.length < (muscle ? 64 : 40); i++) {
    const a = r() * 6.28;
    const d = (muscle ? 4.2 : 2.3) * Math.sqrt(r());
    const at = v3(Math.cos(a) * d, 0, Math.sin(a) * d * (muscle ? 0.7 : 1));
    at.y = fold(at.x, at.z) - (muscle ? 0.012 * (at.x ** 2 + at.z ** 2) * 0.6 : 0);
    if (muscle && at.y < -0.95) continue;
    if (spots.every((s) => s.distanceTo(at) > apart)) spots.push(at);
  }
  const shape = real?.clone() ?? merged(Array.from({ length: 5 }, (_, i) => new THREE.CapsuleGeometry(0.09, 0.42, 5, 10).translate(Math.cos((i / 5) * 6.28) * 0.13, 0.08, Math.sin((i / 5) * 6.28) * 0.13)));
  const skin = cellMaterial(shared, { color: "#ffffff", grain: real ? 0 : 0.2, wet: 0.5 });
  skin.vertexColors = !!real;
  const receptors = scatter(shape, skin, spots.map((at) => M.compose(at, Q.setFromEuler(E.set(0, r() * 6.28, 0)), S.setScalar(1)).clone()), spots.map(() => new THREE.Color("#7fb6d8")));
  group.add(balls, grains, mito, receptors);
  // 後ろの細胞へ入るイオン
  const inflow = scatter(new THREE.SphereGeometry(0.06, 8, 6), cellMaterial(shared, { color: inhibit ? "#8fe08a" : "#ffe27a", glow: 1.3, wet: 0.2 }), spots.map(() => ZERO));
  group.add(inflow);

  const hero = new THREE.Vector3();
  const rest = new THREE.Color(muscle ? "#d9a25a" : "#7fb6d8");
  const lit = inhibit ? new THREE.Color(0.7, 2.0, 1.0) : new THREE.Color(2.6, 1.6, 0.4);
  const tags = [
    { at: v3(2.9, 2.7, 1.2), text: muscle ? "運動ニューロンの軸索終末" : "シナプス終末", from: 0, to: 0.5 },
    { at: v3(-0.9, 1.7, 1.2), text: "シナプス小胞", from: 0.08, to: 0.42 },
    { at: v3(0.6, 0, 1.8), text: muscle ? "アセチルコリン" : inhibit ? "グリシン（抑える伝達物質）" : "グルタミン酸（伝達物質）", from: 0.36, to: 0.68 },
    { at: v3(-1.7, muscle ? -0.7 : -0.66, 1.5), text: muscle ? "ニコチン性アセチルコリン受容体" : inhibit ? "グリシン受容体" : "AMPA型グルタミン酸受容体", from: 0.5, to: 1 },
    { at: v3(2.6, muscle ? -1.6 : -1.9, 1.6), text: muscle ? "筋の線維（接合部ひだ）" : "次のニューロン", from: 0.62, to: 1 },
  ];
  return {
    group, hero, tags,
    update(f, time) {
      // 0〜0.22 信号が着く → 0.22〜0.45 小胞が膜とつながって開く → 〜0.62 すき間を渡る → 受容体が開く
      const arrive = step(0, 0.2, f);
      axonGlow.position.set(0, mix(11, 1.5, arrive), 0);
      axonGlow.scale.setScalar(0.42 + 0.1 * Math.sin(time * 9));
      axonGlow.visible = f < 0.24;
      (pre.material as THREE.ShaderMaterial).uniforms.uGlow.value = 0.9 * step(0.14, 0.22, f) * (1 - step(0.3, 0.5, f));
      vesicles.forEach((ves, i) => {
        const open = ves.docked ? step(0.24 + ves.late, 0.34 + ves.late, f) : 0;
        const bob = Math.sin(time * 1.4 + i) * 0.03;
        const y = mix(ves.y, 0.62, open) + bob * (1 - open);
        balls.setMatrixAt(i, M.compose(P.set(ves.x, y, ves.z), Q.identity(), S.set(1 + open * 0.5, 1 - open * 0.97, 1 + open * 0.5)));
        const spill = ves.docked ? step(0.3 + ves.late, 0.58 + ves.late, f) : 0;
        for (let k = 0; k < PER; k++) {
          const j = jitter[i * PER + k];
          const wide = 0.24 + spill * 2.1;
          const gx = ves.x + j[0] * wide + Math.sin(time * 2.2 + k * 3 + i) * 0.05 * (0.2 + spill);
          const gz = ves.z + j[2] * wide + Math.cos(time * 1.9 + k * 5 + i) * 0.05 * (0.2 + spill);
          const floor = Math.max(-0.5, fold(gx, gz) + 0.16);
          const gy = spill > 0 ? mix(y + j[1] * 0.24, mix(0.5, floor, j[3]), spill) : y + j[1] * 0.28;
          // 分解・回収されて減っていく
          const left = 1 - step(0.72 + j[3] * 0.2, 0.86 + j[3] * 0.14, f);
          grains.setMatrixAt(i * PER + k, M.compose(P.set(gx, gy, gz), Q.identity(), S.setScalar(ves.docked ? left : 0.8)));
        }
      });
      balls.instanceMatrix.needsUpdate = grains.instanceMatrix.needsUpdate = true;
      spots.forEach((at, i) => {
        const late = 0.5 + (i % 9) * 0.018;
        const on = step(late, late + 0.06, f) * (1 - 0.55 * step(0.86, 1, f));
        receptors.setColorAt(i, C.copy(rest).lerp(lit, on * 0.7));
        const u = (time * 0.9 + i * 0.37) % 1;
        inflow.setMatrixAt(i, on > 0.2 ? M.compose(P.set(at.x, at.y + 0.45 - u * 1.9, at.z), Q.identity(), S.setScalar(Math.min(1, u * 5, (1 - u) * 4))) : ZERO);
      });
      receptors.instanceColor!.needsUpdate = inflow.instanceMatrix.needsUpdate = true;
      (post.material as THREE.ShaderMaterial).uniforms.uGlow.value = (inhibit ? 0.25 : 0.85) * step(0.64, 0.86, f);
      hero.set(0, f < 0.24 ? axonGlow.position.y : f < 0.6 ? mix(0.9, -0.4, step(0.3, 0.6, f)) : mix(-0.6, -2.4, step(0.66, 1, f)), 0);
    },
    camera(f, time, at, to) {
      const near = step(0.1, 0.45, f);
      const a = 0.45 + Math.sin(time * 0.11) * 0.16 + f * 0.35;
      const d = mix(12.5, 6.6, near) + step(0.75, 1, f) * 1.6;
      at.set(Math.sin(a) * d, mix(3.4, 0.9, near), Math.cos(a) * d);
      to.set(0, mix(2.4, -0.1, near) - step(0.7, 1, f) * 0.6, 0);
    },
  };
}

// ---------------------------------------------------------------- 大脳皮質

export function cortexStill(shared: Shared): Still {
  const group = new THREE.Group();
  const r = random(29);
  const cells: { at: THREE.Vector3; scale: number; kind: number; turn: number }[] = [];
  for (let layer = 0; layer < 4; layer++) for (let i = 0; i < 13; i++) {
    const a = i * 2.4 + layer;
    const d = 1.2 + 6.2 * Math.sqrt((i + 0.5) / 13);
    cells.push({ at: v3(Math.cos(a) * d + r(), -5 + layer * 3.1 + (r() - 0.5) * 1.3, Math.sin(a) * d * 0.8 - 1), scale: 0.8 + r() * 0.45, kind: i % 3, turn: r() * 6.28 });
  }
  const meshes = [0, 1, 2].map((kind) => {
    const list = cells.filter((cell) => cell.kind === kind);
    const mesh = scatter(neuron(61 + kind), cellMaterial(shared, { color: "#ffffff", rim: 0.35, grain: 0.15, wet: 0.6 }), list.map((cell) => M.compose(cell.at, Q.setFromEuler(E.set((r() - 0.5) * 0.2, cell.turn, (r() - 0.5) * 0.2)), S.setScalar(cell.scale)).clone()), list.map(() => new THREE.Color("#6f78b8")));
    group.add(mesh);
    return { mesh, list };
  });
  const input = new THREE.Mesh(branch([v3(0.3, -14, 1.5), v3(0, -10, 1), v3(-0.3, -6, 0.6), v3(0, -2, 0.4)], 0.12, 0.05, 8, 40), cellMaterial(shared, { color: "#e9dcae", wet: 0.6 }));
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), cellMaterial(shared, { color: "#fff0a8", glow: 2.4, wet: 0 }));
  group.add(input, spark);
  const hero = new THREE.Vector3();
  const hot = new THREE.Color(3, 2.0, 0.7);
  return {
    group, hero,
    tags: [
      { at: v3(0, -1.6, 0.6), text: "視床からの線維（第4層へ）", from: 0.05, to: 0.4 },
      { at: cells[20].at, text: "錐体細胞", from: 0.35, to: 1 },
      { at: cells[33].at.clone().add(v3(0, 2.4, 0)), text: "樹状突起（信号を受け取る）", from: 0.5, to: 1 },
    ],
    update(f, time) {
      const up = step(0, 0.34, f);
      spark.position.set(Math.sin(up * 3) * 0.1, mix(-12, -1.8, up), mix(1.3, 0.4, up));
      spark.visible = f < 0.36;
      hero.copy(spark.position);
      for (const { mesh, list } of meshes) {
        list.forEach((cell, i) => {
          const d = cell.at.distanceTo(P.set(0, -1.8, 0.4));
          const age = (f - 0.32) * 17 - d * 0.95;
          const glow = age < 0 ? 0 : Math.exp(-age * 0.45) * (0.65 + 0.35 * Math.sin(time * 7 + i));
          mesh.setColorAt(i, C.set("#6f78b8").lerp(hot, Math.max(0, glow) * 0.55));
        });
        mesh.instanceColor!.needsUpdate = true;
      }
      if (f > 0.36) hero.set(0, mix(-1.8, 1.2, step(0.36, 0.9, f)), 0);
    },
    camera(f, time, at, to) {
      const a = 0.2 + f * 0.9 + Math.sin(time * 0.09) * 0.12;
      const d = mix(9, 13.5, step(0.3, 1, f));
      at.set(Math.sin(a) * d, mix(-4.5, 1.6, step(0, 0.7, f)), Math.cos(a) * d);
      to.set(0, mix(-3.4, 0.2, step(0.1, 0.8, f)), 0);
    },
  };
}

// ---------------------------------------------------------------- 筋紡錘

export function spindleStill(shared: Shared): Still {
  const group = new THREE.Group();
  const stretchy = new THREE.Group();
  group.add(stretchy);
  const r = random(8);
  const fiber = (x: number, z: number, radius: number) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 30, 26, 1), cellMaterial(shared, { color: r() > 0.5 ? "#b4493f" : "#a5403a", stripes: 2.6, grain: 0.2, grainScale: 2 }));
    mesh.position.set(x, 0, z);
    stretchy.add(mesh);
  };
  for (const [x, z, k] of [[-4.2, -2.5, 1.5], [-5.2, 0.9, 1.3], [-1.6, -4.4, 1.6], [1.9, -4.5, 1.5], [4.6, -2.7, 1.5], [5.6, 0.7, 1.3], [-7.4, -2.2, 1.7], [7.8, -2.1, 1.7]]) fiber(x, z, k);
  const capsule = new THREE.Mesh(lathe([[0.35, -11], [0.8, -7], [1.9, -3], [2.3, 0], [1.9, 3], [0.8, 7], [0.35, 11]]), cellMaterial(shared, { color: "#d8c6a2", alpha: 0.1, rim: 0.5, side: THREE.DoubleSide }));
  capsule.renderOrder = 7;
  stretchy.add(capsule);
  const coils: THREE.Mesh[] = [];
  const centers = [[-0.75, 0.1], [0.05, -0.45], [0.8, 0.2]];
  centers.forEach(([x, z], i) => {
    const bag = i < 2;
    const body = new THREE.Mesh(lathe([[0.12, -12], [0.17, -6], [bag ? 0.46 : 0.28, 0], [0.17, 6], [0.12, 12]], 18), cellMaterial(shared, { color: "#d98676", stripes: 2.2, grain: 0.15 }));
    body.position.set(x, 0, z);
    // らせんに巻く Ia群線維
    const points: THREE.Vector3[] = [];
    for (let k = 0; k <= 150; k++) {
      const u = k / 150;
      const a = u * Math.PI * 2 * 7;
      const radius = (bag ? 0.5 : 0.34) + 0.03;
      points.push(v3(x + Math.cos(a) * radius, (u - 0.5) * 4.6, z + Math.sin(a) * radius));
    }
    const coil = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 360, 0.085, 7), cellMaterial(shared, { color: "#f2d465", wet: 0.9 }));
    coils.push(coil);
    stretchy.add(body, coil);
  });
  const exit = new THREE.Mesh(branch([v3(0.8, 0.3, 0.55), v3(1.5, 0.7, 1.3), v3(2.9, 1.9, 2.2), v3(4.2, 4.4, 2.6), v3(5.2, 9, 2.4)], 0.16, 0.24, 10, 50), cellMaterial(shared, { color: "#f2d465", wet: 0.9 }));
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.34, 18, 12), cellMaterial(shared, { color: "#fff0a8", glow: 2.4, wet: 0 }));
  const way = new THREE.CatmullRomCurve3([v3(0.8, 0.3, 0.55), v3(1.5, 0.7, 1.3), v3(2.9, 1.9, 2.2), v3(4.2, 4.4, 2.6), v3(5.2, 9, 2.4)]);
  group.add(exit, spark);
  const hero = new THREE.Vector3();
  return {
    group, hero,
    tags: [
      { at: v3(-4.2, 2.4, -1), text: "ふつうの筋の線維（錘外筋線維）", from: 0, to: 0.45 },
      { at: v3(0, -1.9, 0.3), text: "錘内筋線維", from: 0.1, to: 0.6 },
      { at: v3(1.1, -0.9, 0.7), text: "らせんに巻いたIa群線維", from: 0.3, to: 0.9 },
      { at: v3(2.9, 1.9, 2.2), text: "Ia群線維（脊髄へ）", from: 0.7, to: 1 },
    ],
    update(f, time) {
      stretchy.scale.y = 1 + 0.16 * step(0.08, 0.34, f) - 0.05 * step(0.8, 1, f);
      const glow = step(0.28, 0.42, f) * (0.75 + 0.25 * Math.sin(time * 11));
      for (const coil of coils) (coil.material as THREE.ShaderMaterial).uniforms.uGlow.value = glow * 1.5;
      spark.visible = f > 0.55;
      way.getPointAt(step(0.55, 1, f), spark.position);
      hero.copy(f > 0.55 ? spark.position : P.set(0, 0, 0.5));
    },
    camera(f, time, at, to) {
      const a = -0.25 + f * 0.55 + Math.sin(time * 0.1) * 0.1;
      const d = mix(13, 7.6, step(0.05, 0.4, f)) + step(0.7, 1, f) * 2;
      at.set(Math.sin(a) * d, 1.2, Math.cos(a) * d);
      to.set(step(0.65, 1, f) * 1.8, step(0.65, 1, f) * 1.8, 0);
    },
  };
}

// ---------------------------------------------------------------- 絨毛

export function villiStill(shared: Shared): Still {
  const group = new THREE.Group();
  const r = random(41);
  const H = 4.6;
  const places: THREE.Matrix4[] = [];
  for (let x = -9; x <= 9; x++) for (let z = -17; z <= 5; z++) {
    const px = x * 1.75 + (z % 2 ? 0.87 : 0) + (r() - 0.5) * 0.4;
    const pz = z * 1.5 + (r() - 0.5) * 0.4;
    // カメラの通り道は空けておく
    if (Math.abs(px) < 1.25 && pz > -19) continue;
    places.push(M.compose(P.set(px, -H, pz), Q.setFromEuler(E.set((r() - 0.5) * 0.25, r() * 6.28, (r() - 0.5) * 0.25)), S.set(0.92 + r() * 0.2, 0.82 + r() * 0.36, 0.92 + r() * 0.2)).clone());
  }
  const skin = lathe([[0.92, 0], [0.78, 0.6], [0.68, 1.8], [0.64, 3.2], [0.56, 4.1], [0.36, 4.55], [0.0005, 4.7]], 22);
  const outer = scatter(skin, cellMaterial(shared, { color: "#f0a08c", alpha: 0.42, rim: 0.5, grain: 0.3, grainScale: 11, wet: 1.2 }), places);
  outer.renderOrder = 6;
  const net: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * 6.28;
    net.push(branch([v3(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42), v3(Math.cos(a + 0.5) * 0.44, 1.6, Math.sin(a + 0.5) * 0.44), v3(Math.cos(a + 0.2) * 0.4, 3, Math.sin(a + 0.2) * 0.4), v3(Math.cos(a) * 0.2, 4.2, Math.sin(a) * 0.2)], 0.065, 0.05, 6, 12));
  }
  for (const y of [1, 2.1, 3.1]) net.push(new THREE.TorusGeometry(0.42, 0.045, 6, 20).rotateX(Math.PI / 2).translate(0, y, 0));
  const vessels = scatter(merged(net), cellMaterial(shared, { color: "#c8262c", glow: 0.25, wet: 0.5 }), places);
  const lacteal = scatter(new THREE.CapsuleGeometry(0.13, 3.3, 5, 10).translate(0, 1.95, 0), cellMaterial(shared, { color: "#f0dc78", glow: 0.35 }), places);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2).translate(0, -H, 0), cellMaterial(shared, { color: "#b9574c", grain: 0.4, grainScale: 2.5 }));
  group.add(vessels, lacteal, outer, floor);
  // 栄養の粒: ブドウ糖・アミノ酸（黄）は毛細血管へ、脂肪（白）はリンパ管へ
  const near = places.filter((m) => Math.abs(P.setFromMatrixPosition(m).x) < 4.5);
  const N = 110;
  const kinds = [{ color: "#ffcf45", deep: 0.42 }, { color: "#f6f2e0", deep: 0.1 }].map((kind) => {
    const mesh = scatter(new THREE.SphereGeometry(1, 10, 8), cellMaterial(shared, { color: kind.color, glow: 0.9, wet: 0.6 }), Array.from({ length: N }, () => ZERO));
    group.add(mesh);
    return { ...kind, mesh, seeds: Array.from({ length: N }, () => [r(), r(), r(), Math.floor(r() * near.length)]) };
  });
  const hero = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  return {
    group, hero,
    tags: [
      { at: v3(2.1, -1.2, -5), text: "絨毛（高さ 約1 mm）", from: 0.02, to: 0.55 },
      { at: v3(-2.0, -1.5, -8), text: "中の毛細血管（糖・アミノ酸）", from: 0.25, to: 0.8 },
      { at: v3(2.1, -2.0, -11), text: "中心乳糜管（脂肪）", from: 0.45, to: 1 },
    ],
    update(f, time) {
      hero.set(0, -1.1 + Math.sin(time * 0.8) * 0.12, mix(3, -12, f));
      for (const { mesh, seeds, deep } of kinds) {
        seeds.forEach(([a, b, c, which], i) => {
          const u = (time * (0.1 + 0.07 * b) + a) % 1;
          to.setFromMatrixPosition(near[which]);
          const side = to.x > 0 ? -1 : 1;
          const y = -H + 1.4 + 2.6 * c;
          from.set((b - 0.5) * 1.6, y + 1.2, to.z + (a - 0.5) * 3);
          to.set(to.x + side * deep, y, to.z);
          P.lerpVectors(from, to, step(0, 0.75, u));
          if (u > 0.75) P.y -= (u - 0.75) * 9;
          mesh.setMatrixAt(i, M.compose(P, Q.identity(), S.setScalar(0.075 * Math.min(1, u * 8, (1 - u) * 6))));
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    camera(f, time, at, target) {
      at.set(Math.sin(time * 0.13) * 0.35, 0.9 - 0.9 * step(0, 0.35, f), mix(7.2, -7.5, f));
      target.set(Math.sin(time * 0.1) * 0.6, -1.7, mix(-1, -16, f));
    },
  };
}

// ---------------------------------------------------------------- 眼

export function eyeStill(shared: Shared, fromRight: boolean): Still {
  const group = new THREE.Group();
  const r = random(17);
  const R = 4;
  const side = fromRight ? 1 : -1;
  // 前から見た右眼: 画面の右が鼻の側
  const sclera = new THREE.Mesh(new THREE.SphereGeometry(R * 1.02, 48, 32, 0, Math.PI * 2, 0.62, Math.PI - 0.62).rotateX(Math.PI / 2), cellMaterial(shared, { color: "#efe9df", grain: 0.06, wet: 0.9 }));
  const retina = new THREE.Mesh(new THREE.SphereGeometry(R * 0.98, 64, 48, 0, Math.PI * 2, 0.95, Math.PI - 0.95).rotateX(Math.PI / 2), cellMaterial(shared, { color: "#d9683c", glow: 0.12, grain: 0.3, grainScale: 2.2, wet: 0.5, side: THREE.BackSide }));
  const cornea = new THREE.Mesh(new THREE.SphereGeometry(2.75, 40, 24, 0, Math.PI * 2, 0, 0.98).rotateX(Math.PI / 2).translate(0, 0, 1.95), cellMaterial(shared, { color: "#cfe9f6", alpha: 0.07, rim: 0.55, wet: 2.4 }));
  cornea.renderOrder = 9;
  // 虹彩: 放射状のすじ
  const iris = new THREE.RingGeometry(1, 2.28, 180, 12);
  const p = iris.attributes.position as THREE.BufferAttribute;
  const shades = new Float32Array(p.count * 3);
  const streak = Array.from({ length: 181 }, () => 0.6 + r() * 0.7);
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getY(i), p.getX(i));
    const d = Math.hypot(p.getX(i), p.getY(i));
    const k = streak[Math.round(((a + Math.PI) / (Math.PI * 2)) * 180)] * (d < 1.42 ? 1.25 : 0.95) * (d > 2.15 ? 0.45 : 1);
    shades.set([k, k, k], i * 3);
    p.setZ(i, 0.1 * Math.sin((d - 1) * 2.4) + 0.05 * (k - 0.9));
  }
  iris.setAttribute("color", new THREE.BufferAttribute(shades, 3));
  iris.computeVertexNormals();
  const irisMaterial = cellMaterial(shared, { color: "#7a4f2c", grain: 0.4, grainScale: 6, wet: 0.5, side: THREE.DoubleSide });
  irisMaterial.vertexColors = true;
  const irisMesh = new THREE.Mesh(iris, irisMaterial);
  irisMesh.position.z = 2.95;
  const lens = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), cellMaterial(shared, { color: "#dff0f4", alpha: 0.08, rim: 0.6, wet: 1.8 }));
  lens.scale.set(1.75, 1.75, 0.72);
  lens.position.z = 2.05;
  lens.renderOrder = 8;
  group.add(sclera, retina, cornea, irisMesh, lens);
  // 網膜の血管（視神経円板から広がる）・視神経円板・黄斑。外から見ると瞳孔の奥は黒いので、中へ入ってから見せる
  const fundus = new THREE.Group();
  group.add(fundus);
  const red = new THREE.Color("#d9683c");
  const onRetina = (x: number, y: number, lift = 0.05) => v3(x, y, -Math.sqrt(Math.max(0.01, (R * 0.98 - lift) ** 2 - x * x - y * y)));
  const disc = onRetina(1.25, 0.1);
  for (const [i, color] of ["#b3201f", "#6e1830"].entries()) {
    const parts: THREE.BufferGeometry[] = [];
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const grow = (x: number, y: number, dx: number, dy: number, size: number, depth: number) => {
        const pts = [onRetina(x, y)];
        for (let k = 0; k < 5; k++) {
          dx += (r() - 0.5) * 0.14 - (sx < 0 ? 0.0 : 0);
          dy += -sy * 0.055 + (r() - 0.5) * 0.12;
          x += dx * 0.42;
          y += dy * 0.42;
          if (Math.hypot(x, y) > 3.3) break;
          pts.push(onRetina(x, y));
          if (depth > 0 && k > 0 && k % 2 === 0) grow(x, y, dx * 0.6 + (r() - 0.5) * 0.9, dy * 0.6 + (r() - 0.5) * 0.9, size * 0.6, depth - 1);
        }
        if (pts.length > 2) parts.push(branch(pts, size, size * 0.5, 6, 16));
      };
      grow(1.25 + i * 0.08, 0.1 + i * 0.05, sx * (sx < 0 ? 0.55 : 0.5), sy * (1.0 - i * 0.12), i ? 0.06 : 0.045, 2);
    }
    fundus.add(new THREE.Mesh(merged(parts), cellMaterial(shared, { color, wet: 0.8 })));
  }
  const patch = (at: THREE.Vector3, size: number, color: string, glow = 0) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 24, 16), cellMaterial(shared, { color, glow }));
    mesh.position.copy(at);
    mesh.scale.set(1, 1, 0.12);
    mesh.lookAt(0, 0, 0);
    fundus.add(mesh);
  };
  patch(disc, 0.42, "#ffd9a0", 0.25);
  patch(onRetina(-0.35, 0), 0.3, "#8a2f1c");
  // 光の道
  const target = onRetina(2.3 * side, -0.5);
  const way = new THREE.CatmullRomCurve3([v3(-6.5 * side, 1.4, 17), v3(-1.5 * side, 0.34, 4.9), v3(-0.35 * side, 0.1, 3.0), v3(0, 0, 2.05), v3(0.9 * side, -0.2, -0.6), target], false, "catmullrom", 0.2);
  const ray = new THREE.Mesh(new THREE.TubeGeometry(way, 160, 0.028, 8), cellMaterial(shared, { color: "#fff3b0", glow: 1.6, alpha: 0.55, wet: 0, fogFree: true }));
  const photon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 12), cellMaterial(shared, { color: "#fffbe0", glow: 3, wet: 0, fogFree: true }));
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), cellMaterial(shared, { color: "#ffe98a", glow: 0.9, alpha: 0.12, rim: 0.3, wet: 0, fogFree: true }));
  halo.renderOrder = 10;
  group.add(ray, photon, halo);
  const hero = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  return {
    group, hero,
    tags: [
      { at: v3(1.5, 1.3, 4.1), text: "角膜", from: 0.02, to: 0.3 },
      { at: v3(-1.7, 0.9, 3.05), text: "虹彩", from: 0.1, to: 0.42 },
      { at: v3(0.75, -0.4, 2.6), text: "瞳孔（虹彩の穴）", from: 0.2, to: 0.44 },
      { at: v3(1.1, 0.5, 2.1), text: "水晶体", from: 0.4, to: 0.56 },
      { at: disc, text: "視神経円板", from: 0.84, to: 1 },
      { at: onRetina(-0.35, 0), text: "黄斑・中心窩", from: 0.84, to: 1 },
      { at: onRetina(-1.9, 1.9), text: "網膜の血管", from: 0.88, to: 1 },
    ],
    update(f, time) {
      way.getPointAt(f, hero);
      photon.position.copy(hero);
      halo.position.copy(hero);
      halo.scale.setScalar(1 + 0.2 * Math.sin(time * 8));
      ray.geometry.setDrawRange(0, Math.floor(160 * f) * 8 * 6);
      const seen = step(0.56, 0.8, f);
      fundus.visible = seen > 0.15;
      const { uColor, uGlow } = (retina.material as THREE.ShaderMaterial).uniforms;
      uColor.value.copy(red).multiplyScalar(0.03 + 0.97 * seen);
      uGlow.value = 0.12 * seen;
      // 光が当たると瞳孔がせばまる（縮瞳）
      const pupil = 1 - 0.24 * step(0.2, 0.4, f);
      irisMesh.scale.set(1, 1, 1);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const d = Math.hypot(x, y) || 1;
        const ring = Math.floor(i / 181) / 12;
        const want = mix(pupil, 2.28, ring);
        p.setX(i, (x / d) * want);
        p.setY(i, (y / d) * want);
      }
      p.needsUpdate = true;
    },
    camera(f, time, at, to) {
      const back = Math.max(0, f - 0.17);
      way.getPointAt(back, at);
      way.getTangentAt(back, tangent);
      const wide = f < 0.17 ? 1 : 0;
      at.addScaledVector(tangent, wide ? -(0.17 - f) * 22 : 0);
      const inside = step(0.34, 0.5, f);
      at.y += mix(0.7, 0.14, step(0.15, 0.36, f)) + step(0.6, 1, f) * 0.5;
      at.x += Math.sin(time * 0.2) * 0.1;
      way.getPointAt(Math.min(1, f + 0.16), to);
      to.lerp(P.set(0.3 * side, 0, -3.9), inside * 0.6);
    },
  };
}

// ---------------------------------------------------------------- 網膜の中

export function retinaStill(shared: Shared): Still {
  const group = new THREE.Group();
  const r = random(23);
  const rods: THREE.Matrix4[] = [];
  const cones: THREE.Matrix4[] = [];
  const conesAt: THREE.Vector3[] = [];
  for (let x = -13; x <= 13; x++) for (let z = -5; z <= 2; z++) {
    const px = x * 0.62 + (z % 2 ? 0.31 : 0);
    const pz = z * 0.66;
    const cone = (x + z * 2 + 40) % 5 === 0;
    const at = v3(px, -3.1 + (r() - 0.5) * 0.12, pz);
    if (cone) conesAt.push(at);
    (cone ? cones : rods).push(M.compose(at, Q.identity(), S.setScalar(1)).clone());
  }
  // 杆体: 細長い外節。錐体: とがった外節
  const rod = merged([new THREE.CapsuleGeometry(0.2, 1.7, 6, 14).translate(0, -1.0, 0), new THREE.CapsuleGeometry(0.13, 0.7, 5, 12).translate(0, 0.35, 0), new THREE.SphereGeometry(0.25, 14, 10).translate(0, 1.25, 0), new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6).translate(0, 1.9, 0)]);
  const cone = merged([new THREE.ConeGeometry(0.24, 1.25, 16).rotateX(Math.PI).translate(0, -0.72, 0), new THREE.CapsuleGeometry(0.25, 0.62, 6, 14).translate(0, 0.25, 0), new THREE.SphereGeometry(0.28, 14, 10).translate(0, 1.15, 0), new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6).translate(0, 1.85, 0)]);
  const rodMesh = scatter(rod, cellMaterial(shared, { color: "#9fb4d8", grain: 0.12, stripes: 0, wet: 0.7 }), rods);
  const tints = ["#e8695a", "#6fc46a", "#6a8cf0"];
  const coneMesh = scatter(cone, cellMaterial(shared, { color: "#ffffff", grain: 0.1, wet: 0.7 }), cones, cones.map((_, i) => new THREE.Color(tints[i % 3])));
  const pigment = new THREE.Mesh(new THREE.BoxGeometry(26, 0.9, 12).translate(0, -6.2, -1), cellMaterial(shared, { color: "#3a2418", grain: 0.7, grainScale: 2.4 }));
  group.add(rodMesh, coneMesh, pigment);
  const main = conesAt.reduce((best, at) => (Math.hypot(at.x, at.z - 1) < Math.hypot(best.x, best.z - 1) ? at : best));
  // 双極細胞と神経節細胞
  const bipolar = merged([new THREE.SphereGeometry(0.27, 14, 10), new THREE.CylinderGeometry(0.05, 0.05, 1.3, 6).translate(0, 0.85, 0), new THREE.CylinderGeometry(0.05, 0.05, 1.2, 6).translate(0, -0.8, 0), ...[0, 1, 2].map((i) => branch([v3(0, -1.3, 0), v3(Math.cos(i * 2.1) * 0.22, -1.5, Math.sin(i * 2.1) * 0.22), v3(Math.cos(i * 2.1) * 0.5, -1.62, Math.sin(i * 2.1) * 0.5)], 0.045, 0.03, 5, 5))]);
  const bipolars = Array.from({ length: 30 }, (_, i) => (i === 0 ? v3(main.x, 0.55, main.z) : v3(((i * 7) % 29) * 0.56 - 8, 0.4 + r() * 0.5, (i % 5) * 0.8 - 3)));
  const biMesh = scatter(bipolar, cellMaterial(shared, { color: "#ffffff", wet: 0.6 }), bipolars.map((at) => M.compose(at, Q.setFromEuler(E.set(0, r() * 6, 0)), S.setScalar(1)).clone()), bipolars.map(() => new THREE.Color("#b58fd8")));
  const ganglia = Array.from({ length: 8 }, (_, i) => (i === 0 ? v3(main.x + 0.2, 2.95, main.z) : v3(i * 2.1 - 8.4, 2.9 + r() * 0.3, -0.9 - (i % 3) * 0.9)));
  const star = merged([new THREE.SphereGeometry(0.45, 16, 12), ...Array.from({ length: 6 }, (_, i) => branch([v3(0, -0.2, 0), v3(Math.cos(i * 1.05) * 0.4, -0.55, Math.sin(i * 1.05) * 0.4), v3(Math.cos(i * 1.05) * 1.0, -0.8, Math.sin(i * 1.05) * 0.9)], 0.1, 0.035, 6, 6))]);
  const gangMesh = scatter(star, cellMaterial(shared, { color: "#ffffff", wet: 0.6 }), ganglia.map((at) => M.compose(at, Q.identity(), S.setScalar(1)).clone()), ganglia.map(() => new THREE.Color("#7fc4a8")));
  group.add(biMesh, gangMesh);
  for (const at of ganglia) group.add(new THREE.Mesh(branch([at.clone(), at.clone().add(v3(0.7, 0.62, 0)), at.clone().add(v3(4, 0.85, 0)), at.clone().add(v3(20, 0.9, 0))], 0.1, 0.085, 7, 40), cellMaterial(shared, { color: "#a8dcc6", wet: 0.6 })));
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 12), cellMaterial(shared, { color: "#fffbe0", glow: 3, wet: 0, fogFree: true }));
  const flash = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), cellMaterial(shared, { color: "#ffe98a", glow: 1, alpha: 0.14, rim: 0.4, wet: 0, fogFree: true }));
  flash.renderOrder = 9;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8).translate(0, 0.5, 0), cellMaterial(shared, { color: "#fff3b0", glow: 1.4, alpha: 0.35, wet: 0, fogFree: true }));
  group.add(light, flash, beam);
  const hero = new THREE.Vector3();
  const hot = new THREE.Color(2.8, 2.0, 0.7);
  const g = ganglia[0];
  return {
    group, hero,
    tags: [
      { at: v3(main.x, -3.9, main.z + 0.2), text: "錐体（色を見分ける）", from: 0.16, to: 0.62 },
      { at: v3(main.x - 2.1, -4.3, 1.2), text: "杆体（暗い所で働く）", from: 0.2, to: 0.62 },
      { at: bipolars[0], text: "双極細胞", from: 0.42, to: 0.86 },
      { at: g, text: "神経節細胞", from: 0.55, to: 1 },
      { at: g.clone().add(v3(4, 0.85, 0)), text: "軸索（視神経へ）", from: 0.74, to: 1 },
    ],
    update(f, time) {
      const down = step(0, 0.3, f);
      const up = step(0.44, 0.72, f);
      const along = step(0.72, 1, f);
      if (f < 0.44) hero.set(main.x, mix(8, main.y - 0.7, down), main.z);
      else if (f < 0.72) hero.set(mix(main.x, g.x, up), mix(main.y - 0.4, g.y, up), main.z);
      else hero.set(g.x + along * 13, g.y + 0.85 * step(0, 0.25, along), g.z);
      light.position.copy(hero);
      (light.material as THREE.ShaderMaterial).uniforms.uColor.value.set(f < 0.34 ? "#fffbe0" : "#ffd75a");
      beam.visible = f < 0.34;
      beam.position.copy(hero);
      beam.scale.y = 14;
      const pop = step(0.28, 0.34, f) * (1 - step(0.4, 0.5, f));
      flash.position.copy(hero);
      flash.scale.setScalar(0.45 + pop * 0.9 + 0.06 * Math.sin(time * 9));
      conesAt.forEach((at, i) => coneMesh.setColorAt(i, C.set(tints[i % 3]).lerp(hot, at === main ? step(0.28, 0.34, f) * (1 - step(0.55, 0.75, f)) * 0.8 : 0)));
      biMesh.setColorAt(0, C.set("#b58fd8").lerp(hot, step(0.5, 0.56, f) * (1 - step(0.7, 0.9, f)) * 0.8));
      gangMesh.setColorAt(0, C.set("#7fc4a8").lerp(hot, step(0.64, 0.7, f) * 0.75));
      coneMesh.instanceColor!.needsUpdate = biMesh.instanceColor!.needsUpdate = gangMesh.instanceColor!.needsUpdate = true;
    },
    camera(f, time, at, to) {
      const near = step(0.05, 0.3, f);
      const a = 0.14 + Math.sin(time * 0.12) * 0.12;
      const d = mix(13, 8.4, near) + step(0.5, 0.75, f) * 2.2;
      const y = mix(1.5, hero.y, 0.8);
      at.set(hero.x * 0.85 + Math.sin(a) * d, y + 1.3, Math.cos(a) * d);
      to.set(hero.x, y, 0);
    },
  };
}

export { disposeTree };
