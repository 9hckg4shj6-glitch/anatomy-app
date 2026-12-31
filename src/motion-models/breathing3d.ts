import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { Vec3 } from "../landmarks";
import { smoothstep } from "./common";
import { BREATHING_3D_GLB } from "./breathing-3d-file";
import { noiseVolume, tissue } from "./tissue";

/**
 * 動きの図鑑「呼吸」の立体の模型（全体像。docs/動きの図鑑.md「呼吸の模型を全体像に」）。
 * アプリの3Dの形（BodyParts3D・Z-Anatomy・自作の肺区域と心臓）から胸と上腹部の部品を抜き出し（scripts/breathing/export3d.mjs）、
 * 2つの動きの形を頂点ごとに焼き込んだ GLB（scripts/breathing/field3d.py・glb3d.mjs）:
 *  0. 安静呼吸の吸い終わりの実測の動き（4DMRI moving meshes。被験者とアプリの体の形の違いを、列ごとの肺尖〜肺底の割合で合わせた）
 *  1. 深呼吸で足す胸郭の広がり（肋骨を肋骨頭と肋骨結節を通る軸のまわりに回す。上はポンプの柄・下はバケツの柄。目安）
 * 見る側の胸壁（肋骨・肋軟骨・胸骨・肋間筋・鎖骨）だけを面で切り取り、中の肺・横隔膜・心臓・肝臓を見せる（切り口は裏の面を切り口の色で塗る）。
 * 座標は cm。原点は体の (0, 120cm, 8.5cm)（断面の模型と同じ）
 */

/** [x, y, z, 安静の dx dy dz, 深呼吸の dx dy dz]（cm） */
type Moving = number[];

interface Extras {
  airways: Moving[][];
  tags: Record<string, Moving>;
}

export interface Breath3DTag {
  text: string;
  note?: string;
  kind: string;
  at: Vec3;
  term?: string;
  plane: "3d";
  phase?: "in" | "out";
  minor?: boolean;
  wide?: boolean;
  depth?: "deep" | "quiet";
  /** 胸壁の上の札（切り取った側にあるときは隠す） */
  wall?: boolean;
  /** 肋間筋を出しているときだけ */
  intercostal?: boolean;
  anchor: Moving;
  offset: Vec3;
}

export interface Breath3DView {
  label: string;
  from: Vec3;
  /** 残す側: normal・p + constant ≥ 0（模型の cm。null は切らない） */
  cut: { normal: Vec3; constant: number } | null;
  frame: THREE.Object3D;
}

export interface Breath3DModel {
  root: THREE.Group;
  tags: Breath3DTag[];
  views: Breath3DView[];
  show: { flow: boolean; arrows: boolean };
  deep: boolean;
  view: number;
  setView(i: number): void;
  setLungGlass(on: boolean): void;
  setIntercostals(on: boolean): void;
  /** 札が今の切り取りで隠れる所か */
  tagCut(t: Breath3DTag): boolean;
  update(breath: number, flow: number, dt: number, ribs?: number): void;
  /** テスト用: 区分ごとのメッシュ */
  meshes: Map<string, THREE.Mesh>;
}

const RIB_NAMES = ["第1肋骨", "第2肋骨", "第3肋骨", "第4肋骨", "第5肋骨", "第6肋骨", "第7肋骨", "第8肋骨", "第9肋骨", "第10肋骨", "第11肋骨", "第12肋骨"];
const RIB_TERMS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"].map((n) => `${n}-rib`);

