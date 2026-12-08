import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { smoothstep, type P2 } from "./common";
import { blur, crossings, fill, grain, Path2, physical, resample, slab, Table, type Grain, type SectionShape } from "./section-kit";
import SECTION from "./breathing-section.json";

/**
 * 動きの図鑑「呼吸」のわかりやすい模型（docs/動きの図鑑.md「呼吸の模型の作り直し」）。
 * 胸と上腹部を切った本物の断面（アプリの3Dの形〈BodyParts3D・Z-Anatomy・自作の肺区域・胸膜・心臓〉の切り口。
 * scripts/breathing/section.py → breathing-section.json。cm）を、厚い板にした。断面は2つ:
 *  - 前頭断（coronal）: 気管分岐部を通る前から見た断面。気管・主気管支・左右の肺・心臓・横隔膜の2つのドーム・肝臓・脾臓・肋骨と肋間筋・
 *    肋骨横隔洞。気管は上ほど前にあるので、分岐部より上は気管の中心線に沿って前へ曲げた面で切った（平らに並べてある）。
 *    x は本人の左・y は上（体の 120cm の高さが 0）。板の手前の面が z = 0
 *  - 矢状断（sagittal）: 右肺を通る右から見た断面（体の x = -6.5cm）。a は前（体の z − 8.5cm）
 * 動かし方: 板のすべての頂点を、1つのなめらかな「ずらしの場」でずらす（区分の境目で裂けない）。場は実測（docs/動きの図鑑.md「呼吸の模型を実測の動きに」）:
 *  - 4DMRI moving meshes の自由呼吸 47 回の平均の、吸い終わりの肺と胸郭の動きを断面の格子（0.5cm）に移したもの（scripts/breathing/field.py）。
 *    被験者とアプリの体の形の違いは、列ごとに肺尖から肺の底までの高さの割合で読んで合わせた。後ろの肺底ほど大きく下がる・肺尖は動かない・
 *    心臓は腱中心と一緒に少し・肝臓は横隔膜とほぼ同じ・胸壁はほとんど動かない（安静呼吸は主に横隔膜）、が実測のまま残る
 *  - 深呼吸は実測の形の 2.4 倍に、胸郭の広がり（バケツの柄・ポンプの柄。胸囲の差からの目安で実測ではない）を足す
 * 場は重みに比例するので、2つの形の重ね合わせ（morph target）にし、毎コマは重みを変えるだけ。既定は実際の大きさ（「2倍で見る」もある）
 */

export type BreathPlane = "coronal" | "sagittal";

/** 深呼吸は安静呼吸の何倍の形か（src/ui/motions.ts の DEEP.amplitude と同じ。被験者の深呼吸の動きの目安） */
export const DEEP_SECTION = 2.4;
/** 「動きを2倍で見る」の倍率（安静呼吸だけ。深呼吸はそのままで十分に大きい） */
export const MAGNIFY = 2;

/** 矢状断の面の体の x（cm） */
export const SAG_X = -6.5;
/** 板の厚さ（cm） */
const D = 2.4;

interface Field {
  h0: number;
  y0: number;
  step: number;
  nh: number;
  ny: number;
  /** 安静呼吸の吸い終わりの実測の動き（0.1mm。行〈y〉ごとに横〈h〉の順） */
  dh: number[];
  dy: number[];
  /** 深呼吸で足す胸郭の広がり（0.1mm。深呼吸の吸い終わりで 1） */
  rh: number[];
  ry: number[];
}
interface Region {
  cat: string;
  shapes: SectionShape[];
}
const DATA = SECTION as unknown as Record<BreathPlane, { regions: Region[]; frame: [number, number, number, number]; field: Field }>;
const regions = (plane: BreathPlane) => DATA[plane].regions;
const shapesOf = (plane: BreathPlane, ...cats: string[]) => regions(plane).filter((r) => cats.includes(r.cat)).flatMap((r) => r.shapes);

/** 格子の値を線でつないで読む（cm） */
function sampleField(f: Field, values: number[], h: number, y: number): number {
  const fx = Math.max(0, Math.min(f.nh - 1.0001, (h - f.h0) / f.step));
  const fy = Math.max(0, Math.min(f.ny - 1.0001, (y - f.y0) / f.step));
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const tx = fx - i;
  const ty = fy - j;
  const k = j * f.nh + i;
  const a = values[k] + (values[k + 1] - values[k]) * tx;
  const b = values[k + f.nh] + (values[k + f.nh + 1] - values[k + f.nh]) * tx;
  return (a + (b - a) * ty) / 100;
}

/** 実測の動きの大きさ（cm。安静呼吸の吸い終わり）: 横隔膜のドームのいちばんの下がり */
export const BREATH_REAL = {
  diaphragm: Math.round(-Math.min(...DATA.coronal.field.dy) / 10) / 10,
};

// ---------------------------------------------------------------- 胸腔の広さ（矢印・札の置き場所）

