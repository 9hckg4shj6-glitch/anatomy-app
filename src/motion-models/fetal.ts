import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { heartState, Polyline, type CardiacCycle } from "../motions";
import type { Dots } from "../viewer";
import { curvePoints, random, smoothstep } from "./common";
import type { BeatHeart, BeatSpot, MovingPoints } from "./heartbeat";
import type { Parts } from "./parts";
import type { SchematicModel, SchematicTagSpec } from "./schematic";
import { noiseVolume } from "./tissue";

/**
 * 動きの図鑑「胎児循環と生まれたときの変化」の模型（docs/骨格筋と胎児循環.md）。前から見た正期産の胎児（cm）。
 * 体は MakeHuman の赤ちゃんの形（CC0）、胎盤は HuBMAP の参照臓器、心臓は拍動する心臓（heartbeat.ts）に卵円孔を開けたもの、脳・肺・肝臓・腎臓は
 * 循環の模型の臓器、血管と臍帯は scripts/fetal/vessels.py。胴と頭の上は、中が見えるよう皮膚を透かす。
 * 血管の壁と血液の粒の色は酸素の量（酸素飽和度）。粒は道ごとに流れる量に比例した速さで進む。光る「1滴」が胎盤から3つの短絡を通って胎盤へ戻る。
 * 最後に生まれたときの変化（臍帯を留める・肺が広がる・卵円孔と動脈管が閉じる・残るものの名前）を見せる。
 * 流れの割合は胎児の心拍出量（両心室の合計）に対する教科書の目安（胎盤 約 40%・肺 約 10%・動脈管 約 45%・卵円孔 約 30%）
 */

/** 1周の区分（1滴の道すじの順。最後の2つは生まれたときと生まれた後） */
export const FETAL_SPANS = [
  { key: "placenta", from: 0, to: 0.1 },
  { key: "ductus-venosus", from: 0.1, to: 0.22 },
  { key: "foramen-ovale", from: 0.22, to: 0.34 },
  { key: "head", from: 0.34, to: 0.48 },
  { key: "ductus-arteriosus", from: 0.48, to: 0.62 },
  { key: "umbilical-arteries", from: 0.62, to: 0.76 },
  { key: "birth", from: 0.76, to: 0.9 },
  { key: "after", from: 0.9, to: 1 },
];

/**
 * 道ごとに流れる血液の量（胎児の両心室の拍出量の合計を 100 とした割合）。[胎児, 生まれた後]。
 * 胎盤 40・肺 10・動脈管 45・卵円孔 30・静脈管 20（臍静脈の半分）。生まれた後は左右の心室が 50 ずつを直列に送る。
 * どの合流・分かれ目でも、入る量と出る量がつり合う（tests/schematic-motions.test.ts）
 */
export const FETAL_FLOWS: Record<string, [number, number]> = {
  "villi": [40, 0],
  "uv": [40, 0],
  "dv": [20, 0],
  "liver": [20, 6],
  "ivc-low": [20, 24],
  "ivc": [60, 30],
  "svc": [25, 20],
  "ra-c": [30, 0],
  "fo": [30, 0],
  "tv": [55, 50],
  "pt": [55, 50],
  "da": [45, 0],
  "pa-r": [5, 25],
  "pa-l": [5, 25],
  "pv-r": [5, 25],
  "pv-l": [5, 25],
  "mv": [40, 50],
  "aao": [40, 50],
  "head": [25, 20],
  "isthmus": [15, 30],
  "dao": [60, 30],
  "ua-r": [20, 0],
  "ua-l": [20, 0],
  "cord-ua-r": [20, 0],
  "cord-ua-l": [20, 0],
  "legs": [20, 30],
};

/** 生まれたときの変化の進み具合（0＝胎児・1＝生まれた後）。臍帯・肺・卵円孔・動脈管の順に少しずつずらす */
export function birthState(u: number): { cord: number; lungs: number; foramen: number; ductus: number; after: number } {
  return {
    cord: smoothstep(0.77, 0.81, u),
    lungs: smoothstep(0.78, 0.84, u),
    foramen: smoothstep(0.82, 0.86, u),
    ductus: smoothstep(0.84, 0.9, u),
    after: smoothstep(0.88, 0.92, u),
  };
}

/** 1周の終わりに、生まれた後の模型を次の周（生まれる前）へ戻す間（u） */
export const REWIND: [number, number] = [0.962, 0.996];

/** 酸素飽和度（0.4〜1）→ 色（青 → 紫 → 赤。光の計算の中で使う線形の値） */
const SAT = [new THREE.Color("#3557c4"), new THREE.Color("#8a3fae"), new THREE.Color("#d42a2f")];
function satColor(sat: number, out: THREE.Color): THREE.Color {
  const t = Math.min(1, Math.max(0, (sat - 0.4) / 0.5));
  return t < 0.45 ? out.copy(SAT[0]).lerp(SAT[1], t / 0.45) : out.copy(SAT[1]).lerp(SAT[2], (t - 0.45) / 0.55);
}

export interface FetalExtras {
  /** 血管の点に付けた流れの番号の名前 */
  streams: string[];
  /** 血管の中心線（scripts/fetal/vessels.py の名前） */
  lines: Record<string, Vec3[]>;
  placenta: { at: Vec3; normal: Vec3; up: Vec3; center: Vec3 };
}

/** 心臓の置き方（scripts/fetal/vessels.py の大血管の付け根と合わせてある） */
const HEART = new THREE.Matrix4().compose(new THREE.Vector3(0.3, -1.5, 5), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (25 * Math.PI) / 180), new THREE.Vector3().setScalar(0.95));
/** 卵円孔の半径（心臓の座標の cm） */
export const FORAMEN = 0.72;
/** 1周（24 秒）の間の拍の数。本物の胎児の心拍は1分に約 140 回で、ここではゆっくりにしてある */
const BEATS = 26;

/** 酸素飽和度: 流れごとの [胎児の初め・終わり, 生まれた後の初め・終わり] */
const SATURATION: Record<string, [number, number, number, number]> = {
  villi: [0.55, 0.85, 0.55, 0.85], uv: [0.85, 0.83, 0.83, 0.83], dv: [0.83, 0.82, 0.82, 0.82], liver: [0.83, 0.7, 0.72, 0.68], hepatic: [0.66, 0.6, 0.66, 0.62],
  "ivc-low": [0.42, 0.44, 0.62, 0.62], ivc: [0.7, 0.7, 0.62, 0.62], svc: [0.4, 0.42, 0.62, 0.62], "ra-c": [0.72, 0.72, 0.62, 0.62], fo: [0.7, 0.67, 0.62, 0.62],
  tv: [0.52, 0.52, 0.62, 0.62], pt: [0.52, 0.52, 0.62, 0.62], da: [0.52, 0.52, 0.62, 0.62], "pa-r": [0.52, 0.5, 0.62, 0.66], "pa-l": [0.52, 0.5, 0.62, 0.66],
  "pv-r": [0.48, 0.5, 0.94, 0.98], "pv-l": [0.48, 0.5, 0.94, 0.98], mv: [0.65, 0.65, 0.98, 0.98], aao: [0.65, 0.65, 0.98, 0.98], head: [0.65, 0.63, 0.98, 0.96],
  isthmus: [0.65, 0.63, 0.98, 0.98], dao: [0.58, 0.58, 0.98, 0.98], "ua-r": [0.58, 0.57, 0.96, 0.96], "ua-l": [0.58, 0.57, 0.96, 0.96], legs: [0.58, 0.55, 0.98, 0.94],
};
/** 部屋の血液の酸素飽和度（胎児・生まれた後） */
const ROOMS: Record<"ra" | "la" | "rv" | "lv", [number, number]> = { ra: [0.56, 0.62], la: [0.65, 0.98], rv: [0.52, 0.62], lv: [0.65, 0.98] };