/** 区分 → タップしたときの名前と図鑑の語 */
export const BREATH3D_PICKS: Record<string, [string, string?]> = {
  "b3-lung-ru": ["右肺の上葉", "superior-lobe-of-right-lung"], "b3-lung-rm": ["右肺の中葉", "middle-lobe-of-right-lung"], "b3-lung-rl": ["右肺の下葉", "inferior-lobe-of-right-lung"],
  "b3-lung-lu": ["左肺の上葉", "superior-lobe-of-left-lung"], "b3-lung-ll": ["左肺の下葉", "inferior-lobe-of-left-lung"],
  "b3-airway": ["気管・気管支", "trachea"], "b3-diaphragm": ["横隔膜（主な吸気筋）", "diaphragm"], "b3-heart": ["心臓（心膜に包まれている）", "heart"],
  "b3-artery": ["大動脈・肺動脈幹", "thoracic-aorta"], "b3-vein": ["上大静脈・下大静脈", "superior-vena-cava"], "b3-esophagus": ["食道", "esophagus"],
  "b3-liver": ["肝臓", "liver"], "b3-stomach": ["胃", "stomach"], "b3-spleen": ["脾臓", "spleen"], "b3-kidney": ["腎臓", "kidney"],
  "b3-sternum": ["胸骨", "sternum"], "b3-cartilage": ["肋軟骨", "costal-cartilages"], "b3-clavicle": ["鎖骨", "clavicle"], "b3-vertebra": ["椎骨（胸椎・腰椎）", "thoracic-vertebrae"],
  "b3-intercostal": ["肋間筋（外肋間筋・内肋間筋）", "external-intercostal"],
  ...Object.fromEntries(RIB_NAMES.map((name, i) => [`b3-rib${i + 1}`, [name, RIB_TERMS[i]]])),
};

interface Look {
  color: string;
  roughness: number;
  clearcoat?: number;
  /** 切り口の色（胸壁） */
  cap?: string;
}
const BONE: Look = { color: "#ece2cb", roughness: 0.55, clearcoat: 0.1, cap: "#c98f6e" };
const LOOK: Record<string, Look> = {
  vertebra: BONE, clavicle: BONE, sternum: BONE,
  cartilage: { color: "#cfe0df", roughness: 0.3, clearcoat: 0.5, cap: "#aac6c6" },
  intercostal: { color: "#a8473e", roughness: 0.55, cap: "#7a2f28" },
  "lung-ru": { color: "#e8a2a3", roughness: 0.75 }, "lung-rm": { color: "#eeb0a8", roughness: 0.75 }, "lung-rl": { color: "#e39aa0", roughness: 0.75 },
  "lung-lu": { color: "#e8a2a3", roughness: 0.75 }, "lung-ll": { color: "#e39aa0", roughness: 0.75 },
  airway: { color: "#dbe7e5", roughness: 0.35, clearcoat: 0.5 },
  diaphragm: { color: "#b5463d", roughness: 0.5, clearcoat: 0.25 },
  heart: { color: "#d8b9a0", roughness: 0.4, clearcoat: 0.4 },
  artery: { color: "#b8423c", roughness: 0.35, clearcoat: 0.5 }, vein: { color: "#4f5a92", roughness: 0.35, clearcoat: 0.5 },
  esophagus: { color: "#c47a6a", roughness: 0.5 },
  liver: { color: "#7f3b2f", roughness: 0.45, clearcoat: 0.35 }, stomach: { color: "#c98377", roughness: 0.5 },
  spleen: { color: "#6e2c40", roughness: 0.5, clearcoat: 0.3 }, kidney: { color: "#8a4038", roughness: 0.55 },
};
const INFLATED = new THREE.Color("#f3c6c2");
const isWall = (group: string) => group.startsWith("rib") || ["cartilage", "sternum", "intercostal", "clavicle"].includes(group);
const isLung = (group: string) => group.startsWith("lung-");

