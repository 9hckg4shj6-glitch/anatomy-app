/**
 * 関節と筋の動き（src/ui/joint-motions.ts）の器具: ダンベル・バーベル・ケーブルやゴムバンド・足首のおもり・ベンチ・いす・台
 * （docs/動きの図鑑.md「器具と姿勢」）。何に逆らって働いているのかが3Dだけで分かるようにする。
 * 形はすべてここで作る（素材は使わない）。手や足に付くものは、viewer が渡すその骨の動き（place）に合わせて毎コマ置く
 */
import * as THREE from "three";
import type { Vec3 } from "./landmarks";

/** 器具の付く所: 右手・左手・右の手首・右のすね・右の足・骨盤 */
export type PropSite = "hand" | "hand-l" | "wrist" | "shank" | "foot" | "hips";

/** during は出しておく区分（無ければいつも。ゴムバンドを反対からかけ直す動き） */
export type KineticProp = { during?: string[] } & (
  /** ダンベル（握った手の中） */
  | { kind: "dumbbell"; at: "hand" | "hand-l"; size?: number }
  /** バーベル。at が hips なら骨盤の上にのせる。ほかは両手で握る */
  | { kind: "barbell"; at: "hands" | "hips"; plate?: number }
  /** 両手で握るまっすぐなバー（ラットプルダウン）と、上へ引くケーブル（from） */
  | { kind: "bar"; from: Vec3 }
  /** ケーブル・ゴムバンド: 決まった点 from から at まで。hold は握る短い棒 */
  | { kind: "cable" | "band"; at: PropSite | "hands"; from: Vec3; hold?: boolean }
  /** 足首・手首のおもり */
  | { kind: "cuff"; at: "shank" | "wrist" }
  /** 手の中のもの: 短い取っ手・やわらかいボール・押し返してくる板 */
  | { kind: "handle" | "ball" | "pad"; at: "hand" }
  /** ベンチ（寝た体の下）・いす（骨盤の下）・台（前腕などをのせる。at は上の面の中心、size は幅・厚み・奥行き m） */
  | { kind: "bench"; width?: number }
  | { kind: "stool"; width?: number }
  | { kind: "block"; at: Vec3; size: Vec3 }
);

/** 器具を置くのに要る体の点（動かす前の体の座標） */
export interface PropBody {
  /** 握った手の中心・握る棒の向き・開いた手のひらに当たるものの中心 */
  grips: Record<"hand" | "hand-l", { at: THREE.Vector3; axis: THREE.Vector3; palm: THREE.Vector3 }>;
  /** おもりを巻く所（すね・前腕）の骨の向き */
  shankAxis: THREE.Vector3;
  wristAxis: THREE.Vector3;
  sites: Record<PropSite, THREE.Vector3>;
  /** 床の高さ・座面の高さ・ベンチの面（頭から骨盤までの範囲。寝た姿勢の画面の座標） */
  floor: number;
  seat: { y: number; x: number; z: number };
  bench: { y: number; z0: number; z1: number; x: number };
}

const UP = new THREE.Vector3(0, 1, 0);

export class KineticProps {
  readonly group = new THREE.Group();
  private readonly steel = new THREE.MeshStandardMaterial({ color: "#aab2bb", metalness: 0.75, roughness: 0.32 });
  private readonly iron = new THREE.MeshStandardMaterial({ color: "#59636e", metalness: 0.35, roughness: 0.55 });
  private readonly pad = new THREE.MeshStandardMaterial({ color: "#4c6373", metalness: 0, roughness: 0.8 });
  private readonly cord = new THREE.MeshStandardMaterial({ color: "#c9ced4", metalness: 0.3, roughness: 0.5 });
  private readonly rubber = new THREE.MeshStandardMaterial({ color: "#d98b3a", metalness: 0, roughness: 0.7 });
  private readonly staged: { parts: THREE.Object3D[]; during: string[] }[] = [];
  private readonly updates: ((place: (site: PropSite) => THREE.Matrix4) => void)[] = [];

  constructor(specs: KineticProp[], private readonly body: PropBody) {
    this.group.name = "kinetic-props";
    for (const spec of specs) {
      const before = new Set(this.group.children);
      this.add(spec);
      if (spec.during) this.staged.push({ parts: this.group.children.filter((child) => !before.has(child)), during: spec.during });
    }
    this.group.traverse((node) => {
      node.userData.pick = false;
    });
  }

