import * as THREE from "three";
import { LEAD, type RidePath, type Span } from "./path";
import { cellMaterial, type Shared } from "./shaders";
import { disposeTree, pointAt, random, scatter, sweep } from "./shapes";

/** 神経の線維の束（跳躍伝導）。髄鞘の切れ目（ランヴィエの絞輪）から次の切れ目へ、信号がとぶ */

/** 絞輪の間（本物は太さの約100倍。ここでは見やすいように縮めてある） */
export const PITCH = 5.4;
const RADIUS = 0.62;
const M = new THREE.Matrix4();
const F = new THREE.Matrix4();
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const Q = new THREE.Quaternion();
const C = new THREE.Color();
const IONS = 80;

/** 絞輪 j の位置 */
const nodeQ = (j: number) => LEAD + 2 + j * PITCH;

/** 信号の見える位置: 絞輪でいったん強く光り、次の絞輪へとぶ */
export function leap(q: number): { q: number; node: number; f: number } {
  const x = (q - nodeQ(0)) / PITCH;
  const node = Math.floor(x);
  const f = x - node;
  const k = Math.min(1, Math.max(0, (f - 0.5) / 0.42));
  return { q: nodeQ(node) + PITCH * k * k * (3 - 2 * k), node, f };
}

export class Axons {
  readonly group = new THREE.Group();
  readonly heroAt = new THREE.Vector3();
  private nodes: THREE.InstancedMesh | null = null;
  private others: { mesh: THREE.InstancedMesh; offset: number; speed: number; angle: number; rho: number }[] = [];
  private ions: { mesh: THREE.InstancedMesh; seeds: [number, number, number][]; inward: boolean } [] = [];
  private spark: THREE.Mesh | null = null;
  private halo: THREE.Mesh | null = null;
  private span: Span | null = null;

  constructor(private readonly shared: Shared) {}

