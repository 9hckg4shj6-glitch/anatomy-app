import * as THREE from "three";
import type { RidePath, Span } from "./path";
import { cellMaterial, type Shared } from "./shaders";
import { disposeTree, lump, neuron, pointAt, random, scatter, sweep } from "./shapes";

/** 毛細血管のまわりの組織（肺胞・筋・ニューロン・絨毛の上皮・肝細胞・足細胞）。カメラと反対の側に置く */

/** カメラの居る角度（ラジアン）。組織はこの反対を中心に置く */
export const CAP_CAMERA = 0.5;
const AWAY = CAP_CAMERA + Math.PI;

type Place = { q: number; angle: number; rho: number; scale: [number, number, number]; twist?: number };

function matrices(path: RidePath, list: Place[]): THREE.Matrix4[] {
  const at = new THREE.Vector3();
  const frame = new THREE.Matrix4();
  const turn = new THREE.Matrix4();
  return list.map(({ q, angle, rho, scale, twist = 0 }) => {
    pointAt(path, q, angle, rho, at, frame);
    return frame.clone().multiply(turn.makeRotationX(twist)).scale(new THREE.Vector3(...scale)).setPosition(at);
  });
}

export class Surroundings {
  readonly group = new THREE.Group();

  constructor(private readonly shared: Shared) {}

  build(path: RidePath): void {
    this.clear();
    for (const span of path.spans) if (span.look.world === "tube" && span.look.tissue) this.add(path, span);
  }

  clear(): void {
    disposeTree(this.group);
    this.group.clear();
  }