/** y ごとの、胸腔（肺・胸膜腔・横隔膜）のいちばん端（lo・hi）。前頭断は右の端と左の端、矢状断は後ろの端と前の端 */
function cavity(plane: BreathPlane): { lo: Table; hi: Table; dome: Table; y0: number; y1: number; h0: number; h1: number } {
  const [h0, h1, y0, y1] = DATA[plane].frame;
  const shapes = shapesOf(plane, "lung", "pleural-space", "diaphragm", "tendon", "fissure");
  const lo: number[] = [];
  const hi: number[] = [];
  for (let y = y0; y <= y1 + 1e-9; y += 0.2) {
    const c = crossings(shapes, 1, y);
    lo.push(c.length ? c[0] : NaN);
    hi.push(c.length ? c[c.length - 1] : NaN);
  }
  // 横隔膜のドームの上の面（h ごと）
  const dia = shapesOf(plane, "diaphragm", "tendon");
  const top: number[] = [];
  for (let h = h0; h <= h1 + 1e-9; h += 0.2) {
    const c = crossings(dia, 0, h);
    top.push(c.length ? c[c.length - 1] : NaN);
  }
  fill(lo);
  fill(hi);
  for (let i = lo.length - 2; i >= 0; i--) {
    lo[i] = Math.min(lo[i], lo[i + 1] + 0.03);
    hi[i] = Math.max(hi[i], hi[i + 1] - 0.03);
  }
  return {
    lo: new Table(y0, 0.2, blur(lo, 14)), hi: new Table(y0, 0.2, blur(hi, 14)), dome: new Table(h0, 0.2, blur(fill(top), 8)),
    y0, y1, h0, h1,
  };
}
const CAVITY = { coronal: cavity("coronal"), sagittal: cavity("sagittal") };

/**
 * 断面の点（h, y）のずれ（cm、面の上）。h は前頭断では x、矢状断では a。
 * T: 安静呼吸の実測の動きの重み（安静の吸い終わりで 1・深呼吸で 2.4・2倍で見ると 2）。
 * ribs: 深呼吸で足す胸郭の広がりの重み（深呼吸の吸い終わりで 1）。どちらもずれに比例するので、2つの重ね合わせの形にしてよい
 */
export function breathShift(plane: BreathPlane, h: number, y: number, T: number, out: P2 = [0, 0], ribs = 0): P2 {
  const f = DATA[plane].field;
  out[0] = T * sampleField(f, f.dh, h, y) + ribs * sampleField(f, f.rh, h, y);
  out[1] = T * sampleField(f, f.dy, h, y) + ribs * sampleField(f, f.ry, h, y);
  return out;
}

// ---------------------------------------------------------------- 見た目

/** 区分ごとの切り口の色と手ざわり。動きの主役（肺・横隔膜・肋骨と肋間筋・胸膜腔・気管支）ははっきり、まわりは落ち着いた色に */
const LOOK: Record<string, { color: string; grain?: Grain; roughness?: number; clearcoat?: number }> = {
  // 本物の切り口の色に近づけた（脂肪は黄色の小葉・筋は暗い赤・肺は桃色の海綿・胸膜は漿液でぬれた薄い膜・腱中心は光る白）
  soft: { color: "#ecd29a", grain: "fat", roughness: 0.55, clearcoat: 0.2 },
  skin: { color: "#d9a58c", roughness: 0.6 },
  muscle: { color: "#9a4d45", grain: "fiber", roughness: 0.6 },
  intercostal: { color: "#a2463e", grain: "fiber", roughness: 0.55 },
  diaphragm: { color: "#b4483e", grain: "fiber", roughness: 0.5, clearcoat: 0.25 },
  tendon: { color: "#ede4d0", grain: "fiber", roughness: 0.35, clearcoat: 0.5 },
  lung: { color: "#dc9c98", grain: "sponge", roughness: 0.85 },
  fissure: { color: "#efe6e2", roughness: 0.3, clearcoat: 0.6 },
  "pleural-space": { color: "#d7e7ee", roughness: 0.12, clearcoat: 1 },
  bronchus: { color: "#dfe8e6", roughness: 0.32, clearcoat: 0.5 },
  artery: { color: "#b8423c", roughness: 0.35, clearcoat: 0.6 },
  vein: { color: "#4f5a92", roughness: 0.35, clearcoat: 0.6 },
  blood: { color: "#6e1a22", roughness: 0.3, clearcoat: 0.7 },
  myocardium: { color: "#9c3d38", grain: "fiber", roughness: 0.55 },
  pericardium: { color: "#e8dcc8", roughness: 0.4, clearcoat: 0.4 },
  bone: { color: "#efe6d0", grain: "bone", roughness: 0.6 },
  marrow: { color: "#c98f6e", grain: "marrow", roughness: 0.7 },
  cartilage: { color: "#d3e2e2", roughness: 0.3, clearcoat: 0.5 },
  disc: { color: "#c5d6dd", grain: "fiber", roughness: 0.45 },
  liver: { color: "#7f3b2f", grain: "mottle", roughness: 0.45, clearcoat: 0.35 },
  spleen: { color: "#6e2c40", grain: "mottle", roughness: 0.5, clearcoat: 0.3 },
  stomach: { color: "#c98377", grain: "fiber", roughness: 0.5 },
  esophagus: { color: "#b8665a", grain: "fiber", roughness: 0.5 },
  lumen: { color: "#9b4a45", roughness: 0.3, clearcoat: 0.6 },
  kidney: { color: "#8a4038", grain: "mottle", roughness: 0.55 },
  gut: { color: "#cf9a88", grain: "soft", roughness: 0.55 },
};
/** 塗る順（後ほど手前。板は区分どうし少し重ねてある） */
const ORDER = ["soft", "muscle", "gut", "kidney", "spleen", "liver", "stomach", "lumen", "esophagus", "pericardium", "myocardium", "blood", "pleural-space", "lung",
  "fissure", "intercostal", "diaphragm", "tendon", "artery", "vein", "bronchus", "cartilage", "disc", "bone", "marrow", "skin"];

