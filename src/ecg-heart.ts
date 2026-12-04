import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ECG_HEART_GLB } from "./ecg-heart-file";
import type { Vec3 } from "./landmarks";

/**
 * 心電図モニターの「本物の形の心臓」（docs/心電図の見せ方.md「模型」。形は scripts/ecg/heart.py・heart.mjs）。
 * BodyParts3D の心臓を四腔断面で切った下の半分（上前から見る）と、上の半分のガラスの輪郭・房室弁・刺激伝導系。
 * 点ごとに、心房・心室の興奮の時刻（0〜1）と縮む量を持っていて、色と形は GPU で毎フレーム決める。
 * 単位は cm（呼ぶ側が 0.01 倍して体の大きさにする）。体の向きのまま（x 本人の左・y 上・z 前）
 */

/** 心室の興奮の広がり方（scripts/ecg/heart.py の MAP_ORDER） */
export type HeartMap = "normal" | "rbbb" | "lbbb" | "wpw" | "ectopic" | "escape";
export type AtrialPaint = "sinus" | "af" | "flutter";
export type InjuryPaint = "inferior" | "anterior" | "old-inferior" | "old-anterior";

/** その瞬間の心臓（秒） */
export interface HeartFrame {
  /** モニターの時刻（心房細動のゆらぎ・心房粗動の回り方に使う） */
  time: number;
  atria: AtrialPaint;
  /** 今の P 波の始まりからの時刻（無ければ null）と、P 波の長さ */
  pRel: number | null;
  pDur: number;
  /** 心房が房室結節の方から逆向きに興奮する（発作性上室頻拍。模式） */
  pReverse?: boolean;
  /** 心室がばらばらにふるえる（心室細動） */
  fib?: boolean;
  /** 心房粗動: 回った回数（心房の拍数 × 時刻） */
  flutter: number;
  /** 今の拍の心室の広がり方。期外収縮・補充調律の拍は ectopic・escape */
  map: HeartMap;
  /** 今の拍の QRS の始まりからの時刻（無ければ null）、QRS の長さ、T 波の始まりと終わり（QRS の始まりから） */
  vRel: number | null;
  qrsDur: number;
  tOn: number;
  tOff: number;
  /** 刺激伝導系の火花: いちばん近い（今か次の）伝わる拍の QRS の始まりからの時刻。無ければ null */
  condRel: number | null;
  condMap: HeartMap;
  condQrs: number;
  injury: InjuryPaint | null;
  /** 縮み（0〜1） */
  atrium: number;
  ventricle: number;
  avn: "pass" | "block" | null;
}

/** 札を置く所（cm） */
export type HeartSpot = "ra" | "la" | "rv" | "lv" | "san" | "avn" | "his" | "rbb" | "lbb" | "purkinje" | "kent" | "ectopic" | "escape";

export interface RealHeart {
  root: THREE.Group;
  spots: Record<HeartSpot, Vec3>;
  /** 心臓からカメラへの向き（四腔断面の法線。上前） */
  view: Vec3;
  paint(frame: HeartFrame): void;
}

interface Extras {
  move: number;
  plane: { point: Vec3; normal: Vec3 };
  maps: HeartMap[];
  norm: Record<HeartMap, [number, number]>;
  wpwLead: number;
  flutter: { center: Vec3; axis: Vec3 };
  tags: Record<HeartSpot, Vec3>;
}

let loading: Promise<{ scene: THREE.Group; extras: Extras }> | null = null;

