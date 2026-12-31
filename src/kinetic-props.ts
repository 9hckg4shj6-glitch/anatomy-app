/**
 * 関節と筋の動き（src/ui/joint-motions.ts）の器具: ダンベル・バーベル・ケーブルやゴムバンド・足首のおもり・ベンチ・いす・台
 * （docs/動きの図鑑.md「器具と姿勢」）。何に逆らって働いているのかが3Dだけで分かるようにする。
 * 形はすべてここで作る（素材は使わない）。手や足に付くものは、viewer が渡すその骨の動き（place）に合わせて毎コマ置く
 */
import * as THREE from "three";
import type { Vec3 } from "./landmarks";

/** 器具の付く所: 右手・左手・右の手首・右のすね・右の足・骨盤・右の足の指・右の太ももの先・右手と右足の指（1＝母指）・あごの先・右の下の奥歯・右と左の眼・立った体の重心 */
export type PropSite = "hand" | "hand-l" | "wrist" | "shank" | "foot" | "hips" | "toes" | "thigh" | "chin" | "molar" | "eye" | "eye-l" | "mass" | `finger-${1 | 2 | 3 | 4 | 5}` | `toe-${1 | 2 | 3 | 4 | 5}`;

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
  /** 踏み台（初めの姿勢の右足の下。左足ものる広さ） */
  | { kind: "step" }
  /** 太ももの先にのせたおもり */
  | { kind: "weight" }
  /** 指にかけたゴムの輪（母指も入れるか）・指の間にはさんだスポンジ */
  | { kind: "loop"; thumb?: boolean }
  | { kind: "sponges" }
  /** 右足の指5本にかけて両端を from へ引くゴム。under は指の腹（下）にかける */
  | { kind: "toe-band"; from: Vec3; under: boolean }
  /** 外から押す力の矢印（to の向きへ、at を押す） */
  | { kind: "push"; at: "chin"; to: Vec3 }
  /** 奥歯ではさんだ物（左右） */
  | { kind: "morsel" }
  /** 眼の向き（左右の眼からの細い線） */
  | { kind: "gaze" }
  /** 両眼で見つめる物（左右の視線の交わる所。遠くを見ているときは決めた遠さで止める）と、そこまでの視線 */
  | { kind: "target" }
  /** 立った体の重心（骨盤の中）と、そこから床へ下ろした線・床の上の印 */
  | { kind: "plumb" }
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
  /** 初めの姿勢の右足の下の面（踏み台の上の面） */
  step: { y: number; z0: number; z1: number };
}

const UP = new THREE.Vector3(0, 1, 0);