/** 区分 → タップしたときの名前と図鑑の語 */
export const BREATH_PICKS: Record<string, [string, string?]> = {
  "b-lung": ["肺（肺胞が集まった実質）", "lung"], "b-fissure": ["葉間裂（肺葉の境。臓側胸膜が入りこむ）", "oblique-fissure"],
  "b-pleural-space": ["胸膜腔（壁側胸膜と臓側胸膜の間。肺の下は肋骨横隔洞）", "pleural-cavity"], "b-bronchus": ["気管・気管支（軟骨の壁）", "trachea"],
  "b-diaphragm": ["横隔膜（主な吸気筋）", "diaphragm"], "b-tendon": ["横隔膜の腱中心", "central-tendon-of-diaphragm"], "b-intercostal": ["肋間筋（外肋間筋・内肋間筋）", "external-intercostal"],
  "b-bone": ["骨（肋骨・椎骨・鎖骨）", "ribs"], "b-marrow": ["骨の中（海綿質）", "ribs"], "b-cartilage": ["肋軟骨", "costal-cartilages"], "b-disc": ["椎間板", "intervertebral-disc"],
  "b-muscle": ["胸壁・背中・腹壁の筋"], "b-soft": ["脂肪・結合組織"], "b-skin": ["皮膚"], "b-artery": ["動脈（大動脈・肺動脈）", "pulmonary-artery"], "b-vein": ["静脈（肺静脈など）", "pulmonary-veins"],
  "b-blood": ["心臓の中の血液（左心房・左心室）", "left-atrium"], "b-myocardium": ["心臓の壁（心筋）", "heart"], "b-pericardium": ["心膜", "pericardium"],
  "b-liver": ["肝臓", "liver"], "b-spleen": ["脾臓", "spleen"], "b-stomach": ["胃", "stomach"], "b-esophagus": ["食道", "esophagus"], "b-lumen": ["食道・胃の中"],
  "b-kidney": ["腎臓", "kidney"], "b-gut": ["腸（結腸・小腸）"], "b-air": ["気管・気管支の中の空気"],
};

export interface BreathTag {
  text: string;
  note?: string;
  kind: string;
  at: Vec3;
  term?: string;
  plane: BreathPlane;
  /** 吸うとき・吐くときだけ出す札 */
  phase?: "in" | "out";
  /** 大事な所だけのときに隠す札 */
  minor?: boolean;
  /** 深呼吸のときだけ（deep）・安静呼吸のときだけ（quiet）出す札 */
  depth?: "deep" | "quiet";
  /** スマホ（3Dが小さい）では出さない札（矢印・流れが同じことを見せている札、ほかの断面にもある札） */
  wide?: boolean;
  /** 動きにつれて札を動かす元の点（面の上の h, y と、手前への浮き） */
  rest: [number, number, number];
}

export interface BreathModel {
  root: THREE.Group;
  tags: BreathTag[];
  /** 見る向き（名前・断面・カメラの向き・寄せる箱） */
  views: { label: string; plane: BreathPlane; from: Vec3; frame: THREE.Object3D }[];
  /** 札を置かない所（断面ごと） */
  clear: Record<BreathPlane, THREE.Object3D[]>;
  plane: BreathPlane;
  setPlane(plane: BreathPlane): void;
  /**
   * breath: 実測の動きの重み（0〜。安静の吸い終わりで 1・深呼吸は 2.4 倍・2倍で見ると 2）。flow: 流れ（-1〜1、吸うと +）。dt: 秒。
   * ribs: 深呼吸で足す胸郭の広がりの重み（深呼吸の吸い終わりで 1）
   */
  update(breath: number, flow: number, dt: number, ribs?: number): void;
  /** 空気の流れ・矢印を出すか */
  show: { flow: boolean; arrows: boolean };
  /** 深呼吸か（胸壁の矢印は深呼吸のときだけ。安静呼吸の胸壁はほとんど動かない） */
  deep: boolean;
  /** 前頭断の矢印（吸う・吐く。テストで見る） */
  arrows: { inhale: THREE.Object3D[]; exhale: THREE.Object3D[] };
}

