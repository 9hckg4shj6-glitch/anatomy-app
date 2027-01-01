import * as THREE from "three";
import { FACE_BIN, FACE_SKIN } from "./face-file";
import { normalFace, type EyeState, type FaceState } from "./face-exam";

/**
 * 診察する顔（神経を切るの頭の神経）。USC の ICT-FaceKit（MIT）の平均顔と左右別の表情の形を、scripts/nerve-face/build.py が1つのファイルにしたもの。
 * 特定の人の顔ではない。表情は CPU で形を足し合わせ、法線を計算し直す。眼は眼球を回し、虹彩と瞳孔は面の上に描く。舌はここで作る形。
 * 座標は cm（本人の右＝x が負、上＝y、前＝z）で、group を 0.01 倍して体の座標（m）にする
 */
interface Header {
  parts: { name: string; vertex: [number, number]; index: [number, number] }[];
  vertices: number;
  points: number;
  baseRange: number;
  deltaRange: number;
  base: [number, number];
  source: [number, number];
  uv: [number, number];
  index: [number, number];
  shapes: Record<string, { index: [number, number]; delta: [number, number] }>;
  eyes: Record<"L" | "R", [number, number, number]>;
  marks: Record<string, [number, number, number]>;
}
interface Data {
  header: Header;
  /** 元の点（cm）と、描く頂点 → 元の点 */
  base: Float32Array;
  source: Uint16Array;
  uv: Uint16Array;
  index: Uint16Array;
  shapes: Map<string, { index: Uint16Array; delta: Int16Array }>;
  skin: THREE.Texture;
}

