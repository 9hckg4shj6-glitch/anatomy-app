import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { Vec3 } from "../landmarks";
import { CONDUCTION, smoothCyclic, type CardiacCycle, type Chamber, type ValveKey } from "../motions";
import { HEARTBEAT_GLB } from "./heartbeat-file";
import { noiseVolume } from "./tissue";

/**
 * 拍動する心臓（docs/拍動する心臓.md。形と動きは scripts/heartbeat/）。
 * BodyParts3D の心臓を、4つの部屋と左室流出路が見える面で切った下の半分と、上の半分のガラスの輪郭・4つの弁・腱索・大血管・
 * 冠状動脈・刺激伝導系。点ごとに「心室の収縮 V・心房の収縮 A・ねじれ T」で動く量と、縮みきったときの面の向き・興奮の時刻を持ち、
 * 形と色は GPU で毎フレーム決める。単位は cm。体の向きのまま（x 本人の左・y 上・z 前）
 */

type FlowId = "svc" | "ivc" | "tv" | "pt" | "rpa" | "lpa" | "lspv" | "lipv" | "rspv" | "ripv" | "mv" | "aorta" | "desc" | "bct" | "lcca" | "lsa";
export type BeatSpot = "ra" | "la" | "rv" | "lv" | "mitral" | "tricuspid" | "aortic" | "pulmonary" | "san" | "avn" | "his" | "rbb" | "lbb" | "purkinje"
  | "svc" | "ivc" | "pt" | "aorta" | "pv" | "apex" | "bachmann";

interface Moving {
  /** 動かす前の点（cm。x, y, z の並び） */
  p: number[];
  V: number[];
  A: number[];
}

export interface BeatExtras {
  move: number;
  openMove: number;
  plane: { point: Vec3; normal: Vec3 };
  region: Record<"RA" | "LA" | "RV" | "LV" | "IVS" | "IAS", number>;
  atriaMs: number;
  /** 房室束の初めから、心室の筋がいちばん早く・いちばん遅く興奮するまで（ms） */
  ventMs: [number, number];
  axis: Vec3;
  /** 部屋の容積（mL）。[V の 0〜1 の5段][A の 0〜1 の3段] */
  volume: Record<Chamber, number[][]>;
  tags: Record<BeatSpot, Vec3>;
  flow: Record<FlowId | `slot:${Chamber}`, Moving>;
}