  /** 毎コマ: 手足に付く器具を、その骨の今の行列に合わせて置く */
  update(place: (site: PropSite) => THREE.Matrix4): void {
    for (const step of this.updates) step(place);
  }

  /** 今の区分で出しておく器具だけを見せる */
  stage(key: string): boolean {
    let changed = false;
    for (const { parts, during } of this.staged) {
      const on = during.includes(key);
      for (const part of parts) {
        if (part.visible !== on) changed = true;
        part.visible = on;
      }
    }
    return changed;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((node) => (node as THREE.Mesh).geometry?.dispose());
    for (const m of [this.steel, this.iron, this.pad, this.cord, this.rubber]) m.dispose();
  }

  private add(spec: KineticProp): void {
    switch (spec.kind) {
      case "dumbbell": {
        const size = spec.size ?? 0.034;
        const bell = this.rod(0.0125, 0.17, this.steel);
        for (const side of [-1, 1]) {
          const plate = this.disk(size, 0.036, this.iron);
          plate.position.y = side * 0.074;
          bell.add(plate);
        }
        this.hold(bell, spec.at);
        break;
      }
      case "barbell": {
        const plate = spec.plate ?? 0.09;
        const bar = this.rod(0.0125, 1.15, this.steel);
        for (const side of [-1, 1]) {
          for (const [at, r] of [[0.49, plate], [0.525, plate * 0.8]]) {
            const disk = this.disk(r, 0.028, this.iron);
            disk.position.y = side * at;
            bar.add(disk);
          }
        }
        this.group.add(bar);
        if (spec.at === "hands") this.between(bar);
        else {
          const at = this.body.sites.hips.clone();
          this.updates.push((place) => {
            bar.position.copy(at).applyMatrix4(place("hips"));
            bar.quaternion.setFromUnitVectors(UP, new THREE.Vector3(1, 0, 0));
          });
        }
        break;
      }
      case "bar": {
        const bar = this.rod(0.0125, 0.62, this.steel);
        this.group.add(bar);
        this.between(bar);
        const line = this.rod(0.003, 1, this.cord);
        this.group.add(line);
        const from = new THREE.Vector3(...spec.from);
        this.updates.push(() => this.stretch(line, from, bar.position));
        break;
      }
      case "cable":
      case "band": {
        const line = this.rod(spec.kind === "band" ? 0.0045 : 0.003, 1, spec.kind === "band" ? this.rubber : this.cord);
        this.group.add(line);
        if (spec.hold && (spec.at === "hand" || spec.at === "hand-l")) this.hold(this.rod(0.0125, 0.12, this.iron), spec.at);
        if (spec.at === "shank") this.cuff("shank", this.rubber, 0.006);
        const from = new THREE.Vector3(...spec.from);
        if (spec.at === "hands") {
          const handle = this.rod(0.0125, 0.26, this.iron);
          this.group.add(handle);
          this.between(handle);
          this.updates.push(() => this.stretch(line, from, handle.position));
          break;
        }
        const at = spec.at;
        const rest = this.body.sites[at];
        this.updates.push((place) => this.stretch(line, from, rest.clone().applyMatrix4(place(at))));
        break;
      }
      case "cuff":
        this.cuff(spec.at, this.iron, spec.at === "wrist" ? 0.01 : 0.014);
        break;
      case "handle":
        this.hold(this.rod(0.0125, 0.15, this.iron), spec.at);
        break;
      case "ball":
        this.hold(new THREE.Mesh(new THREE.SphereGeometry(0.03, 32, 20), this.rubber), spec.at, true);
        break;
      case "pad": {
        // 手のひらの前の板（動かす前の手のひらは前を向く）
        const plate = this.disk(0.085, 0.022, this.pad);
        plate.rotation.x = Math.PI / 2;
        const holder = new THREE.Group();
        holder.matrixAutoUpdate = false;
        holder.add(plate);
        this.group.add(holder);
        const at = new THREE.Matrix4().makeTranslation(this.body.grips.hand.palm);
        this.updates.push((place) => {
          holder.matrix.multiplyMatrices(place("hand"), at);
          holder.matrixWorldNeedsUpdate = true;
        });
        break;
      }
      case "bench": {
        const { y, z0, z1, x } = this.body.bench;
        this.furniture(x, y, (z0 + z1) / 2, spec.width ?? 0.3, z1 - z0, 0.05);
        break;
      }
      case "stool": {
        const { x, y, z } = this.body.seat;
        this.furniture(x, y, z, spec.width ?? 0.4, 0.34, 0.045);
        break;
      }
      case "block": {
        const [w, t, d] = spec.size;
        this.furniture(spec.at[0], spec.at[1], spec.at[2], w, d, t);
        break;
      }
    }
  }