let loading: Promise<Data> | null = null;
async function load(): Promise<Data> {
  const [buffer, skin] = await Promise.all([
    fetch(`${import.meta.env.BASE_URL}${FACE_BIN}`).then((response) => {
      if (!response.ok) throw new Error(`${FACE_BIN} を読めませんでした（${response.status}）`);
      return response.arrayBuffer();
    }),
    new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}${FACE_SKIN}`),
  ]);
  skin.colorSpace = THREE.SRGBColorSpace;
  skin.anisotropy = 4;
  const size = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))) as Header;
  const body = buffer.slice(4 + size);
  const raw = new Int16Array(body, header.base[0], header.base[1]);
  const base = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) base[i] = (raw[i] / 32767) * header.baseRange;
  return {
    header, base, skin,
    source: new Uint16Array(body, ...header.source),
    uv: new Uint16Array(body, ...header.uv),
    index: new Uint16Array(body, ...header.index),
    shapes: new Map(Object.entries(header.shapes).map(([name, { index, delta }]) => [name, { index: new Uint16Array(body, ...index), delta: new Int16Array(body, ...delta) }])),
  };
}
/** 顔のファイルを先に読んでおく（同じファイルは1度だけ） */
export function loadFace(): Promise<Data> {
  loading ??= load().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

const SKIN = "#dcb39b";
const NUMB = "#4f86d9";
/** 顔の置き場（体の座標。頭の高さ） */
const AT = new THREE.Vector3(0, 1.5, 0.02);
/** 眼球の半径（cm）と虹彩の半径 */
const IRIS = 0.6;

interface EyePart {
  range: [number, number];
  center: [number, number, number];
  attribute: THREE.BufferAttribute;
  material: THREE.MeshPhysicalMaterial;
  uniforms: { uPupil: { value: number }; uLight: { value: number } };
}

export class Face {
  readonly group = new THREE.Group();
  private readonly points: Float32Array;
  private readonly normals: Float32Array;
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly eyes: Record<"L" | "R", EyePart>;
  private readonly tongue: THREE.Mesh;
  private readonly head = new THREE.Group();
  private readonly numb = { value: 0 };
  private readonly brow = { value: new THREE.Vector2() };
  private readonly torch: THREE.Group;
  private shown = "";

  static async create(): Promise<Face> {
    return new Face(await loadFace());
  }

  private constructor(private readonly data: Data) {
    const { header } = data;
    this.points = data.base.slice();
    this.normals = new Float32Array(data.base.length);
    this.position = new THREE.BufferAttribute(new Float32Array(header.vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.normal = new THREE.BufferAttribute(new Float32Array(header.vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const rest = new Float32Array(header.vertices * 3);
    for (let i = 0; i < header.vertices; i++) for (let k = 0; k < 3; k++) rest[i * 3 + k] = data.base[data.source[i] * 3 + k];
    const restAttribute = new THREE.BufferAttribute(rest, 3);
    const uv = new THREE.BufferAttribute(data.uv, 2, true);
    const part = (names: string[], material: THREE.Material) => {
      const list = header.parts.filter(({ name }) => names.includes(name));
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", this.position);
      geometry.setAttribute("normal", this.normal);
      geometry.setAttribute("uv", uv);
      geometry.setAttribute("rest", restAttribute);
      const index = new Uint16Array(list.reduce((sum, { index: [, count] }) => sum + count, 0));
      let at = 0;
      for (const { index: [start, count] } of list) {
        index.set(data.index.subarray(start, start + count), at);
        at += count;
      }
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 3), 22);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = names[0];
      this.head.add(mesh);
      return mesh;
    };
    const flesh = (map: THREE.Texture | null) => {
      const material = new THREE.MeshPhysicalMaterial({ color: SKIN, map, roughness: 0.56, metalness: 0, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffb09c"), clearcoat: 0.06, clearcoatRoughness: 0.5 });
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uNumb = this.numb;
        shader.uniforms.uBrow = this.brow;
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
        // 下顎神経（三叉神経の第3枝）の受け持ち: 下唇・下顎と、耳の前からこめかみへ上がる帯（右だけ）。下顎角は大耳介神経（C2・C3）
        shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
          varying vec3 vRest; uniform float uNumb; uniform vec2 uBrow;
          // 額のしわ（前頭筋。眉を上げたときに、上げた側だけ。x は本人の右、y は左）
          float crease(vec3 p) {
            float side = mix(uBrow.x, uBrow.y, smoothstep(-0.7, 0.7, p.x));
            float area = smoothstep(6.9, 7.6, p.y) * smoothstep(11.6, 10.4, p.y) * smoothstep(5.6, 3.4, abs(p.x));
            float wave = p.y + 0.16 * cos(p.x * 0.9) + 0.05 * sin(p.x * 3.1 + p.y);
            float f = abs(fract(wave / 0.95) - 0.5);
            return side * area * exp(-pow(f / 0.075, 2.0)) * (0.75 + 0.25 * sin(p.x * 1.7 + floor(wave / 0.95) * 2.4));
          }
          float numbArea(vec3 p) {
            float side = smoothstep(0.12, -0.12, p.x);
            float x = -p.x;
            float upper = -3.45 + 0.42 * max(0.0, x - 2.5) + 0.12 * max(0.0, x - 5.0) * max(0.0, x - 5.0);
            float jaw = smoothstep(upper + 0.12, upper - 0.12, p.y) * smoothstep(-8.9, -8.5, p.y) * smoothstep(3.6, 4.1, p.z);
            float strip = smoothstep(5.7, 6.0, x) * smoothstep(0.6, 0.9, p.z) * smoothstep(5.6, 5.1, p.z) * smoothstep(-3.0, -2.4, p.y) * smoothstep(9.2, 8.6, p.y);
            float angle = smoothstep(5.2, 5.8, x) * smoothstep(-2.6, -3.2, p.y);
            return side * max(jaw * (1.0 - angle), strip);
          }`)
          .replace("#include <map_fragment>", map ? `
          // 絵の赤み（口唇・頬）を控えめに
          vec3 painted = texture2D(map, vMapUv).rgb;
          float red = clamp((painted.r - painted.b) * 1.6, 0.0, 1.0);
          diffuseColor.rgb *= mix(painted, mix(painted, vec3(dot(painted, vec3(0.45, 0.35, 0.2)) * 1.08), 0.5), red);` : "")
          .replace("#include <color_fragment>", `#include <color_fragment>
          diffuseColor.rgb *= 1.0 - 0.4 * crease(vRest);
          float na = numbArea(vRest) * uNumb;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${new THREE.Color(NUMB).toArray().map((v) => v.toFixed(4)).join(",")}), na * 0.74);`);
      };
      return material;
    };
    part(["face"], flesh(data.skin));
    part(["head"], flesh(null));
    part(["mouth", "socketL", "socketR"], new THREE.MeshStandardMaterial({ color: "#7d3530", roughness: 0.45, side: THREE.DoubleSide }));
    part(["gums"], new THREE.MeshPhysicalMaterial({ color: "#c5696a", roughness: 0.35, clearcoat: 0.6 }));
    part(["teeth"], new THREE.MeshPhysicalMaterial({ color: "#f1ebdc", roughness: 0.28, clearcoat: 0.7 }));
    part(["lashL", "lashR"], lashes());
    const eye = (side: "L" | "R"): EyePart => {
      const uniforms = { uPupil: { value: 0.2 }, uLight: { value: 0 } };
      const material = new THREE.MeshPhysicalMaterial({ color: "#f4efe9", roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 });
      const center = header.eyes[side];
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, { uCenter: { value: new THREE.Vector3(...center) } });
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 rest;\nuniform vec3 uCenter;\nvarying vec3 vEye;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvEye = rest - uCenter;");
        shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vEye; uniform float uPupil; uniform float uLight;")
          .replace("#include <color_fragment>", `#include <color_fragment>
          if (vEye.z > 0.0) {
            float r = length(vEye.xy);
            float a = atan(vEye.y, vEye.x);
            float fibre = 0.5 + 0.28 * sin(a * 46.0 + 3.0 * sin(a * 7.0)) + 0.22 * sin(a * 91.0 + r * 18.0);
            vec3 iris = mix(vec3(0.115, 0.048, 0.02), vec3(0.36, 0.17, 0.07), fibre * smoothstep(${IRIS.toFixed(2)}, uPupil, r));
            iris *= 1.0 - 0.55 * smoothstep(${(IRIS - 0.12).toFixed(2)}, ${IRIS.toFixed(2)}, r);
            iris = mix(vec3(0.006), iris, smoothstep(uPupil - 0.012, uPupil + 0.012, r));
            diffuseColor.rgb = mix(iris, diffuseColor.rgb, smoothstep(${(IRIS - 0.02).toFixed(2)}, ${(IRIS + 0.03).toFixed(2)}, r));
            // 眼の回り（上の端）が分かる目印の細い血管
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.22, 0.18), 0.3 * smoothstep(0.03, 0.0, abs(vEye.x + 0.05 * sin(vEye.y * 9.0))) * smoothstep(0.66, 0.8, vEye.y));
          }`);
      };
      const mesh = part([`eye${side}`], material);
      const range = header.parts.find(({ name }) => name === `eye${side}`)!.vertex;
      return { range, center, attribute: mesh.geometry.getAttribute("position") as THREE.BufferAttribute, material, uniforms };
    };
    this.eyes = { L: eye("L"), R: eye("R") };
    this.tongue = new THREE.Mesh(tongueGeometry(), new THREE.MeshPhysicalMaterial({ color: "#cf6a6c", roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 }));
    this.tongue.visible = false;
    this.head.add(this.tongue);
    this.torch = torch();
    this.head.add(this.torch);
    this.group.add(this.head);
    this.group.scale.setScalar(0.01);
    this.group.position.copy(AT);
    this.set(normalFace("rest", 0));
  }

  /** 顔の目印の場所（体の座標 m。名札を置く） */
  mark(name: "browR" | "browL" | "mouthR" | "mouthL" | "chin" | "nose" | "eyeR" | "eyeL" | "tongue"): [number, number, number] {
    const p = name === "eyeR" || name === "eyeL" ? this.data.header.eyes[name === "eyeR" ? "R" : "L"] : name === "tongue" ? [0, -5, 14] : this.data.header.marks[name];
    return new THREE.Vector3(p[0], p[1], p[2]).multiplyScalar(0.01).add(AT).toArray();
  }

  /** 感覚が鈍くなる所を塗る（下顎神経。0〜1） */
  setNumb(level: number): void {
    this.numb.value = level;
  }

  /** 表情・眼・舌を合わせる。前と同じなら何もしない（変わったら true） */
  set(state: FaceState): boolean {
    const key = JSON.stringify(state, (_, v) => (typeof v === "number" ? Math.round(v * 500) / 500 : v));
    if (key === this.shown) return false;
    this.shown = key;
    const { header, base, source } = this.data;
    const weights = { ...state.shapes };
    // まぶたは眼の向きについて動く
    for (const side of ["L", "R"] as const) {
      const { yaw, pitch } = state.eyes[side];
      const out = side === "L" ? yaw : -yaw;
      const open = 1 - Math.min(1, weights[`eyeBlink_${side}`] ?? 0);
      weights[`eyeLookUp_${side}`] = (Math.max(0, pitch) / 30) * open;
      weights[`eyeLookDown_${side}`] = (Math.max(0, -pitch) / 30) * open;
      weights[`eyeLookOut_${side}`] = Math.max(0, out) / 40;
      weights[`eyeLookIn_${side}`] = Math.max(0, -out) / 40;
    }
    this.brow.value.set(weights.browOuterUp_R ?? 0, weights.browOuterUp_L ?? 0);
    this.points.set(base);
    const scale = header.deltaRange / 32767;
    for (const [id, weight] of Object.entries(weights)) {
      if (Math.abs(weight) < 1e-4) continue;
      const [name, half] = id.split(":");
      const shape = this.data.shapes.get(name);
      if (!shape) continue;
      const { index, delta } = shape;
      for (let i = 0; i < index.length; i++) {
        const p = index[i] * 3;
        let w = weight * scale;
        if (half) {
          // 左右に分かれていない形（口をすぼめる）は、正中でなめらかに分ける
          const t = Math.min(1, Math.max(0, (base[p] * (half === "L" ? 1 : -1) + 1.1) / 2.2));
          w *= t * t * (3 - 2 * t);
        }
        this.points[p] += delta[i * 3] * w;
        this.points[p + 1] += delta[i * 3 + 1] * w;
        this.points[p + 2] += delta[i * 3 + 2] * w;
      }
    }
    for (const side of ["L", "R"] as const) this.turnEye(side, state.eyes[side]);
    this.shade();
    const position = this.position.array as Float32Array;
    const normal = this.normal.array as Float32Array;
    for (let i = 0; i < source.length; i++) {
      const p = source[i] * 3;
      position[i * 3] = this.points[p]; position[i * 3 + 1] = this.points[p + 1]; position[i * 3 + 2] = this.points[p + 2];
      normal[i * 3] = this.normals[p]; normal[i * 3 + 1] = this.normals[p + 1]; normal[i * 3 + 2] = this.normals[p + 2];
    }
    this.position.needsUpdate = true;
    this.normal.needsUpdate = true;
    this.tongue.visible = state.tongue.out > 0.02;
    if (this.tongue.visible) poseTongue(this.tongue.geometry, state.tongue.out, state.tongue.side, weights.jawOpen ?? 0);
    this.torch.visible = !!state.light;
    if (state.light) {
      const [x, y] = header.eyes[state.light];
      this.torch.position.set(x * 1.25, y - 2.6, 17.5);
      this.torch.lookAt(new THREE.Vector3(...header.eyes[state.light]).multiplyScalar(0.01).add(AT));
    }
    // 両眼の間を中心に傾ける（眼に寄って映していても、眼が画面から外れない）
    this.head.rotation.z = THREE.MathUtils.degToRad(-state.tilt);
    const [, y] = header.eyes.R;
    this.head.position.set(y * Math.sin(this.head.rotation.z), y * (1 - Math.cos(this.head.rotation.z)), 0);
    return true;
  }

  private turnEye(side: "L" | "R", eye: EyeState): void {
    const part = this.eyes[side];
    part.uniforms.uPupil.value = eye.pupil;
    const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-eye.pitch), THREE.MathUtils.degToRad(eye.yaw), THREE.MathUtils.degToRad(eye.roll), "YXZ"));
    const [cx, cy, cz] = part.center;
    const v = new THREE.Vector3();
    const { base, source } = this.data;
    const seen = new Set<number>();
    for (let i = part.range[0]; i < part.range[0] + part.range[1]; i++) {
      const p = source[i];
      if (seen.has(p)) continue;
      seen.add(p);
      v.set(base[p * 3] - cx, base[p * 3 + 1] - cy, base[p * 3 + 2] - cz).applyMatrix4(turn);
      this.points.set([v.x + cx, v.y + cy, v.z + cz], p * 3);
    }
  }

  /** 点ごとの法線（面積の重みつき） */
  private shade(): void {
    const { index, source } = this.data;
    const p = this.points;
    const n = this.normals.fill(0);
    for (let i = 0; i < index.length; i += 3) {
      const a = source[index[i]] * 3, b = source[index[i + 1]] * 3, c = source[index[i + 2]] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      n[a] += x; n[a + 1] += y; n[a + 2] += z;
      n[b] += x; n[b + 1] += y; n[b + 2] += z;
      n[c] += x; n[c + 1] += y; n[c + 2] += z;
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
  }
}

