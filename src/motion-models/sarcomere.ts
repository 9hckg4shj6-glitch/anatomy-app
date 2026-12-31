import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import type { Dots } from "../viewer";
import { random, smoothstep } from "./common";
import type { Parts } from "./parts";
import type { SchematicModel, SchematicTagSpec } from "./schematic";
import { noiseVolume } from "./tissue";

/**
 * 動きの図鑑「骨格筋の収縮（滑走説）」の模型（docs/骨格筋と胎児循環.md）。形は scripts/sarcomere/（分子は PDB の実測構造）。
 * 筋原線維の1つのサルコメア（Z線〜Z線）と両どなりを、長さは 1 µm＝10 cm、分子の太さと並びは 1 nm＝0.0864 cm で立体にする（x が筋の長さの向き）。
 * つまり分子どうしの大きさ・六角格子の並びは本物の比のままで、長さの向きだけ約9分の1に短くしてある（細いフィラメント1本のアクチンは 42 個）。
 * ミオシン頭部は、運動ドメインがアクチンに固定され、レバーアームだけが約 70° 振れて細いフィラメントを約 10 nm 引く。
 * 興奮 → T管 → 筋小胞体から Ca²⁺ → トロポニンに結合 → トロポミオシンがずれる → 頭部が結合 → 首振り → ATP で離れる → 構え直す、
 * Ca²⁺ が筋小胞体へ戻ると弛緩する、を1周で見せる。時間は分子の速さではなく、順番が分かるように引き延ばした模式
 */

const REST = 26; // サルコメアの長さ（cm＝0.1 µm）。弛緩 2.6 µm
const SHORT = 20; // 縮んだ長さ 2.0 µm
const THICK = 8; // 太いフィラメントの半分の長さ（A帯 1.6 µm）
const THIN = 10; // 細いフィラメントの長さ（Z線から 1.0 µm）
/** T管の x（A帯と I帯の境）と、その両側の終末槽までの間 */
const TRIAD = 7.93;
const CISTERN = 0.87;
/** レバーアームの振れ（首振りの前。首振りの後が 0） */
const COCKED = THREE.MathUtils.degToRad(-70);
/** 1回の首振りで滑る長さ（cm。約 10 nm）と、頭部の1周で滑る長さ（残りは離れて構え直す間に、ほかの頭部が引く） */
export const STROKE = 0.85;
const CYCLE = 1.5;
/** 離れているときのアクチンとのすき間（cm） */
const LIFT = 0.3;

/** 1周の中の出来事の時刻（0〜1） */
export const SARCOMERE_SPANS = [
  { key: "rest", from: 0, to: 0.1 },
  { key: "excite", from: 0.1, to: 0.2 },
  { key: "calcium", from: 0.2, to: 0.3 },
  { key: "bind", from: 0.3, to: 0.4 },
  { key: "stroke", from: 0.4, to: 0.7 },
  { key: "release", from: 0.7, to: 0.85 },
  { key: "relax", from: 0.85, to: 1 },
];

/** u の時点の Ca²⁺（0〜1）・頭部が結合できる度合い・サルコメアの長さ（cm） */
export function sarcomereState(u: number): { calcium: number; active: number; length: number; excite: number } {
  const calcium = smoothstep(0.19, 0.28, u) * (1 - smoothstep(0.7, 0.83, u));
  const active = smoothstep(0.27, 0.33, u) * (1 - smoothstep(0.72, 0.8, u));
  const shorten = smoothstep(0.38, 0.7, u) * (1 - smoothstep(0.86, 0.99, u));
  const excite = u >= 0.1 && u < 0.22 ? Math.sin(Math.PI * ((u - 0.1) / 0.12)) : 0;
  return { calcium, active, length: REST + (SHORT - REST) * shorten, excite };
}

export interface SarcomereExtras {
  nm: number;
  /** 太いフィラメントどうしの間（cm） */
  a: number;
  core: number;
  R: number;
  membrane: number;
  /** 太い・細いフィラメントの置き場（y, z） */
  thick: [number, number][];
  thin: [number, number][];
  /** 終末槽と T管の間の「足」の置き場（T管からの x、まわりの角度） */
  feet: [number, number][];
  /** 細いフィラメントの1反復（アクチン count 個）の回転（度）と長さ */
  repeat: { count: number; turn: number; rise: number };
  calcium: Vec3[];
  pivot: Vec3;
  tail: Vec3;
}

export interface HeadPose {
  /** アクチンに付いている度合い（0〜1） */
  attached: number;
  /** レバーアームの振れ（0 構えている〜1 振り終わった） */
  swing: number;
  /** 首振りの後の位置から、構えた位置まで戻った割合（0〜1。付いている間は swing の逆） */
  back: number;
  /** ATP が付いている度合い（離れる〜構え直す） */
  atp: number;
}