/** 平らな矢印（長さ 1・+x の向き・根もと 0）。pad だけ太らせると縁取り */
function arrowShape(pad: number, width = 0.24): THREE.ShapeGeometry {
  const w = width + pad;
  const hw = width * 2.4 + pad * 1.5;
  const hl = 0.5;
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

/** 断面の手前に置く、縁取りつきの平らな矢印（ほかの物に隠れない） */
class FlatArrow {
  readonly group = new THREE.Group();
  private readonly materials: THREE.MeshBasicMaterial[] = [];
  constructor(parent: THREE.Object3D, fill: string, edge: string, private readonly z = 0.2) {
    const make = (pad: number, color: string, order: number) => {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const mesh = new THREE.Mesh(arrowShape(pad), material);
      mesh.renderOrder = order;
      mesh.userData.pick = false;
      this.materials.push(material);
      this.group.add(mesh);
    };
    make(0.07, edge, 30);
    make(0, fill, 31);
    this.group.visible = false;
    this.group.userData.pick = false;
    parent.add(this.group);
  }
  /** from から to へ（show: 0〜1。のびながら出る） */
  set(from: P2, to: P2, show: number): void {
    this.group.visible = show > 0.02;
    if (!this.group.visible) return;
    const L = Math.hypot(to[0] - from[0], to[1] - from[1]) * Math.min(1, show * 1.15);
    this.group.position.set(from[0], from[1], this.z);
    this.group.rotation.z = Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (const child of this.group.children) child.scale.set(Math.max(L, 1e-3), 1, 1);
    for (const m of this.materials) m.opacity = Math.min(1, show * 1.4);
  }
}

/** 区分の中で点 p にいちばん近い輪郭の点（札を区分の上に置く） */
function nearestOn(plane: BreathPlane, cat: string, p: P2): P2 {
  let best: P2 = p;
  let dist = Infinity;
  for (const shape of shapesOf(plane, cat)) {
    for (const loop of [shape.outer, ...shape.holes]) {
      for (const [a, y] of loop) {
        const d = (a - p[0]) ** 2 + (y - p[1]) ** 2;
        if (d < dist) {
          dist = d;
          best = [a, y];
        }
      }
    }
  }
  return best;
}

/** 点が区分の形の中か（偶奇） */
function inside(shapes: SectionShape[], a: number, y: number): boolean {
  let hit = false;
  for (const shape of shapes) {
    for (const loop of [shape.outer, ...shape.holes]) {
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [xi, yi] = loop[i];
        const [xj, yj] = loop[j];
        if (yi > y !== yj > y && a < xi + ((y - yi) / (yj - yi)) * (xj - xi)) hit = !hit;
      }
    }
  }
  return hit;
}

// ---------------------------------------------------------------- 空気の流れ（前頭断）

/** 気管 → 気管分岐部 → 主気管支 → 葉気管支 → 肺の中（前頭断の cm）。肺の中へ入ると広がって薄れる */
const TRACHEA: P2[] = [[-0.05, 18.4], [-0.1, 15], [-0.15, 11.5], [-0.25, 9.4]];
const AIRWAYS: { points: P2[]; lumen: number }[] = [
  { points: [...TRACHEA, [-1.3, 8.0], [-2.8, 7.3], [-3.4, 5.0], [-5.3, 2.2], [-8.0, -1.0], [-10.2, -3.6]], lumen: 0 },
  { points: [...TRACHEA, [-1.3, 8.0], [-2.8, 7.4], [-4.0, 10.6], [-4.4, 12.4], [-6.2, 14.6], [-7.6, 15.2]], lumen: 0 },
  { points: [...TRACHEA, [1.3, 8.2], [3.6, 7.6], [6.4, 6.6], [8.1, 3.4], [8.7, 0.2], [10.4, -3.4]], lumen: 0 },
  { points: [...TRACHEA, [1.3, 8.2], [3.6, 7.7], [4.6, 11.4], [5.4, 13.8], [7.0, 15.4]], lumen: 0 },
];

// ---------------------------------------------------------------- 模型