  /** 手の中の棒（握る向きに合わせて、手と一緒に動く） */
  private hold(node: THREE.Object3D, at: "hand" | "hand-l", open = false): void {
    const { at: center, axis, palm } = this.body.grips[at];
    const point = open ? palm : center;
    const rest = new THREE.Matrix4().compose(point, new THREE.Quaternion().setFromUnitVectors(UP, axis), new THREE.Vector3(1, 1, 1));
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.add(node);
    this.group.add(holder);
    this.updates.push((place) => {
      holder.matrix.multiplyMatrices(place(at), rest);
      holder.matrixWorldNeedsUpdate = true;
    });
  }

  /** 両手の間に渡す棒 */
  private between(bar: THREE.Object3D): void {
    const { hand, "hand-l": left } = this.body.grips;
    this.updates.push((place) => {
      const a = hand.at.clone().applyMatrix4(place("hand"));
      const b = left.at.clone().applyMatrix4(place("hand-l"));
      bar.position.copy(a).add(b).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(UP, b.sub(a).normalize());
    });
  }

  private cuff(site: "shank" | "wrist", material: THREE.Material, tube: number): void {
    const ring = new THREE.Mesh(new THREE.TorusGeometry((site === "wrist" ? 0.03 : 0.034) + tube, tube, 14, 40), material);
    ring.scale.z = tube > 0.01 ? 2.2 : 1.6;
    const rest = new THREE.Matrix4().compose(this.body.sites[site], new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), site === "wrist" ? this.body.wristAxis : this.body.shankAxis), ring.scale.clone());
    ring.matrixAutoUpdate = false;
    this.group.add(ring);
    this.updates.push((place) => {
      ring.matrix.multiplyMatrices(place(site), rest);
      ring.matrixWorldNeedsUpdate = true;
    });
  }

  /** 上の面が y の台（四隅の脚つき。床まで 6 cm より低ければ脚なし） */
  private furniture(x: number, y: number, z: number, width: number, depth: number, thick: number): void {
    const top = new THREE.Mesh(roundedBox(width, thick, depth, Math.min(thick / 2, 0.02)), this.pad);
    top.position.set(x, y - thick / 2, z);
    top.receiveShadow = true;
    this.group.add(top);
    const height = y - thick - this.body.floor;
    if (height < 0.06) return;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = this.rod(0.012, height, this.steel);
        leg.position.set(x + sx * (width / 2 - 0.035), this.body.floor + height / 2, z + sz * (depth / 2 - 0.05));
        this.group.add(leg);
      }
    }
  }

  private stretch(line: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
    const d = b.clone().sub(a);
    line.position.copy(a).add(b).multiplyScalar(0.5);
    line.scale.set(1, Math.max(1e-3, d.length()), 1);
    line.quaternion.setFromUnitVectors(UP, d.normalize());
  }

  /** y 軸に沿う棒 */
  private rod(radius: number, length: number, material: THREE.Material): THREE.Mesh {
    return new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 20), material);
  }

  /** 角を丸めたおもりの円板（y 軸のまわり） */
  private disk(radius: number, thick: number, material: THREE.Material): THREE.Mesh {
    const bevel = Math.min(0.006, thick / 4);
    const h = thick / 2;
    const profile = [[0, -h], [radius - bevel, -h], [radius, -h + bevel], [radius, h - bevel], [radius - bevel, h], [0, h]].map(([x, y]) => new THREE.Vector2(x, y));
    return new THREE.Mesh(new THREE.LatheGeometry(profile, 40), material);
  }
}

/** 縦の角を丸めた箱（上の面の広さ width × depth、厚み thick） */
function roundedBox(width: number, thick: number, depth: number, radius: number): THREE.BufferGeometry {
  const [w, d, r] = [width / 2 - radius, depth / 2 - radius, Math.max(radius, 0.004)];
  const shape = new THREE.Shape();
  shape.moveTo(-w, -d);
  shape.lineTo(w, -d);
  shape.lineTo(w, d);
  shape.lineTo(-w, d);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(1e-3, thick - 2 * Math.min(r, thick / 2 - 0.0005)), bevelEnabled: true, bevelThickness: Math.min(r, thick / 2 - 0.0005), bevelSize: r, bevelSegments: 5 });
  geometry.center();
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}