  private add(path: RidePath, span: Span): void {
    const { shared } = this;
    const r = random(span.q0 + 3);
    const q0 = span.q0 + 2;
    const q1 = span.q1 + 3;
    const put = (geometry: THREE.BufferGeometry, material: THREE.Material, list: Place[], colors?: THREE.Color[]) => {
      const mesh = scatter(geometry, material, matrices(path, list), colors);
      if (material.transparent) mesh.renderOrder = 6;
      this.group.add(mesh);
      return mesh;
    };
    const tint = (base: string, spread = 0.14) => new THREE.Color(base).multiplyScalar(1 - spread / 2 + r() * spread);
    const spread = (step: number, each: (q: number, i: number) => Place): Place[] => {
      const out: Place[] = [];
      for (let q = q0, i = 0; q < q1; q += step, i++) out.push(each(q, i));
      return out;
    };
    switch (span.look.tissue) {
      case "alveoli": {
        // 大きな袋が並び、毛細血管はその壁をはう
        const bubbles = [
          ...spread(6.4, (q, i) => ({ q, angle: AWAY + (i % 2 ? 0.75 : -0.75), rho: 6.6, scale: [5.3, 5.3, 5.3] })),
          ...spread(7.5, (q, i) => ({ q: q + 2, angle: AWAY + (i % 2 ? -1.9 : 1.9), rho: 9.5, scale: [6, 6, 6] })),
          ...spread(8, (q, i) => ({ q: q + 1, angle: AWAY + (i % 3) * 0.5 - 0.5, rho: 16, scale: [6.5, 6.5, 6.5] })),
        ];
        put(lump(4, 0.035, 2.2, 3), cellMaterial(shared, { color: "#f0b9ae", alpha: 0.22, rim: 0.55, grain: 0.25, grainScale: 5, wet: 1.3 }), bubbles);
        break;
      }
      case "muscle": {
        for (let i = 0; i < 9; i++) {
          const outer = i >= 5;
          const angle = AWAY + (outer ? (i - 6.5) * 0.62 : (i - 2) * 0.78);
          const radius = outer ? 2.1 : 1.45;
          const geometry = sweep(path, q0 - 8, q1 + 12, () => radius, angle, outer ? 6.6 : 3.1, 0.14, 18, (q) => 0.72 + 0.28 * Math.sin(q * 15));
          const material = cellMaterial(shared, { color: i % 2 ? "#b4493f" : "#a8433c", grain: 0.25, grainScale: 2.5 });
          material.vertexColors = true;
          const mesh = new THREE.Mesh(geometry, material);
          mesh.frustumCulled = false;
          this.group.add(mesh);
        }
        // 筋の核（線維の縁に並ぶ）
        put(new THREE.SphereGeometry(1, 12, 8), cellMaterial(shared, { color: "#5d3b78" }), spread(3.1, (q, i) => ({ q, angle: AWAY + ((i % 5) - 2) * 0.78, rho: 1.72, scale: [0.12, 0.55, 0.22] })));
        break;
      }
      case "neuron": {
        for (let k = 0; k < 3; k++) {
          const places = spread(7.2, (q, i) => ({ q: q + k * 2.4, angle: AWAY + (r() - 0.5) * 2.6, rho: 4.4 + r() * 4 + (i % 2), scale: [1.25, 1.25, 1.25], twist: r() * 6.28 }));
          put(neuron(11 + k), cellMaterial(shared, { color: "#b9a5e0", rim: 0.5, grain: 0.2 }), places, places.map(() => tint("#b9a5e0", 0.3)));
        }
        // 星状膠細胞と、毛細血管をおおう足
        put(neuron(31, true), cellMaterial(shared, { color: "#7fc4a8", rim: 0.4 }), spread(8.5, (q) => ({ q: q + 3, angle: AWAY + (r() - 0.5) * 1.8, rho: 3.0, scale: [0.8, 0.8, 0.8], twist: r() * 6 })));
        put(lump(3, 0.1, 3, 8), cellMaterial(shared, { color: "#7fc4a8", grain: 0.2 }), spread(1.15, (q, i) => ({ q, angle: AWAY + (i % 2 ? 0.9 : -0.9) + (r() - 0.5) * 0.6, rho: 1.12, scale: [0.12, 0.62, 0.72] })));
        break;
      }
      case "villus": {
        // 吸収上皮細胞の並び（背の高い細胞。核は毛細血管の側）
        const cells: Place[] = [];
        for (let q = q0 - 4; q < q1 + 6; q += 0.86) for (let j = -4; j <= 4; j++) cells.push({ q: q + (j % 2 ? 0.43 : 0), angle: AWAY + j * 0.245, rho: 3.9, scale: [1.5, 0.46, 0.5] });
        put(lump(3, 0.04, 3, 5), cellMaterial(shared, { color: "#eaa695", grain: 0.15, wet: 0.8 }), cells, cells.map(() => tint("#ffffff", 0.16)));
        put(new THREE.SphereGeometry(1, 10, 8), cellMaterial(shared, { color: "#6a4a8c" }), cells.map((cell) => ({ ...cell, rho: 2.55, scale: [0.28, 0.2, 0.2] })));
        // 中心乳糜管（リンパ管）
        const lacteal = new THREE.Mesh(sweep(path, q0 - 8, q1 + 12, () => 0.9, AWAY + 1.75, 3.2, 0.4, 16), cellMaterial(shared, { color: "#e8dc8a", alpha: 0.5, rim: 0.5 }));
        lacteal.frustumCulled = false;
        this.group.add(lacteal);
        break;
      }
      case "liver": {
        const cells: Place[] = [];
        for (let q = q0 - 4; q < q1 + 6; q += 1.9) for (let j = -2; j <= 2; j++) cells.push({ q: q + (j % 2 ? 0.95 : 0), angle: AWAY + j * 0.66, rho: 2.95, scale: [1.05, 1.0, 1.0], twist: 0.3 * j });
        put(lump(3, 0.07, 2.6, 9), cellMaterial(shared, { color: "#b0603f", grain: 0.35, grainScale: 7 }), cells, cells.map(() => tint("#ffffff", 0.2)));
        put(new THREE.SphereGeometry(1, 12, 8), cellMaterial(shared, { color: "#5b3a80" }), cells.map((cell) => ({ ...cell, rho: 1.98, scale: [0.14, 0.34, 0.34] })));
        // クッパー細胞（壁の内側の、突起のある細胞）
        put(neuron(47, true), cellMaterial(shared, { color: "#8fa8d8" }), spread(9, (q) => ({ q: q + 5, angle: AWAY - 0.9, rho: 1.05, scale: [0.28, 0.28, 0.28], twist: r() * 6 })));
        break;
      }
      case "glomerulus": {
        // 足細胞の足突起: 左右から交互にかみ合う
        const arc = new THREE.TorusGeometry(1.14, 0.085, 7, 22, Math.PI * 0.94);
        arc.rotateX(Math.PI / 2);
        put(arc, cellMaterial(shared, { color: "#8fc0ae", grain: 0.15 }), spread(0.32, (q, i) => ({ q: q - 2, angle: AWAY + (i % 2 ? 0.55 : -0.55) - Math.PI * 0.03, rho: 0, scale: [1, 1, i % 2 ? 1 : -1] })));
        put(neuron(53, true), cellMaterial(shared, { color: "#8fc0ae", rim: 0.3 }), spread(6.5, (q, i) => ({ q: q + 2, angle: AWAY + (i % 2 ? 0.5 : -0.5), rho: 2.5, scale: [1.1, 1.1, 1.1], twist: r() * 6 })));
        break;
      }
    }
  }
}