  build(path: RidePath): void {
    disposeTree(this.group);
    this.group.clear();
    this.others = [];
    this.ions = [];
    this.span = null;
    const spans = path.spans.filter((span) => span.look.world === "nerve");
    if (!spans.length) return;
    this.span = spans[0];
    const q0 = Math.max(1, spans[0].q0 - LEAD + 1);
    const q1 = Math.min(path.length - 1, spans[spans.length - 1].q1 + 30);
    const r = random(Math.round(q1 * 7));
    const add = (mesh: THREE.Mesh, order = 0) => {
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
      return mesh;
    };
    const sheath = (radius: number, shift: number) => (q: number) => {
      const x = (((q - nodeQ(0) - shift) / PITCH) % 1 + 1) % 1;
      const d = Math.min(x, 1 - x) * PITCH;
      // 絞輪のそばで、髄鞘の端が丸く終わる
      return radius * (d < 0.13 ? 0.52 : 0.52 + 0.48 * Math.sqrt(Math.min(1, (d - 0.13) / 0.5)));
    };
    const strand = (radius: number, shift: number, angle: number, rho: number, color: string, fine: boolean) => {
      add(new THREE.Mesh(sweep(path, q0, q1, sheath(radius, shift), angle, rho, fine ? 0.1 : 0.22, fine ? 22 : 11), cellMaterial(this.shared, { color, grain: 0.16, grainScale: 3.2, wet: 0.75 })));
      add(new THREE.Mesh(sweep(path, q0, q1, () => radius * 0.56, angle, rho, 0.5, fine ? 14 : 8), cellMaterial(this.shared, { color: "#c98a6a", wet: 0.6 })));
    };
    strand(RADIUS, 0, 0, 0, this.span.look.color, true);
    const count = Math.ceil((q1 - nodeQ(0)) / PITCH) + 4;
    const rings = (radius: number, shift: number, angle: number, rho: number) => {
      const mesh = scatter(new THREE.SphereGeometry(1, 14, 10), cellMaterial(this.shared, { color: "#ffffff", glow: 1, wet: 0 }), Array.from({ length: count }, (_, j) => {
        pointAt(path, Math.min(path.length - 1, Math.max(0, nodeQ(j - 3) + shift)), angle, rho, P, F);
        return M.copy(F).scale(S.set(radius * 0.62, 0.17, radius * 0.62)).setPosition(P).clone();
      }), Array.from({ length: count }, () => new THREE.Color("#7c3f34")));
      this.group.add(mesh);
      return mesh;
    };
    this.nodes = rings(RADIUS, 0, 0, 0);
    // まわりの線維（太さも、信号の時期もばらばら）
    for (let i = 0; i < 11; i++) {
      const angle = Math.PI + (i < 5 ? (i - 2) * 0.72 : (i - 7.5) * 0.62);
      const rho = i < 5 ? 1.75 : 3.3;
      const radius = 0.4 + r() * 0.42;
      const offset = r() * PITCH;
      strand(radius, offset, angle, rho, i % 3 ? "#d8cba0" : "#c9bd98", false);
      this.others.push({ mesh: rings(radius, offset, angle, rho), offset: r() * 60, speed: 9 + r() * 9, angle, rho });
    }
    // 髄鞘の無い細い線維の束（C線維）
    for (let i = 0; i < 7; i++) add(new THREE.Mesh(sweep(path, q0, q1, () => 0.13, Math.PI - 0.35 + i * 0.13, 2.55 + (i % 3) * 0.22, 0.6, 7), cellMaterial(this.shared, { color: "#9fb0c8", wet: 0.5 })));
    // 神経を包む膜（奥の壁）
    add(new THREE.Mesh(sweep(path, q0, q1, () => 7.2, 0, 0, 0.8, 28), cellMaterial(this.shared, { color: "#4d4a58", grain: 0.5, grainScale: 1.3, wet: 0.2, side: THREE.BackSide })));
    // 信号の光と、絞輪から出入りするイオン
    this.spark = add(new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), cellMaterial(this.shared, { color: "#fff0a8", glow: 2.2, wet: 0, fogFree: true })));
    this.halo = add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), cellMaterial(this.shared, { color: "#ffe27a", alpha: 0.05, rim: 0.4, glow: 0.8, wet: 0, fogFree: true })), 9);
    for (const inward of [true, false]) {
      const mesh = scatter(new THREE.SphereGeometry(1, 10, 8), cellMaterial(this.shared, { color: inward ? "#ffd84a" : "#b58cff", glow: 1.1, wet: 0.4 }), Array.from({ length: IONS }, () => new THREE.Matrix4().makeScale(0, 0, 0)));
      this.group.add(mesh);
      this.ions.push({ mesh, seeds: Array.from({ length: IONS }, () => [r(), r(), r()]), inward });
    }
  }

  update(path: RidePath, q: number, time: number): void {
    if (!this.nodes || !this.span) return;
    const signal = leap(q);
    pointAt(path, signal.q, 0, 0, this.heroAt, F);
    const jump = signal.q > nodeQ(signal.node) + 0.05 && signal.q < nodeQ(signal.node + 1) - 0.05;
    // とんでいる間は、髄鞘の中を細長く走る光
    this.spark!.matrixAutoUpdate = this.halo!.matrixAutoUpdate = false;
    this.spark!.matrix.copy(F).scale(S.set(0.4, jump ? 0.75 : 0.22, 0.4)).setPosition(this.heroAt);
    const beat = 1 + 0.12 * Math.sin(time * 9);
    this.halo!.matrix.copy(F).scale(S.set(0.84 * beat, jump ? 1.5 : 0.7 * beat, 0.84 * beat)).setPosition(this.heroAt);
    for (let j = 0; j < this.nodes.count; j++) {
      const age = (q - nodeQ(j - 3)) / PITCH;
      // 前の絞輪ほど、冷めて元の色に戻る
      const glow = age < -0.06 ? 0 : age < 0.05 ? (age + 0.06) / 0.11 : Math.exp(-(age - 0.05) * 1.1);
      this.nodes.setColorAt(j, C.set("#7c3f34").lerp(new THREE.Color(3, 2.1, 0.6), glow));
    }
    this.nodes.instanceColor!.needsUpdate = true;
    for (const other of this.others) {
      const at = (time * other.speed + other.offset) % 90;
      for (let j = 0; j < other.mesh.count; j++) {
        const age = (at - j * PITCH) / PITCH;
        other.mesh.setColorAt(j, C.set("#6b3d36").lerp(new THREE.Color(0.9, 0.75, 0.45), age < 0 ? 0 : Math.exp(-age * 1.6)));
      }
      other.mesh.instanceColor!.needsUpdate = true;
    }
    // Na⁺ は絞輪から中へ、少し遅れて K⁺ が外へ
    for (const { mesh, seeds, inward } of this.ions) {
      seeds.forEach(([a, b, c], i) => {
        const back = i % 2;
        const node = signal.node - back + (inward ? 0 : 0);
        const age = signal.f + back - (inward ? 0 : 0.45) - c * 0.35;
        const u = age / 0.55;
        if (u < 0 || u > 1) {
          mesh.setMatrixAt(i, M.makeScale(0, 0, 0));
          return;
        }
        const k = inward ? 1 - u : u;
        pointAt(path, nodeQ(node) + (b - 0.5) * 0.55 * (0.4 + k), a * Math.PI * 2, 0.34 + k * k * 1.5, P);
        mesh.setMatrixAt(i, M.compose(P, Q.identity(), S.setScalar(0.06 * Math.min(1, u * 5, (1 - u) * 5))));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    disposeTree(this.group);
  }
}