let loading: Promise<{ scene: THREE.Group; extras: Extras }> | null = null;
function loadGlb(): Promise<{ scene: THREE.Group; extras: Extras }> {
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${BREATHING_3D_GLB}`)
    .then((gltf) => ({ scene: gltf.scene, extras: gltf.scene.userData as Extras }))
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

const moved = (m: Moving, T: number, R: number, out: Vec3 = [0, 0, 0]): Vec3 => {
  out[0] = m[0] + T * m[3] + R * m[6];
  out[1] = m[1] + T * m[4] + R * m[7];
  out[2] = m[2] + T * m[5] + R * m[8];
  return out;
};

/** 平らな矢印（長さ 1・+x の向き・根もと 0）。pad だけ太らせると縁取り */
function arrowShape(pad: number, width = 0.3): THREE.ShapeGeometry {
  const w = width + pad;
  const hw = width * 2.4 + pad * 1.5;
  const hl = 0.6;
  const shape = new THREE.Shape();
  shape.moveTo(-pad, -w);
  shape.lineTo(1 - hl, -w);
  shape.lineTo(1 - hl, -hw);
  shape.lineTo(1 + pad * 1.8, 0);
  shape.lineTo(1 - hl, hw);
  shape.lineTo(1 - hl, w);
  shape.lineTo(-pad, w);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

/** 見る向きへ面を向けた、縁取りつきの平らな矢印（ほかの物に隠れない） */
class Arrow3D {
  readonly group = new THREE.Group();
  private readonly materials: THREE.MeshBasicMaterial[] = [];
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  constructor(parent: THREE.Object3D, fill: string, edge: string) {
    for (const [pad, color, order] of [[0.08, edge, 30], [0, fill, 31]] as const) {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const mesh = new THREE.Mesh(arrowShape(pad), material);
      mesh.renderOrder = order;
      mesh.userData.pick = false;
      this.materials.push(material);
      this.group.add(mesh);
    }
    this.group.visible = false;
    this.group.userData.pick = false;
    parent.add(this.group);
  }
  set(from: Vec3, to: Vec3, show: number, view: Vec3): void {
    this.x.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const L = this.x.length() * Math.min(1, show * 1.15);
    this.x.normalize();
    this.z.set(...view).normalize();
    // 見る向きとほぼ同じ向きの矢印は、細い線にしか見えないので出さない
    const facing = Math.abs(this.x.dot(this.z));
    this.group.visible = show > 0.02 && facing < 0.8;
    if (!this.group.visible) return;
    this.z.addScaledVector(this.x, -this.x.dot(this.z)).normalize();
    this.y.crossVectors(this.z, this.x);
    this.m.makeBasis(this.x, this.y, this.z);
    this.group.quaternion.setFromRotationMatrix(this.m);
    this.group.position.set(...from);
    for (const child of this.group.children) child.scale.set(Math.max(L, 1e-3), 1, 1);
    for (const material of this.materials) material.opacity = Math.min(1, show * 1.4) * (1 - smoothstep(0.6, 0.8, facing));
  }
}

export async function buildBreathing3D(): Promise<Breath3DModel> {
  const { scene, extras } = await loadGlb();
  const root = new THREE.Group();
  const meshes = new Map<string, THREE.Mesh>();
  const influences: number[][] = [];
  /** 胸壁を切る面（世界の座標。模型は stageModel で cm → m に縮める） */
  const cut = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e3);
  const lungMaterials: THREE.MeshPhysicalMaterial[] = [];
  const intercostals: THREE.Object3D[] = [];
  const noise = noiseVolume();
  // 腱中心: 左右のドームの真ん中、心臓の下。ドームの頂から 6 cm 下までに描く
  const [domeR, domeL] = [extras.tags["dome-r"], extras.tags["dome-l"]];
  const tendon = new THREE.Vector3((domeR[0] + domeL[0]) / 2, (domeR[2] + domeL[2]) / 2, Math.min(domeR[1], domeL[1]) - 6);
  for (const node of [...scene.children]) {
    const source = node as THREE.Mesh;
    if (!source.isMesh) continue;
    const group = source.name;
    const look = LOOK[group] ?? (group.startsWith("rib") ? BONE : { color: "#ff00ff", roughness: 0.5 });
    const material = new THREE.MeshPhysicalMaterial({ color: look.color, roughness: look.roughness, clearcoat: look.clearcoat ?? 0, clearcoatRoughness: 0.3, metalness: 0 });
    const geometry = source.geometry;
    const mesh = new THREE.Mesh(geometry, material);
    // 量子化した点は節点の縮尺と位置で cm に戻す（形のずれも同じ）
    mesh.position.copy(source.position);
    mesh.quaternion.copy(source.quaternion);
    mesh.scale.copy(source.scale);
    mesh.name = group;
    mesh.userData.pick = `b3-${group}`;
    mesh.frustumCulled = false;
    mesh.morphTargetInfluences = [0, 0];
    influences.push(mesh.morphTargetInfluences);
    root.add(mesh);
    meshes.set(group, mesh);
    mesh.updateMatrix();
    if (isLung(group)) tissue(material, "lung", noise, mesh.matrix);
    else if (group === "diaphragm") tissue(material, "diaphragm", noise, mesh.matrix, tendon);
    else if (["liver", "spleen", "kidney"].includes(group)) tissue(material, "liver", noise, mesh.matrix);
    if (isWall(group)) {
      material.clippingPlanes = [cut];
      // 切り口: 切った所から見える裏の面を、切り口の色で塗る
      const cap = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: look.cap ?? "#c98f6e", side: THREE.BackSide, clippingPlanes: [cut] }));
      cap.morphTargetInfluences = mesh.morphTargetInfluences;
      cap.userData.pick = `b3-${group}`;
      cap.frustumCulled = false;
      mesh.add(cap);
    }
    if (isLung(group)) {
      material.userData.base = material.color.clone();
      lungMaterials.push(material);
      mesh.renderOrder = 10;
    }
    if (group === "intercostal") {
      intercostals.push(mesh);
      mesh.visible = false;
    }
  }

  // ---------------------------------------------------------------- 見る向き（寄せる箱）
  const box = new THREE.Box3();
  for (const [group, mesh] of meshes) if (isLung(group) || group === "diaphragm") box.expandByObject(mesh);
  box.min.y -= 4;
  const frameBox = (b: THREE.Box3) => {
    const size = b.getSize(new THREE.Vector3());
    const center = b.getCenter(new THREE.Vector3());
    const m = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial());
    m.position.copy(center);
    m.visible = false;
    m.userData.pick = false;
    root.add(m);
    return m;
  };
  const whole = frameBox(box);
  // 肺の底: 下から 2〜6 割の高さ（肺底と横隔膜のドーム・肋骨横隔洞）
  const h = box.max.y - box.min.y;
  const base = frameBox(new THREE.Box3(new THREE.Vector3(box.min.x, box.min.y + h * 0.2, box.min.z), new THREE.Vector3(box.max.x, box.min.y + h * 0.6, box.max.z)));
  const oblique: Vec3 = [-0.55, 0.22, 0.8];
  const ob = new THREE.Vector3(...oblique).normalize();
  const views: Breath3DView[] = [
    { label: "前から（胸の前の壁を外す）", from: [0, 0.05, 1], cut: { normal: [0, 0, -1], constant: 1.5 }, frame: whole },
    { label: "右から（右の胸壁を外す）", from: [-1, 0.05, 0.08], cut: { normal: [1, 0, 0], constant: 7 }, frame: whole },
    { label: "斜め", from: oblique, cut: { normal: [-ob.x, -ob.y, -ob.z], constant: 2 }, frame: whole },
    { label: "肺の底（拡大）", from: [0, 0.05, 1], cut: { normal: [0, 0, -1], constant: 1.5 }, frame: base },
    { label: "胸郭ごと（外さない）", from: [0.35, 0.12, 1], cut: null, frame: whole },
  ];

  // ---------------------------------------------------------------- 札
  const T = extras.tags;
  const tags: Breath3DTag[] = [];
  const tag = (text: string, kind: string, anchor: string, extra: Partial<Breath3DTag> = {}, offset: Vec3 = [0, 0, 0]) => {
    const a = T[anchor];
    if (!a) return;
    tags.push({ text, kind, plane: "3d", anchor: a, offset, at: [a[0] + offset[0], a[1] + offset[1], a[2] + offset[2]], ...extra });
  };
  tag("気管", "organ", "trachea", { term: "trachea" });
  tag("気管分岐部", "note", "carina", { term: "tracheal-bifurcation", minor: true });
  tag("右肺", "chamber", "lung-rl", { term: "lung" });
  tag("左肺", "chamber", "lung-ll", { term: "lung" });
  tag("上葉", "note", "lung-ru", { term: "superior-lobe-of-right-lung", minor: true });
  tag("中葉", "note", "lung-rm", { term: "middle-lobe-of-right-lung", minor: true });
  tag("横隔膜", "organ", "dome-r", { term: "diaphragm" });
  tag("心臓", "organ", "heart", { term: "heart", minor: true });
  tag("肝臓", "organ", "liver", { term: "liver", wide: true });
  tag("胃", "organ", "stomach", { term: "stomach", minor: true });
  tag("脾臓", "organ", "spleen", { term: "spleen", minor: true });
  tag("肋骨", "organ", "rib5-l", { term: "ribs", wall: true });
  tag("胸骨", "organ", "sternum", { term: "sternum", wall: true });
  tag("肋軟骨", "organ", "cartilage", { term: "costal-cartilages", wall: true, minor: true });
  tag("脊柱", "note", "vertebra", { term: "thoracic-vertebrae", minor: true });
  tag("肋間筋", "organ", "intercostal", { term: "external-intercostal", intercostal: true, wall: true });
  tag("横隔膜が縮んで下がる", "note", "dome-l", { phase: "in" }, [0, -5, 2]);
  tag("横隔膜がゆるんで上がる", "note", "dome-l", { phase: "out" }, [0, -5, 2]);
  tag("胸壁はほとんど動かない", "note", "rib8-r", { phase: "in", depth: "quiet", note: "安静呼吸は主に横隔膜", wide: true }, [-2, 3, 0]);
  tag("下の肋骨が横へ開く", "note", "rib8-r", { phase: "in", depth: "deep", note: "バケツの柄", wide: true }, [-2, 3, 0]);
  tag("胸骨が前・上へ", "note", "sternum", { phase: "in", depth: "deep", note: "ポンプの柄", wide: true }, [0, 4, 2]);
  tag("胸郭が弾性で戻る", "note", "rib8-r", { phase: "out", depth: "deep", wide: true }, [-2, 3, 0]);
  tag("空気が入る", "note", "trachea", { phase: "in", wide: true }, [3, 6, 0]);
  tag("空気が出る", "note", "trachea", { phase: "out", wide: true }, [3, 6, 0]);

  // ---------------------------------------------------------------- 矢印
  const RED = "#e0261c";
  const GRAY = "#8f9aa6";
  const SKY = "#3cb7ef";
  const arrows = {
    inhale: [RED, RED, RED, RED, RED, SKY].map((c) => new Arrow3D(root, c, "#ffffff")),
    exhale: [GRAY, GRAY, GRAY, GRAY, GRAY, GRAY].map((c) => new Arrow3D(root, c, "#3b4148")),
  };

  // ---------------------------------------------------------------- 空気の流れ（気管 → 主気管支 → 葉気管支）
  const lines = extras.airways;
  const restLength = lines.map((line) => {
    const s = [0];
    for (let i = 1; i < line.length; i++) s.push(s[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1], line[i][2] - line[i - 1][2]));
    return s;
  });
  // 4本は気管で重なる。分かれる所（いちばん短い本の 45%）までを気管とみなす
  const tracheaLength = Math.min(...restLength.map((s) => s[s.length - 1])) * 0.45;
  const STREAKS = 90;
  const SEG = 7;
  const rand = (k: number) => {
    const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const streaks = Array.from({ length: STREAKS }, (_, i) => {
    const line = i % lines.length;
    const L = restLength[line][restLength[line].length - 1];
    return { line, s: rand(i + 70) * L, lane: rand(i) * 2 - 1, depth: rand(i + 500) * 2 - 1, pace: 0.8 + 0.4 * rand(i + 900) };
  });
  const flowGeometry = new THREE.BufferGeometry();
  const flowPos = new Float32Array(STREAKS * (SEG + 1) * 2 * 3);
  const flowCol = new Float32Array(STREAKS * (SEG + 1) * 2 * 4);
  flowGeometry.setAttribute("position", new THREE.BufferAttribute(flowPos, 3).setUsage(THREE.DynamicDrawUsage));
  flowGeometry.setAttribute("color", new THREE.BufferAttribute(flowCol, 4).setUsage(THREE.DynamicDrawUsage));
  const flowIndex: number[] = [];
  for (let i = 0; i < STREAKS; i++) {
    for (let j = 0; j < SEG; j++) {
      const v = (i * (SEG + 1) + j) * 2;
      flowIndex.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  flowGeometry.setIndex(flowIndex);
  const flowMesh = new THREE.Mesh(flowGeometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  flowMesh.frustumCulled = false;
  flowMesh.renderOrder = 20;
  flowMesh.userData.pick = false;
  root.add(flowMesh);
  const INHALE_RGB = [0.42, 0.84, 1.0];
  const EXHALE_RGB = [0.88, 0.9, 0.93];
  let airMix = 1;
  const p0: Vec3 = [0, 0, 0];
  const p1: Vec3 = [0, 0, 0];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const viewDir = new THREE.Vector3(0, 0, 1);
  /** 道すじ line の rest の長さ s の所（今の形）と向き */
  const along = (line: number, s: number, Tq: number, Rq: number, out: Vec3): void => {
    const S = restLength[line];
    let k = 0;
    while (k < S.length - 2 && S[k + 1] < s) k++;
    const t = Math.max(0, Math.min(1, (s - S[k]) / (S[k + 1] - S[k] || 1)));
    moved(lines[line][k], Tq, Rq, p0);
    moved(lines[line][k + 1], Tq, Rq, p1);
    tangent.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
    out[0] = p0[0] + (p1[0] - p0[0]) * t;
    out[1] = p0[1] + (p1[1] - p0[1]) * t;
    out[2] = p0[2] + (p1[2] - p0[2]) * t;
  };
  const halfWidth = (line: number, s: number) => {
    const L = restLength[line][restLength[line].length - 1];
    if (s < tracheaLength) return 0.62;
    return 0.32 + 0.6 * smoothstep(0.7, 1, s / L);
  };
  const paceAt = (line: number, s: number) => {
    const L = restLength[line][restLength[line].length - 1];
    return s < tracheaLength ? 1.5 : 1.5 - 1.0 * smoothstep(tracheaLength, L * 0.9, s);
  };

  let R = 0;
  const at: Vec3 = [0, 0, 0];
  const q: Vec3 = [0, 0, 0];
  const add = (a: Vec3, d: Vec3): Vec3 => [a[0] + d[0], a[1] + d[1], a[2] + d[2]];

  const model: Breath3DModel = {
    root,
    tags,
    views,
    meshes,
    show: { flow: true, arrows: true },
    deep: false,
    view: 0,
    setView(i) {
      model.view = i;
      const v = views[i];
      if (v.cut) cut.set(new THREE.Vector3(...v.cut.normal), v.cut.constant / 100);
      else cut.set(new THREE.Vector3(0, 0, -1), 1e3);
      viewDir.set(...v.from).normalize();
    },
    setLungGlass(on) {
      for (const m of lungMaterials) {
        m.transparent = on;
        m.opacity = on ? 0.5 : 1;
        m.depthWrite = !on;
        m.needsUpdate = true;
      }
    },
    setIntercostals(on) {
      for (const m of intercostals) m.visible = on;
    },
    tagCut(t) {
      if (!t.wall) return false;
      const v = views[model.view];
      if (!v.cut) return false;
      const [x, y, z] = t.at;
      return v.cut.normal[0] * x + v.cut.normal[1] * y + v.cut.normal[2] * z + v.cut.constant < 0;
    },
    update(breath, flow, dt, ribs = 0) {
      const Tq = breath;
      R = ribs;
      for (const inf of influences) {
        inf[0] = Tq;
        inf[1] = R;
      }
      // 肺は空気が入ると少し明るく
      const fullness = Math.min(1, Math.max(0, Tq / 2.4));
      for (const m of lungMaterials) m.color.copy(m.userData.base as THREE.Color).lerp(INFLATED, fullness * 0.6);
      // 札
      for (const t of tags) {
        moved(t.anchor, Tq, R, at);
        t.at[0] = at[0] + t.offset[0];
        t.at[1] = at[1] + t.offset[1];
        t.at[2] = at[2] + t.offset[2];
      }
      // 矢印: 横隔膜のドーム（左右）・下の肋骨（深呼吸だけ。左右）・胸骨（深呼吸だけ）・空気
      const strength = Math.min(1, Math.abs(flow) * 1.6);
      const grow = (x: number) => {
        const t = Math.min(1, Math.max(0, (x - 0.02) / 0.16));
        return t * t * (3 - 2 * t) * (0.6 + 0.4 * strength) * (model.show.arrows ? 1 : 0);
      };
      const gin = grow(flow);
      const gout = grow(-flow);
      const wallIn = model.deep ? gin : 0;
      const wallOut = model.deep ? gout : 0;
      const view: Vec3 = [viewDir.x, viewDir.y, viewDir.z];
      const dR = moved(T["dome-r"], Tq, R, [0, 0, 0]);
      const dL = moved(T["dome-l"], Tq, R, [0, 0, 0]);
      const rR = moved(T["rib8-r"], Tq, R, [0, 0, 0]);
      const rL = moved(T["rib8-l"], Tq, R, [0, 0, 0]);
      const st = moved(T.sternum, Tq, R, [0, 0, 0]);
      const tr = moved(T.trachea, Tq, R, [0, 0, 0]);
      const air: Vec3 = [tr[0], tr[1] + 9, tr[2]];
      arrows.inhale[0].set(add(dR, [0, 0.8, 0]), add(dR, [0, -3.2, 0]), gin, view);
      arrows.inhale[1].set(add(dL, [0, 0.8, 0]), add(dL, [0, -3.2, 0]), gin, view);
      arrows.inhale[2].set(add(rR, [-0.6, 0, 0]), add(rR, [-3.6, 1.4, 0]), wallIn, view);
      arrows.inhale[3].set(add(rL, [0.6, 0, 0]), add(rL, [3.6, 1.4, 0]), wallIn, view);
      arrows.inhale[4].set(add(st, [0, 0, 0.8]), add(st, [0, 1.6, 4]), wallIn, view);
      arrows.inhale[5].set(add(air, [0, 4, 0]), air, gin, view);
      arrows.exhale[0].set(add(dR, [0, -3.2, 0]), add(dR, [0, 0.6, 0]), gout, view);
      arrows.exhale[1].set(add(dL, [0, -3.2, 0]), add(dL, [0, 0.6, 0]), gout, view);
      arrows.exhale[2].set(add(rR, [-3.6, 1.4, 0]), add(rR, [-0.6, 0, 0]), wallOut, view);
      arrows.exhale[3].set(add(rL, [3.6, 1.4, 0]), add(rL, [0.6, 0, 0]), wallOut, view);
      arrows.exhale[4].set(add(st, [0, 1.6, 4]), add(st, [0, 0, 0.8]), wallOut, view);
      arrows.exhale[5].set(air, add(air, [0, 4, 0]), gout, view);

      // 空気の流れの筋
      flowMesh.visible = model.show.flow;
      if (!flowMesh.visible) return;
      const speed = flow * 9;
      const visible = Math.min(1, Math.abs(flow) / 0.18);
      airMix += ((flow >= 0 ? 1 : 0) - airMix) * Math.min(1, dt * 4);
      const rgb = INHALE_RGB.map((v, k) => EXHALE_RGB[k] + (v - EXHALE_RGB[k]) * airMix);
      for (const [i, st2] of streaks.entries()) {
        const S = restLength[st2.line];
        const L = S[S.length - 1];
        st2.s += speed * st2.pace * paceAt(st2.line, st2.s) * dt;
        if (st2.s > L) st2.s -= L;
        if (st2.s < 0) st2.s += L;
        const len = 1.1 * paceAt(st2.line, st2.s) * (0.5 + 0.5 * visible);
        for (let j = 0; j <= SEG; j++) {
          const back = (j / SEG) * len * (flow >= 0 ? 1 : -1);
          const s = Math.min(L, Math.max(0, st2.s - back));
          along(st2.line, s, Tq, R, q);
          // 道すじに直角な2つの向き（筋を気道の太さの中に散らす）と、見る向きに直角な幅
          up.set(0, 1, 0);
          if (Math.abs(tangent.y) > 0.9) up.set(1, 0, 0);
          side.crossVectors(tangent, up).normalize();
          up.crossVectors(side, tangent).normalize();
          const hw = halfWidth(st2.line, s);
          const c: Vec3 = [
            q[0] + (side.x * st2.lane + up.x * st2.depth) * hw * 0.8,
            q[1] + (side.y * st2.lane + up.y * st2.depth) * hw * 0.8,
            q[2] + (side.z * st2.lane + up.z * st2.depth) * hw * 0.8,
          ];
          side.crossVectors(tangent, viewDir).normalize();
          const width = 0.09 * (1 - (j / SEG) * 0.6);
          const b = (i * (SEG + 1) + j) * 2;
          flowPos.set([c[0] + side.x * width, c[1] + side.y * width, c[2] + side.z * width, c[0] - side.x * width, c[1] - side.y * width, c[2] - side.z * width], b * 3);
          const k = s / L;
          const fade = smoothstep(0, 0.05, k) * (1 - smoothstep(0.82, 1, k));
          const alpha = visible * fade * (1 - j / SEG) ** 1.2;
          for (const v of [b, b + 1]) flowCol.set([rgb[0], rgb[1], rgb[2], Math.min(1, alpha)], v * 4);
        }
      }
      flowGeometry.getAttribute("position").needsUpdate = true;
      flowGeometry.getAttribute("color").needsUpdate = true;
    },
  };
  model.setView(0);
  model.setLungGlass(true);
  model.update(0, 0, 0);
  return model;
}