type BirthKey = keyof ReturnType<typeof birthState>;

interface Stream {
  key: string;
  line: Polyline;
  /** 道の点と一緒に動く心臓の点（点の番号 → 心臓の点の番号・割合） */
  move?: { points: MovingPoints; at: (i: number) => [number, number] };
  /** この道を通る割合（枝分かれした道） */
  share: number;
  /** SATURATION の中の、この道の部分 */
  span: [number, number];
  /** 粒を真ん中から散らす幅（cm） */
  spread: number;
  width: number;
  dots: { f: number; aside: Vec3; scale: number }[];
  closes?: BirthKey;
}

const v3 = (p: Vec3) => new THREE.Vector3(...p);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface FetalAssets {
  parts: Parts<FetalExtras>;
  /** 循環の模型の臓器（body.ts の loadOrganShapes） */
  organs: Map<string, THREE.BufferGeometry>;
  /** 拍動する心臓（loadBeatHeart の fetal: { hole: FORAMEN }） */
  heart: BeatHeart;
  cycle: CardiacCycle;
}

export function buildFetal({ parts: { shapes, extras }, organs, heart, cycle }: FetalAssets): SchematicModel {
  const root = new THREE.Group();
  const rnd = random(23);
  const L = extras.lines;
  const tags: SchematicTagSpec[] = [];
  // スマホでは出さない札（部屋・血管の名前の一部。短絡・胎盤・肺・臍帯は出す）
  const MINOR = new Set(["liver", "ivc", "svc", "aorta", "pulmonary-trunk", "head", "legs", "rv", "lv"]);
  const tag = (key: string, text: string, kind: string, at: Vec3, note?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at, note, minor: MINOR.has(key) };
    tags.push(t);
    return t;
  };
  const noise = noiseVolume();

  // ---------------------------------------------------------------- 心臓（卵円孔の縁と弁）
  heart.root.applyMatrix4(HEART);
  root.add(heart.root);
  const inBody = (p: Vec3): Vec3 => v3(p).applyMatrix4(HEART).toArray();
  const { center: hole, normal: across } = heart.septum();
  const cut = v3(heart.extras.plane.normal).normalize();
  const flapMove = heart.near(hole);
  const foramen = new THREE.Group();
  heart.root.add(foramen);
  // 穴の座標: z が右心房 → 左心房、y が切る面から外へ
  const frame = new THREE.Matrix4();
  {
    const z = v3(across);
    const y = cut.clone().addScaledVector(z, -cut.dot(z)).normalize();
    frame.makeBasis(new THREE.Vector3().crossVectors(y, z), y, z);
  }
  const wet = (color: string, more: THREE.MeshPhysicalMaterialParameters = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.5, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.4, ...more });
  foramen.matrixAutoUpdate = true;
  const seat = new THREE.Group();
  seat.applyMatrix4(frame);
  foramen.add(seat);
  // 穴の縁（卵円窩縁）: 心房中隔とつながる丸い盛り上がり。切る面より奥の半分だけで、両端に切り口が見える
  const profile = [[0.34, -0.14], [0.2, -0.27], [0.08, -0.29], [0, -0.2], [-0.03, 0], [0, 0.18], [0.1, 0.26], [0.22, 0.24], [0.34, 0.14]].map(([r, z]) => new THREE.Vector2(FORAMEN + r, z));
  const edge = new THREE.SplineCurve(profile).getPoints(26);
  const limbus = new THREE.Mesh(new THREE.LatheGeometry(edge, 36, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), wet("#d0806c", { side: THREE.DoubleSide, roughness: 0.75, clearcoat: 0.15 }));
  limbus.userData.pick = "foramen-ovale";
  seat.add(limbus);
  const face = new THREE.ShapeGeometry(new THREE.Shape(edge)); // 切り口（x = 真ん中からの距離、y = 右心房 → 左心房）
  for (const side of [1, -1]) {
    const cap = new THREE.Mesh(face, new THREE.MeshStandardMaterial({ color: "#d98672", roughness: 0.8, side: THREE.DoubleSide }));
    cap.matrixAutoUpdate = false;
    cap.matrix.makeBasis(new THREE.Vector3(side, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
    cap.userData.pick = "septum";
    seat.add(cap);
  }
  // 弁（一次中隔）: 左心房の側に付く薄い膜。心室に近い側でつながり、反対側の縁が右 → 左にだけ開く。閉じた形と開いた形の間を動かす
  const crux = v3(heart.spots.rv).sub(v3(hole)).dot(new THREE.Vector3().setFromMatrixColumn(frame, 0)) > 0 ? 1 : -1;
  const flapShape = (open: number) => {
    const ACROSS = 22;
    const DEEP = 10;
    const reach = FORAMEN + 0.16;
    const position: number[] = [];
    for (const layer of [0, 1]) {
      for (let i = 0; i <= ACROSS; i++) for (let j = 0; j <= DEEP; j++) {
        const x = Math.cos((i / ACROSS) * Math.PI) * reach; // つながる側（+）〜 離れる側（−）
        const half = Math.sqrt(Math.max(0, reach * reach - x * x));
        const y = -(j / DEEP) * half;
        const s = (reach - x) / (2 * reach);
        const lift = open * reach * 1.75 * s ** 1.15 * (1 - 0.5 * (y / reach) ** 2);
        const sag = 0.1 * Math.sin(Math.PI * s) * (1 + open);
        position.push(crux * (x + open * 0.62 * reach * s * s), y - 0.01, 0.3 + lift + sag + layer * 0.045 * (1 - 0.6 * s));
      }
    }
    const index: number[] = [];
    const row = DEEP + 1;
    const size = (ACROSS + 1) * row;
    for (let i = 0; i < ACROSS; i++) {
      for (let j = 0; j < DEEP; j++) {
        const a = i * row + j;
        index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row, size + a, size + a + row, size + a + 1, size + a + 1, size + a + row, size + a + row + 1);
      }
      index.push(i * row, i * row + row, size + i * row, size + i * row, i * row + row, size + i * row + row); // 切り口の細い縁
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const leaf = flapShape(0);
  const opened = flapShape(1);
  leaf.morphAttributes.position = [opened.getAttribute("position")];
  leaf.morphAttributes.normal = [opened.getAttribute("normal")];
  const flap = new THREE.Mesh(leaf, wet("#eeb489", { side: THREE.DoubleSide, roughness: 0.55, clearcoat: 0.5 }));
  flap.frustumCulled = false;
  flap.userData.pick = "flap";
  seat.add(flap);

  // ---------------------------------------------------------------- 血管: 向こう側の壁（不透明）と、手前の壁（ガラス）。色は中の血液の酸素の量
  const N = 32;
  const uniforms = {
    uSat: { value: Array.from({ length: N }, () => new THREE.Vector4(0.5, 0.5, 0.5, 0.5)) },
    uShut: { value: new Float32Array(N) },
    uBorn: { value: 0 },
    uNoise: { value: noise },
    uCord: { value: 0 },
    /** 卵円孔の位置（画面の座標、m）と、その手前を透かす半径 */
    uHole: { value: new THREE.Vector3() },
    uPeek: { value: 0 },
    uNavel: { value: v3(L["cord-uv"][0]) },
  };
  extras.streams.forEach((key, i) => uniforms.uSat.value[i].set(...(SATURATION[key] ?? [0.5, 0.5, 0.5, 0.5])));
  const SAT_GLSL = /* glsl */ `
vec3 satColor(float sat) {
  float t = clamp((sat - 0.4) / 0.5, 0.0, 1.0);
  vec3 a = vec3(${SAT[0].toArray().map((x) => x.toFixed(4)).join(", ")});
  vec3 b = vec3(${SAT[1].toArray().map((x) => x.toFixed(4)).join(", ")});
  vec3 c = vec3(${SAT[2].toArray().map((x) => x.toFixed(4)).join(", ")});
  return t < 0.45 ? mix(a, b, t / 0.45) : mix(b, c, (t - 0.45) / 0.55);
}`;
  // 目と卵円孔を結ぶ線の近くで、卵円孔より手前にある所（1 = 透かす）
  const PEEK_GLSL = /* glsl */ `
float peek() {
  if (uPeek < 0.0005) return 0.0;
  vec3 line = uHole - cameraPosition;
  float far = length(line);
  vec3 way = line / far;
  vec3 at = vWorld - cameraPosition;
  float along = dot(at, way);
  return along > far - 0.004 ? 0.0 : 1.0 - smoothstep(uPeek * 0.8, uPeek, length(at - way * along));
}`;
  const VESSEL_HEAD = /* glsl */ `
attribute vec3 _info;
attribute vec3 _core;
uniform vec4 uSat[${N}];
uniform float uShut[${N}];
uniform float uBorn;
varying float vSat;
varying float vShut;
varying vec3 vWorld;
`;
  // 閉じる短絡は、真ん中へ細く縮み、色が抜けてひも（索）になる
  const VESSEL_MOVE = /* glsl */ `
int k = int(_info.x * 32.0 + 0.5);
vec4 s = uSat[k];
vSat = mix(mix(s.x, s.y, _info.y), mix(s.z, s.w, _info.y), uBorn);
vShut = uShut[k];
transformed += _core * 1.5 * vShut * 0.74;
vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;
  const vesselLook = (inner: boolean) => {
    const material = new THREE.MeshPhysicalMaterial(inner
      ? { color: "#ffffff", roughness: 0.55, metalness: 0, side: THREE.BackSide }
      : { color: "#ffffff", roughness: 0.22, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, transparent: true, depthWrite: false });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${VESSEL_HEAD}`).replace("#include <begin_vertex>", `#include <begin_vertex>\n${VESSEL_MOVE}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying float vSat;\nvarying float vShut;\nvarying vec3 vWorld;\nuniform vec3 uHole;\nuniform float uPeek;\n${SAT_GLSL}\n${PEEK_GLSL}`)
        .replace("#include <color_fragment>", inner
          ? "#include <color_fragment>\nif (peek() > 0.5) discard;\ndiffuseColor.rgb = mix(satColor(vSat) * 0.62, vec3(0.62, 0.47, 0.36), vShut);"
          : "#include <color_fragment>\ndiffuseColor.rgb = mix(satColor(vSat) * 1.1, vec3(0.72, 0.58, 0.46), vShut);")
        // 手前の壁は、縁ほど濃いガラス（中の粒が見える）。閉じたあとは不透明なひも
        .replace("#include <opaque_fragment>", inner ? "#include <opaque_fragment>" : `float edge = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
diffuseColor.a = mix(0.2 + 0.7 * pow(edge, 2.2), 1.0, vShut) * (1.0 - 0.8 * peek());
#include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => `fetal-vessel-${inner}`;
    return material;
  };
  const [innerWall, outerWall] = [vesselLook(true), vesselLook(false)];
  const vesselPicks: Record<string, string> = {
    uv: "umbilical-vein", dv: "ductus-venosus", liver: "portal", hepatic: "portal", "ivc-low": "inferior-vena-cava", ivc: "inferior-vena-cava", svc: "superior-vena-cava", pt: "pulmonary-trunk", da: "ductus-arteriosus",
    "pa-r": "pulmonary-arteries", "pa-l": "pulmonary-arteries", "pv-r": "pulmonary-veins", "pv-l": "pulmonary-veins", aao: "aorta", isthmus: "aorta", dao: "aorta", head: "head-arteries", "ua-r": "umbilical-arteries", "ua-l": "umbilical-arteries", legs: "leg-arteries",
  };
  for (const name of ["vessels-a", "vessels-p", "vessels-pv", "vessels-v"]) {
    const geometry = shapes.get(name)!;
    const back = new THREE.Mesh(geometry, innerWall);
    back.userData.pick = false;
    const front = new THREE.Mesh(geometry, outerWall);
    front.renderOrder = 3.2;
    front.userData.pick = false;
    root.add(back, front);
  }
  // 押して選ぶための見えない管（流れごと）
  const PICK_LINES: Record<string, string> = {
    aao: "aao", isthmus: "isthmus", dao: "dao", lcca: "head", bct: "head", rcca: "head", pt: "pt", da: "da", rpa: "pa-r", lpa: "pa-l", rspv: "pv-r", lspv: "pv-l", svc: "svc", "r-ijv": "svc", "l-ijv": "svc",
    "ivc-low": "ivc-low", ivc: "ivc", uv: "uv", dv: "dv", "portal-0": "liver", "portal-3": "liver", "r-ua": "ua-r", "l-ua": "ua-l", "cord-uv": "uv", "cord-ua-r": "ua-r", "cord-ua-l": "ua-l", "r-leg-a": "legs", "l-leg-a": "legs",
  };
  const unseen = new THREE.MeshBasicMaterial({ visible: false });
  for (const [name, key] of Object.entries(PICK_LINES)) {
    const curve = new THREE.CatmullRomCurve3(L[name].map(v3));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, name === "da" || name === "dv" ? 0.75 : 0.55, 6), unseen);
    mesh.userData.pick = vesselPicks[key];
    root.add(mesh);
  }

  // ---------------------------------------------------------------- 臍帯と胎盤
  /** へその近くだけを残して消える（臍帯を留めて切ったあと） */
  const cutOff = <T extends THREE.Material>(material: T, key: string, extra = ""): T => {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nuniform vec3 uNavel;\nuniform float uCord;\nuniform mediump sampler3D uNoise;")
        .replace("#include <color_fragment>", `#include <color_fragment>
float gone = uCord * smoothstep(4.2, 4.9, distance(vAt, uNavel));
if (gone > 0.985) discard;
${extra}`)
        .replace("#include <opaque_fragment>", `${key === "sheath" ? "float edge = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));\ndiffuseColor.a = 0.2 + 0.62 * pow(edge, 1.7);" : ""}
diffuseColor.a *= 1.0 - gone;
#include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => `fetal-cord-${key}`;
    return material;
  };
  const part = (name: string, material: THREE.Material, pick: string | false, order: number) => {
    const mesh = new THREE.Mesh(shapes.get(name)!, material);
    mesh.userData.pick = pick;
    mesh.renderOrder = order;
    root.add(mesh);
    return mesh;
  };
  const cordVein = cutOff(wet("#c02c30", { transparent: true }), "blood");
  const cordArtery = cutOff(wet("#5b46b4", { transparent: true }), "blood");
  part("cord-uv", cordVein, "umbilical-vein", 1);
  part("cord-ua-r", cordArtery, "umbilical-arteries", 1);
  part("cord-ua-l", cordArtery, "umbilical-arteries", 1);
  part("cord", cutOff(wet("#d9d6e6", { transparent: true, depthWrite: false, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 }), "sheath"), "cord", 3);
  const blotch = "float blot = texture(uNoise, vAt * 0.16).r * 0.6 + texture(uNoise, vAt * 0.5).r * 0.4;";
  part("placenta-basal", cutOff(wet("#8e2f37", { transparent: true, vertexColors: true, roughness: 0.6 }), "basal", `${blotch}\ndiffuseColor.rgb *= 0.7 + 0.6 * blot;`), "placenta", 1);
  part("placenta-plate", cutOff(wet("#a96f80", { transparent: true, vertexColors: true, clearcoat: 0.6, clearcoatRoughness: 0.25 }), "plate", `${blotch}\ndiffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.72, 0.62, 0.86), diffuseColor.rgb * vec3(1.1, 0.86, 0.86), blot);`), "placenta", 1);
  // 胎盤の面の血管: 臍動脈の枝（紫）と臍静脈の枝（赤）が並んで走る
  part("placenta-vessels", cutOff(wet("#ffffff", { transparent: true, vertexColors: true }), "chorionic", `float vein = smoothstep(0.44, 0.56, texture(uNoise, vAt * 0.07).r);
diffuseColor.rgb *= mix(vec3(0.16, 0.075, 0.42), vec3(0.56, 0.035, 0.045), vein);`), "placenta", 1);
  part("placenta-amnion", cutOff(wet("#cfd4ea", { transparent: true, depthWrite: false, roughness: 0.2, clearcoat: 0.9, clearcoatRoughness: 0.15 }), "sheath"), false, 3);
  // 臍帯クリップ（生まれたとき、へその近くを留める）
  const clamp = new THREE.Group();
  {
    const line = Polyline.of(L["cord-uv"]);
    const a = new Float32Array(3);
    const b = new Float32Array(3);
    line.at(3.9, a);
    line.at(4.5, b);
    const along = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const side = new THREE.Vector3(0.35, 1, 0.25).addScaledVector(along, -v3([0.35, 1, 0.25]).dot(along)).normalize();
    clamp.applyMatrix4(new THREE.Matrix4().makeBasis(side, new THREE.Vector3().crossVectors(along, side), along).setPosition(a[0], a[1], a[2]));
    const plastic = wet("#f4f6f8", { roughness: 0.35 });
    for (const y of [-0.62, 0.62]) {
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 4.2, 6, 14).rotateZ(Math.PI / 2), plastic);
      bar.position.set(0.3, y, 0);
      bar.userData.pick = "clamp";
      clamp.add(bar);
    }
    const joint = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.3, 10, 18, Math.PI).rotateZ(-Math.PI / 2), plastic);
    joint.position.x = 2.4;
    joint.userData.pick = "clamp";
    clamp.add(joint);
  }
  root.add(clamp);

  // ---------------------------------------------------------------- 臓器（中の血管が透ける。いちばん手前の面だけを塗る）
  const organ = (id: string, pick: string, color: string, opacity: number, at: Vec3, height: number, wide = 1, deep = 1) => {
    const geometry = organs.get(id)!;
    const material = wet(color, { transparent: true, opacity, depthWrite: false, clearcoat: 0.45, clearcoatRoughness: 0.35 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.scale.set(height * wide, height, height * deep);
    mesh.position.set(...at);
    mesh.renderOrder = 3.5;
    mesh.userData.pick = pick;
    const depth = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
    depth.renderOrder = 3.4;
    depth.userData.pick = false;
    mesh.add(depth);
    root.add(mesh);
    return { mesh, material };
  };
  organ("brain", "brain", "#e0b3ab", 0.6, [0, 27.6, 5.4], 6.6, 1.12, 1.04);
  organ("liver", "liver", "#8c3f33", 0.5, [-0.8, -7.3, 6.2], 3.9, 1.3, 1.12);
  organ("r-kidney", "kidney", "#a24a42", 0.85, [-5.6, -12.2, 1.2], 2.5);
  organ("l-kidney", "kidney", "#a24a42", 0.85, [5.6, -11.6, 1.2], 2.5);
  const lungs = [-1, 1].map((side) => ({ side, ...organ(side < 0 ? "r-lung" : "l-lung", "lung", "#8f4a52", 0.62, [side * 7.2, 0.8, 2.6], 3.6) }));

  // ---------------------------------------------------------------- 体（胴と頭の上は透かして中を見せ、顔と手足は肌を見せる）
  const skinShape = shapes.get("skin")!;
  const skin = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.52, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.5, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffb7a0"), transparent: true, depthWrite: false, vertexColors: true });
  skin.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nuniform mediump sampler3D uNoise;\nuniform float uBorn;")
      .replace("#include <color_fragment>", `
float ao = vColor.r;
float window = vColor.g;
float blot = texture(uNoise, vAt * 0.11).r * 0.55 + texture(uNoise, vAt * 0.33).r * 0.3 + texture(uNoise, vAt * 1.2).r * 0.15;
// 胎児の肌はうすく赤い。くぼみは血の色が透けて赤く暗い。生まれて息をすると赤みがさす
vec3 tone = mix(vec3(0.70, 0.36, 0.27), vec3(0.80, 0.44, 0.33), blot);
tone = mix(tone, tone * vec3(1.06, 0.88, 0.84), uBorn);
diffuseColor.rgb = tone * mix(vec3(0.42, 0.16, 0.12), vec3(1.0), ao);`)
      .replace("#include <opaque_fragment>", `float edge = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
// 窓の所は、輪郭だけを残して透かす。手足は血管がうっすら見える
diffuseColor.a = mix(mix(0.97, 0.8, vColor.b), 0.05 + 0.5 * pow(edge, 2.4), smoothstep(0.0, 1.0, window));
outgoingLight += vec3(0.36, 0.08, 0.04) * pow(edge, 3.0) * (1.0 - window) * 0.5;
#include <opaque_fragment>`);
  };
  skin.customProgramCacheKey = () => "fetal-skin";
  const skinDepth = new THREE.Mesh(skinShape, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
  skinDepth.renderOrder = 8.5;
  skinDepth.userData.pick = false;
  const body = new THREE.Mesh(skinShape, skin);
  body.renderOrder = 9;
  body.userData.pick = false;
  root.add(skinDepth, body);
  // 透かした所から見える、体の内側の壁（いちばん奥。筋と膜の暗い赤）
  const lining = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.85, metalness: 0, side: THREE.BackSide, vertexColors: true });
  lining.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nuniform mediump sampler3D uNoise;")
      .replace("#include <color_fragment>", `
float blot = texture(uNoise, vAt * vec3(0.5, 0.09, 0.3)).r * 0.6 + texture(uNoise, vAt * 0.4).r * 0.4;
if (vColor.g < 0.02) discard;
diffuseColor.rgb = mix(vec3(0.17, 0.045, 0.04), vec3(0.34, 0.11, 0.09), blot);`);
  };
  lining.customProgramCacheKey = () => "fetal-lining";
  const inside = new THREE.Mesh(skinShape, lining);
  inside.userData.pick = false;
  root.add(inside);

  // ---------------------------------------------------------------- 流れ（道ごとの粒）
  const spot = (id: BeatSpot): Vec3 => inBody(heart.spots[id]);
  const streams: Stream[] = [];
  const GAP = 1.75; // 粒の間（cm）
  const flow = (key: string, points: Vec3[], more: Partial<Pick<Stream, "share" | "span" | "spread" | "closes" | "move" | "width">> = {}) => {
    const line = Polyline.of(points);
    const share = more.share ?? 1;
    const n = Math.max(2, Math.round((line.length / GAP) * (share < 0.3 ? 0.55 : 1)));
    streams.push({
      key, line, share, span: more.span ?? [0, 1], spread: more.spread ?? 0.25, width: more.width ?? 1.2 * Math.sqrt(share), closes: more.closes, move: more.move,
      dots: Array.from({ length: n }, (_, i) => ({ f: (i + rnd() * 0.7) / n, aside: [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1], scale: 0.8 + rnd() * 0.35 })),
    });
  };
  const back = (points: Vec3[]): Vec3[] => [...points].reverse();
  /** 心臓の中の道（心臓と一緒に動く）。from〜to は点の番号、tail は続ける体の側の道 */
  const beating = (id: Parameters<BeatHeart["flow"]>[0], from: number, to: number, tail: Vec3[] = [], lead: Vec3[] = []) => {
    const points = heart.flow(id);
    const own = points.points.slice(from, to + 1).map(inBody);
    const all = [...lead, ...own, ...tail];
    // 心臓から離れた所ほど動かない
    const at = (i: number): [number, number] => {
      const k = i - lead.length;
      if (k < 0) return [from, Math.max(0, 1 + k / Math.max(1, lead.length))];
      const over = k - (own.length - 1);
      return over <= 0 ? [from + k, 1] : [to, Math.max(0, 1 - over / 6)];
    };
    return { points: all, move: { points, at } };
  };
  const fo = inBody(hole);
  const fromRa: Vec3 = [-3.2, -0.6, 5.2];
  // 胎盤: 臍動脈の枝が面を走って絨毛へ入り（青紫）、酸素をもらって臍静脈へ集まる（赤）
  const { at: rootAt, normal, up, center } = extras.placenta;
  const n3 = v3(normal);
  const u3 = v3(up);
  const r3 = new THREE.Vector3().crossVectors(u3, n3);
  const villi = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 9) * Math.PI * 2 + 0.3;
    const reach = 5.2 + 1.8 * rnd();
    const out = v3(center).addScaledVector(r3, Math.cos(a) * reach).addScaledVector(u3, Math.sin(a) * reach);
    const top = (p: THREE.Vector3, lift: number) => p.clone().addScaledVector(n3, lift).toArray() as Vec3;
    const start = v3(rootAt);
    const way = (t: number, bend: number) => start.clone().lerp(out, t).addScaledVector(r3, -Math.sin(a) * bend).addScaledVector(u3, Math.cos(a) * bend);
    return curvePoints([top(start, 0.4), top(way(0.35, 0.5), 0.9), top(way(0.75, 0.6), 0.8), top(out, 0.2), top(way(0.95, -0.5), 0.5), top(way(0.6, -0.7), 0.9), top(way(0.25, -0.4), 0.9), top(start, 0.5)], 40);
  });
  villi.forEach((points) => flow("villi", points, { share: 1 / 9, spread: 0.14, closes: "cord", width: 0.7 }));
  const cordIn = back(L["cord-uv"]);
  flow("uv", [...cordIn, ...L.uv.slice(1)], { spread: 0.24, closes: "cord" });
  flow("dv", L.dv, { spread: 0.2, closes: "cord", width: 0.8 });
  for (let i = 0; i < 5; i++) flow("liver", L[`portal-${i}`], { share: 0.2, spread: 0.1, width: 0.7 });
  for (let i = 0; i < 3; i++) flow("hepatic", back(L[`hepatic-${i}`]), { share: 0.33, spread: 0.1, width: 0.8 });
  for (const side of ["r", "l"]) flow("ivc-low", [...L[`${side}-leg-v`], ...L[`${side}-iliac-v`].slice(1)], { share: 0.5, span: [0, 0.4], spread: 0.12 });
  flow("ivc-low", L["ivc-low"], { span: [0.4, 1], spread: 0.36 });
  const intoRa = beating("ivc", 3, 11, [], L.ivc.slice(0, 20));
  flow("ivc", intoRa.points, { spread: 0.45, move: intoRa.move });
  for (const side of ["r", "l"]) {
    flow("svc", L[`${side}-ijv`], { share: 0.35, span: [0, 0.7], spread: 0.16 });
    flow("svc", [...L[`${side}-arm-v`], ...L[`${side}-scv`].slice(1)], { share: 0.15, span: [0, 0.6], spread: 0.1 });
  }
  const svcIn = beating("svc", 9, 15, [], L.svc.slice(0, 22));
  flow("svc", svcIn.points, { span: [0.7, 1], spread: 0.4, move: svcIn.move });
  const RA = heart.flow("tv");
  const withRa = { points: RA, at: (): [number, number] => [0, 0.7] };
  flow("ra-c", curvePoints([fromRa, [-3.1, 0.3, 4.9], fo], 12), { spread: 0.34, closes: "foramen", move: withRa });
  flow("fo", curvePoints([fo, [fo[0] + 1.1, fo[1] + 0.25, fo[2] - 0.35], spot("la"), [-0.1, 0.9, 3.4]], 16), { spread: 0.34, closes: "foramen", move: withRa });
  const tv = beating("tv", 0, 13, [], [[-3.3, 0.6, 5.9]]);
  flow("tv", tv.points, { spread: 0.62, move: tv.move });
  const pt = beating("pt", 0, 15, L.pt.slice(4));
  flow("pt", pt.points, { spread: 0.44, move: pt.move });
  flow("da", L.da, { spread: 0.32, closes: "ductus", width: 1 });
  for (const [side, key] of [["r", "pa-r"], ["l", "pa-l"]] as const) {
    flow(key, L[`${side}pa`], { span: [0, 0.6], spread: 0.18, width: 0.8 });
    for (let i = 0; i < 4; i++) flow(key, L[`${side}pa-t-${i}`], { share: 0.25, span: [0.6, 1], spread: 0.07, width: 0.45 });
  }
  for (const [side, key] of [["r", "pv-r"], ["l", "pv-l"]] as const) {
    for (let i = 0; i < 4; i++) flow(key, back(L[`${side}pv-t-${i}`]), { share: 0.25, span: [0, 0.4], spread: 0.07, width: 0.45 });
    for (const name of [`${side}spv`, `${side}ipv`]) flow(key, [...L[name], ...curvePoints([L[name][L[name].length - 1], spot("la")], 6).slice(1)], { share: 0.5, span: [0.4, 1], spread: 0.14, width: 0.6 });
  }
  const mv = beating("mv", 0, 13, [], [spot("la")]);
  flow("mv", mv.points, { spread: 0.6, move: mv.move });
  const aao = beating("aorta", 0, 24, L.aao.slice(1));
  flow("aao", aao.points, { spread: 0.42, move: aao.move });
  flow("head", L.bct, { share: 0.5, span: [0, 0.2], spread: 0.2 });
  flow("head", L.lcca, { share: 0.35, span: [0, 0.6], spread: 0.16 });
  flow("head", L.rcca, { share: 0.35, span: [0.2, 0.6], spread: 0.16 });
  for (const side of ["r", "l"]) flow("head", [...L[`${side}sca`], ...L[`${side}-arm-a`].slice(1)], { share: 0.15, span: [0.2, 1], spread: 0.1 });
  // 脳の中の細い道（動脈 → 静脈）
  const inBrain = [-1, 1].map((s) => curvePoints([[s * 2.9, 21, 4.4], [s * 2.2, 24, 6.4], [s * 3.6, 28.6, 8.0], [s * 5.4, 30.6, 5.0], [s * 5.2, 27, 2.0], [s * 4.2, 23.4, 2.6], [s * 3.7, 20.5, 3.2]], 44));
  inBrain.forEach((points) => flow("brain", points, { share: 0.35, spread: 0.3 }));
  flow("isthmus", L.isthmus, { spread: 0.3 });
  flow("dao", L.dao, { spread: 0.38 });
  for (const side of ["r", "l"] as const) {
    flow(`ua-${side}`, [...L[`${side}-cia`], ...L[`${side}-ua`].slice(1), ...L[`cord-ua-${side}`].slice(1)], { spread: 0.13, closes: "cord", width: 0.9 });
    flow("legs", [...L[`${side}-leg-a`], ...L[`${side}-leg-b`].slice(1)], { share: 0.5, spread: 0.12 });
  }
  const FLOW_OF: Record<string, string> = { brain: "head", hepatic: "liver" };
  const satOf = (key: string): [number, number, number, number] => (key === "brain" ? [0.63, 0.42, 0.96, 0.62] : SATURATION[key]);
  // 部屋にたまっている血液の粒（入れかわりながら、心臓と一緒に動く）
  const rooms = (["ra", "la", "rv", "lv"] as const).flatMap((chamber) => {
    const slots = heart.flow(`slot:${chamber}`);
    return Array.from({ length: 22 }, () => ({ chamber, slots, slot: Math.floor(rnd() * slots.points.length), phase: rnd(), scale: 0.8 + rnd() * 0.3 }));
  });
  // 1滴の道すじ（区分ごとに道をつなぐ）
  const nearest = (points: Vec3[], p: Vec3) => points.reduce((best, q, i) => (v3(q).distanceTo(v3(p)) < v3(points[best]).distanceTo(v3(p)) ? i : best), 0);
  const toHead = nearest(aao.points, L.lcca[0]);
  const few = (points: Vec3[], k = 3) => points.filter((_, i) => i % k === 0 || i === points.length - 1);
  const tracerLines = ([
    [...few(villi[2], 4), ...few(cordIn)],
    [...few(L.uv), ...few(L.dv).slice(1), ...few(intoRa.points).slice(1), fromRa],
    [fromRa, [-3.1, 0.3, 4.9], fo, [fo[0] + 1.1, fo[1] + 0.25, fo[2] - 0.35], spot("la"), ...few(mv.points, 4).slice(1)],
    [...few(aao.points.slice(0, toHead + 1), 4), ...few(L.lcca), ...few(inBrain[1]).slice(1), ...few(L["l-ijv"]).slice(1), ...few(svcIn.points, 4).slice(1)],
    [...few(tv.points, 3), ...few(pt.points, 4).slice(1), ...few(L.da).slice(1), ...few(L.dao).slice(1)],
    [...few(L["l-cia"]), ...few(L["l-ua"]).slice(1), ...few(L["cord-ua-l"]).slice(1)],
  ] as Vec3[][]).map((points) => Polyline.of(curvePoints(points, Math.max(40, points.length * 5))));
  const capacity = streams.reduce((sum, s) => sum + s.dots.length, 0) + rooms.length + 1;

  // ---------------------------------------------------------------- 札
  const middle = (name: string, f = 0.5): Vec3 => L[name][Math.floor((L[name].length - 1) * f)];
  const placentaTag = tag("placenta", "胎盤", "organ", v3(center).addScaledVector(u3, 5).addScaledVector(n3, 1.5).toArray(), "酸素をもらう");
  const uvTag = tag("umbilical-vein", "臍静脈", "vessel", middle("cord-uv", 0.42), "酸素の多い血液");
  const uaTag = tag("umbilical-arteries", "臍動脈（2本）", "vessel", middle("r-ua", 0.5));
  const dvTag = tag("ductus-venosus", "静脈管", "conduction", middle("dv", 0.45));
  tag("liver", "肝臓", "organ", [-6.2, -7.2, 9]);
  tag("ivc", "下大静脈", "vessel", middle("ivc-low", 0.45));
  tag("svc", "上大静脈", "vessel", middle("svc", 0.3));
  const chamberTags = [["ra", "右心房"], ["la", "左心房"], ["rv", "右心室"], ["lv", "左心室"]].map(([id, ja]) => tag(id, ja, "chamber", spot(id as BeatSpot)));
  const foTag = tag("foramen-ovale", "卵円孔", "conduction", fo, "右心房 → 左心房");
  const daTag = tag("ductus-arteriosus", "動脈管", "conduction", middle("da", 0.5), "肺動脈 → 大動脈");
  tag("aorta", "大動脈", "vessel", middle("dao", 0.42));
  tag("pulmonary-trunk", "肺動脈", "vessel", middle("pt", 0.6));
  const lungTag = tag("lung", "肺（つぶれている）", "organ", [-8, 1.6, 5]);
  tag("head", "頭・腕へ", "note", middle("lcca", 0.55));
  tag("legs", "胴・脚へ", "note", middle("l-leg-a", 0.8));

  // 映す範囲（見えない箱）
  const box = (at: Vec3, size: Vec3) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), unseen);
    mesh.position.set(...at);
    mesh.userData.pick = false;
    root.add(mesh);
    return mesh;
  };
  const whole = box([9.5, -1.5, 6], [64, 60, 4]);
  const heartBox = box([0.4, 1, 5], [17, 17, 3]);
  const cordBox = box([21, -11, 14], [42, 28, 6]);
  const holeBox = box(fo, [7.4, 7.4, 1]);
  const upperBox = box([0.2, 14, 6], [30, 40, 6]);
  const trunkBox = box([0.3, -4.6, 6], [21, 27, 6]);
  const liverBox = box([-0.4, -9, 8], [18, 16, 4]);

  // ---------------------------------------------------------------- 動かす
  const color = new THREE.Color();
  const tmp = new Float32Array(3);
  const shift: Vec3 = [0, 0, 0];
  const turned = new THREE.Vector3();
  const flowScale = 0.085; // 割合 1 あたりの速さ（cm/秒）
  const amount = { ra: 0, la: 0, rv: 0, lv: 0 };
  /** 心臓と一緒に動いた量（体の座標） */
  const moveBy = (points: MovingPoints, i: number, weight: number) => {
    points.shift(i, shift);
    turned.set(...shift).transformDirection(HEART).multiplyScalar(Math.hypot(...shift) * 0.95 * weight);
  };
  return {
    root,
    tags,
    views: [["前", [0, 0.03, 1], whole, 1], ["心臓を大きく", [0.08, 0.16, 1], heartBox, 1.02], ["卵円孔", [-0.3, 0.3, 1], holeBox, 1], ["肝臓と静脈管", [-0.25, 0.1, 1], liverBox, 1], ["臍帯と胎盤", [0.12, 0.1, 1], cordBox, 1], ["頭と腕", [0.1, 0.06, 1], upperBox, 1.15], ["胸とおなか", [0.04, 0.08, 1], trunkBox, 1.1], ["斜め", [0.5, 0.18, 0.85], whole, 1.05]],
    follow: [0, 3, 2, 5, 1, 4, 6, 6],
    zoom: 1,
    clear: [box(fo, [3.4, 3.4, 2])],
    dots: { capacity, radius: 0.0026, style: "cells" },
    picks: {
      placenta: ["胎盤", "placenta"], "umbilical-vein": ["臍静脈（酸素の多い血液）", "umbilical-vein"], "umbilical-arteries": ["臍動脈（2本）", "umbilical-arteries"], cord: ["臍帯（臍静脈1本・臍動脈2本をゼリーのような組織が包む）"], clamp: ["臍帯クリップ"],
      "ductus-venosus": ["静脈管（臍静脈 → 下大静脈）", "ductus-venosus"], liver: ["肝臓", "liver"], portal: ["肝臓の中の静脈"], "inferior-vena-cava": ["下大静脈", "inferior-vena-cava"],
      "superior-vena-cava": ["上大静脈", "superior-vena-cava"], myo: ["心臓の壁"], septum: ["心房中隔"], "foramen-ovale": ["卵円孔（右心房 → 左心房）", "foramen-ovale-of-heart"], flap: ["卵円孔の弁（一次中隔）", "foramen-ovale-of-heart"],
      "pulmonary-trunk": ["肺動脈幹", "pulmonary-trunk"], "ductus-arteriosus": ["動脈管（肺動脈 → 大動脈）", "ductus-arteriosus"], "pulmonary-arteries": ["肺動脈"],
      "pulmonary-veins": ["肺静脈", "pulmonary-veins"], aorta: ["大動脈", "aorta"], "head-arteries": ["頭・腕へ行く動脈"], "leg-arteries": ["脚へ行く動脈"], lung: ["肺", "lung"], brain: ["脳", "cerebrum"], kidney: ["腎臓", "kidney"],
    },
    update(u: number, dt: number, ctx: { dots: Dots | null }) {
      // 1周の終わり（REWIND の間）に、生まれた後の形から次の周の胎児の形へゆっくり戻す（一瞬で戻すと、胎盤・肺・弁が跳んで見えた）
      const rewind = 1 - smoothstep(REWIND[0], REWIND[1], u);
      const b0 = birthState(u);
      const b = { cord: b0.cord * rewind, lungs: b0.lungs * rewind, foramen: b0.foramen * rewind, ductus: b0.ductus * rewind, after: b0.after * rewind };

      // 心臓の拍動
      const beat = (u * BEATS) % 1;
      const state = heartState(cycle, beat);
      heart.pose(beat, state.open);
      amount.ra = state.caR * 0.6;
      amount.la = state.caL * 0.6;
      amount.rv = state.cvR * 0.6;
      amount.lv = state.cvL * 0.6;
      heart.warm(amount);
      const roomSat = (id: keyof typeof ROOMS) => lerp(ROOMS[id][0], ROOMS[id][1], b.lungs);
      for (const [vessel, key] of [[1, "svc"], [2, "ivc"], [4, "pv-r"], [5, "aao"], [6, "pt"]] as const) {
        const s = SATURATION[key];
        heart.tone(vessel, satColor(lerp(s[1], s[3], b.lungs), color));
      }
      // 卵円孔の弁: 胎児では右心房からの流れに押されて左心房の側へなびき、生まれると中隔に押しつけられて閉じる
      flapMove.shift(0, shift);
      foramen.position.set(hole[0] + shift[0], hole[1] + shift[1], hole[2] + shift[2]);
      const flutter = 0.12 * Math.sin(beat * Math.PI * 2);
      flap.morphTargetInfluences![0] = lerp(0.82 + flutter, 0, b.foramen);
      // 卵円孔の説明の間だけ、手前の大動脈と上大静脈を透かす
      const look = (i: number) => smoothstep(FETAL_SPANS[i].from - 0.004, FETAL_SPANS[i].from + 0.014, u) * (1 - smoothstep(FETAL_SPANS[i].to - 0.014, FETAL_SPANS[i].to + 0.004, u));
      uniforms.uPeek.value = 0.026 * Math.max(look(2), look(6), smoothstep(FETAL_SPANS[7].from - 0.004, FETAL_SPANS[7].from + 0.014, u) * rewind);
      root.localToWorld(uniforms.uHole.value.set(...fo));

      // 血管の色と、閉じる短絡
      uniforms.uBorn.value = b.lungs;
      uniforms.uCord.value = b.cord;
      const shut = (key: string, amount: number) => {
        uniforms.uShut.value[extras.streams.indexOf(key)] = amount;
      };
      shut("da", b.ductus);
      for (const key of ["uv", "dv"]) shut(key, b.after);
      for (const key of ["ua-r", "ua-l"]) shut(key, b.after * 0.8);
      cordVein.color.set("#c02c30").lerp(color.set("#6d3038"), b.cord);
      cordArtery.color.set("#5b46b4").lerp(color.set("#5a3040"), b.cord);
      clamp.visible = b.cord > 0.02;
      clamp.scale.setScalar(Math.max(0.01, smoothstep(0, 0.6, b.cord)));

      // 肺: つぶれて小さく暗い赤 → 空気が入って広がり、うすい桃色に。広がったあとは息に合わせて少し動く
      const breath = 0.025 * b.after * Math.sin(u * 24 * 2.1);
      for (const { side, mesh, material } of lungs) {
        const size = 3.6 * (1 + 0.42 * b.lungs + breath);
        mesh.scale.set(size * 0.92, size, size * 1.02);
        mesh.position.set(side * (7.2 - 0.3 * b.lungs), 0.8 - 0.4 * b.lungs, 2.6 + 0.8 * b.lungs);
        material.color.set("#8f4a52").lerp(color.set("#f0aeb4"), b.lungs);
        material.opacity = 0.62 - 0.14 * b.lungs;
      }

      // 残るものの名前
      foTag.text = b.foramen > 0.5 ? "卵円窩（卵円孔が閉じた跡）" : "卵円孔";
      foTag.note = b.foramen > 0.5 ? undefined : "右心房 → 左心房";
      daTag.text = b.ductus > 0.5 ? "動脈管索（動脈管が閉じた跡）" : "動脈管";
      daTag.note = b.ductus > 0.5 ? undefined : "肺動脈 → 大動脈";
      dvTag.text = b.after > 0.5 ? "静脈管索" : "静脈管";
      uvTag.text = b.after > 0.5 ? "肝円索（臍静脈の跡）" : "臍静脈";
      uvTag.note = b.after > 0.5 ? undefined : "酸素の多い血液";
      uvTag.at = b.cord > 0.5 ? middle("uv", 0.4) : middle("cord-uv", 0.42);
      uaTag.text = b.after > 0.5 ? "臍動脈索（臍動脈の跡）" : "臍動脈（2本）";
      lungTag.text = b.lungs > 0.5 ? "肺（広がって血液が流れる）" : "肺（つぶれている）";
      placentaTag.text = b.cord > 0.6 ? "" : "胎盤"; // 臍帯を切ったあとは、胎盤と一緒に札も消える
      chamberTags.forEach((t, i) => {
        const id = (["ra", "la", "rv", "lv"] as const)[i];
        t.at = spot(id);
      });

      // 粒
      const dots = ctx.dots;
      if (!dots) return { count: 0 };
      let k = 0;
      const step = Math.min(dt, 0.1);
      const put = (x: number, y: number, z: number, size: number, lit = 0) => {
        dots.position[k * 3] = x * 0.01;
        dots.position[k * 3 + 1] = y * 0.01;
        dots.position[k * 3 + 2] = z * 0.01;
        dots.color[k * 3] = color.r;
        dots.color[k * 3 + 1] = color.g;
        dots.color[k * 3 + 2] = color.b;
        dots.size[k] = size;
        dots.glow[k] = lit;
        k++;
      };
      for (const s of streams) {
        const key = FLOW_OF[s.key] ?? s.key;
        const [before, born] = FETAL_FLOWS[key];
        const rate = lerp(before, born, b.lungs);
        const speed = (rate * s.share * flowScale) / s.width;
        const length = s.line.length || 1;
        const sat = satOf(s.key);
        const gone = s.closes ? b[s.closes] : 0;
        const visible = rate < 0.5 ? 0 : 1 - gone;
        for (const dot of s.dots) {
          dot.f = (dot.f + (speed * step) / length) % 1;
          const at = dot.f * length;
          s.line.at(at, tmp);
          if (s.move) {
            const i = s.line.indexAt(at);
            const [index, weight] = s.move.at(i);
            moveBy(s.move.points, index, weight);
            tmp[0] += turned.x;
            tmp[1] += turned.y;
            tmp[2] += turned.z;
          }
          const f = lerp(s.span[0], s.span[1], dot.f);
          satColor(lerp(lerp(sat[0], sat[1], f), lerp(sat[2], sat[3], f), b.lungs), color).multiplyScalar(1.25);
          const fade = Math.min(1, dot.f / 0.06, (1 - dot.f) / 0.06);
          put(tmp[0] + dot.aside[0] * s.spread, tmp[1] + dot.aside[1] * s.spread, tmp[2] + dot.aside[2] * s.spread, visible * Math.max(0.35, fade) * dot.scale * (s.spread < 0.12 ? 0.72 : 1));
        }
      }
      for (const room of rooms) {
        room.phase = (room.phase + step * 0.35) % 1;
        room.slots.shift(room.slot, shift);
        const p = room.slots.points[room.slot];
        turned.set(p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]).applyMatrix4(HEART);
        satColor(roomSat(room.chamber), color).multiplyScalar(1.25);
        put(turned.x, turned.y, turned.z, room.scale * smoothstep(0, 0.2, room.phase) * (1 - smoothstep(0.8, 1, room.phase)));
        if (room.phase + step * 0.35 >= 1) room.slot = (room.slot + 97) % room.slots.points.length;
      }
      // 1滴（胎児の区分の間だけ）
      const leg = FETAL_SPANS.findIndex((span) => u >= span.from && u < span.to);
      if (leg >= 0 && leg < tracerLines.length) {
        const span = FETAL_SPANS[leg];
        const t = (u - span.from) / (span.to - span.from);
        tracerLines[leg].at(t * tracerLines[leg].length, tmp);
        satColor([lerp(0.6, 0.85, smoothstep(0, 0.35, t)), lerp(0.83, 0.7, t), 0.68, lerp(0.65, 0.42, smoothstep(0.45, 0.7, t)), 0.52, 0.57][leg], color);
        put(tmp[0], tmp[1], tmp[2], 2.1, 1);
      } else put(0, 0, 0, 0);
      return { count: k };
    },
  };
}
