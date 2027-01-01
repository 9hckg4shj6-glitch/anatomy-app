import * as THREE from "three";
import { STEP, type RidePath } from "./path";
import { WALL } from "./looks";
import { tubeMaterial, type Shared } from "./shaders";

/** 輪の間隔・まわりの分け方。カメラの後ろ BEHIND から前 AHEAD までを描く */
const RING = 0.13;
const AROUND = 84;
const BEHIND = 7;
const AHEAD = 31;

/** 管の壁（docs/からだの旅.md「描き方」）。道が変わっても形は作り直さず、道の絵だけを入れかえる */
export class TubeWall {
  readonly group = new THREE.Group();
  private readonly path = { uPath: { value: null as THREE.Texture | null }, uCount: { value: 2 }, uHoles: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) } };
  private readonly start = { value: 0 };
  private readonly solid: THREE.Mesh;
  private readonly glass: THREE.Mesh;

  constructor(shared: Shared) {
    const rings = Math.ceil((BEHIND + AHEAD) / RING);
    const position = new Float32Array((rings + 1) * (AROUND + 1) * 3);
    for (let i = 0, k = 0; i <= rings; i++) for (let j = 0; j <= AROUND; j++, k += 3) {
      position[k] = i * RING;
      position[k + 1] = (j / AROUND) * Math.PI * 2;
    }
    const index = new Uint32Array(rings * AROUND * 6);
    for (let i = 0, k = 0; i < rings; i++) for (let j = 0; j < AROUND; j++) {
      const a = i * (AROUND + 1) + j;
      const b = a + AROUND + 1;
      for (const v of [a, b, a + 1, a + 1, b, b + 1]) index[k++] = v;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.solid = new THREE.Mesh(geometry, tubeMaterial(shared, this.path, this.start, false));
    this.glass = new THREE.Mesh(geometry, tubeMaterial(shared, this.path, this.start, true));
    this.glass.renderOrder = 4;
    for (const mesh of [this.solid, this.glass]) {
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
  }

  /** 道を入れかえる。holes は枝の口・乳頭 */
  setPath(path: RidePath, holes: { q: number; angle: number; size: number; sign: 1 | -1 }[]): void {
    const n = path.count;
    const data = new Float32Array(n * 4 * 4);
    const color = new THREE.Color();
    const rgb = new Float32Array(n * 3);
    const alpha = new Float32Array(n);
    const fade = new Float32Array(n).fill(1);
    const kind = new Float32Array(n);
    path.spans.forEach((span, s) => {
      const from = s === 0 ? 0 : Math.round(span.q0 / STEP);
      const to = s === path.spans.length - 1 ? n : Math.round(span.q1 / STEP);
      color.set(span.look.color);
      for (let i = from; i < to; i++) {
        kind[i] = WALL[span.look.wall];
        rgb.set([color.r, color.g, color.b], i * 3);
        alpha[i] = span.look.alpha;
        // 壁の種類が変わる境目では、ひだを消してつなぐ
        const other = (k: number) => path.spans[k] && path.spans[k].look.wall !== span.look.wall;
        if (other(s - 1)) fade[i] = Math.min(fade[i], (i - from) / 8);
        if (other(s + 1)) fade[i] = Math.min(fade[i], (to - i) / 8);
      }
    });
    // 色と透けは境目でなめらかに
    for (let pass = 0; pass < 24; pass++) for (let i = 1; i < n - 1; i++) {
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = (rgb[i * 3 - 3 + c] + rgb[i * 3 + c] * 2 + rgb[i * 3 + 3 + c]) / 4;
      alpha[i] = (alpha[i - 1] + alpha[i] * 2 + alpha[i + 1]) / 4;
    }
    for (let i = 0; i < n; i++) {
      data.set([path.c[i * 3], path.c[i * 3 + 1], path.c[i * 3 + 2], path.base[i]], i * 4);
      data.set([path.n[i * 3], path.n[i * 3 + 1], path.n[i * 3 + 2], Math.min(1, Math.max(0, fade[i]))], (n + i) * 4);
      data.set([path.b[i * 3], path.b[i * 3 + 1], path.b[i * 3 + 2], kind[i]], (n * 2 + i) * 4);
      data.set([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], alpha[i]], (n * 3 + i) * 4);
    }
    this.path.uPath.value?.dispose();
    const texture = new THREE.DataTexture(data, n, 4, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    this.path.uPath.value = texture;
    this.path.uCount.value = n;
    this.path.uHoles.value.forEach((v, i) => {
      const hole = holes[i];
      if (hole) v.set(hole.q, hole.angle, hole.size, hole.sign);
      else v.set(0, 0, 1, 0);
    });
    this.glass.visible = path.spans.some((span) => span.look.alpha < 1);
  }

  /** カメラの位置 q のまわりの輪だけを描く（輪の位置は RING おきに固定し、ひだの形が揺れないように） */
  place(q: number): void {
    this.start.value = Math.floor((q - BEHIND) / RING) * RING;
  }

  dispose(): void {
    this.path.uPath.value?.dispose();
    this.solid.geometry.dispose();
    for (const mesh of [this.solid, this.glass]) (mesh.material as THREE.Material).dispose();
  }
}