/** その瞬間の動きの量（0〜1）: 心室の収縮・心房の収縮・ねじれ */
export interface Beat {
  v: number;
  a: number;
  twist: number;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** 並び rows（0〜1 を等しく分けた所の値）の x の所の値 */
const along = (rows: number[], x: number): number => {
  const f = clamp01(x) * (rows.length - 1);
  const i = Math.min(rows.length - 2, Math.floor(f));
  return rows[i] + (rows[i + 1] - rows[i]) * (f - i);
};

/** 部屋の容積（mL）: 動きの量 v・a のとき */
export function chamberVolume(extras: BeatExtras, chamber: Chamber, v: number, a: number): number {
  const table = extras.volume[chamber];
  return along(table[0].map((_, k) => along(table.map((row) => row[k]), v)), a);
}

/** f が減っていく関数のとき、f(x) = target になる x（0〜1 の外なら端） */
function solve(f: (x: number) => number, target: number): number {
  let lo = 0;
  let hi = 1;
  if (target >= f(0)) return 0;
  if (target <= f(1)) return 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * 心周期の容積の曲線から、時刻ごとの動きの量を求める。
 * 心室: 左心室の容積（拡張末期 0〜収縮末期 1）が曲線どおりになる V。心房: 左右の心房の容積が曲線どおりになる A の平均
 * （心房が縮むときのほか、房室弁が開いて血液が心室へ移る間も小さくなる）。ねじれ: 心室の筋の張り（収縮末期に最大で、等容性弛緩期に急に戻る）
 */
export function beatSeries(cycle: CardiacCycle, extras: BeatExtras): (u: number) => Beat {
  const range = (list: number[]): [number, number] => [Math.min(...list), Math.max(...list)];
  const rest = (chamber: Chamber): [number, number] => {
    // 心房の容積は、心室が縮みきって心房がゆるんだとき最大、心室がゆるんで心房が縮みきったとき最小
    const atrium = chamber === "la" || chamber === "ra";
    return atrium ? [chamberVolume(extras, chamber, 0, 1), chamberVolume(extras, chamber, 1, 0)] : [chamberVolume(extras, chamber, 1, 0), chamberVolume(extras, chamber, 0, 0)];
  };
  const scaled = (chamber: Chamber) => {
    const [min, max] = range(cycle.volume[chamber]);
    const [low, high] = rest(chamber);
    return cycle.volume[chamber].map((v) => low + ((v - min) / (max - min)) * (high - low));
  };
  const lv = scaled("lv");
  const v = lv.map((target) => solve((x) => chamberVolume(extras, "lv", x, 0), target));
  const atria = (["la", "ra"] as const).map((chamber) => scaled(chamber).map((target, i) => solve((x) => chamberVolume(extras, chamber, v[i], x), target)));
  // もとの計算は心房が約 40 ms で縮みきって急なので、前後 5 点（25 ms）でならす
  const n = v.length;
  const both = v.map((_, i) => (atria[0][i] + atria[1][i]) / 2);
  const a = both.map((_, i) => [-2, -1, 0, 1, 2].reduce((sum, k) => sum + both[(i + k + n) % n], 0) / 5);
  const peak = Math.max(...cycle.activation.lv);
  return (u) => ({ v: clamp01(smoothCyclic(v, u)), a: clamp01(smoothCyclic(a, u)), twist: clamp01(smoothCyclic(cycle.activation.lv, u) / peak) });
}

/** 心臓とともに動く点の列（血液の道・部屋の中の置き場） */
export class MovingPoints {
  readonly points: Vec3[];
  constructor(private readonly source: Moving, private readonly beat: Beat) {
    this.points = Array.from({ length: source.p.length / 3 }, (_, i) => source.p.slice(i * 3, i * 3 + 3) as Vec3);
  }

  /** i 番目（端数は次の点との間）の、今の動いた量 */
  shift(i: number, out: Vec3): void {
    const { V, A } = this.source;
    const n = this.points.length;
    const k = Math.min(n - 1, Math.floor(i));
    const j = Math.min(n - 1, k + 1);
    const f = i - k;
    for (let c = 0; c < 3; c++) {
      out[c] = (V[k * 3 + c] * (1 - f) + V[j * 3 + c] * f) * this.beat.v + (A[k * 3 + c] * (1 - f) + A[j * 3 + c] * f) * this.beat.a;
    }
  }
}

export interface BeatHeart {
  root: THREE.Group;
  /** 画面に入れる大きさの目安（切った心筋） */
  body: THREE.Object3D;
  /** 札で隠したくない所（4つの弁） */
  valves: THREE.Object3D[];
  extras: BeatExtras;
  spots: Record<BeatSpot, Vec3>;
  /** 切り口の正面（心臓からカメラへの向き） */
  view: Vec3;
  beat: Beat;
  /** 動きの量を決める（この後 beat・flow の点も動く） */
  pose(u: number, open: Record<ValveKey, number>): void;
  /** 肺循環・体循環の大血管の濃さ（1 がふだん） */
  fade(pulmonary: number, systemic: number): void;
  /** 縮んでいる部屋を温かい色に（0〜1） */
  warm(amount: Record<Chamber, number>): void;
  /** 興奮の波（刺激伝導系の場面）。u は1拍の中の位置 */
  excite(u: number): void;
  flow(id: FlowId | `slot:${Chamber}`): MovingPoints;
  /** タップした所の名前: 部品と点から、部屋・血管・弁の ID */
  nameAt(id: string, point: Vec3): string | null;
  /** 大血管の血液の色（胎児循環。番号は VESSEL_NAMES） */
  tone(vessel: number, color: THREE.Color): void;
  /** その点にいちばん近い心筋と一緒に動く点（胎児の卵円孔の弁） */
  near(point: Vec3): MovingPoints;
  /** 心房中隔（切り口の上の真ん中・右心房から左心房への向き） */
  septum(): { center: Vec3; normal: Vec3 };
}

let loading: Promise<{ scene: THREE.Group; extras: BeatExtras }> | null = null;
function loadGlb(): Promise<{ scene: THREE.Group; extras: BeatExtras }> {
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${HEARTBEAT_GLB}`)
    .then((gltf) => ({ scene: gltf.scene, extras: gltf.scene.userData as BeatExtras }))
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** 量子化された位置・法線を、部品の行列ごと float の cm に直す（ほかの値はそのまま使い回す） */
function bake(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
    if (name !== "position" && name !== "normal") {
      geometry.setAttribute(name, attribute);
      continue;
    }
    const out = new Float32Array(attribute.count * 3);
    for (let i = 0; i < attribute.count; i++) out.set([attribute.getX(i), attribute.getY(i), attribute.getZ(i)], i * 3);
    geometry.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  geometry.setIndex(mesh.geometry.index);
  mesh.updateMatrix();
  geometry.applyMatrix4(mesh.matrix);
  geometry.computeBoundingSphere();
  return geometry;
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 _mv;
attribute vec4 _ma;
attribute vec4 _mt;
attribute vec4 _nv;
attribute vec4 _info;
#ifdef BEAT_VALVE
attribute vec4 _open;
uniform float uOpenMove;
uniform vec4 uOpen;
#endif
uniform vec3 uBeat;
uniform float uMove;
varying float vAo;
varying float vTime;
varying float vSd;
varying float vRegion;
varying float vCut;
varying float vK1;
varying float vK2;
varying vec3 vModel;
vec3 beatShift() {
  vec3 d = (_mv.xyz * uBeat.x + _ma.xyz * uBeat.y + _mt.xyz * uBeat.z) * uMove;
#ifdef BEAT_VALVE
  // 1 僧帽弁・2 三尖弁・3 大動脈弁・4 肺動脈弁
  int k = int(_info.z + 0.5);
  float o = k == 1 ? uOpen.x : k == 2 ? uOpen.y : k == 3 ? uOpen.z : uOpen.w;
  d += _open.xyz * uOpenMove * o;
#endif
  return d;
}
vec3 beatNormal(vec3 n) { return normalize(mix(n, _nv.xyz, uBeat.x)); }
`;
const VERTEX_ASSIGN = /* glsl */ `
vAo = _mv.w;
vTime = _ma.w;
vSd = _mt.w * 10.0;
vRegion = _info.x;
vCut = _info.y;
vK1 = _info.z;
vK2 = _info.w;
vModel = position;
`;

/** 興奮の波: excite 興奮している（0〜1）・front いま届いた所（0〜1）。心房は P 波、心室は QRS と T 波 */
const EXCITE_GLSL = /* glsl */ `
uniform vec4 uAtria;
uniform vec4 uVent;
varying float vTime;
varying float vRegion;
varying float vK2;
vec2 beatExcite() {
  // x 興奮の始まりからの時刻（ms。無ければ負）・y 広がる長さ・z さめ始め・w さめ終わり
  vec4 e = vK2 > 127.5 ? uAtria : uVent;
  float at = vTime * e.y;
  if (e.x < at) return vec2(0.0);
  float band = e.y * 0.2;
  return vec2(1.0 - smoothstep(e.z, e.w, e.x), 1.0 - smoothstep(0.0, band, e.x - at));
}
`;

/** 色（光の計算の中で使う線形の値） */
const COLOR_GLSL = /* glsl */ `
const vec3 MUSCLE = vec3(0.500, 0.098, 0.074);
const vec3 MUSCLE_CUT = vec3(0.640, 0.190, 0.145);
const vec3 WARM = vec3(0.930, 0.300, 0.055);
const vec3 EXCITED = vec3(1.0, 0.600, 0.040);
const vec3 FRONT = vec3(1.0, 0.900, 0.520);
const vec3 FAT = vec3(0.780, 0.560, 0.260);
`;

/**
 * 筋のすじ: つなぎ目の無いむらを、筋の線維の向きに沿って5か所で平均する（向きに沿ってのび、直角の向きには細かいすじになる）。
 * 左心室の壁の線維は、外側で左巻き・真ん中で輪・内側で右巻きのらせん。形の外側・内側は法線が長軸から離れる向きかで見分ける
 */
const FIBRE_GLSL = /* glsl */ `
uniform mediump sampler3D uNoise;
uniform vec3 uAxis;
uniform vec3 uCore;
varying vec3 vModel;
varying vec3 vFlat;
float fibre(bool cut) {
  vec3 r = vModel - uCore;
  vec3 out3 = normalize(r - uAxis * dot(r, uAxis) + 1e-4);
  vec3 ring = normalize(cross(uAxis, out3));
  float side = cut ? 0.0 : (dot(vFlat, out3) > 0.0 ? 1.0 : -1.0);
  vec3 f = normalize(ring - uAxis * side * 1.15);
  float s = 0.0;
  for (int i = -3; i <= 3; i++) s += texture(uNoise, (vModel + f * float(i) * 0.055) * 0.8).r;
  // 7つの平均なので、むらの幅は元の 1/√7 ほど。くっきりさせてから返す
  return clamp((s / 7.0 - 0.5) * 2.2, -0.5, 0.5);
}
`;

/** 刺激伝導系の光: glow 通ったあと・tip いま通っている所 */
const COND_GLSL = /* glsl */ `
uniform vec4 uCond;
varying vec3 vCond;
varying vec3 vN;
varying vec3 vView;
void condLight(out float glow, out float tip) {
  // uCond: x 洞房結節の興奮からの時刻・y 房室結節の興奮からの時刻・z 房室束の初めからの時刻（ms）・w 房室結節で待つ長さ
  int branch = int(vCond.x + 0.5);
  glow = tip = 0.0;
  if (branch == 1) {
    tip = uCond.x >= 0.0 ? 1.0 - smoothstep(0.0, 60.0, uCond.x) : 0.0;
    glow = uCond.x >= 0.0 ? 1.0 - smoothstep(60.0, 160.0, uCond.x) : 0.0;
  } else if (branch == 2) {
    glow = uCond.y >= 0.0 ? 1.0 - smoothstep(uCond.w, uCond.w + 40.0, uCond.y) : 0.0;
    tip = glow * (0.45 + 0.35 * sin(uCond.y * 0.14));
  } else if (branch >= 8) {
    float at = vCond.y;
    tip = uCond.x >= 0.0 ? 1.0 - smoothstep(0.0, 14.0, abs(uCond.x - at)) : 0.0;
    glow = uCond.x >= at ? 1.0 - smoothstep(90.0, 170.0, uCond.x) : 0.0;
  } else {
    tip = uCond.z >= -8.0 ? 1.0 - smoothstep(0.0, 9.0, abs(uCond.z - vCond.y)) : 0.0;
    glow = uCond.z >= vCond.y ? 1.0 - smoothstep(110.0, 220.0, uCond.z) : 0.0;
  }
}
`;

/** 興奮がさめ始める・さめ終わるまで（ms。心房は P 波の始まりから、心室は QRS の始まりから。心室のさめる間が T 波） */
const ATRIA_FADE: [number, number] = [120, 220];
const VENT_FADE: [number, number] = [230, 370];

/** u のときの、洞房結節・房室結節・房室束の初めが興奮してからの時刻（ms。まだなら負） */
export function excitement(u: number, period: number): { atria: number; node: number; his: number } {
  const since = (from: number): number => {
    const t = (((u - from) % 1) + 1) % 1;
    return (t > 0.85 ? t - 1 : t) * period * 1000;
  };
  return { atria: since(CONDUCTION.san), node: since(CONDUCTION.avn), his: since(CONDUCTION.his) };
}

/** 部屋・血管の番号 → 名前 */
const REGION_NAMES = ["ra", "la", "rv", "lv", "ivs", "ias"];
const VESSEL_NAMES: Record<number, string> = { 1: "svc", 2: "ivc", 4: "rspv", 5: "aorta", 6: "pt" };
const VALVE_NAMES: Record<number, string> = { 1: "mitral-valve", 2: "tricuspid-valve", 3: "aortic-valve", 4: "pulmonary-valve" };
const BRANCH_NAMES: Record<number, string> = {
  1: "sinuatrial-node", 2: "atrioventricular-node", 3: "atrioventricular-bundle", 4: "right-bundle-branch", 5: "left-bundle-branch", 6: "purkinje-fibers", 7: "purkinje-fibers", 8: "internodal", 9: "internodal",
};

export async function loadBeatHeart(cycle: CardiacCycle, options: { conduction?: boolean; fetal?: { hole: number } } = {}): Promise<BeatHeart> {
  const conduction = !!options.conduction;
  const { scene, extras } = await loadGlb();
  const root = new THREE.Group();
  const beat: Beat = { v: 0, a: 0, twist: 0 };
  const lv = extras.tags.lv;
  const uniforms = {
    uBeat: { value: new THREE.Vector3() },
    uMove: { value: extras.move },
    uOpenMove: { value: extras.openMove },
    uOpen: { value: new THREE.Vector4() },
    uWarm: { value: new THREE.Vector4() },
    uAtria: { value: new THREE.Vector4(-1, extras.atriaMs, 1, 2) },
    uVent: { value: new THREE.Vector4(-1, extras.ventMs[1] - extras.ventMs[0], 1, 2) },
    uCond: { value: new THREE.Vector4(-1, -1, -99, 80) },
    uNoise: { value: noiseVolume() },
    uAxis: { value: new THREE.Vector3(...extras.axis).normalize() },
    uCore: { value: new THREE.Vector3(...lv) },
    uGlow: { value: conduction ? 1 : 0 },
    uFade: { value: new THREE.Vector2(1, 1) },
    // 大血管の血液の色（番号ごと。ふだんは動脈血の赤と静脈血の青）
    uTone: { value: Array.from({ length: 7 }, (_, k) => k === 4 || k === 5 ? new THREE.Color(0.6, 0.05, 0.045) : k === 6 ? new THREE.Color(0.085, 0.125, 0.56) : new THREE.Color(0.06, 0.135, 0.56)) },
    // 心房中隔に開ける穴（胎児の卵円孔）: 真ん中と半径
    uHole: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const patchVertex = (shader: THREE.WebGLProgramParametersWithUniforms, extraHead = "", extraAssign = "") => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_HEAD}\n${extraHead}`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nobjectNormal = beatNormal(objectNormal);")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\ntransformed += beatShift();\n${VERTEX_ASSIGN}\n${extraAssign}`);
  };

  // 心筋: 濡れた面の照り（クリアコート）と筋のすじ
  const muscle = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.52, metalness: 0, clearcoat: 0.32, clearcoatRoughness: 0.38 });
  muscle.onBeforeCompile = (shader) => {
    patchVertex(shader, "varying vec3 vFlat;", "vFlat = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${COLOR_GLSL}\n${EXCITE_GLSL}\n${FIBRE_GLSL}\nvarying float vAo;\nvarying float vCut;\nvarying float vK1;\nuniform vec4 uWarm;\nuniform vec4 uHole;`)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
if (uHole.w > 0.0 && distance(vModel, uHole.xyz) < uHole.w) discard;
{
  bool cut = vCut > 0.5;
  int r = int(vRegion + 0.5);
  float fib = fibre(cut);
  vec3 col = cut ? MUSCLE_CUT : MUSCLE;
  // 縮んでいる部屋を温かい色に（中隔は左心室と一緒に縮む）
  float w = r == 0 ? uWarm.x : r == 1 ? uWarm.y : r == 2 ? uWarm.z : r == 5 ? max(uWarm.x, uWarm.y) : uWarm.w;
  col = mix(col, WARM, w * (cut ? 0.3 : 0.2));
  totalEmissiveRadiance += WARM * 0.05 * w;
  float fat = cut ? 0.0 : vK1 / 255.0;
  col = mix(col, FAT, 0.62 * fat);
  col *= 1.0 + fib * (cut ? 0.34 : 0.5) * (1.0 - 0.6 * fat);
  vec2 ex = beatExcite();
  col = mix(col, EXCITED, 0.6 * ex.x);
  col = mix(col, FRONT, 0.9 * ex.y);
  col *= cut ? 1.0 : mix(0.34, 1.0, vAo);
  diffuseColor.rgb = col;
  totalEmissiveRadiance += EXCITED * 0.12 * ex.x + FRONT * 0.42 * ex.y;
}`);
  };

  const valve = new THREE.MeshPhysicalMaterial({ color: "#f1dfc8", roughness: 0.62, metalness: 0, clearcoat: 0.08, clearcoatRoughness: 0.5, side: THREE.DoubleSide });
  valve.defines = { ...valve.defines, BEAT_VALVE: 1 };
  valve.onBeforeCompile = (shader) => {
    patchVertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vSd;\nvarying float vK1;")
      // 房室弁は心筋と同じ面で切る。動脈弁は3枚のポケットの形が分かるように全部見せる
      .replace("#include <color_fragment>", "#include <color_fragment>\nif (vK1 < 2.5 && vSd > 0.02) discard;\ndiffuseColor.a = vK1 > 3.5 ? 0.42 : 1.0;");
  };
  const chordae = valve.clone();
  chordae.color.set("#e3cfb0");
  chordae.onBeforeCompile = valve.onBeforeCompile;

  // 肺動脈弁は切り口より手前（右心室の出口）にあるので、後ろの大動脈弁・左心室が見えるように透かす
  const frontValve = valve.clone();
  frontValve.transparent = true;
  frontValve.depthWrite = false;
  frontValve.onBeforeCompile = valve.onBeforeCompile;

  // 大血管: 切る面より下は管の内側が見える不透明、上はガラスの輪郭
  const VESSEL_GLSL = /* glsl */ `
uniform vec3 uTone[7];
vec3 vesselLin() { return uTone[clamp(int(vK1 + 0.5), 0, 6)]; }`;
  const tube = (kind: "vessel" | "coronary" | "vein" | "ring") => {
    const material = new THREE.MeshPhysicalMaterial({
      color: kind === "ring" ? "#efe4cc" : "#ffffff", roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3, side: kind === "vessel" ? THREE.DoubleSide : THREE.FrontSide,
    });
    material.customProgramCacheKey = () => `heartbeat-${kind}`;
    material.onBeforeCompile = (shader) => {
      patchVertex(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying float vSd;\nvarying float vK1;\n${VESSEL_GLSL}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\nif (vSd > 0.0) discard;\n${
          kind === "vessel" ? "diffuseColor.rgb = vesselLin() * (gl_FrontFacing ? 1.0 : 0.4);"
          : kind === "coronary" ? "diffuseColor.rgb = vec3(0.66, 0.045, 0.035);" : kind === "vein" ? "diffuseColor.rgb = vec3(0.07, 0.13, 0.50);" : ""}`);
    };
    return material;
  };
  const glassVertex = /* glsl */ `
${VERTEX_HEAD}
varying vec3 vN;
varying vec3 vView;
void main() {
  ${VERTEX_ASSIGN}
  vec4 mv = modelViewMatrix * vec4(position + beatShift(), 1.0);
  vN = normalize(normalMatrix * beatNormal(normal));
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
  const glass = (color: string, strength: number, base: number, always = false) => new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, vertexShader: glassVertex,
    fragmentShader: /* glsl */ `