/**
 * 頭部1つの、滑った長さ slide（cm）での姿勢。first の頭部は滑りはじめる前から付いていて（少しずつずれる）、ほかは順に加わる。
 * 付いている間の振れは滑りと同じだけ進むので、頭部とアクチンはずれない
 */
export function headPose(slide: number, offset: number, first: boolean): HeadPose {
  const bound = STROKE / CYCLE;
  const phase = slide / CYCLE + (first ? offset * bound * 0.3 : -offset);
  if (phase < 0) return { attached: smoothstep(-0.09, 0, phase), swing: 0, back: 1, atp: 0 };
  const p = phase % 1;
  if (p < bound) return { attached: phase < 1 && first ? 1 : smoothstep(-0.001, 0.02, p), swing: p / bound, back: 1 - p / bound, atp: 0 };
  const t = (p - bound) / (1 - bound);
  const back = smoothstep(0.12, 0.78, t);
  return { attached: Math.max(1 - smoothstep(0, 0.16, t), smoothstep(0.84, 1, t)), swing: 1 - smoothstep(0.2, 0.7, t), back, atp: smoothstep(0, 0.1, t) * (1 - smoothstep(0.62, 0.8, t)) };
}

const HEAD_COLOR = { cocked: new THREE.Color("#e39a45"), bound: new THREE.Color("#d8402f"), atp: new THREE.Color("#efd052") };
const LEVER_COLOR = new THREE.Color("#d9a07a");

/** 興奮が膜の左の端から右の端まで走る間（u）と、T管を下りきるまでの長さ（u） */
const PULSE = { from: 0.1, to: 0.165, down: 0.05, left: -24, right: 24 };