function loadGlb(): Promise<{ scene: THREE.Group; extras: Extras }> {
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${ECG_HEART_GLB}`)
    .then((gltf) => ({ scene: gltf.scene, extras: gltf.scene.userData as Extras }))
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** 量子化された位置・法線（KHR_mesh_quantization）を、部品の行列ごと float の cm に直す */
function bake(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const a = attribute as THREE.BufferAttribute;
    if (name === "position" || name === "normal") {
      const out = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) {
        out[i * 3] = a.getX(i);
        out[i * 3 + 1] = a.getY(i);
        out[i * 3 + 2] = a.getZ(i);
      }
      geometry.setAttribute(name, new THREE.BufferAttribute(out, 3));
    } else geometry.setAttribute(name, a);
  }
  geometry.setIndex(source.index);
  mesh.updateMatrix();
  geometry.applyMatrix4(mesh.matrix);
  geometry.computeBoundingSphere();
  return geometry;
}

const MAP_INDEX: Record<HeartMap, number> = { normal: 0, rbbb: 1, lbbb: 2, wpw: 3, ectopic: 4, escape: 5 };
const INJURY_INDEX: Record<InjuryPaint, number> = { anterior: 1, inferior: 2, "old-anterior": 3, "old-inferior": 4 };
const ATRIA_INDEX: Record<AtrialPaint, number> = { sinus: 0, af: 1, flutter: 2 };

/** 心房・心室の興奮の色（心筋とガラスの輪郭で同じ決め方）。excite 0〜1・front 0〜1 を返す */
const EXCITE_GLSL = /* glsl */ `
uniform float uTime;
uniform int uAtria;
uniform vec2 uP;
uniform float uPRev;
uniform float uFib;
uniform vec3 uFlutterC;
uniform vec3 uFlutterE1;
uniform vec3 uFlutterE2;
uniform float uFlutter;
uniform vec4 uV;
uniform int uInjury;
varying float vVT;
varying float vAT;
varying float vRegion;
varying float vFlags;
varying vec3 vModel;

bool heartAtrial() {
  int r = int(vRegion + 0.5);
  return r == 0 || r == 1 || r == 5;
}

bool heartInjured(out bool old) {
  int f = int(vFlags + 0.5);
  old = uInjury >= 3;
  if (uInjury == 1 || uInjury == 3) return (f & 1) != 0;
  if (uInjury == 2 || uInjury == 4) return (f & 2) != 0;
  return false;
}

vec2 heartExcite() {
  float excite = 0.0;
  float front = 0.0;
  if (heartAtrial()) {
    int r = int(vRegion + 0.5);
    if (uAtria == 1) {
      // 心房細動: あちこちが細かくばらばらに明滅する
      float v = sin(vModel.x * 1.7 + uTime * 41.0) + sin(vModel.y * 2.3 - uTime * 37.0) + sin((vModel.x - vModel.z) * 1.1 + uTime * 29.0);
      excite = v > 1.1 ? 0.85 : 0.0;
    } else if (uAtria == 2) {
      // 心房粗動: 右心房の中を、三尖弁輪のまわりに帯が回る（左心房は受け身に少し）
      if (r == 0 || r == 5) {
        vec3 d = vModel - uFlutterC;
        float a = atan(dot(d, uFlutterE2), dot(d, uFlutterE1)) / 6.2831853;
        float k = fract(a - uFlutter);
        excite = k < 0.22 ? 1.0 : 0.0;
        front = k < 0.04 ? 1.0 : 0.0;
      } else {
        float k = fract(uFlutter);
        excite = k > 0.3 && k < 0.55 ? 0.55 : 0.0;
      }
    } else if (uP.x >= 0.0) {
      // P 波: 洞房結節から広がる。先端は広がる時間の 1/4 ほどの幅の帯で、後ろへなじむ（今伝わっている所）
      float spread = uP.y * 0.92;
      // 発作性上室頻拍: 房室結節の方（洞房結節から遠い所）から逆向きに（模式）
      float reach = (uPRev > 0.5 ? 1.0 - vAT : vAT) * spread;
      if (uP.x >= reach) {
        excite = uP.x < uP.y ? 1.0 : clamp(1.0 - (uP.x - uP.y) / 0.15, 0.0, 1.0);
        front = 1.0 - smoothstep(0.0, max(0.018, spread * 0.24), uP.x - reach);
      }
    }
  } else {
    bool old;
    bool hurt = heartInjured(old);
    if (uFib > 0.5) {
      // 心室細動: 心室のあちこちが、ばらばらに小さく明滅する（心房細動より大きくゆっくりした波）
      float v = sin(vModel.x * 0.9 + uTime * 23.0) + sin(vModel.y * 1.3 - uTime * 19.0) + sin((vModel.x + vModel.z) * 0.7 + uTime * 17.0);
      excite = v > 0.9 ? 0.9 : 0.0;
      front = v > 1.6 ? 0.7 : 0.0;
    } else if (uV.x > -5.0 && !(hurt && old)) {
      float t0 = vVT * uV.y;
      if (uV.x >= t0) {
        front = 1.0 - smoothstep(0.0, max(0.016, uV.y * 0.24), uV.x - t0);
        if (uV.x < uV.z) excite = 1.0;
        else if (uV.x < uV.w) excite = 1.0 - (uV.x - uV.z) / (uV.w - uV.z);
      }
    }
  }
  return vec2(excite, front);
}
`;

const VARYINGS_VERTEX = /* glsl */ `
attribute vec4 _va;
attribute vec4 _vb;
attribute vec4 _info;
attribute vec4 _dv;
attribute vec4 _da;
uniform vec2 uContract;
uniform float uMove;
uniform vec4 uSelA;
uniform vec2 uSelB;
varying float vVT;
varying float vAT;
varying float vRegion;
varying float vFlags;
varying float vAo;
varying vec3 vModel;
`;

const VARYINGS_ASSIGN = /* glsl */ `
vVT = dot(_va, uSelA) + dot(_vb.xy, uSelB);
vAT = _vb.z;
vAo = _vb.w;
vRegion = _info.x;
vFlags = _info.y;
vModel = position;
`;

const MOVE = /* glsl */ `transformed += (_dv.xyz * uContract.y + _da.xyz * uContract.x) * uMove;`;

/** 刺激伝導系の光り方（glow 通ったあと・tip 今通っている所・blocked 塞がった所）。副伝導路を出さないときは false */
const COND_GLSL = /* glsl */ `
uniform vec4 uCond;
uniform vec4 uCond2;
uniform float uKent;
varying vec3 vN;
varying vec3 vView;
varying vec3 vCond;
bool condLight(out float glow, out float tip, out bool blocked) {
  int branch = int(vCond.x + 0.5);
  float ms = vCond.y;
  float along = vCond.z;
  glow = 0.0;
  tip = 0.0;
  blocked = false;
  if (branch == 8 && uKent < 0.5) return false;
  float rel = uCond.x;
  if (branch == 1) {
    // 洞房結節: P 波の初めに光る
    if (uCond2.w >= 0.0) { tip = 1.0 - smoothstep(0.0, 0.05, uCond2.w); glow = 1.0 - smoothstep(0.03, 0.12, uCond2.w); }
  } else if (branch == 2) {
    if (uCond2.z > 1.5) blocked = true;
    else if (uCond2.z > 0.5) glow = 1.0;
  } else if (rel > -5.0) {
    if (branch == 3) {
      // 房室束: QRS の 45 ms 前から 5 ms 前まで
      float f = (rel + 0.045) / 0.04;
      tip = 1.0 - smoothstep(0.0, 0.25, abs(along - f));
      glow = f > along && rel < uCond.y ? 1.0 : 0.0;
    } else if (branch == 8) {
      float f = (rel + 0.014) / 0.014;
      tip = 1.0 - smoothstep(0.0, 0.3, abs(along - f));
      glow = f > along && rel < uCond.y ? 1.0 : 0.0;
    } else {
      // 脚・プルキンエ線維: 心筋と同じ物差し（その広がり方の時刻の 0〜1 × QRS の長さ）
      bool right = branch == 4 || branch == 6;
      int block = int(uCond2.y + 0.5);
      bool off = (block == 1 && right) || (block == 2 && !right);
      float at = ((ms + uCond2.x) - uCond.z) / (uCond.w - uCond.z) * uCond.y;
      if (off && ((branch == 4 || branch == 5) && along > 0.3 || branch == 6 || branch == 7)) {
        // 塞がった脚の先と、その先のプルキンエ線維は光らない
        blocked = (branch == 4 || branch == 5) && along < 0.42 && rel >= at;
      } else {
        tip = 1.0 - smoothstep(0.0, 0.016, abs(rel - at));
        glow = rel >= at && rel < uCond.y + 0.03 ? 1.0 : 0.0;
      }
    }
  }
  return true;
}
`;

/** 心筋の材質の色（光の計算の中で使うので線形の値。#c4675d・切り口 #d98c7f・興奮 #ffd23f・興奮の先端 #fff6c8・急性の梗塞 #8e44ad・瘢痕 #a29d96） */
const COLORS_GLSL = /* glsl */ `
const vec3 HEART_MUSCLE = vec3(0.552, 0.136, 0.109);
const vec3 HEART_CUT = vec3(0.693, 0.262, 0.216);
const vec3 HEART_EXCITED = vec3(1.0, 0.644, 0.050);
const vec3 HEART_FRONT = vec3(1.0, 0.922, 0.578);
const vec3 HEART_ACUTE = vec3(0.270, 0.058, 0.418);
const vec3 HEART_SCAR = vec3(0.361, 0.337, 0.305);
`;
/** ガラスの輪郭は光の計算を通さずに画面の色で書く */
const GHOST_GLSL = /* glsl */ `
const vec3 GHOST_BASE = vec3(0.93, 0.80, 0.76);
const vec3 GHOST_EXCITED = vec3(1.0, 0.82, 0.25);
const vec3 GHOST_FRONT = vec3(1.0, 0.96, 0.78);
`;

export async function loadRealHeart(): Promise<RealHeart> {
  const { scene, extras } = await loadGlb();
  const root = new THREE.Group();
  const p = extras.flutter;
  const axis = new THREE.Vector3(...p.axis).normalize();
  const e1 = new THREE.Vector3(0, 1, 0).cross(axis).normalize();
  const e2 = axis.clone().cross(e1);
  // どの材質も同じ値を見る（毎フレーム1回書きかえる）
  const uniforms = {
    uTime: { value: 0 },
    uAtria: { value: 0 },
    uP: { value: new THREE.Vector2(-1, 0.1) },
    uPRev: { value: 0 },
    uFib: { value: 0 },
    uFlutterC: { value: new THREE.Vector3(...p.center) },
    uFlutterE1: { value: e1 },
    uFlutterE2: { value: e2 },
    uFlutter: { value: 0 },
    uV: { value: new THREE.Vector4(-10, 0.1, 0.2, 0.4) },
    uInjury: { value: 0 },
    uContract: { value: new THREE.Vector2(0, 0) },
    uMove: { value: extras.move },
    uSelA: { value: new THREE.Vector4(1, 0, 0, 0) },
    uSelB: { value: new THREE.Vector2(0, 0) },
    // 刺激伝導系: x 今か次の伝わる拍の QRS の始まりからの時刻（s。無ければ -10）・y QRS の長さ・z 時刻の 0〜1 の始め（ms）・w 終わり（ms）
    uCond: { value: new THREE.Vector4(-10, 0.1, 0, 100) },
    // x 遅らせる ms（WPW）・y 塞がった脚（1 右・2 左）・z 房室結節（0 なし・1 通す・2 止める）・w P 波の始まりからの時刻（s）
    uCond2: { value: new THREE.Vector4(0, 0, 0, -1) },
    uKent: { value: 0 },
    // 実際の時計（秒。光の輪の明滅。モニターの時刻はスローで遅くなるので別に持つ）
    uNow: { value: 0 },
  };

  const muscle = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.55, metalness: 0 });
  muscle.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VARYINGS_VERTEX}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${MOVE}\n${VARYINGS_ASSIGN}`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${COLORS_GLSL}\n${EXCITE_GLSL}\nvarying float vAo;`)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
{
  int f = int(vFlags + 0.5);
  bool cut = (f & 4) != 0;
  vec3 col = cut ? HEART_CUT : HEART_MUSCLE;
  vec2 ex = heartExcite();
  col = mix(col, HEART_EXCITED, 0.62 * ex.x);
  col = mix(col, HEART_FRONT, 0.92 * ex.y);
  bool old;
  if (!heartAtrial() && heartInjured(old)) col = mix(col, old ? HEART_SCAR : HEART_ACUTE, old ? 0.78 : 0.55);
  // くぼみの奥は暗く（切り口は平らなので暗くしない）
  col *= cut ? 1.0 : mix(0.42, 1.0, vAo);
  diffuseColor.rgb = col;
  totalEmissiveRadiance += HEART_EXCITED * 0.16 * ex.x + HEART_FRONT * 0.85 * ex.y;
}`);
  };

  const valve = new THREE.MeshStandardMaterial({ color: "#f3eadb", roughness: 0.45, metalness: 0 });
  valve.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VARYINGS_VERTEX}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${MOVE}\n${VARYINGS_ASSIGN}`);
  };

  // 上の半分: 輪郭だけ光るガラス（興奮すると黄色く）
  const ghost = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
${VARYINGS_VERTEX}
varying vec3 vN;
varying vec3 vView;
void main() {
  vec3 transformed = position;
  ${MOVE}
  ${VARYINGS_ASSIGN}
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vN = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
${GHOST_GLSL}
${EXCITE_GLSL}
varying vec3 vN;
varying vec3 vView;
void main() {
  float rim = 1.0 - abs(dot(normalize(vN), normalize(vView)));
  vec2 ex = heartExcite();
  vec3 col = mix(GHOST_BASE, GHOST_EXCITED, ex.x);
  col = mix(col, GHOST_FRONT, ex.y);
  float a = pow(rim, 2.2) * (0.42 + 0.4 * ex.x) + 0.035 + 0.12 * ex.x + 0.22 * ex.y;
  gl_FragColor = vec4(col, a);
}`,
  });

  // 刺激伝導系: ふだんは金色、興奮が通る所は白く光り、通ったあとは黄色。塞がった所は赤
  const conductionVertex = (push: boolean) => /* glsl */ `
${VARYINGS_VERTEX}
attribute vec4 _cond;
varying vec3 vN;
varying vec3 vView;
varying vec3 vCond;
void main() {
  vec3 transformed = position;
  ${MOVE}
  ${push ? "transformed += normal * HALO_PUSH;" : ""}
  vCond = vec3(_cond.x, _cond.y / 10.0, _cond.z / 1000.0);
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vN = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
  const conduction = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: conductionVertex(false),
    fragmentShader: /* glsl */ `