export function buildBreathing(): BreathModel {
  const root = new THREE.Group();
  const groups: Record<BreathPlane, THREE.Group> = { coronal: new THREE.Group(), sagittal: new THREE.Group() };
  // 矢状断は a（前）を体の +z、手前の面を体の右（-x）へ向ける（板の z → 体の -x）
  groups.sagittal.rotation.y = -Math.PI / 2;
  groups.sagittal.position.x = SAG_X;
  root.add(groups.coronal, groups.sagittal);
  /** 面の上の (h, y, 手前への浮き) → 模型の座標 */
  const toModel = (plane: BreathPlane, h: number, y: number, z = 0.3): Vec3 => (plane === "coronal" ? [h, y, z] : [SAG_X - z, y, h]);

  const lungMaterials: THREE.MeshPhysicalMaterial[] = [];
  const morphed: THREE.Mesh[] = [];
  const shift: P2 = [0, 0];
  /** 板の頂点の、2つの形のずれ（重ね合わせ）: 安静呼吸の吸い終わりの実測の動き・深呼吸で足す胸郭の広がり */
  const addMorph = (plane: BreathPlane, geometry: THREE.BufferGeometry) => {
    const position = geometry.getAttribute("position") as THREE.BufferAttribute;
    const targets = [[1, 0], [0, 1]].map(([T, R]) => {
      const delta = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        breathShift(plane, position.getX(i), position.getY(i), T, shift, R);
        delta[i * 3] = shift[0];
        delta[i * 3 + 1] = shift[1];
      }
      return new THREE.Float32BufferAttribute(delta, 3);
    });
    geometry.morphAttributes.position = targets;
    geometry.morphTargetsRelative = true;
    geometry.computeBoundingSphere();
    if (geometry.boundingSphere) geometry.boundingSphere.radius += 6;
  };
  const sideWall = physical("#b7675f", 0.4, 0.4);
  const skinSide = physical("#e2a98f", 0.55, 0.1);
  for (const plane of ["coronal", "sagittal"] as const) {
    const list = [...regions(plane)].filter((r) => r.cat !== "air").sort((a, b) => ORDER.indexOf(a.cat) - ORDER.indexOf(b.cat));
    for (const region of list) {
      const look = LOOK[region.cat] ?? { color: "#ff00ff" };
      const cap = physical(look.color, look.roughness ?? 0.6, look.clearcoat ?? 0, look.grain ? grain(look.grain) : null);
      if (region.cat === "lung") lungMaterials.push(cap);
      const geometry = slab(region.shapes, D, 0, 0.42, true, () => 0.42);
      addMorph(plane, geometry);
      const mesh = new THREE.Mesh(geometry, [cap, region.cat === "skin" ? skinSide : sideWall]);
      mesh.userData.pick = `b-${region.cat}`;
      mesh.position.z = (region.cat === "skin" ? ORDER.length : ORDER.indexOf(region.cat)) * 0.001;
      mesh.frustumCulled = false;
      groups[plane].add(mesh);
      morphed.push(mesh);
    }
    // 気管・気管支・胃の中の奥の壁（ぬれた粘膜）
    const air = shapesOf(plane, "air");
    if (air.length) {
      const geometry = slab(air, 0.01, -D + 0.005, 0.42, false, () => 0.42);
      addMorph(plane, geometry);
      const far = new THREE.Mesh(geometry, physical("#7d3a3a", 0.45, 0.5));
      far.userData.pick = "b-air";
      far.frustumCulled = false;
      groups[plane].add(far);
      morphed.push(far);
    }
  }

  // ---------------------------------------------------------------- 矢印（① 横隔膜 ② 胸壁 ③ 空気）
  const RED = "#e0261c";
  const GRAY = "#8f9aa6";
  const SKY = "#3cb7ef";
  const arrows = {
    coronal: {
      inhale: [new FlatArrow(groups.coronal, RED, "#ffffff"), new FlatArrow(groups.coronal, RED, "#ffffff"), new FlatArrow(groups.coronal, RED, "#ffffff"),
        new FlatArrow(groups.coronal, RED, "#ffffff"), new FlatArrow(groups.coronal, SKY, "#ffffff")],
      exhale: [new FlatArrow(groups.coronal, GRAY, "#3b4148"), new FlatArrow(groups.coronal, GRAY, "#3b4148"), new FlatArrow(groups.coronal, GRAY, "#3b4148"),
        new FlatArrow(groups.coronal, GRAY, "#3b4148"), new FlatArrow(groups.coronal, GRAY, "#3b4148")],
    },
    sagittal: {
      inhale: [new FlatArrow(groups.sagittal, RED, "#ffffff"), new FlatArrow(groups.sagittal, RED, "#ffffff"), new FlatArrow(groups.sagittal, RED, "#ffffff")],
      exhale: [new FlatArrow(groups.sagittal, GRAY, "#3b4148"), new FlatArrow(groups.sagittal, GRAY, "#3b4148"), new FlatArrow(groups.sagittal, GRAY, "#3b4148")],
    },
  };
  const C = CAVITY;
  const domeR: P2 = [-7.5, C.coronal.dome.at(-7.5)];
  const domeL: P2 = [7.5, C.coronal.dome.at(7.5)];
  const wallR: P2 = [-(-C.coronal.lo.at(-3)) - 1.6, -3];
  const wallL: P2 = [C.coronal.hi.at(-3) + 1.6, -3];
  const domeS: P2 = [0, 0];
  {
    // 矢状断のドームの頂
    let best = -Infinity;
    for (let a = C.sagittal.h0; a < C.sagittal.h1; a += 0.2) {
      const t = C.sagittal.dome.at(a);
      if (Number.isFinite(t) && t > best && a > -6 && a < 10) {
        best = t;
        domeS[0] = a;
        domeS[1] = t;
      }
    }
  }
  const chestFront: P2 = [C.sagittal.hi.at(2) + 2.2, 2];
  const bellyFront: P2 = [C.sagittal.hi.at(-14) + 1.4, -14];
  /** 深呼吸で足す胸郭の広がりの今の重み */
  let R = 0;
  /** 面の上の点 p を今のずれで動かした所 */
  const moved = (plane: BreathPlane, p: P2, T: number): P2 => {
    breathShift(plane, p[0], p[1], T, shift, R);
    return [p[0] + shift[0], p[1] + shift[1]];
  };
  const add = (p: P2, d: P2): P2 => [p[0] + d[0], p[1] + d[1]];

  // ---------------------------------------------------------------- 札
  const tags: BreathTag[] = [];
  const tag = (plane: BreathPlane, text: string, kind: string, at: P2, extra: Partial<BreathTag> = {}) => {
    const t: BreathTag = { text, kind, plane, at: toModel(plane, at[0], at[1]), rest: [at[0], at[1], 0.3], ...extra };
    tags.push(t);
    return t;
  };
  const centroid = (plane: BreathPlane, cat: string): P2 => {
    const shapes = shapesOf(plane, cat);
    const big = shapes.reduce((a, b) => (a.outer.length > b.outer.length ? a : b));
    const c = big.outer.reduce((s, [a, y]) => [s[0] + a / big.outer.length, s[1] + y / big.outer.length], [0, 0]);
    return inside([big], c[0], c[1]) ? [c[0], c[1]] : nearestOn(plane, cat, [c[0], c[1]]);
  };
  // 前頭断
  tag("coronal", "気管", "organ", [-0.1, 15.5], { term: "trachea" });
  tag("coronal", "気管分岐部", "note", [-0.25, 8.9], { term: "tracheal-bifurcation", minor: true });
  tag("coronal", "右主気管支", "organ", [-2.8, 7.3], { term: "main-bronchus", note: "太く短く急" });
  tag("coronal", "左主気管支", "organ", [3.6, 7.6], { term: "main-bronchus", wide: true });
  tag("coronal", "右肺", "chamber", [-9.5, 4], { term: "lung" });
  tag("coronal", "左肺", "chamber", [10, 4], { term: "lung" });
  tag("coronal", "横隔膜", "organ", nearestOn("coronal", "diaphragm", [-10.5, C.coronal.dome.at(-10.5)]), { term: "diaphragm" });
  tag("coronal", "腱中心", "note", nearestOn("coronal", "tendon", [2, 0]), { term: "central-tendon-of-diaphragm", minor: true });
  tag("coronal", "肋骨", "organ", nearestOn("coronal", "bone", [16.5, 4]), { term: "ribs" });
  tag("coronal", "肋間筋", "organ", nearestOn("coronal", "intercostal", [-16.5, 0]), { term: "external-intercostal", minor: true });
  tag("coronal", "肋骨横隔洞", "organ", nearestOn("coronal", "pleural-space", [-15, -11]), { term: "costodiaphragmatic-recess", note: "胸膜腔のすき間" });
  tag("coronal", "心臓", "organ", centroid("coronal", "blood"), { term: "heart", minor: true });
  tag("coronal", "肝臓", "organ", [-8, -10], { term: "liver", wide: true });
  tag("coronal", "脾臓", "organ", centroid("coronal", "spleen"), { term: "spleen", minor: true });
  tag("coronal", "胃", "organ", centroid("coronal", "stomach"), { term: "stomach", minor: true });
  tag("coronal", "横隔膜が縮んで下がる", "note", add(domeL, [0, -4.2]), { phase: "in" });
  tag("coronal", "肋骨が上がり、胸郭が広がる", "note", add(wallR, [-1.2, 3.6]), { phase: "in", wide: true, depth: "deep" });
  tag("coronal", "胸壁はほとんど動かない", "note", add(wallR, [-1.2, 3.6]), { phase: "in", wide: true, depth: "quiet", note: "安静呼吸は主に横隔膜" });
  tag("coronal", "空気が入る", "note", [2.6, 20.6], { phase: "in", wide: true });
  tag("coronal", "横隔膜がゆるんで上がる", "note", add(domeL, [0, -4.2]), { phase: "out" });
  tag("coronal", "胸郭が弾性で戻る", "note", add(wallR, [-1.2, 3.6]), { phase: "out", wide: true, depth: "deep" });
  tag("coronal", "空気が出る", "note", [2.6, 20.6], { phase: "out", wide: true });
  // 矢状断
  tag("sagittal", "右肺", "chamber", [2, 8], { term: "lung" });
  tag("sagittal", "横隔膜", "organ", nearestOn("sagittal", "diaphragm", add(domeS, [4, -0.5])), { term: "diaphragm" });
  tag("sagittal", "肝臓", "organ", [2, -10], { term: "liver", wide: true });
  tag("sagittal", "肋骨", "organ", nearestOn("sagittal", "bone", [-9, 4]), { term: "ribs" });
  tag("sagittal", "肋軟骨", "organ", nearestOn("sagittal", "cartilage", [13, -6]), { term: "costal-cartilages", minor: true });
  tag("sagittal", "肋骨横隔洞", "organ", nearestOn("sagittal", "pleural-space", [-8, -12]), { term: "costodiaphragmatic-recess", note: "胸膜腔のすき間" });
  tag("sagittal", "斜裂", "note", nearestOn("sagittal", "fissure", [0, 0]), { term: "oblique-fissure", minor: true });
  tag("sagittal", "横隔膜が縮んで下がる", "note", add(domeS, [0, -4.4]), { phase: "in" });
  tag("sagittal", "肋骨が上がり、胸郭が広がる", "note", add(chestFront, [0.6, 3.4]), { phase: "in", note: "胸の前の壁が前・上へ", depth: "deep" });
  tag("sagittal", "胸壁はほとんど動かない", "note", add(chestFront, [0.6, 3.4]), { phase: "in", note: "安静呼吸は主に横隔膜", depth: "quiet" });
  tag("sagittal", "腹が前へ出る", "note", add(bellyFront, [1.2, -1.8]), { phase: "in", minor: true });
  tag("sagittal", "横隔膜がゆるんで上がる", "note", add(domeS, [0, -4.4]), { phase: "out" });
  tag("sagittal", "胸郭が弾性で戻る", "note", add(chestFront, [0.6, 3.4]), { phase: "out", depth: "deep" });

  // ---------------------------------------------------------------- 空気の流れ（前頭断の気管・気管支）
  const airShapes = shapesOf("coronal", "air");
  const paths = AIRWAYS.map((w) => new Path2(resample(w.points, 0.12)));
  const tracheaLength = new Path2(resample(TRACHEA, 0.12)).length;
  const STREAKS = 96;
  const SEG = 7;
  const rand = (k: number) => {
    const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const streaks = Array.from({ length: STREAKS }, (_, i) => ({
    path: i % paths.length,
    s: rand(i + 70) * paths[i % paths.length].length,
    lane: rand(i) * 2 - 1,
    depth: rand(i + 500),
    pace: 0.8 + 0.4 * rand(i + 900),
  }));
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
  groups.coronal.add(flowMesh);
  /** 道すじの s での、筋が広がる半分の幅（気管 0.75・気管支 0.4・肺の中へ広がる） */
  const halfWidth = (path: Path2, s: number) => {
    if (s < tracheaLength) return 0.62;
    const k = (s - tracheaLength) / (path.length - tracheaLength);
    return 0.3 + 1.5 * smoothstep(0.42, 1, k);
  };
  /** 流れる速さ（細い所ほど速い: 気管 > 気管支 > 肺の奥） */
  const paceAt = (path: Path2, s: number) => (s < tracheaLength ? 1.5 : 1.5 - 1.0 * smoothstep(tracheaLength, path.length * 0.85, s));
  const INHALE_RGB = [0.42, 0.84, 1.0];
  const INFLATED = new THREE.Color("#f0c0bb");
  const EXHALE_RGB = [0.88, 0.9, 0.93];
  let airMix = 1;

  // ---------------------------------------------------------------- 見る向き・札を置かない所
  const box = (plane: BreathPlane, h0: number, h1: number, y0: number, y1: number, depth: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(h1 - h0, y1 - y0, depth), new THREE.MeshBasicMaterial());
    mesh.position.set((h0 + h1) / 2, (y0 + y1) / 2, z);
    mesh.visible = false;
    mesh.userData.pick = false;
    groups[plane].add(mesh);
    return mesh;
  };
  const [ch0, ch1, cy0, cy1] = DATA.coronal.frame;
  const [sh0, sh1, sy0, sy1] = DATA.sagittal.frame;
  const frameCoronal = box("coronal", ch0, ch1, cy0, Math.min(cy1, 21), D, -D / 2);
  const frameSagittal = box("sagittal", sh0, sh1, sy0, Math.min(sy1, 19), D, -D / 2);
  const frameBase = box("coronal", -17, 1, -14, 4, D, -D / 2);
  const clear: Record<BreathPlane, THREE.Object3D[]> = {
    // 気管と主気管支（空気の流れ）・横隔膜のドームの帯（下がる所）
    coronal: [box("coronal", -2.2, 2.2, 9, 21, 0.2, 0), box("coronal", -4.2, 7.6, 4.2, 9.6, 0.2, 0)],
    sagittal: [],
  };

  const model: BreathModel = {
    root,
    tags,
    views: [
      { label: "前から（前頭断）", plane: "coronal", from: [0, 0.03, 1], frame: frameCoronal },
      { label: "右から（矢状断）", plane: "sagittal", from: [-1, 0.03, 0.02], frame: frameSagittal },
      { label: "肺の底（拡大）", plane: "coronal", from: [0, 0.03, 1], frame: frameBase },
      { label: "斜め", plane: "coronal", from: [-0.55, 0.22, 0.8], frame: frameCoronal },
    ],
    clear,
    plane: "coronal",
    show: { flow: true, arrows: true },
    deep: false,
    arrows: { inhale: arrows.coronal.inhale.map((a) => a.group), exhale: arrows.coronal.exhale.map((a) => a.group) },
    setPlane(plane) {
      model.plane = plane;
      groups.coronal.visible = plane === "coronal";
      groups.sagittal.visible = plane === "sagittal";
    },
    update(breath, flow, dt, ribs = 0) {
      const T = breath;
      R = ribs;
      for (const mesh of morphed) {
        mesh.morphTargetInfluences![0] = T;
        mesh.morphTargetInfluences![1] = R;
      }
      // 肺は空気が入ると少し明るく（肺胞がふくらむ。深呼吸でいちばん）
      const fullness = Math.min(1, Math.max(0, T / DEEP_SECTION));
      for (const m of lungMaterials) m.color.set(LOOK.lung.color).lerp(INFLATED, fullness * 0.75);
      // 矢印: 吸うとき（赤・水色）／吐くとき（灰色）。流れの強さに合わせて出し入れ
      const strength = Math.min(1, Math.abs(flow) * 1.6);
      const grow = (x: number) => {
        const t = Math.min(1, Math.max(0, (x - 0.02) / 0.16));
        return t * t * (3 - 2 * t) * (0.6 + 0.4 * strength) * (model.show.arrows ? 1 : 0);
      };
      const gin = grow(flow);
      const gout = grow(-flow);
      // 胸壁の矢印は深呼吸のときだけ
      const wallIn = model.deep ? gin : 0;
      const wallOut = model.deep ? gout : 0;
      const cor = arrows.coronal;
      const dR = moved("coronal", domeR, T);
      const dL = moved("coronal", domeL, T);
      const wR = moved("coronal", wallR, T);
      const wL = moved("coronal", wallL, T);
      cor.inhale[0].set(add(dR, [0, 0.6]), add(dR, [0, -2.6]), gin);
      cor.inhale[1].set(add(dL, [0, 0.6]), add(dL, [0, -2.6]), gin);
      cor.inhale[2].set(wR, add(wR, [-2.4, 1.2]), wallIn);
      cor.inhale[3].set(wL, add(wL, [2.4, 1.2]), wallIn);
      cor.inhale[4].set([0, 23.6], [0, 19.4], gin);
      cor.exhale[0].set(add(dR, [0, -2.6]), add(dR, [0, 0.4]), gout);
      cor.exhale[1].set(add(dL, [0, -2.6]), add(dL, [0, 0.4]), gout);
      cor.exhale[2].set(add(wR, [-2.4, 1.2]), wR, wallOut);
      cor.exhale[3].set(add(wL, [2.4, 1.2]), wL, wallOut);
      cor.exhale[4].set([0, 19.4], [0, 23.6], gout);
      const sag = arrows.sagittal;
      const dS = moved("sagittal", domeS, T);
      const cF = moved("sagittal", chestFront, T);
      const bF = moved("sagittal", bellyFront, T);
      sag.inhale[0].set(add(dS, [0, 0.6]), add(dS, [0, -2.6]), gin);
      sag.inhale[1].set(cF, add(cF, [2.2, 1.2]), wallIn);
      sag.inhale[2].set(bF, add(bF, [2.0, 0]), gin * 0.9);
      sag.exhale[0].set(add(dS, [0, -2.6]), add(dS, [0, 0.4]), gout);
      sag.exhale[1].set(add(cF, [2.2, 1.2]), cF, wallOut);
      sag.exhale[2].set(add(bF, [2.0, 0]), bF, gout * 0.9);

      // 札は動く形について行く
      for (const t of tags) {
        const [h, y, z] = t.rest;
        const p = moved(t.plane, [h, y], T);
        const at = toModel(t.plane, p[0], p[1], z);
        t.at[0] = at[0];
        t.at[1] = at[1];
        t.at[2] = at[2];
      }

      // 空気の流れの筋
      flowMesh.visible = model.show.flow && model.plane === "coronal";
      if (!flowMesh.visible) return;
      const speed = flow * 7.5;
      const visible = Math.min(1, Math.abs(flow) / 0.18);
      const target = flow >= 0 ? 1 : 0;
      airMix += (target - airMix) * Math.min(1, dt * 4);
      const rgb = INHALE_RGB.map((v, k) => EXHALE_RGB[k] + (v - EXHALE_RGB[k]) * airMix);
      const head = 0.55;
      for (const [i, st] of streaks.entries()) {
        const path = paths[st.path];
        const L = path.length;
        st.s += speed * st.pace * paceAt(path, st.s) * dt;
        if (st.s > L) st.s -= L;
        if (st.s < 0) st.s += L;
        const len = 0.9 * paceAt(path, st.s) * (0.5 + 0.5 * visible);
        for (let j = 0; j <= SEG; j++) {
          // 頭は流れの先（吸うときは s の大きい方）
          const back = (j / SEG) * len * (flow >= 0 ? 1 : -1);
          const s = Math.min(L, Math.max(0, st.s - back));
          const c = path.at(s);
          const n = path.normal(s);
          const off = st.lane * halfWidth(path, s);
          const p: P2 = [c[0] + n[0] * off, c[1] + n[1] * off];
          const q = moved("coronal", p, T);
          const inAir = inside(airShapes, p[0], p[1]);
          const z = inAir ? -0.2 - st.depth * 1.4 : 0.08;
          const width = (inAir ? 0.1 : 0.16) * (1 - (j / SEG) * 0.6);
          const tx = path.normal(s);
          const base = (i * (SEG + 1) + j) * 2;
          flowPos.set([q[0] + tx[0] * width, q[1] + tx[1] * width, z, q[0] - tx[0] * width, q[1] - tx[1] * width, z], base * 3);
          // 入る所（気管の上）・肺の奥ではぼかす。肺の中は薄く
          const k = s / L;
          const fade = smoothstep(0, 0.06, k) * (1 - smoothstep(0.82, 1, k)) * (inAir ? 1 : 0.55);
          const alpha = visible * fade * (1 - j / SEG) ** 1.2 * (j === 0 ? 1 : head + 0.45);
          for (const v of [base, base + 1]) flowCol.set([rgb[0], rgb[1], rgb[2], Math.min(1, alpha)], v * 4);
        }
      }
      flowGeometry.getAttribute("position").needsUpdate = true;
      flowGeometry.getAttribute("color").needsUpdate = true;
    },
  };
  model.setPlane("coronal");
  model.update(0, 0, 0);
  return model;
}