export function buildSarcomere({ shapes, extras }: Parts<SarcomereExtras>): SchematicModel {
  const root = new THREE.Group();
  const rnd = random(11);
  const { repeat, core, R, membrane } = extras;
  const tags: SchematicTagSpec[] = [];
  // スマホでは出さない札（帯・フィラメント・頭部・Ca²⁺ は出す）
  const MINOR = new Set(["m-line", "tropomyosin", "troponin", "titin", "sr", "t-tubule", "length"]);
  const tag = (key: string, text: string, kind: string, at: Vec3, note?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at, note, minor: MINOR.has(key) };
    tags.push(t);
    return t;
  };

  // ---------------------------------------------------------------- 材質（ぬれたつや・奥ほど暗く・両どなりは暗がりへ消える）
  const uniforms = { uNoise: { value: noiseVolume() }, uU: { value: 0 }, uFade: { value: new THREE.Vector2(14, 21) }, uRelease: { value: 0 }, uTriads: { value: new THREE.Vector4() }, uZ: { value: REST / 2 } };
  type Look = "plain" | "sr" | "tubule" | "membrane" | "striped";
  const LOOK: Record<Look, string> = {
    plain: "",
    // 筋小胞体: Ca²⁺ を出す間、終末槽のそばが光る
    sr: `float near = 1.0 - smoothstep(0.4, 1.9, abs(abs(vAt.x) - ${TRIAD.toFixed(2)}));
  totalEmissiveRadiance += vec3(0.42, 0.62, 0.10) * near * uRelease;`,
    tubule: `float top = abs(vAt.x - vCentre) < 1.4 ? ${membrane.toFixed(2)} - vAt.y : 0.0;
  float ring = vAt.y < ${(R + 0.35).toFixed(2)} ? ${(membrane - R).toFixed(2)} + abs(atan(vAt.z - (${core.toFixed(2)}), vAt.y)) * ${R.toFixed(2)} : top;
  float t = (uU - pulseAt(vCentre)) / ${PULSE.down.toFixed(3)};
  float front = t * 24.0;
  float lit = exp(-pow((ring - front) / 3.2, 2.0)) * step(0.0, t) * (1.0 - smoothstep(0.95, 1.25, t));
  totalEmissiveRadiance += vec3(1.0, 0.72, 0.22) * lit * 1.5;`,
    // となりの筋原線維: 暗い A帯・明るい I帯・Z線・H帯の縞が、同じだけ縮む。細かなすじは筋フィラメントの並び
    striped: `float s = uZ * 2.0;
  float q = abs(mod(vAt.x + uZ, s) - uZ);
  vec3 grain = vec3(vRest.x * 0.05, atan(vRest.z, vRest.y) * 2.6, 0.5);
  float line = texture(uNoise, grain).r * 0.6 + texture(uNoise, grain * vec3(1.7, 2.6, 1.0)).r * 0.4;
  float aBand = 1.0 - smoothstep(7.8, 8.15, q);
  float hBand = 1.0 - smoothstep(max(0.0, uZ - 10.2), max(0.02, uZ - 9.8), q);
  float zLine = smoothstep(uZ - 0.42, uZ - 0.22, q);
  vec3 band = mix(vec3(0.34, 0.24, 0.30), vec3(0.30, 0.075, 0.045), aBand);
  band = mix(band, vec3(0.42, 0.15, 0.09), hBand * aBand);
  band = mix(band, vec3(0.13, 0.10, 0.14), zLine);
  diffuseColor.rgb = band * 0.5 * (0.4 + 1.2 * line) * (1.0 - smoothstep(-13.0, -22.0, vAt.y)) * smoothstep(-16.0, -3.0, vAt.z);`,
    membrane: `for (int i = 0; i < 4; i++) if (length(vec2(vAt.x - uTriads[i], vAt.z - (${core.toFixed(2)}))) < 0.72) discard;
  float leaf = abs(vRest.y);
  vec3 p = vRest * 2.6;
  float heads = texture(uNoise, p * 0.31).r * 0.6 + texture(uNoise, p * 0.83).r * 0.4;
  // 切り口: 外と内の頭の層にはさまれた、尾の明るい層
  float tails = 1.0 - smoothstep(0.08, 0.13, leaf);
  float comb = 0.85 + 0.15 * sin(vRest.x * 46.0 + heads * 4.0);
  diffuseColor.rgb *= mix(0.72 + 0.56 * heads, 1.0, tails);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.62, 0.38) * comb, tails * 0.8);
  float d = vAt.x - mix(${PULSE.left.toFixed(1)}, ${PULSE.right.toFixed(1)}, (uU - ${PULSE.from.toFixed(3)}) / ${(PULSE.to - PULSE.from).toFixed(3)});
  float lit = (d < 0.0 ? exp(d / 4.5) : exp(-d * d / 0.5)) * smoothstep(${PULSE.from.toFixed(3)}, ${(PULSE.from + 0.008).toFixed(3)}, uU) * (1.0 - smoothstep(${PULSE.to.toFixed(3)}, ${(PULSE.to + 0.035).toFixed(3)}, uU));
  totalEmissiveRadiance += vec3(1.0, 0.70, 0.20) * lit * 1.25;`,
  };
  const matter = (color: string, look: Look = "plain", more: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial => {
    const material = new THREE.MeshPhysicalMaterial({ color, roughness: 0.5, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.42, vertexColors: look !== "membrane", ...more });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nvarying vec3 vRest;\nvarying float vCentre;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vRest = position;
#ifdef USE_INSTANCING
vAt = (instanceMatrix * vec4(position, 1.0)).xyz;
vCentre = instanceMatrix[3][0];
#else
vAt = position;
vCentre = 0.0;
#endif`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
uniform mediump sampler3D uNoise;
uniform float uU;
uniform float uRelease;
uniform vec2 uFade;
uniform vec4 uTriads;
uniform float uZ;
varying vec3 vAt;
varying vec3 vRest;
varying float vCentre;
float pulseAt(float x) { return ${PULSE.from.toFixed(3)} + ${(PULSE.to - PULSE.from).toFixed(3)} * (x - (${PULSE.left.toFixed(1)})) / ${(PULSE.right - PULSE.left).toFixed(1)}; }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
{
  // 奥のものほど暗く（手前の並びが読めるように）
  ${look === "striped" ? "" : "diffuseColor.rgb *= mix(0.24, 1.0, smoothstep(-7.5, 0.6, vAt.z));"}
  ${LOOK[look]}
}`)
        .replace("#include <opaque_fragment>", "outgoingLight = mix(vec3(0.016, 0.018, 0.022), outgoingLight, 1.0 - smoothstep(uFade.x, uFade.y, abs(vAt.x)));\n#include <opaque_fragment>");
    };
    material.customProgramCacheKey = () => `sarcomere-${look}`;
    return material;
  };

  const everywhere = new THREE.Sphere(new THREE.Vector3(), 60);
  const place = new THREE.Matrix4();
  const many = (shape: string | THREE.BufferGeometry, material: THREE.Material, count: number, pick: string | false) => {
    const mesh = new THREE.InstancedMesh(typeof shape === "string" ? shapes.get(shape)! : shape, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.boundingSphere = everywhere;
    mesh.userData.pick = pick;
    root.add(mesh);
    return mesh;
  };
  /** 決まった向きのまま x だけ動く部品 */
  const slide = (mesh: THREE.InstancedMesh, xs: number[], stretch = 1, turned?: boolean[]) => {
    xs.forEach((x, i) => {
      place.makeScale(stretch * (turned?.[i] ? -1 : 1), 1, 1).setPosition(x, 0, 0);
      mesh.setMatrixAt(i, place);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };

  // ---------------------------------------------------------------- 太いフィラメント（真ん中と両どなり）
  const thickAt = extras.thick;
  const thick = many("thick", matter("#a4553a", "plain", { roughness: 0.56 }), thickAt.length * 3, "thick");
  const mLine = many("m-line", matter("#cbb894"), 3, "m-line");
  const zDisc = many("z-disc", matter("#8d7f8f", "plain", { roughness: 0.62 }), 2, "z-line");

  // ---------------------------------------------------------------- 細いフィラメント（アクチン・トロポミオシン・トロポニン）
  const REPEATS = 3;
  interface Strand { y: number; z: number; side: number; out: boolean; turn: number }
  const strands: Strand[] = [];
  extras.thin.forEach(([y, z], i) => {
    for (const side of [-1, 1]) for (const out of [false, true]) strands.push({ y, z, side, out, turn: ((i * 47) % 180) * (Math.PI / 180) });
  });
  const near = strands.filter((s) => !s.out && s.z > 0);
  const far = strands.filter((s) => s.out || s.z <= 0);
  const inner = strands.filter((s) => !s.out);
  const actinMat = matter("#5b86c9", "plain", { roughness: 0.46 });
  const actinNear = many("actin", actinMat, near.length * REPEATS, "actin");
  const actinFar = many("actin-far", actinMat, far.length * REPEATS, "actin");
  const tropoMat = matter("#8f63c4", "plain", { roughness: 0.4 });
  const tropo = many("tropomyosin", tropoMat, inner.length * REPEATS, "tropomyosin");
  const troponinMat = matter("#8c98a6", "plain", { roughness: 0.42 });
  const troponin = many("troponin", troponinMat, inner.length * REPEATS, "troponin");
  const spin = new THREE.Matrix4();
  /** 細いフィラメントの k 番目の反復の置き方。x が M線の側（out は反対）を向くよう、左右は回転で置く（分子は鏡に映さない） */
  const strandMatrix = (s: Strand, k: number, Z: number, turn: number, out: THREE.Matrix4) => {
    const facing = (s.out ? 1 : -1) * s.side; // +x へのびるなら 1
    out.makeRotationY(facing > 0 ? 0 : Math.PI).setPosition(s.side * Z, s.y, s.z);
    spin.makeRotationX(s.turn + turn + k * THREE.MathUtils.degToRad(repeat.turn)).setPosition(k * repeat.rise, 0, 0);
    return out.multiply(spin);
  };
  const layStrands = (mesh: THREE.InstancedMesh, list: Strand[], Z: number, turn = 0) => {
    let i = 0;
    for (const s of list) for (let k = 0; k < REPEATS; k++) mesh.setMatrixAt(i++, strandMatrix(s, k, Z, turn, place));
    mesh.instanceMatrix.needsUpdate = true;
  };

  // ---------------------------------------------------------------- タイチン（Ig ドメインの数珠。Z線から太いフィラメントの端まで）
  const titinGeo = (() => {
    const bead = new THREE.IcosahedronGeometry(0.115, 1);
    const parts: { p: THREE.Vector3; s: number }[] = [];
    for (let k = 0; k <= 44; k++) {
      const t = k / 44;
      const w = 0.2 * Math.sin(Math.PI * t);
      parts.push({ p: new THREE.Vector3(t, Math.cos(t * 40) * w, Math.sin(t * 40) * w), s: 1 });
    }
    return { bead, parts };
  })();
  const titinMat = matter("#d9c263", "plain", { vertexColors: false });
  const titinLines = thickAt.slice(0, 3).flatMap(([y, z]) => [[y + 0.42, z + 0.25], [y - 0.42, z + 0.25]]).flatMap(([y, z]) => [-1, 1].map((side) => ({ y, z, side })));
  const titin = many(titinGeo.bead, titinMat, titinLines.length * titinGeo.parts.length, "titin");

  // ---------------------------------------------------------------- ミオシン頭部（運動ドメイン・レバーアーム・尾の首）
  interface Head {
    side: number;
    /** 尾の付け根の、真ん中からの距離 */
    x: number;
    thin: [number, number];
    thick: [number, number];
    /** 細いフィラメントから太いフィラメントへの向き（yz） */
    d: [number, number];
    offset: number;
    first: boolean;
    seed: number;
  }
  const heads: Head[] = [];
  const reachTo = extras.a / Math.sqrt(3) + 0.05;
  thickAt.forEach((thickPos, i) => {
    extras.thin.forEach((thinPos, j) => {
      const dy = thickPos[0] - thinPos[0];
      const dz = thickPos[1] - thinPos[1];
      if (Math.hypot(dy, dz) > reachTo || thinPos[1] < -3) return;
      const base = Math.atan2(dz, dy);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          // 1つのミオシンに頭部は2つ。横に少しずらし、交代で付く
          const x = 1.75 + 0.62 * ((i + j * 2) % 3) + 1.86 * k;
          const o = rnd();
          for (const twin of [-1, 1]) {
            const angle = base + twin * 0.3;
            heads.push({ side, x: x + twin * 0.24, thin: thinPos, thick: thickPos, d: [Math.cos(angle), Math.sin(angle)], offset: (o + (twin > 0 ? 0.5 : 0)) % 1, first: twin > 0 ? o >= 0.5 : o < 0.62, seed: rnd() * 6.28 });
          }
        }
      }
    });
  });
  const isNear = (head: Head) => head.thick[1] > -1 && head.thin[1] > -1.3;
  heads.sort((p, q) => Number(isNear(q)) - Number(isNear(p)));
  const nearHeads = heads.filter(isNear).length;
  const headMat = matter("#ffffff", "plain", { roughness: 0.44 });
  const leverMat = matter("#ffffff", "plain", { roughness: 0.5 });
  const lod = (name: string, material: THREE.Material) => [many(name, material, nearHeads, "myosin-head"), many(`${name}-far`, material, heads.length - nearHeads, "myosin-head")];
  const motors = lod("motor", headMat);
  const levers = lod("lever", leverMat);
  for (const mesh of [...motors, ...levers]) for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, mesh === levers[0] || mesh === levers[1] ? LEVER_COLOR : HEAD_COLOR.cocked);
  const neckGeo = new THREE.CylinderGeometry(0.06, 0.075, 1, 7, 1, true);
  neckGeo.translate(0, 0.5, 0);
  const necks = many(neckGeo, matter("#b5654a", "plain", { vertexColors: false }), heads.length, "thick");

  // ---------------------------------------------------------------- 筋小胞体・T管・足・筋の膜
  const srMat = matter("#7fb0b4", "sr", { roughness: 0.55, clearcoat: 0.12 });
  const srA = many("sr-a", srMat, 3, "sr");
  const srI = many("sr-i", srMat, 2, "sr");
  const cistern = many("cistern", srMat, 4, "sr");
  const tubule = many("t-tubule", matter("#d8a184", "tubule"), 4, "t-tubule");
  const feet = many(new THREE.IcosahedronGeometry(0.17, 1), matter("#c9a24f", "plain", { vertexColors: false }), extras.feet.length * 4, "ryanodine");
  const sheet = new THREE.BoxGeometry(52, 0.42, 8.4, 130, 3, 21);
  {
    const p = sheet.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      p.setY(i, p.getY(i) + 0.16 * Math.sin(x * 0.42) + 0.12 * Math.sin(z * 0.9 + x * 0.23));
    }
    sheet.computeVertexNormals();
  }
  const sarcolemma = many(sheet, matter("#cf8f77", "membrane", { roughness: 0.78, clearcoat: 0, envMapIntensity: 0.6 }), 1, "sarcolemma");
  sarcolemma.setMatrixAt(0, place.makeTranslation(0, membrane - 0.2, -2.6));

  // となりの筋原線維（筋線維の中には、筋原線維が何本も束になって並ぶ）
  const cable = new THREE.CylinderGeometry(R - 0.5, R - 0.5, 60, 72, 1, true);
  cable.rotateZ(Math.PI / 2);
  const neighbor = many(cable, matter("#ffffff", "striped", { vertexColors: false, roughness: 0.7, clearcoat: 0.1 }), 1, "myofibril");
  neighbor.setMatrixAt(0, place.makeTranslation(0, -18.4, -5));

  // ---------------------------------------------------------------- 帯の目盛り（A帯・I帯・H帯）
  const TOP = membrane + 1.7;
  const bar = (color: string, y: number) => {
    const group = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.95, depthTest: false });
    const line = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 0.05), material);
    const ends = [-1, 1].map((k) => {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.05), material);
      end.userData.end = k;
      return end;
    });
    for (const part of [line, ...ends]) {
      part.renderOrder = 15;
      part.userData.pick = false;
      group.add(part);
    }
    group.position.set(0, y, 0);
    root.add(group);
    return (x: number, width: number) => {
      group.visible = width > 0.15;
      group.position.x = x;
      line.scale.x = Math.max(0.01, width);
      for (const end of ends) end.position.x = (end.userData.end * width) / 2;
    };
  };
  const aBar = bar("#e0814f", TOP + 1);
  const hBar = bar("#edc257", TOP);
  const iBars = [bar("#6f9be0", TOP + 1), bar("#6f9be0", TOP + 1)];
  aBar(0, THICK * 2);

  // 映す範囲（見えない箱）: 全体・頭部1つ・三つ組
  const frame = (at: Vec3, size: Vec3) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ visible: false }));
    box.position.set(...at);
    box.userData.pick = false;
    root.add(box);
    return box;
  };
  const whole = frame([0, 1.6, 0], [30, 23, 2]);
  const closeHeads = frame([4.6, 0.2, 1], [8.5, 5.5, 1]);
  const closeTriad = frame([TRIAD, 7.6, 0], [8, 9, 1]);

  // ---------------------------------------------------------------- 札
  const zTag = tag("z-line", "Z線", "organ", [0, -6.9, 1.4]);
  tag("m-line", "M線", "organ", [0, -5.9, 0.4]);
  tag("a-band", "A帯（変わらない）", "chamber", [0, TOP + 1.3, 0], "1.6 µm");
  const iTag = tag("i-band", "I帯", "chamber", [0, TOP + 1.3, 0]);
  const hTag = tag("h-band", "H帯", "valve", [0, TOP + 0.2, 0]);
  const actinTag = tag("actin", "アクチン（細いフィラメント）", "vessel", [0, 5.85, 1.6]);
  tag("myosin", "ミオシン（太いフィラメント）", "vessel", [-1, -3.9, 0.8]);
  const headTag = tag("head", "ミオシン頭部", "conduction", [0, 0, 0]);
  const tropoTag = tag("tropomyosin", "トロポミオシン", "note", [0, -5.85, 1.6]);
  const tnTag = tag("troponin", "トロポニン", "note", [0, -1.95, 1.9]);
  const titinTag = tag("titin", "タイチン（コネクチン）", "note", [0, 4.2, 0.6]);
  tag("sr", "筋小胞体", "organ", [-3.4, 8.4, -0.4]);
  tag("t-tubule", "T管", "organ", [TRIAD, 10, core + 0.3]);
  const caTag = tag("calcium", "Ca²⁺", "tracer", [CISTERN + TRIAD, 7.4, 0.8]);
  const lengthTag = tag("length", "サルコメア 2.6 µm", "note", [0, -9.4, 1]);

  // ---------------------------------------------------------------- 光る粒: Ca²⁺ と ATP
  const caSites = inner.flatMap((s) => Array.from({ length: REPEATS }, (_, k) => extras.calcium.map((c) => ({ s, k, c })))).flat();
  const CA = caSites.length;
  // 終末槽の輪の、いちばん近い所から出る（手前を切り取った縁より内側）
  const caHome = caSites.map(({ s, k }) => {
    const at = Math.abs(REST / 2 - (k + 0.5) * repeat.rise);
    const angle = Math.atan2(s.y + (rnd() - 0.5) * 3, Math.min(s.z - core, 2.4) + (rnd() - 0.7) * 3);
    const free = Math.max(THREE.MathUtils.degToRad(66), Math.abs(angle)) * (angle < 0 ? -1 : 1);
    return { x: s.side * (TRIAD + (at > TRIAD ? CISTERN : -CISTERN)), y: Math.sin(free) * (R - 0.5), z: core + Math.cos(free) * (R - 0.5), delay: rnd(), wander: rnd() * 6.28 };
  });
  const site = new THREE.Vector3();

  const matrix = new THREE.Matrix4();
  const basis = new THREE.Matrix4();
  const swing = new THREE.Matrix4();
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  const pivot = new THREE.Vector3(...extras.pivot);
  const leverTail = new THREE.Vector3(...extras.tail).sub(pivot);
  const tail = new THREE.Vector3();
  const from = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const color = new THREE.Color();
  const tailAt = (turn: number) => pivot.x + leverTail.x * Math.cos(turn) - leverTail.y * Math.sin(turn);
  /** 構えているとき・振り終わったときの、運動ドメインから見た尾の先の x */
  const readyTail = tailAt(COCKED);
  // 札を付ける頭部: 手前・右の上から3本目の細いフィラメントのもの
  const tagged = heads.findIndex((h) => h.side > 0 && h.x > 4.4 && h.thick[0] === 0 && h.thin[0] > 0 && h.thin[1] > 0 && h.first);
  const caLit = new THREE.Color("#c8f07c");
  const tropoLit = new THREE.Color("#cdaef0");

  return {
    root,
    tags,
    views: [["前", [0, 0.1, 1], whole, 1.06], ["斜め", [-0.55, 0.34, 0.8], whole, 1.02], ["頭部を大きく", [0.12, 0.1, 1], closeHeads, 1.15], ["T管と筋小胞体", [0.5, 0.4, 0.85], closeTriad, 1.05]],
    follow: [0, 3, 3, 2, 0, 2, 0],
    zoom: 1.06,
    dots: { capacity: CA + nearHeads, radius: 0.0021, style: "glow" },
    picks: {
      thick: ["太いフィラメント（ミオシン）"], "m-line": ["M線（M橋が太いフィラメントを結ぶ）"], actin: ["細いフィラメント（アクチン）"], tropomyosin: ["トロポミオシン"],
      troponin: ["トロポニン（Ca²⁺ が結合する）"], "z-line": ["Z線（Z帯。αアクチニンの網）"], titin: ["タイチン（コネクチン）"], "myosin-head": ["ミオシン頭部（クロスブリッジ）"],
      sr: ["筋小胞体（Ca²⁺ をためる）", "sarcoplasmic-reticulum"], "t-tubule": ["T管（横行小管）", "transverse-tubule"], sarcolemma: ["筋の膜（筋鞘）", "sarcolemma"],
      myofibril: ["となりの筋原線維（横紋: 暗い A帯と明るい I帯）", "striated-muscle"],
      ryanodine: ["リアノジン受容体（筋小胞体から Ca²⁺ を出す口）"],
    },
    update(u: number, _dt: number, ctx: { dots: Dots | null }) {
      const { calcium, active, length } = sarcomereState(u);
      const Z = length / 2;
      const slid = (REST - length) / 2;
      uniforms.uU.value = u;
      uniforms.uZ.value = Z;
      uniforms.uFade.value.set(Z + 2.5, Z + 9);
      uniforms.uRelease.value = smoothstep(0.17, 0.21, u) * (1 - smoothstep(0.3, 0.4, u)) * 0.8;

      // 並びの置き方: 真ん中のサルコメアの A帯は動かず、Z線・細いフィラメント・両どなりが寄る
      slide(zDisc, [-Z, Z]);
      slide(mLine, [0, -2 * Z, 2 * Z]);
      let i = 0;
      for (const [y, z] of thickAt) for (const x of [0, -2 * Z, 2 * Z]) thick.setMatrixAt(i++, place.makeTranslation(x, y, z));
      thick.instanceMatrix.needsUpdate = true;
      layStrands(actinNear, near, Z);
      layStrands(actinFar, far, Z);
      // トロポミオシンは、Ca²⁺ がトロポニンに付くと細いフィラメントのまわりを回るようにずれ、アクチンの結合部位が出る
      layStrands(tropo, inner, Z, THREE.MathUtils.degToRad(-24) * calcium);
      layStrands(troponin, inner, Z, THREE.MathUtils.degToRad(-10) * calcium);
      tropoMat.color.set("#8f63c4").lerp(tropoLit, calcium * 0.8);
      troponinMat.color.set("#8c98a6").lerp(caLit, calcium * 0.75);
      slide(srA, [0, -2 * Z, 2 * Z]);
      const gap = TRIAD + CISTERN;
      const wide = Math.max(0.2, 2 * Z - 2 * gap);
      slide(srI, [-gap, gap], wide / 7.2, [true, false]);
      slide(cistern, [-gap, gap, -(2 * Z - gap), 2 * Z - gap]);
      const triads = [-TRIAD, TRIAD, -(2 * Z - TRIAD), 2 * Z - TRIAD];
      slide(tubule, triads);
      uniforms.uTriads.value.set(triads[0], triads[1], triads[2], triads[3]);
      i = 0;
      for (const x of triads) for (const [dx, angle] of extras.feet) feet.setMatrixAt(i++, place.makeTranslation(x + dx, Math.sin(angle) * R, core + Math.cos(angle) * R));
      feet.instanceMatrix.needsUpdate = true;
      i = 0;
      const reach = Z - THICK + 0.3;
      for (const { y, z, side } of titinLines) {
        for (const { p } of titinGeo.parts) titin.setMatrixAt(i++, place.makeTranslation(side * (Z - 0.2 - p.x * reach), y + p.y, z + p.z));
      }
      titin.instanceMatrix.needsUpdate = true;

      // 頭部
      const tip = Z - THIN; // 細いフィラメントの先（真ん中からの距離）
      let attached = 0;
      const dots = ctx.dots;
      heads.forEach((head, n) => {
        const pose = headPose(slid, head.offset, head.first);
        // 届く度合い: 細いフィラメントの先が頭部の所まで滑ってくると加わる（少しずつ。一瞬で切りかえると跳んで見える）
        const join = active * smoothstep(tip - 0.2, tip + 0.9, head.x);
        const attach = pose.attached * join;
        const back = 1 - (1 - pose.back) * join;
        const turn = COCKED * (1 - pose.swing * join);
        const atp = Math.max(pose.atp * join, u > 0.6 ? smoothstep(0.71, 0.75, u) * (1 - smoothstep(0.84, 0.9, u)) : 0);
        attached += attach;
        // 運動ドメインの軸: x は M線の向き、y は細いフィラメントから太いフィラメントへ
        ex.set(-head.side, 0, 0);
        ey.set(0, head.d[0], head.d[1]);
        ez.crossVectors(ex, ey);
        const shake = (1 - attach) * 0.05;
        const lift = LIFT * (1 - attach) + shake * Math.sin(u * 260 + head.seed);
        const axial = head.x + readyTail - STROKE * (1 - back) + shake * Math.sin(u * 210 + head.seed * 2);
        basis.makeBasis(ex, ey, ez).setPosition(head.side * axial, head.thin[0] + head.d[0] * lift, head.thin[1] + head.d[1] * lift);
        const [motor, lever, m] = n < nearHeads ? [motors[0], levers[0], n] : [motors[1], levers[1], n - nearHeads];
        motor.setMatrixAt(m, basis);
        swing.makeRotationZ(turn).setPosition(pivot);
        matrix.multiplyMatrices(basis, swing);
        lever.setMatrixAt(m, matrix);
        color.copy(HEAD_COLOR.cocked).lerp(HEAD_COLOR.bound, attach).lerp(HEAD_COLOR.atp, atp);
        motor.setColorAt(m, color);
        // 尾の首（S2）: 太いフィラメントの面から、レバーアームの先まで
        tail.copy(leverTail).applyMatrix4(matrix);
        const base = Math.hypot(head.thick[0] - head.thin[0], head.thick[1] - head.thin[1]) || 1;
        const surface = 0.44;
        from.set(head.side * (head.x - 1.0), head.thick[0] - ((head.thick[0] - head.thin[0]) / base) * surface, head.thick[1] - ((head.thick[1] - head.thin[1]) / base) * surface);
        ey.subVectors(tail, from);
        const span = ey.length();
        quat.setFromUnitVectors(up, ey.divideScalar(span || 1));
        necks.setMatrixAt(n, matrix.compose(from, quat, scale.set(1, span, 1)));
        if (n === tagged) headTag.at = [head.side * (axial - 0.3), head.thin[0] + head.d[0] * 0.6, head.thin[1] + head.d[1] * 0.6 + 0.5];
        // ATP: 首を振り終わった頭部に来て付き、分解されて消える
        if (dots && n < nearHeads) {
          const k = CA + n;
          site.set(-0.28, 0.62, -0.42).applyMatrix4(basis);
          const come = 1 - smoothstep(0, 0.6, atp);
          dots.position[k * 3] = (site.x + come * 0.5 * Math.cos(head.seed)) * 0.01;
          dots.position[k * 3 + 1] = (site.y + come * 0.7 * Math.sin(head.seed)) * 0.01;
          dots.position[k * 3 + 2] = (site.z + come * 0.8) * 0.01;
          dots.color.set([1, 0.72, 0.2], k * 3);
          dots.size[k] = 1.05 * smoothstep(0.02, 0.4, atp);
          dots.glow[k] = 1;
        }
      });
      for (const mesh of [...motors, ...levers, necks]) mesh.instanceMatrix.needsUpdate = true;
      for (const mesh of motors) mesh.instanceColor!.needsUpdate = true;

      // 帯: A帯は変わらず、I帯（Z線をはさむ）と H帯（細いフィラメントの先と先の間）が狭くなる
      const iWidth = 2 * Z - 2 * THICK;
      iBars.forEach((b, k) => b((k ? 1 : -1) * (THICK + iWidth / 2), iWidth));
      const hWidth = Math.max(0, 2 * tip);
      hBar(0, hWidth);
      iTag.at = [THICK + iWidth / 2, TOP + 1.3, 0];
      hTag.at = [0, TOP + 0.2, 0];
      zTag.at = [Z, -6.9, 1.4];
      actinTag.at = [Z - 3.4, 5.85, 1.6];
      tropoTag.at = [-(Z - 5.5), -5.85, 1.6];
      tnTag.at = [Z - 2.0, -1.95, 1.9];
      titinTag.at = [-(Z - reach / 2), 4.3, 0.6];
      caTag.text = calcium > 0.05 ? "Ca²⁺" : "";
      lengthTag.text = `サルコメア ${(length / 10).toFixed(1)} µm`;
      lengthTag.at = [0, -9.4, 1];

      // Ca²⁺: 終末槽から出てトロポニンに結合し、弛緩で筋小胞体へ戻る
      if (dots) {
        const lead = THREE.MathUtils.degToRad(-10) * calcium;
        caSites.forEach(({ s, k, c }, n) => {
          const home = caHome[n];
          site.set(...c).applyMatrix4(strandMatrix(s, k, Z, lead, place));
          const out = smoothstep(home.delay * 0.45, home.delay * 0.45 + 0.55, calcium);
          const wobble = Math.sin(Math.PI * out) * 0.6;
          const mix = (a: number, b: number) => a + (b - a) * out;
          dots.position[n * 3] = (mix(home.x, site.x) + Math.sin(u * 90 + home.wander) * wobble) * 0.01;
          dots.position[n * 3 + 1] = (mix(home.y, site.y) + Math.cos(u * 75 + home.wander) * wobble) * 0.01;
          dots.position[n * 3 + 2] = (mix(home.z, site.z) + Math.sin(u * 60 + home.wander * 2) * wobble) * 0.01;
          dots.color.set([0.72, 1, 0.3], n * 3);
          dots.size[n] = smoothstep(0, 0.12, calcium) * (s.z > 0 ? 1 : 0.8);
          dots.glow[n] = 1;
        });
        if (caSites.length) caTag.at = [TRIAD + CISTERN, 7.4, 0.8];
      }
      return { count: CA + nearHeads, values: { attached: attached / heads.length } };
    },
  };
}