${COND_GLSL}
void main() {
  float glow;
  float tip;
  bool blocked;
  if (!condLight(glow, tip, blocked)) discard;
  vec3 base = vec3(0.86, 0.62, 0.05);
  vec3 lit = vec3(1.0, 0.86, 0.3);
  vec3 spark = vec3(1.0, 0.99, 0.88);
  vec3 red = vec3(1.0, 0.25, 0.22);
  float rim = abs(dot(normalize(vN), normalize(vView)));
  vec3 col = mix(base * (0.7 + 0.3 * rim), lit, glow * 0.85);
  col = mix(col, spark, tip);
  if (blocked) col = red;
  gl_FragColor = vec4(col, 1.0);
}`,
  });

  // 光の輪: 合図が今通っている所だけ、管より太く、心筋を透かして光る（足し算で重ねる）。
  // 房室結節は待っている間ゆっくり明滅し、止めているときは赤く光る
  const halo = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `#define HALO_PUSH 0.16\n${conductionVertex(true)}`,
    fragmentShader: /* glsl */ `
uniform float uNow;
${COND_GLSL}
void main() {
  float glow;
  float tip;
  bool blocked;
  if (!condLight(glow, tip, blocked)) discard;
  int branch = int(vCond.x + 0.5);
  float soft = pow(abs(dot(normalize(vN), normalize(vView))), 1.6);
  float pulse = 0.55 + 0.45 * sin(uNow * 7.0);
  float a = tip;
  vec3 col = vec3(1.0, 0.95, 0.72);
  if (branch == 2 && glow > 0.5) a = max(a, 0.75 * pulse);
  if (blocked) { col = vec3(1.0, 0.3, 0.25); a = max(a, 0.6 + 0.3 * pulse); }
  if (a < 0.02) discard;
  gl_FragColor = vec4(col * a * soft, 1.0);
}`,
  });

  for (const child of [...scene.children]) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const geometry = bake(mesh);
    const name = mesh.name;
    const material = name === "myo" ? muscle : name === "ghost" ? ghost : name === "conduction" ? conduction : valve;
    const part = new THREE.Mesh(geometry, material);
    part.name = name;
    // 形は GPU で動かすので、動かす前の箱で切ると端が欠けることがある
    part.frustumCulled = false;
    part.userData.pick = false;
    if (name === "ghost") part.renderOrder = 8;
    if (name === "conduction") part.renderOrder = 6;
    root.add(part);
    if (name === "conduction") {
      const glow = new THREE.Mesh(geometry, halo);
      glow.name = "conduction-halo";
      glow.frustumCulled = false;
      glow.userData.pick = false;
      glow.renderOrder = 9;
      root.add(glow);
    }
  }

  const norm = extras.norm;
  return {
    root,
    spots: extras.tags,
    view: extras.plane.normal,
    paint(frame) {
      uniforms.uTime.value = frame.time;
      uniforms.uNow.value = performance.now() / 1000;
      uniforms.uAtria.value = ATRIA_INDEX[frame.atria];
      uniforms.uP.value.set(frame.pRel ?? -1, Math.max(0.05, frame.pDur));
      uniforms.uPRev.value = frame.pReverse ? 1 : 0;
      uniforms.uFib.value = frame.fib ? 1 : 0;
      uniforms.uFlutter.value = frame.flutter;
      const k = MAP_INDEX[frame.map];
      uniforms.uSelA.value.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0, k === 3 ? 1 : 0);
      uniforms.uSelB.value.set(k === 4 ? 1 : 0, k === 5 ? 1 : 0);
      uniforms.uV.value.set(frame.vRel ?? -10, Math.max(0.04, frame.qrsDur), frame.tOn, Math.max(frame.tOn + 0.05, frame.tOff));
      uniforms.uInjury.value = frame.injury ? INJURY_INDEX[frame.injury] : 0;
      uniforms.uContract.value.set(frame.atrium, frame.ventricle);
      const conducts = frame.condMap !== "ectopic" && frame.condMap !== "escape";
      const range = norm[frame.condMap === "wpw" ? "wpw" : frame.condMap] ?? norm.normal;
      uniforms.uCond.value.set(conducts && frame.condRel !== null ? frame.condRel : -10, Math.max(0.04, frame.condQrs), range[0], range[1]);
      uniforms.uCond2.value.set(
        frame.condMap === "wpw" ? extras.wpwLead : 0,
        frame.condMap === "rbbb" ? 1 : frame.condMap === "lbbb" ? 2 : 0,
        frame.avn === "pass" ? 1 : frame.avn === "block" ? 2 : 0,
        frame.atria === "sinus" && !frame.pReverse && frame.pRel !== null ? frame.pRel : -1,
      );
      uniforms.uKent.value = frame.condMap === "wpw" ? 1 : 0;
    },
  };
}