/** まつげ: 帯の面を、根元が太く先が細い毛の形だけ残して切り抜く（帯は上下 3 枚ずつ。v の 1/6 ごとに、先 → 根元） */
function lashes(): THREE.Material {
  const material = new THREE.MeshBasicMaterial({ color: "#2b1d17", side: THREE.DoubleSide, transparent: true, depthWrite: false });
  material.defines = { USE_UV: "" };
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      float band = floor((vUv.y - 0.008) / 0.1685);
      float w = clamp((vUv.y - 0.0142 - band * 0.1685) / 0.1415, 0.0, 1.0);
      float cell = vUv.x * 120.0 + band * 0.37 + (1.0 - w) * 0.5;
      float r = fract(sin(floor(cell) * 12.9898 + band * 7.1) * 43758.5453);
      // 1本ずつが画面の点より細いときは、点々にならずにうすい影になる（太さを画面の点の幅でならす）
      float blur = clamp(fwidth(vUv.x) * 120.0, 0.001, 1.0);
      float hair = 1.0 - smoothstep(0.02 + 0.13 * w, 0.02 + 0.13 * w + blur, abs(fract(cell) - 0.5));
      diffuseColor.a = 0.9 * mix(hair, 0.32 * w, smoothstep(0.35, 0.9, blur)) * smoothstep(0.4 + 0.3 * r, 0.55 + 0.3 * r, w) * smoothstep(0.97, 0.88, w);`);
  };
  return material;
}

// ---------------------------------------------------------------- 舌とペンライト

const T_LENGTH = 22;
const T_ROUND = 20;
function tongueGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array((T_LENGTH + 1) * T_ROUND * 3), 3));
  const index: number[] = [];
  for (let i = 0; i < T_LENGTH; i++) for (let j = 0; j < T_ROUND; j++) {
    const a = i * T_ROUND + j, b = i * T_ROUND + ((j + 1) % T_ROUND);
    index.push(a, b, a + T_ROUND, b, b + T_ROUND, a + T_ROUND);
  }
  geometry.setIndex(index);
  return geometry;
}
/** 舌を出した形（cm）。side は先の曲がり（−1＝本人の右） */
function poseTongue(geometry: THREE.BufferGeometry, out: number, side: number, open: number): void {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const length = 3 + 5.4 * out;
  for (let i = 0; i <= T_LENGTH; i++) {
    const t = i / T_LENGTH;
    const s = t * length;
    const past = Math.max(0, s - 3.4);
    // 口の中から前へ、唇を越えると重さで下がる
    const cx = side * 0.085 * past * past * (0.6 + 0.4 * out);
    const cy = -3.55 - 1.15 * open - 0.1 * past * past * 0.75;
    const cz = 8.1 + s - 0.02 * past * past;
    const round = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.62) / 0.38) ** 2.4));
    const width = 1.75 * (0.92 + 0.08 * Math.sin(t * 3)) * Math.max(round, 0.02);
    const thick = 0.55 * Math.max(round ** 0.7, 0.02);
    const turn = side * 0.17 * past;
    for (let j = 0; j < T_ROUND; j++) {
      const a = (j / T_ROUND) * Math.PI * 2;
      const x = Math.cos(a) * width;
      const y = Math.sin(a) * thick - (Math.sin(a) > 0 ? 0.16 * Math.exp(-(x * x) / 0.05) * round : 0);
      position.setXYZ(i * T_ROUND + j, cx + x * Math.cos(turn), cy + y, cz - x * Math.sin(turn));
    }
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.boundingSphere = null;
}

/** ペンライト（−z ではなく +z の向きに光る。lookAt で眼へ向ける） */
function torch(): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 5, 20), new THREE.MeshStandardMaterial({ color: "#3c4654", roughness: 0.4, metalness: 0.4 }));
  body.rotation.x = Math.PI / 2;
  body.position.z = -2.5;
  const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.36, 20), new THREE.MeshBasicMaterial({ color: "#fff6cf", toneMapped: false }));
  lamp.position.z = 0.02;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.34, 7.4, 28, 1, true), new THREE.MeshBasicMaterial({ color: "#fff3bd", transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  beam.rotation.x = Math.PI / 2;
  beam.position.z = 3.75;
  group.add(body, lamp, beam);
  group.visible = false;
  return group;
}