${EXCITE_GLSL}
varying float vSd;
varying float vK1;
varying vec3 vN;
varying vec3 vView;
uniform float uGlow;
uniform vec2 uFade;
void main() {
  ${always ? "" : "if (vSd <= 0.0) discard;"}
  float rim = 1.0 - abs(dot(normalize(vN), normalize(vView)));
  int k = int(vK1 + 0.5);
  vec3 col = ${color};
  float a = pow(rim, 2.4) * ${strength.toFixed(2)} + ${base.toFixed(3)};
  ${always ? `vec2 ex = uGlow > 0.5 ? beatExcite() : vec2(0.0);
  col = mix(mix(col, vec3(1.0, 0.74, 0.2), ex.x), vec3(1.0, 0.95, 0.72), ex.y);
  a += ex.x * 0.06 + ex.y * 0.18;` : ""}
  ${always ? "" : "a *= k == 4 || k == 6 ? uFade.x : uFade.y;"}
  gl_FragColor = vec4(col, a);
}`,
  });
  const arterialRim = "vec3(0.86, 0.22, 0.20)";
  const venousRim = "vec3(0.26, 0.38, 0.82)";
  const vesselGlass = glass(`(k == 4 || k == 5) ? ${arterialRim} : ${venousRim}`, 0.62, 0.05);
  const ghost = glass("vec3(0.80, 0.42, 0.36)", 0.34, 0.012, true);

  // 刺激伝導系: 管と、いま通っている所だけの光の輪
  const condVertex = (push: number) => glassVertex
    .replace("varying vec3 vN;", "attribute vec4 _cond;\nvarying vec3 vCond;\nvarying vec3 vN;")
    .replace("vec4 mv =", "vCond = vec3(_cond.x, _cond.y / 10.0, _cond.z / 1000.0);\n  vec4 mv =")
    .replace("position + beatShift()", `position + beatShift() + normal * ${push.toFixed(2)}`);
  const cable = new THREE.ShaderMaterial({
    uniforms, vertexShader: condVertex(0),
    fragmentShader: /* glsl */ `