export class KineticProps {
  readonly group = new THREE.Group();
  private readonly steel = new THREE.MeshStandardMaterial({ color: "#aab2bb", metalness: 0.75, roughness: 0.32 });
  private readonly iron = new THREE.MeshStandardMaterial({ color: "#59636e", metalness: 0.35, roughness: 0.55 });
  private readonly pad = new THREE.MeshStandardMaterial({ color: "#4c6373", metalness: 0, roughness: 0.8 });
  private readonly cord = new THREE.MeshStandardMaterial({ color: "#c9ced4", metalness: 0.3, roughness: 0.5 });
  private readonly rubber = new THREE.MeshStandardMaterial({ color: "#d98b3a", metalness: 0, roughness: 0.7 });
  private readonly sponge = new THREE.MeshStandardMaterial({ color: "#f0c95a", metalness: 0, roughness: 0.95 });
  private readonly beam = new THREE.MeshStandardMaterial({ color: "#58b7d8", emissive: "#58b7d8", emissiveIntensity: 0.5, transparent: true, opacity: 0.75, roughness: 1 });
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
    for (const m of [this.steel, this.iron, this.pad, this.cord, this.rubber, this.sponge, this.beam]) m.dispose();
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
      case "step": {
        const { y, z0, z1 } = this.body.step;
        const height = Math.max(0.02, y - this.body.floor);
        const top = new THREE.Mesh(roundedBox(0.52, height, z1 - z0 + 0.1, 0.012), this.pad);
        top.position.set(0, y - height / 2, (z0 + z1) / 2 + 0.045);
        top.receiveShadow = true;
        this.group.add(top);
        break;
      }
      case "weight": {
        const disc = this.disk(0.1, 0.045, this.iron);
        disc.rotation.x = Math.PI / 2;
        this.fix(disc, "thigh");
        break;
      }
      case "loop":
        this.loop(!!spec.thumb);
        break;
      case "sponges":
        for (const n of [2, 3, 4] as const) this.squeeze([`finger-${n}`, `finger-${n + 1}` as PropSite], 0.0055, new THREE.Vector3(1, 0.02, 0.014), this.sponge);
        break;
      case "toe-band": {
        const from = new THREE.Vector3(...spec.from);
        const y = spec.under ? -0.0115 : 0.0105;
        const at = (n: 1 | 2 | 3 | 4 | 5, x = 0, dy = y): [PropSite, THREE.Vector3] => [`toe-${n}`, this.body.sites[`toe-${n}`].clone().add(new THREE.Vector3(x, dy, 0))];
        const points = [at(1, 0.0155, 0), at(1, 0.007), at(2), at(3), at(4), at(5, -0.004), at(5, -0.0105, 0)];
        const sling = new THREE.Mesh(new THREE.BufferGeometry(), this.rubber);
        const ends = [0, 1].map(() => this.rod(0.0022, 1, this.rubber));
        this.group.add(sling, ...ends);
        this.updates.push((place) => {
          const line = points.map(([site, p]) => p.clone().applyMatrix4(place(site)));
          sling.geometry.dispose();
          sling.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line, false, "centripetal"), 60, 0.0022, 8);
          this.stretch(ends[0], from, line[0]);
          this.stretch(ends[1], from, line[line.length - 1]);
        });
        break;
      }
      case "push": {
        const arrow = new THREE.Group();
        const shaft = this.rod(0.0032, 0.03, this.rubber);
        shaft.position.y = -0.03;
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.0085, 0.017, 24), this.rubber);
        head.position.y = -0.0085;
        arrow.add(shaft, head);
        const to = new THREE.Vector3(...spec.to).normalize();
        arrow.quaternion.setFromUnitVectors(UP, to);
        this.group.add(arrow);
        const rest = this.body.sites[spec.at];
        this.updates.push((place) => arrow.position.copy(rest).applyMatrix4(place(spec.at)).addScaledVector(to, -0.012));
        break;
      }
      case "morsel":
        for (const side of [1, -1]) {
          const block = new THREE.Mesh(roundedBox(0.009, 0.01, 0.016, 0.003), this.rubber);
          this.group.add(block);
          const lower = this.body.sites.molar.clone();
          this.updates.push((place) => {
            const p = lower.clone().setX(lower.x * side).applyMatrix4(place("molar"));
            const top = lower.y + 0.0015;
            block.position.set(p.x, (p.y + top) / 2, p.z);
            block.scale.set(1, Math.max(0.15, (top - p.y) / 0.01), 1);
          });
        }
        break;
      case "gaze":
        for (const site of ["eye", "eye-l"] as const) {
          const line = this.rod(0.0011, 1, this.beam);
          this.group.add(line);
          const from = this.body.sites[site];
          this.updates.push((place) => {
            const m = place(site);
            this.stretch(line, from.clone().add(new THREE.Vector3(0, 0, 0.0155)).applyMatrix4(m), from.clone().add(new THREE.Vector3(0, 0, 0.075)).applyMatrix4(m));
          });
        }
        break;
      case "target": {
        const far = 0.24;
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.006, 32, 20), this.rubber);
        this.group.add(ball);
        const lines = (["eye", "eye-l"] as const).map((site) => ({ site, line: this.rod(0.0011, 1, this.beam) }));
        for (const { line } of lines) this.group.add(line);
        this.updates.push((place) => {
          const eyes = lines.map(({ site }) => {
            const m = place(site);
            const at = this.body.sites[site].clone().applyMatrix4(m);
            return { at, to: new THREE.Vector3(0, 0, 1).transformDirection(m) };
          });
          // 正面の物: 左右の眼の真ん中の前、視線の交わる遠さ
          const [a, b] = eyes;
          const half = Math.abs(a.at.x - b.at.x) / 2;
          const slope = Math.abs(a.to.x) / Math.max(1e-6, a.to.z);
          const depth = Math.min(far, half / Math.max(1e-6, slope));
          ball.position.set((a.at.x + b.at.x) / 2, a.at.y, a.at.z + depth);
          lines.forEach(({ line }, i) => {
            const { at, to } = eyes[i];
            const reach = depth / Math.max(0.2, to.z);
            this.stretch(line, at.clone().addScaledVector(to, 0.0155), at.clone().addScaledVector(to, reach));
          });
        });
        break;
      }
      case "plumb": {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.022, 32, 20), this.beam);
        const line = this.rod(0.004, 1, this.beam);
        const spot = this.disk(0.03, 0.004, this.beam);
        this.group.add(ball, line, spot);
        const rest = this.body.sites.mass;
        this.updates.push((place) => {
          ball.position.copy(rest).applyMatrix4(place("mass"));
          spot.position.set(ball.position.x, this.body.floor + 0.003, ball.position.z);
          this.stretch(line, ball.position, spot.position);
        });
        break;
      }
      case "block": {
        const [w, t, d] = spec.size;
        this.furniture(spec.at[0], spec.at[1], spec.at[2], w, d, t);
        break;
      }
    }
  }

  /** 骨と一緒に動く物（sites の所に置く） */
  private fix(node: THREE.Object3D, at: PropSite): void {
    const rest = new THREE.Matrix4().makeTranslation(this.body.sites[at]);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.add(node);
    this.group.add(holder);
    this.updates.push((place) => {
      holder.matrix.multiplyMatrices(place(at), rest);
      holder.matrixWorldNeedsUpdate = true;
    });
  }

  /** 2本の指の間にはさんだ物。指の開きに合わせて伸び縮みする（inset は指の太さの半分） */
  private squeeze([a, b]: [PropSite, PropSite], inset: number, size: THREE.Vector3, material: THREE.Material): void {
    const mesh = new THREE.Mesh(roundedBox(1, size.y, size.z, 0.004), material);
    this.group.add(mesh);
    this.updates.push((place) => {
      const [p, q] = [a, b].map((site) => this.body.sites[site].clone().applyMatrix4(place(site)));
      const gap = Math.max(0.002, p.distanceTo(q) - 2 * inset);
      const along = q.clone().sub(p).normalize();
      const down = new THREE.Vector3(0, 1, 0).applyMatrix4(new THREE.Matrix4().extractRotation(place(a)));
      down.addScaledVector(along, -down.dot(along)).normalize();
      mesh.position.copy(p).add(q).multiplyScalar(0.5);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, down, along.clone().cross(down)));
      mesh.scale.set(gap, 1, 1);
    });
  }

  /** 指にかけたゴムの輪。指の外側の点（右手。動かす前は手のひらが前＝+z、母指の側が -x）を通る閉じた曲線を毎コマ引き直す */
  private loop(thumb: boolean): void {
    const out = 0.0085;
    const at = (n: 1 | 2 | 3 | 4 | 5, x: number, z: number): [PropSite, THREE.Vector3] => [`finger-${n}`, this.body.sites[`finger-${n}`].clone().add(new THREE.Vector3(x, 0, z))];
    const points = thumb
      ? [at(1, -out, 0), at(1, -0.004, -out), at(2, -out, 0), at(2, 0, -out), at(3, 0, -out), at(4, 0, -out), at(5, 0, -out), at(5, out, 0), at(5, 0, out), at(1, 0, out)]
      : [at(2, -out, 0), at(2, 0, -out), at(3, 0, -out), at(4, 0, -out), at(5, 0, -out), at(5, out, 0), at(5, 0, out), at(4, 0, out), at(3, 0, out), at(2, 0, out)];
    const ring = new THREE.Mesh(new THREE.BufferGeometry(), this.rubber);
    this.group.add(ring);
    this.updates.push((place) => {
      const curve = new THREE.CatmullRomCurve3(points.map(([site, p]) => p.clone().applyMatrix4(place(site))), true, "centripetal");
      ring.geometry.dispose();
      ring.geometry = new THREE.TubeGeometry(curve, 72, 0.0017, 8, true);
    });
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