${COND_GLSL}
void main() {
  float glow;
  float tip;
  condLight(glow, tip);
  // 結節間路・バッハマン束は、はっきりした束ではないので細く控えめに
  float rim = abs(dot(normalize(vN), normalize(vView)));
  vec3 col = mix(vec3(0.80, 0.52, 0.04) * (0.62 + 0.38 * rim), vec3(1.0, 0.80, 0.22), glow * 0.85);
  gl_FragColor = vec4(mix(col, vec3(1.9, 1.75, 1.3), tip), 1.0);
}`,
  });
  const halo = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, vertexShader: condVertex(0.14),
    fragmentShader: /* glsl */ `
${COND_GLSL}
void main() {
  float glow;
  float tip;
  condLight(glow, tip);
  if (tip < 0.02) discard;
  gl_FragColor = vec4(vec3(1.0, 0.86, 0.5) * tip * pow(abs(dot(normalize(vN), normalize(vView))), 1.6), 1.0);
}`,
  });

  let body: THREE.Object3D = root;
  const picks = new Map<string, THREE.BufferGeometry>();
  const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, order: number, pick: boolean) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    // 形は GPU で動かすので、動かす前の箱で切らない
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.userData.pick = pick ? name : false;
    root.add(mesh);
    return mesh;
  };
  const HIDDEN = conduction ? /leaflets|cusps|chordae/ : /^conduction$/;
  for (const child of [...scene.children] as THREE.Mesh[]) {
    if (!child.isMesh || HIDDEN.test(child.name)) continue;
    const geometry = bake(child);
    picks.set(child.name, geometry);
    const name = child.name;
    if (name === "myo") body = add(name, geometry, muscle, 0, true);
    else if (name === "ghost") add(name, geometry, ghost, 8, false);
    else if (name === "vessels") {
      add(name, geometry, tube("vessel"), 0, true);
      // 胎児の大血管は、動脈管をつないだ別の形（src/motion-models/fetal.ts）
      if (!options.fetal) add(`${name}-glass`, geometry, vesselGlass, 7, false);
    } else if (name === "coronary" || name === "cardiac-veins") add(name, geometry, tube(name === "coronary" ? "coronary" : "vein"), 0, true);
    else if (name.endsWith("ring")) add(name, geometry, tube("ring"), 0, false);
    else if (name === "conduction") {
      add(name, geometry, cable, 6, true);
      add(`${name}-halo`, geometry, halo, 9, false);
    } else if (name === "pulmonary-cusps") add(name, geometry, frontValve, 7, true);
    else add(name, geometry, name.endsWith("chordae") ? chordae : valve, 0, true);
  }

  const near = (point: Vec3): MovingPoints => {
    const { position, _mv, _ma } = picks.get("myo")!.attributes;
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < position.count; i++) {
      const d = (position.getX(i) - point[0]) ** 2 + (position.getY(i) - point[1]) ** 2 + (position.getZ(i) - point[2]) ** 2;
      if (d < best) [best, at] = [d, i];
    }
    const moved = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => [a.getX(at), a.getY(at), a.getZ(at)].map((v) => v * extras.move);
    return new MovingPoints({ p: [...point], V: moved(_mv), A: moved(_ma) }, beat);
  };
  /** 心房中隔の切り口の真ん中と、面に直角の向き（右心房 → 左心房） */
  const septum = (): { center: Vec3; normal: Vec3 } => {
    const { position, _info } = picks.get("myo")!.attributes;
    const rim: THREE.Vector3[] = [];
    for (let i = 0; i < position.count; i++) if (Math.round(_info.getX(i)) === extras.region.IAS && _info.getY(i) > 0.5) rim.push(new THREE.Vector3().fromBufferAttribute(position, i));
    const center = rim.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(rim.length);
    // 切り口は細長い帯なので、そのいちばん長い向きと、切る面に直角の向きの両方に直角な向きが中隔の表の向き
    let long = new THREE.Vector3(1, 0, 0);
    for (let k = 0; k < 24; k++) long = rim.reduce((sum, p) => { const d = p.clone().sub(center); return sum.addScaledVector(d, d.dot(long)); }, new THREE.Vector3()).normalize();
    const normal = new THREE.Vector3().crossVectors(long, new THREE.Vector3(...extras.plane.normal)).normalize();
    if (normal.dot(new THREE.Vector3(...extras.tags.la).sub(new THREE.Vector3(...extras.tags.ra))) < 0) normal.negate();
    return { center: center.toArray(), normal: normal.toArray() };
  };
  if (options.fetal) {
    const { center } = septum();
    uniforms.uHole.value.set(...center, options.fetal.hole);
  }

  const series = beatSeries(cycle, extras);
  const flows = new Map<string, MovingPoints>();
  return {
    root, body, extras, beat, near, septum,
    tone(vessel, color) {
      uniforms.uTone.value[vessel].copy(color);
    },
    valves: root.children.filter((part) => /leaflets|cusps/.test(part.name)),
    spots: extras.tags,
    view: extras.plane.normal,
    pose(u, open) {
      Object.assign(beat, series(u));
      uniforms.uBeat.value.set(beat.v, beat.a, beat.twist);
      uniforms.uOpen.value.set(open.mi, open.ti, open.ao, open.po);
    },
    fade(pulmonary, systemic) {
      uniforms.uFade.value.set(pulmonary, systemic);
    },
    warm(amount) {
      uniforms.uWarm.value.set(amount.ra, amount.la, amount.rv, amount.lv);
    },
    excite(u) {
      const ms = excitement(u, cycle.period);
      uniforms.uAtria.value.set(ms.atria, extras.atriaMs, ATRIA_FADE[0], ATRIA_FADE[1]);
      uniforms.uVent.value.set(ms.his - extras.ventMs[0], extras.ventMs[1] - extras.ventMs[0], VENT_FADE[0], VENT_FADE[1]);
      uniforms.uCond.value.set(ms.atria, ms.node, ms.his, (CONDUCTION.his - CONDUCTION.avn) * cycle.period * 1000);
    },
    flow(id) {
      let points = flows.get(id);
      if (!points) flows.set(id, (points = new MovingPoints(extras.flow[id], beat)));
      return points;
    },
    nameAt(id, point) {
      const geometry = picks.get(id);
      if (!geometry) return null;
      const position = geometry.attributes.position.array;
      let best = Infinity;
      let at = 0;
      for (let i = 0; i < position.length; i += 3) {
        const d = (position[i] - point[0]) ** 2 + (position[i + 1] - point[1]) ** 2 + (position[i + 2] - point[2]) ** 2;
        if (d < best) [best, at] = [d, i / 3];
      }
      const info = geometry.attributes._info;
      if (id === "myo") return REGION_NAMES[info.getX(at)] ?? null;
      if (id === "vessels") return VESSEL_NAMES[info.getZ(at)] ?? null;
      if (id === "conduction") return BRANCH_NAMES[geometry.attributes._cond.getX(at)] ?? null;
      if (id === "coronary" || id === "cardiac-veins") return id;
      if (id.endsWith("chordae")) return "chordae-tendineae";
      return VALVE_NAMES[info.getZ(at)] ?? null;
    },
  };
}
