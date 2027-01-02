import * as THREE from "three";
import { orbitAngle, orbitBetween } from "./orbit-path";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { joints, loadAttachments, loadModelIndex, organById, organTerms, pins, systemById, systems, termById, terms, type Attachments, type FigurePlane, type ModelIndex, type Motion, type Term, type View } from "./content";
import { areaById, areaEntries, attachmentOf, attachPart, extentOf, isLine, lineById, loadAreas, loadAttachment, type Area, type Line } from "./areas";
import { MARK_VERTEX, MarkOverlay, type MarkedPart } from "./mark-overlay";
import { drawingUp, pinCenter, pinSpread, type Cut, type Vec3 } from "./landmarks";
import { preferences } from "./settings";
import motionPathsJson from "../content/motion-paths.json";
import sexJson from "../content/sex.json";
import { layoutAround, layoutCallouts, layoutPair, layoutTags, leaderLine, type Rect, type TagBox, type TagPlace } from "./tag-layout";
import { BoneGuard, boneShape, type BoneShape } from "./bone-guard";
import { bindSkin, deformSkin, type SkinBinding, type SkinGrip, type SkinPathPose } from "./muscle-skin";
import type { Cinematic, CinemaLevel } from "./cinematic";
import { GLOW_GAIN, GLOW_ON, glowing } from "./glow";
import { expandRhythm, withFollowers } from "./joint-rhythm";
import { KineticProps, type KineticProp, type PropBody, type PropSite } from "./kinetic-props";

/** 3Dの体（男性・女性）。設定の「3Dの体」と、片方の性だけの語を開いたとき */
export type Sex = "male" | "female";

/** 片方の体だけの臓器の図（content/sex.json の organs）。その図では、片方の性だけの語を見せていなければその体にする */
const organSex = new Map<string, Sex>([
  ...sexJson.male.organs.map((id) => [id, "male"] as const),
  ...sexJson.female.organs.map((id) => [id, "female"] as const),
]);

/** ダブルタップで寄るときの、いちばん近い距離（m。以前の controls.minDistance 0.08 の2倍のまま） */
const ZOOM_FLOOR = 0.16;
/** 向きの目印の字と、その向き（モデル座標。本人の右は -x） */
const COMPASS_WORDS: [string, Vec3][] = [["上", [0, 1, 0]], ["下", [0, -1, 0]], ["前", [0, 0, 1]], ["後", [0, 0, -1]], ["右", [-1, 0, 0]], ["左", [1, 0, 0]]];
/** 見ている向きの言い方（カメラのある側。後ろだけ「後ろ」と読ませる） */
const COMPASS_SIDES: [string, string, number, number][] = [["右", "左", 0, -1], ["前", "後ろ", 2, 1], ["上", "下", 1, 1]];
/**
 * 向きの目印の小さな人（解剖学的正位）。胴（箱を正射影した輪郭）に、腕・脚・前を向いた足と、顔の向きを示す鼻。
 * 本人の右の手足は「右」の字と同じ色にする
 */
const COMPASS_TORSO: Vec3[] = [-1, 1].flatMap((z) => [[-0.2, 0.6, z * 0.1], [0.2, 0.6, z * 0.1], [0.13, 0.04, z * 0.09], [-0.13, 0.04, z * 0.09]] as Vec3[]);
const COMPASS_FIGURE: { from: Vec3; to: Vec3; side: "right" | "left" | "nose" }[] = [
  { from: [0, 0.8, 0.1], to: [0, 0.77, 0.22], side: "nose" },
  { from: [-0.24, 0.55, 0], to: [-0.31, 0.02, 0.03], side: "right" },
  { from: [-0.12, 0.05, 0], to: [-0.13, -0.78, 0], side: "right" },
  { from: [-0.13, -0.78, 0], to: [-0.14, -0.8, 0.17], side: "right" },
  { from: [0.24, 0.55, 0], to: [0.31, 0.02, 0.03], side: "left" },
  { from: [0.12, 0.05, 0], to: [0.13, -0.78, 0], side: "left" },
  { from: [0.13, -0.78, 0], to: [0.14, -0.8, 0.17], side: "left" },
];
const COMPASS_HEAD: Vec3 = [0, 0.8, 0];
const SVG = "http://www.w3.org/2000/svg";

/** 平面の点の凸包（向きの目印の胴の輪郭） */
function hull(points: readonly (readonly [number, number, ...number[]])[]): [number, number][] {
  const sorted = points.map(([x, y]) => [x, y] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

export interface SceneSpec {
  /** 表示してタップで選べる系統 */
  systems: string[];
  /** 位置の手がかりとして半透明で添える系統（選べない） */
  context?: string[];
  /** 皮膚の輪郭を半透明で添える */
  body?: boolean;
  /** 添える系統の濃さ（ふだん 0.16。関節・靱帯は骨を少し濃く添える） */
  contextOpacity?: number;
  /** 臓器の場面（content/organs.json の ID）。その臓器の語だけを、臓器の箱の中に切って見せる（皮膚・添える系統は出さない） */
  organ?: string;
}

/**
 * 断面: axis に垂直な面で切り、keep の側（1 なら座標が at より大きい側）を残す。
 * normal があれば斜めの面（normal・p ≥ at の側を残す。臓器の切って見る面）。axis はつまみの向きの目安だけになる
 */
export interface Section {
  axis: "x" | "y" | "z";
  at: number;
  keep: 1 | -1;
  normal?: Vec3;
  /** 切り口を見るときのカメラの向き（無ければ切り取った側から） */
  from?: Vec3;
}

/** 骨学試験 D の図の番号。project があれば、点の手前にあるその語の骨の面へ移す（ピンが骨の裏・中にある、骨の語の中心） */
export interface DrawingMark {
  text: string;
  at: Vec3;
  n?: Vec3;
  project?: string;
}

/**
 * 3D模型（#/model。src/ui/model.ts）の見せ方。人体模型のように、系統ごとの濃さを変え、部品（GLB の部品ID）を隠す・薄くする・選ぶ・動かす。
 * opacity は系統ID（皮膚は "body"）ごとの濃さ 0〜1（0 は出さない）。offsets は部品を動かした量（体の座標 m）。
 * explode は分解の度合い 0〜1（見えている部品の真ん中から外へ離す）。side は片側だけ見せる（本人の右・左）
 */
export interface ModelSpec {
  opacity: Record<string, number>;
  hidden: string[];
  faded: string[];
  selected: string[];
  /** 選んだ部品のほかを、ごく薄くする */
  solo: boolean;
  side: "both" | "right" | "left";
  explode: number;
  offsets: Record<string, Vec3>;
}

/** タップした画面の位置と、その下に重なっている部品（手前から。同じ部品は1つに）。3D模型で奥の部品を選ぶのに使う */
export interface PickTap {
  x: number;
  y: number;
  layers: { element: string; point: Vec3 }[];
}

/** 3D模型で、部品をドラッグして動かす。start は押した部品から動かす部品（null ならふだんどおり回す）、end は動かした量 */
export interface PartDrag {
  /** 選んだ部品の「動かす」を押しているか（ふだんは回すだけ） */
  enabled: () => boolean;
  start: (elementId: string) => string[] | null;
  end: (elements: string[], delta: Vec3) => void;
}

/**
 * 動きの図鑑の場面（setStage）。solid の部品はふだんの色で、glass の部品は透かして、ghost の部品はごく薄く見せ、ほかは隠す。
 * colors で部品の色を替える（部屋の色分けなど）
 */
export interface StageSpec {
  solid: string[];
  glass?: string[];
  ghost?: string[];
  colors?: Record<string, string>;
  /** glass の輪郭の濃さ（ふだん 0.8） */
  glassStrength?: number;
  /** 皮膚の輪郭をごく薄く添える（show で body を読み込んでおく） */
  body?: boolean;
  /** 光るように（照明に依らない色で）描く部品。透かした壁の奥でも見える（刺激伝導系など） */
  glow?: string[];
}

/** 動きの図鑑で頂点を動かす部品: rest は動かす前の頂点（体の座標、x y z の並び）、position に今の位置を書いて deformed() を呼ぶ */
export interface Deformable {
  element: string;
  rest: Float32Array;
  position: Float32Array;
}

/** 動きの図鑑の粒（血液・空気・興奮）。position・color（0〜1）・size（0 で隠す。半径の倍率）に書いて dotsChanged() を呼ぶ */
export interface Dots {
  capacity: number;
  position: Float32Array;
  color: Float32Array;
  size: Float32Array;
  /** 0 より大きい粒は光る粒で描く（循環の「1滴」） */
  glow: Float32Array;
}

/** 関節と筋の動きで、動かない骨の色（骨の色を背景へ寄せて沈めたもの） */
const KINETIC_DIM = "#958c7f";

/** 粒の形（setDots） */
export type DotStyle = "cells" | "glow" | "plain";
/** 動きを減らす設定の端末では、粒の回転・筋の光の縞を止める（再生した動きはそのまま） */
const STILL = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const DOT_Q = new THREE.Quaternion();
const DOT_M = new THREE.Matrix4();
const DOT_AXIS = new THREE.Vector3();
const DOT_P = new THREE.Vector3();
const DOT_S = new THREE.Vector3();

/**
 * 赤血球の形: 両面のくぼんだ円盤（Evans と Fung 1972 の式。半径 1、厚さは縁で約 0.65・中央で約 0.21）。
 * 粒の大きさの見え方をそろえるため、半径 1 の円盤にする
 */
export function redCellGeometry(n = 14, around = 20): THREE.BufferGeometry {
  const half = (x: number) => 0.5 * Math.sqrt(Math.max(0, 1 - x * x)) * (0.207 + 2.0 * x * x - 1.12 * x ** 4);
  const top: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    // 縁に点を寄せる（縁の丸みをなめらかに）
    const x = Math.sin((i / n) * Math.PI / 2);
    top.push(new THREE.Vector2(Math.max(1e-4, x * 0.999), half(x)));
  }
  // LatheGeometry は下から上への順で外向きの面になるので、下の面の中央 → 縁 → 上の面の中央
  const profile = [...top.map((p) => new THREE.Vector2(p.x, -p.y)), ...top.slice(0, -1).reverse()];
  return new THREE.LatheGeometry(profile, around);
}

/**
 * 体の3Dの代わりに見せる別の場面（からだの旅の「中から見る」。src/ride/view.ts）。体の場面はそのまま残り、外すと元の絵に戻る。
 * frame は描く直前に呼ばれる（composed は光のにじみの後処理を通すか）
 */
export interface Ride {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  frame(width: number, height: number, composed: boolean): void;
}

/** 動きの図鑑の模型の名前の札。element は呼んだ側が作り、at（object の座標）の所に置く */
export interface SchematicTag {
  element: HTMLElement;
  at: Vec3;
  object?: THREE.Object3D;
  /** 物の横に縦1列に並べ、引き出し線で結ぶ（物を隠さない。関節と筋の動きの筋の名前） */
  callout?: boolean;
  /** 左右を比べる札: 手足の上の同じ高さに、それぞれの点の真上へ置く（神経を切る） */
  pair?: boolean;
  /** 置く順（小さいほど先。よける所〈setTagClear〉があるとき、置き場が足りなければ後の札から隠れる）。無ければ 2 */
  rank?: number;
}

/** 骨学試験 D の図: terms の部品だけを side の側で見せ（ほかは隠す）、cut で切る */
export interface DrawingSpec {
  terms: string[];
  side: "right" | "left" | "both";
  cut?: Section;
  marks: DrawingMark[];
}

/** 表面の見せ方: 手前へのずらし lift（m）・画面の上のふくらみ thin（px）・くぼみの暗さを弱める割合 clear（src/mark-overlay.ts） */
interface MarkLook {
  lift: number;
  thin: number;
  clear: number;
}
const PLAIN: MarkLook = { lift: 0, thin: 0, clear: 0 };
/** 細い管のある系統。遠くからでも線がつながって見えるよう、少しふくらませて描く */
const TUBES = new Set(["nervous", "cardiovascular", "lymphatic"]);
const TUBE: MarkLook = { lift: 0, thin: 0.45, clear: 0 };
const TUBE_MARK: MarkLook = { lift: 0.0012, thin: 0.8, clear: 0.7 };
/** 筋は、重なる筋どうしの面が 2mm ほど入りまじるので、骨などより大きくずらす */
const MUSCLE_MARK: MarkLook = { lift: 0.0025, thin: 0, clear: 0.6 };
const BODY_MARK: MarkLook = { lift: 0.0008, thin: 0, clear: 0.6 };
const markLook = (system: string): MarkLook => (TUBES.has(system) ? TUBE_MARK : system === "muscular" ? MUSCLE_MARK : BODY_MARK);

/** 指やホイールで離れられる限り（m） */
const MAX_DISTANCE = 4;
const HIGHLIGHT = "#ff7a1a";
/** 局所解剖の境界の色（強調と同じ橙） */
export const REGION_BOUND = HIGHLIGHT;
const WRONG = "#3d7bd9";
/** 筋の起始・停止を骨の上に示す色 */
export const ORIGIN_COLOR = "#2f9e44";
export const INSERTION_COLOR = "#7048e8";
/** 1度に光らせられるスポット（骨の部位）の数。左右の折り返しも数える */
const SPOT_MAX = 64;
/** 小脳の上の端の高さ（m）。小脳の部位を示すときは、大脳と、これより上に真ん中のある部品を外す（脳幹は残る） */
const CEREBELLUM_TOP = 1.545;
/** 面のピン（src/areas.ts）の格子を並べる絵の横幅（点の番号を2つの座標に分ける。シェーダーの areaAt と同じ数） */
const AREA_WIDTH = 2048;
/** 基本の用語の図で、関節の動きの道すじを示す矢印の色 */
const PATH_COLOR = "#0c8599";
/** 断面で見せる局所解剖で、区画の外の語を描く色 */
const MUTED = "#8c8580";
/** 筋の動きを見せるとき、起始と停止を結ぶ帯の色 */
const BAND_COLOR = "#d9483b";
/**
 * 関節の動きの1回分（秒）: 初めの姿勢で止まる → 動く → 終わりの姿勢で止まる → 初めへゆっくり戻る。
 * 戻りを一瞬にすると、骨が初めの姿勢へ跳んで見える（前はそうだった）ので、動きより少し速く、なめらかに戻す
 */
const MOTION_HOLD = 0.6;
const MOTION_MOVE = 1.6;
const MOTION_END_HOLD = 0.7;
const MOTION_RETURN = 1.1;
const MOTION_CYCLE = MOTION_HOLD + MOTION_MOVE + MOTION_END_HOLD + MOTION_RETURN;

/** 0〜1 のなめらかな進み（初めと終わりの速さが 0） */
const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** 関節の動きの1回分の時刻（秒）→ 初めの姿勢（0）から終わりの姿勢（1）までの進み */
export function motionProgress(time: number): number {
  const t = ((time % MOTION_CYCLE) + MOTION_CYCLE) % MOTION_CYCLE;
  if (t < MOTION_HOLD) return 0;
  if (t < MOTION_HOLD + MOTION_MOVE) return easeInOut((t - MOTION_HOLD) / MOTION_MOVE);
  if (t < MOTION_HOLD + MOTION_MOVE + MOTION_END_HOLD) return 1;
  return 1 - easeInOut((t - MOTION_HOLD - MOTION_MOVE - MOTION_END_HOLD) / MOTION_RETURN);
}

/** 強調の色。null はその語のふだんの色（骨の部位を探す問題で、骨だけを見せるとき） */
type Highlight = Map<string, string | null>;

/** 筋の起始・停止の点（動かす前の位置）と、その点のある骨を動かす関節 */
interface Anchor {
  rest: THREE.Vector3;
  joints: string[];
}

/** 関節と筋の動きの帯（区間ごとの部品。belly の区間が筋腹、ほかは腱） */
interface KineticBand {
  path: Anchor[];
  parts: THREE.Mesh[];
  material: THREE.MeshStandardMaterial;
  belly: number;
  radius?: number;
}

/** 関節と筋の動きの帯の見え方（色・筋腹の半径 m・濃さ 0〜1）。level は活動の大きさ（0＝休み〜1。筋の形の色の濃さと張り）、masked は働き方の色を伏せる */
export interface KineticLook {
  color: string;
  width: number;
  opacity: number;
  level?: number;
  masked?: boolean;
  /** 止まった筋（神経を切った筋）: 筋の形を color の色のまま、縞も張りも無しで見せる */
  dead?: boolean;
  /**
   * 筋の形の中を流れる光の縞の向き（1＝縮みながら: 縞が筋腹の中央へ寄る、-1＝伸ばされながら: 外へ離れる、0＝長さを変えずに: その場で脈打つ）。
   * 無ければ縞を出さない
   */
  flow?: number;
}

/**
 * 関節と筋の動きの体全体の動き（°）。歩行の骨盤の左右の傾き roll（正で左が上がる）・回旋 yaw（正で右が前へ）・前傾 pitch
 */
export interface KineticBody {
  roll?: number;
  yaw?: number;
  pitch?: number;
}

/** 関節と筋の動きの体全体の姿勢: あおむけ・うつぶせ・左を下にした横向き・右を下にした横向き（無ければ立つ・座る） */
export type KineticPosture = "supine" | "prone" | "side" | "side-right";

/** 立った体（前が +z・上が +y・左が +x）を寝かせる行列。左右の股関節の高さのあたりを中心に回す */
function postureMatrix(posture?: KineticPosture): THREE.Matrix4 {
  if (!posture) return new THREE.Matrix4();
  const turn = posture.startsWith("side") ? new THREE.Matrix4().makeRotationZ(posture === "side" ? -Math.PI / 2 : Math.PI / 2) : new THREE.Matrix4().makeRotationX(posture === "supine" ? -Math.PI / 2 : Math.PI / 2);
  return new THREE.Matrix4().makeTranslation(0, 0.85, 0).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(0, -0.85, 0));
}

/** 筋の語のあとの @l は左の筋（左右で働き方の違う動き・両手足の動き） */
export const LEFT_MUSCLE = "@l";
const sideOf = (id: string): { base: string; left: boolean } => (id.endsWith(LEFT_MUSCLE) ? { base: id.slice(0, -LEFT_MUSCLE.length), left: true } : { base: id, left: false });

/** 関節と筋の動きの見せ方: 筋の形（曲げた筋の面）・透かして帯も・帯だけ */
export type KineticStyle = "flesh" | "both" | "bands";

/** 関節と筋の動きの筋の形（BodyParts3D・Z-Anatomy の筋の面を、帯と同じ道すじに沿って曲げる。src/muscle-skin.ts） */
interface KineticSkin {
  term: string;
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  /** 光の縞（MUSCLE_FLOW_*）の値 */
  flow: { flowColor: { value: THREE.Color }; flowLevel: { value: number }; flowDir: { value: number }; flowTime: { value: number }; flowShift: { value: number }; muscleLift: { value: number } };
  /** 縞を流した時刻（秒。flowShift を積み上げる） */
  flowAt?: number;
  binding: SkinBinding;
  paths: SkinAnchor[][];
  /** 筋を中へ入れない長い骨（src/bone-guard.ts）と、その骨を動かす関節 */
  guards: { guard: BoneGuard; joints: string[] }[];
  position: THREE.BufferAttribute;
  normal: THREE.BufferAttribute;
  /** 今の形を計算した姿勢と働きの大きさ */
  posed?: string;
}

/**
 * 筋の形の道すじの点。half の関節は角度の part（無ければ半分）だけ回す（関節のそばに足した経由点。筋が関節に巻きつくように。
 * 前腕では、橈骨のそばを通るほど 1・尺骨のそばを通るほど 0）
 */
interface SkinAnchor extends Anchor {
  half?: string[];
  part?: number;
}

/** 筋の付着の点（骨を動かす関節つき。r は点の広がり m） */
interface SkinSpots {
  origin: (Anchor & { r: number })[];
  insertion: (Anchor & { r: number })[];
}

/** 付着面のデータが無い筋で、骨の面からこの距離までの筋の面を付着の所とみなす（m） */
const NEAR_BONE = 0.005;
/** 正中の縁も付着の所とみなす骨（棘突起と、その上の靱帯） */
const SPINE = new Set(["cervical-vertebrae", "thoracic-vertebrae", "lumbar-vertebrae", "sacrum"]);
/** 筋の形の計算がこれ（ms）より長くかかる端末では、1コマに半分ずつ計算する */
const SKIN_BUDGET = 7;
/** 付着の点が無い（または左右まとめて入っている）筋の、関節と筋の動きでの道すじ（scripts/joint-motions/paths.mjs。右側） */
const MOTION_PATHS = motionPathsJson as unknown as Record<string, [string, number, number, number][][]>;
/** 浅い層の筋を、すぐ下の層の筋より手前に描くための奥行きのずれ（m。外腹斜筋の腱膜は腹直筋の前を通る） */
const MUSCLE_LIFT: Record<string, number> = { "external-oblique": 0.02 };
/** 筋を中へ入れない長い骨 */
const GUARD_BONES = ["humerus", "radius", "ulna", "femur", "tibia", "fibula"];

/** 筋の形の色: 休んでいる筋（うすい筋の色）と、働いている筋の色を混ぜるもと */
const FLESH_REST = "#ad9c95";
const FLESH_BASE = "#c99f92";

/**
 * 組織ごとの質感。bump は細かい凹凸の深さ（mm）、grain はざらつきの粒の大きさ（m）、mottle は色むらの強さ、
 * deepen は色を濃くする割合（筋の赤を深く）、clearcoat はぬれた表面のつや。筋・神経の線維は GLB の頂点の向き（surfaceFiber）に沿って描く。
 * fiberScale は線維の太さの倍率（虹彩のすじは筋線維より細い）。opacity があると透明（角膜・水晶体。映り込みの明るい所ほど濃く）。
 * inside があると、もとの色で断面でないときにその明るさまで暗く描く（網膜。眼球の中は光が届かないので、瞳孔の奥が黒く見える。
 * 網膜は厚みのある殻で、瞳孔から見えるのは内側の面。もとの色のとき外側の面は脈絡膜・強膜に隠れて見えない）
 */
interface Tissue {
  roughness: number; clearcoat: number; sheen: number; bump: number; grain: number; mottle: number; deepen: number;
  fibers?: boolean; fiberScale?: number; opacity?: number; inside?: number;
}
const TISSUES: Record<string, Tissue> = {
  bone: { roughness: 0.62, clearcoat: 0, sheen: 0, bump: 0.05, grain: 0.012, mottle: 0.1, deepen: 0 },
  cartilage: { roughness: 0.38, clearcoat: 0.35, sheen: 0, bump: 0.015, grain: 0.015, mottle: 0.06, deepen: 0 },
  muscle: { roughness: 0.5, clearcoat: 0.25, sheen: 0.35, bump: 0.09, grain: 0.008, mottle: 0.12, deepen: 0.6, fibers: true },
  nerve: { roughness: 0.5, clearcoat: 0.2, sheen: 0.2, bump: 0.06, grain: 0.008, mottle: 0.08, deepen: 0, fibers: true },
  vessel: { roughness: 0.4, clearcoat: 0.5, sheen: 0, bump: 0.02, grain: 0.02, mottle: 0.08, deepen: 0.3 },
  organ: { roughness: 0.45, clearcoat: 0.45, sheen: 0, bump: 0.03, grain: 0.015, mottle: 0.1, deepen: 0.2 },
  // 靱帯・筋膜・腱膜: 白く光る密な線維（向きは形の主軸）
  ligament: { roughness: 0.38, clearcoat: 0.4, sheen: 0.3, bump: 0.035, grain: 0.01, mottle: 0.05, deepen: 0, fibers: true },
  // 以下は眼と口（語の tissue）。透明な角膜・水晶体・硝子体
  clear: { roughness: 0.03, clearcoat: 1, sheen: 0, bump: 0.002, grain: 0.02, mottle: 0, deepen: 0, opacity: 0.12 },
  // 強膜（白目）: 白くなめらかでぬれている
  sclera: { roughness: 0.3, clearcoat: 0.8, sheen: 0, bump: 0.006, grain: 0.02, mottle: 0.05, deepen: 0 },
  // 虹彩: 瞳孔から放射状に走る細かいすじ（向きは GLB の頂点に入れてある）
  iris: { roughness: 0.62, clearcoat: 0.2, sheen: 0.2, bump: 0.1, grain: 0.004, mottle: 0.22, deepen: 0.15, fibers: true, fiberScale: 0.35 },
  retina: { roughness: 0.45, clearcoat: 0.45, sheen: 0, bump: 0.02, grain: 0.015, mottle: 0.12, deepen: 0.1, inside: 0.04 },
  // 歯: エナメル質のつや
  tooth: { roughness: 0.2, clearcoat: 0.9, sheen: 0, bump: 0.008, grain: 0.012, mottle: 0.07, deepen: 0 },
  // 口唇・歯肉・口蓋などの粘膜: ぬれて柔らかい
  mucosa: { roughness: 0.36, clearcoat: 0.65, sheen: 0.15, bump: 0.03, grain: 0.012, mottle: 0.12, deepen: 0.12 },
  // 舌: 舌乳頭のざらつき（ビロードのような鈍いつや）
  tongue: { roughness: 0.62, clearcoat: 0.3, sheen: 0.5, bump: 0.22, grain: 0.022, mottle: 0.14, deepen: 0.12 },
  // 唾液腺・涙腺: 小葉の集まった凹凸
  gland: { roughness: 0.5, clearcoat: 0.3, sheen: 0, bump: 0.16, grain: 0.05, mottle: 0.18, deepen: 0.08 },
};
const TISSUE_OF: Record<string, string> = { skeletal: "bone", joints: "ligament", muscular: "muscle", cardiovascular: "vessel", nervous: "organ" };
/** 筋系の中の筋膜・支帯・腱膜と滑液包の色（content/terms/muscular.json） */
const SHEET = "#d6cdb8";
const BURSA = "#9fc2da";
/**
 * 歯の GLB（scripts/build-models.mjs）。骨格か消化器を見せるときに一緒に出す。消化器を見せない場面では骨格の部品として扱う
 * （頭蓋の歯が抜けて見えないように。語は消化器の切歯・犬歯・小臼歯・大臼歯）
 */
const TEETH = "teeth";
/** 上の歯と下の歯の境の高さ（部品の箱の真ん中の y。下の歯は 1.458 まで、上の歯は 1.466 から） */
export const BITE = 1.462;
/** 骨格の中の軟骨（肋軟骨・椎間円板。GLB の部品に cartilage の印）の色 */
const CARTILAGE = "#d5dfe0";
/** 系統・語のもとの色。この色のときだけ組織の色の深め（deepen）をかける（強調の橙・青や進捗の色は変えない） */
const NATURAL = new Set([...systems.map((system) => system.color), ...terms.flatMap((term) => (term.color ? [term.color] : [])), CARTILAGE]);

/** 組織の凹凸と色むらに使う、つなぎ目の無い3Dのノイズ（size³）。乱数を3つの向きにぼかして作る */
function noiseTexture(size = 64): THREE.Data3DTexture {
  let a = new Float32Array(size ** 3);
  let seed = 7;
  for (let i = 0; i < a.length; i++) {
    seed = (seed * 16807) % 2147483647;
    a[i] = seed / 2147483647;
  }
  let b = new Float32Array(a.length);
  for (let pass = 0; pass < 2; pass++) {
    for (const stride of [1, size, size * size]) {
      for (let i = 0; i < a.length; i++) {
        const c = Math.floor(i / stride) % size;
        const prev = i + (((c + size - 1) % size) - c) * stride;
        const next = i + (((c + 1) % size) - c) * stride;
        b[i] = (a[prev] + 2 * a[i] + a[next]) / 4;
      }
      [a, b] = [b, a];
    }
  }
  let mean = 0, variance = 0;
  for (const v of a) mean += v / a.length;
  for (const v of a) variance += (v - mean) ** 2 / a.length;
  const data = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) data[i] = Math.round(THREE.MathUtils.clamp(0.5 + ((a[i] - mean) / Math.sqrt(variance)) * 0.17, 0, 1) * 255);
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const SURFACE_VERTEX = /* glsl */ `
attribute float surfaceAo;
attribute vec3 surfaceFiber;
varying float vSurfAo;
varying vec3 vSurfFiber;
varying vec3 vSurfPos;
uniform float markPixel;
uniform float markLift;
uniform float markThin;
#ifdef SURF_REST
attribute vec3 surfaceRest;
uniform float muscleLift;
attribute float muscleAlong;
attribute float muscleBell;
varying float vMuscleAlong;
varying float vMuscleBell;
#endif
#ifdef USE_SPOTS
varying vec3 vSpotPosition;
varying vec3 vSpotNormal;
#endif`;

const SURFACE_FRAGMENT = /* glsl */ `
uniform sampler3D surfNoise;
uniform float surfBump;
uniform float surfGrain;
uniform float surfMottle;
uniform float surfDeepen;
uniform float surfFiberScale;
// 強調した部品は、くぼみの暗さを弱めて強調の色を保つ（0 なら弱めない）
uniform float markClear;
#ifdef SURF_REST
// 働き方の光の縞（関節と筋の動きの筋の形）。flowDir 1＝縮みながら・-1＝伸ばされながら・0＝長さを変えずに
uniform vec3 flowColor;
uniform float flowLevel;
uniform float flowDir;
uniform float flowTime;
// 縞の流れた量（flowDir × 時間を積み上げたもの。向きが変わっても縞が飛ばないように）
uniform float flowShift;
varying float vMuscleAlong;
varying float vMuscleBell;
#endif
varying float vSurfAo;
varying vec3 vSurfFiber;
varying vec3 vSurfPos;
#ifdef USE_SPOTS
varying vec3 vSpotPosition;
varying vec3 vSpotNormal;
uniform int spotCount;
uniform vec4 spots[${SPOT_MAX}];
uniform vec3 spotColors[${SPOT_MAX}];
uniform vec4 spotNormals[${SPOT_MAX}];
// 面のピン（src/areas.ts）: 縁からの距離の格子をつなげて並べた絵と、面ごとの置き場所（3つずつ: 角と間隔・点の数と距離の上限・始まりと縁の線の太さ）
uniform sampler2D areaData;
uniform sampler2D areaInfo;
// 線のピンの折れ線の点（xyz と、前の点とつながるなら w = 1）と、1画素の広さ（奥行き 1m のときの m）
uniform sampler2D linePoints;
uniform float spotPixel;
float areaAt(int i) { return texelFetch(areaData, ivec2(i & ${AREA_WIDTH - 1}, i / ${AREA_WIDTH}), 0).r; }
// 範囲の縁までの距離（m。中が＋）。格子の外は遠い外。cell に格子の間隔を返す
float areaEdge(int area, vec3 p, bool left, out float cell, out float limit) {
  vec4 box = texelFetch(areaInfo, ivec2(0, area), 0);
  vec4 size = texelFetch(areaInfo, ivec2(1, area), 0);
  vec4 more = texelFetch(areaInfo, ivec2(2, area), 0);
  if (size.x < 0.5) {
    // 線のピン: 折れ線までの距離。遠くから見ても細くなりすぎないよう、画面で 2.5 画素ほどの幅は残す（もとの幅の2倍まで）
    float wide = clamp(spotPixel * length(vViewPosition) * 2.5, box.z, box.z * 2.0);
    vec3 at = p, last = vec3(0.0);
    float best = 1.0;
    int start = int(box.x + 0.5), count = int(box.y + 0.5);
    // 左右で別の線があるもの（box.w は右の線の点の数）
    int right = int(box.w + 0.5);
    if (right > 0) {
      if (left) { start += right; count -= right; }
      else count = right;
    }
    for (int k = 0; k < 160; k++) {
      if (k >= count) break;
      vec4 b = texelFetch(linePoints, ivec2((start + k) & 255, (start + k) >> 8), 0);
      vec3 to = at - b.xyz;
      if (b.w > 0.5) {
        vec3 e = last - b.xyz;
        to -= e * clamp(dot(to, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
      }
      best = min(best, dot(to, to));
      last = b.xyz;
    }
    cell = 0.0;
    limit = wide * 0.4;
    return wide - sqrt(best);
  }
  cell = box.w;
  limit = size.w;
  vec3 q = (p - box.xyz) / box.w;
  if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, size.xyz - 1.0))) return -1.0;
  ivec3 d = ivec3(size.xyz + 0.5);
  ivec3 i = min(ivec3(q), d - 2);
  vec3 t = q - vec3(i);
  int ny = d.z, nx = d.z * d.y;
  int o = int(more.x + 0.5) + i.z + ny * i.y + nx * i.x;
  vec4 lo = vec4(areaAt(o), areaAt(o + ny), areaAt(o + nx), areaAt(o + nx + ny));
  vec4 hi = vec4(areaAt(o + 1), areaAt(o + ny + 1), areaAt(o + nx + 1), areaAt(o + nx + ny + 1));
  vec4 z = mix(lo, hi, t.z);
  vec2 y = mix(z.xz, z.yw, t.y);
  return (mix(y.x, y.y, t.x) * 255.0 - 128.0) / 127.0 * limit;
}
#endif
float surfNoiseAt(vec3 p, float tile) { return texture(surfNoise, p / tile).r - 0.5; }
// 細かい凹凸の高さ（mm）。色むらと線維の濃淡で color も変える
float surfaceDetail(inout vec3 color) {
  vec3 p = vSurfPos;
  color = mix(color, color * color * 1.25, surfDeepen);
  float mottle = surfNoiseAt(p, 0.09) + 0.6 * surfNoiseAt(p, 0.03);
  float grain = surfNoiseAt(p, surfGrain) + 0.5 * surfNoiseAt(p, surfGrain * 0.41);
  float height = grain;
  float shade = mottle * surfMottle + grain * 0.05;
#ifdef SURF_FIBERS
  // 線維: 向きに沿って並べた点のノイズを平均すると（線積分）、その向きにそろった細い筋になる
  float strength = clamp(length(vSurfFiber), 0.0, 1.0);
  vec3 f = vSurfFiber / max(length(vSurfFiber), 1e-4);
  float fine = 0.0, coarse = 0.0;
  for (int i = 0; i < 6; i++) {
    float t = float(i) - 2.5;
    fine += surfNoiseAt(p + f * (t * 0.0011 * surfFiberScale), 0.007 * surfFiberScale);
    coarse += surfNoiseAt(p + f * (t * 0.005 * surfFiberScale), 0.03 * surfFiberScale);
  }
  // fine は細い線維（約1mm）、coarse は線維の束（約4mm）。6つの和なので小さめの係数で戻す
  float fibers = fine * 0.3 + coarse * 0.45;
  height = mix(grain, fibers * 1.6, strength);
  shade += strength * fibers * 0.55;
#endif
  color *= 1.0 + shade;
  return height * surfBump;
}
// 高さの画面上の変化から法線を傾ける（Mikkelsen の方法。単位は mm）
vec3 surfacePerturb(vec3 n, float height, float faceDirection) {
  vec3 pos = -vViewPosition * 1000.0;
  vec3 sx = dFdx(pos), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDirection;
  vec3 grad = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
  return normalize(abs(det) * n - grad);
}`;

/** 表面の材質に、くぼみの暗さ（AO）・凹凸・色むら・線維と、骨の部位のスポット（USE_SPOTS）を足す */
function surfaceShader(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${SURFACE_VERTEX}`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
vSurfAo = surfaceAo;
vSurfFiber = surfaceFiber;
#ifdef SURF_REST
vMuscleAlong = muscleAlong;
vMuscleBell = muscleBell;
#endif`)
    // 形の座標は GLB の量子化で部品ごとに縮めてあるので、凹凸の大きさをそろえるため体の座標（m）で引く
    .replace("#include <project_vertex>", `#include <project_vertex>
vSurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#ifndef SURF_REST
// 細い神経・血管が、遠くから見て点々に途切れないように、画面の上で markThin（px）だけふくらませる。
// 強調した部品は、となりの形とほとんど同じ面で入りまじってまだらにならないように、markLift（m）だけ手前に描く
if (markThin > 0.0 || markLift > 0.0) {${MARK_VERTEX}
}
#endif
#ifdef SURF_REST
// 曲げる筋の形（関節と筋の動き）: 凹凸と線維の模様を、動かす前の位置で引く（模様が筋に貼りついたまま伸び縮みする）
vSurfPos = surfaceRest;
// 浅い層の筋は、見る人を向いた面の奥行きだけを muscleLift（m）手前にする（形は変えず、すぐ下の筋が突き抜けて見えないように）
vec4 lifted = projectionMatrix * vec4(mvPosition.xyz - normalize(mvPosition.xyz) * muscleLift * clamp(dot(normalize(transformedNormal), -normalize(mvPosition.xyz)) * 3.0, 0.0, 1.0), 1.0);
gl_Position.z = lifted.z / lifted.w * gl_Position.w;
#endif
#ifdef USE_SPOTS
vSpotPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSpotNormal = normalize(mat3(modelMatrix) * objectNormal);
#endif`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${SURFACE_FRAGMENT}`)
    // 働き方の光の縞: 筋腹の中央からの距離の縞を、縮むときは中央へ・伸ばされるときは外へ流し、長さを変えずに働くときはその場で脈打たせる。
    // 縁（輪郭）も働き方の色で光らせる。強さは活動（flowLevel）と、筋腹の中ほどほど強く（vMuscleBell）
    .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
#ifdef SURF_REST
if (flowLevel > 0.001) {
  float flowIso = 1.0 - abs(flowDir);
  float flowPhase = abs(vMuscleAlong) * 9.0 + flowShift;
  float flowStripe = pow(0.5 + 0.5 * sin(6.2831853 * flowPhase), 6.0);
  float flowBeat = 0.5 + 0.5 * sin(flowTime * 4.5);
  float flowK = mix(flowStripe, 0.25 + 0.35 * flowBeat, flowIso) * (0.35 + 0.65 * vMuscleBell);
  float flowRim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.6);
  // 縞は白みを足した働き方の色で（地の色と同じ色だと見えないので）
  vec3 flowLight = mix(flowColor, vec3(1.0), 0.35);
  totalEmissiveRadiance += flowLevel * (flowLight * flowK * 0.75 + flowColor * flowRim * 0.5);
}
#endif`)
    .replace("#include <color_fragment>", `#include <color_fragment>
vec3 surfPlain = diffuseColor.rgb;
float surfHeight = surfaceDetail(diffuseColor.rgb);
#ifdef SURF_CLEAR
// 透明な組織は光をほとんど散らさない（地の色で白く濁らないように）
diffuseColor.rgb *= 0.08;
#endif
#ifdef USE_SPOTS
// いちばん内側に入っている球で塗る（腸骨のように球を並べた範囲で、重なった所に縁の線が出ないように）。
// 区域（spotNormals の w が切る面の枚数。面は続く spots に入れてある）は、球は囲むだけで、すべての面の表側を塗る。
// 面との境目は濃い線にし、すぐ外の骨に細い陰を付けて、骨頭・顆などのかたまりが一段もり上がって見えるようにする
float spotBest = -1.0, spotInside = 0.0, spotRim = 0.0, spotLine = 0.35, spotHalo = 0.0;
vec3 spotColor = vec3(0.0);
int spotSkip = 0;
for (int i = 0; i < ${SPOT_MAX}; i++) {
  if (i >= spotCount) break;
  if (spotSkip > 0) { spotSkip--; continue; }
  vec4 facing = spotNormals[i];
  // 左右のある面のピンは、右側の範囲だけを持ち、左側の点は折り返して読む（w の端数が印）
  vec3 spotAt = vSpotPosition, spotFace = vSpotNormal;
  bool spotLeft = facing.w < -0.5 && fract(-facing.w) > 0.1 && spotAt.x > 0.0;
  if (spotLeft) { spotAt.x = -spotAt.x; spotFace.x = -spotFace.x; }
  float d = distance(spotAt, spots[i].xyz);
  float r = spots[i].w;
  int cutCount = int(facing.w + 0.5);
  float inside, rim;
  float wide = 0.0;
  // 向きのある範囲は、裏を向いた面（薄い骨の反対側）を塗らない。縁の陰も同じ
  float faced = dot(facing.xyz, facing.xyz) > 0.0 ? smoothstep(-0.45, -0.2, dot(normalize(spotFace), facing.xyz)) : 1.0;
  if (facing.w < -0.5) {
    // 面のピン（w は −1 − 面の番号）: 囲む球の中だけ格子を読む。縁の線の太さは、範囲の広さに合わせる
    float cell = 0.0, limit = 0.0;
    int area = int(-facing.w - 0.5);
    float edge = d <= r * 1.05 + 0.003 ? areaEdge(area, spotAt, spotLeft, cell, limit) : -1.0;
    float own = texelFetch(areaInfo, ivec2(2, area), 0).z;
    float line = own > 0.0 ? own : min(clamp(r * 0.035, 0.0009, 0.0035), limit * 0.8);
    float soft = max(0.00012, cell * 0.12);
    inside = smoothstep(-soft, soft, edge);
    rim = 1.0 - smoothstep(line * 0.35, line, edge);
    spotHalo = max(spotHalo, faced * (1.0 - smoothstep(0.0, line, -edge)));
    // 付着面（own > 0）は、同じ筋の付着どうしが重なる所に縁の線を出さないように、縁から遠い方で塗る
    wide = own > 0.0 ? 0.0002 + 0.001 * rim : min(r, 0.3) * step(0.00001, cell) + 0.0001;
  } else if (cutCount == 0) {
    inside = 1.0 - smoothstep(r * 0.92, r, d);
    rim = smoothstep(r * 0.78, r * 0.92, d);
  } else {
    float edge = 1.0;
    for (int k = 1; k <= 4; k++) {
      if (k > cutCount) break;
      vec4 cut = spots[min(i + k, ${SPOT_MAX - 1})];
      edge = min(edge, dot(cut.xyz, vSpotPosition) + cut.w);
    }
    spotSkip = cutCount;
    float within = 1.0 - step(r, d);
    inside = within * smoothstep(-0.00015, 0.00015, edge);
    rim = 1.0 - smoothstep(0.0003, 0.0015, edge);
    spotHalo = max(spotHalo, within * (1.0 - smoothstep(0.0, 0.0016, -edge)) * step(edge, 0.0));
  }
  inside *= faced;
  // 面が入れ子のとき（寛骨臼と月状面など）は、狭い方を上に塗る
  float score = inside - 0.5 * rim * step(wide, 0.0) - wide;
  if (inside > 0.0 && score > spotBest) {
    spotBest = score;
    spotInside = inside;
    spotRim = rim;
    spotLine = wide > 0.0 || cutCount > 0 ? 0.5 : 0.35;
    spotColor = spotColors[i];
  }
}
// 塗る色にも骨の色むらを残す（のっぺりした色紙に見えないように）
float spotTone = clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) / max(dot(surfPlain, vec3(0.3, 0.59, 0.11)), 1e-3), 0.75, 1.25);
// 明るい橙のままだと光の当たり方の差が飽和して見えにくいので、少し落として陰影を出す
diffuseColor.rgb = mix(diffuseColor.rgb, spotColor * spotTone * 0.8 * (1.0 - spotLine * spotRim * spotInside), spotInside);
diffuseColor.rgb *= 1.0 - 0.4 * spotHalo * (1.0 - spotInside);
#endif`)
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
normal = surfacePerturb(normal, surfHeight, faceDirection);`)
    // 塗った所の、視線に対して斜めの面（輪郭の近く）をその色で少し光らせて、骨頭や顆の丸みを見せる
    .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
#ifdef USE_SPOTS
float spotGrazing = 1.0 - abs(dot(nonPerturbedNormal, normalize(vViewPosition)));
totalEmissiveRadiance += spotColor * spotInside * 0.12 * spotGrazing * spotGrazing;
#endif`)
    // 断面（SURF_SECTION）: 切った所から見える形の裏側を、組織の色で平らに塗って切り口にする
    .replace("#include <opaque_fragment>", `#ifdef SURF_SECTION
if (!gl_FrontFacing) outgoingLight = diffuseColor.rgb * 0.72;
#elif defined(SURF_INSIDE)
// 眼球の中は光が届かないので暗く描く
outgoingLight *= SURF_INSIDE;
#endif
#ifdef SURF_CLEAR
// 透明な組織: 地の色はうすく、映り込み・つやの明るい所ほど濃く見せる（ガラスのように）
diffuseColor.a = clamp(diffuseColor.a + dot(outgoingLight, vec3(0.3, 0.59, 0.11)) * 0.9, 0.0, 0.92);
#endif
#include <opaque_fragment>`)
    .replace("#include <aomap_fragment>", `#include <aomap_fragment>
// くぼみ・すき間を暗くする。影は描かないので、直接の光も少し弱めて奥行きを出す
float surfOcclusion = mix(clamp(vSurfAo, 0.0, 1.0), 1.0, markClear);
reflectedLight.indirectDiffuse *= surfOcclusion * surfOcclusion;
reflectedLight.indirectSpecular *= surfOcclusion * surfOcclusion;
reflectedLight.directDiffuse *= mix(1.0, surfOcclusion, 0.85);
reflectedLight.directSpecular *= mix(1.0, surfOcclusion, 0.8);`);
}

/** 語のもとの色（静脈の青など。無ければ系統の色）。局所解剖で中を通る語を示すとき */
function naturalColor(term: Term | undefined): string {
  return term?.color ?? systemById.get(term?.system ?? "")?.color ?? "#cccccc";
}

/** 器官の部位を示すとき、器官を淡くしてスポット（橙）を見分けやすくする（消化器の橙・泌尿器の黄の上でも目立つように） */
function pale(color: string): string {
  return `#${new THREE.Color(color).lerp(new THREE.Color("#f4f1ea"), 0.6).getHexString()}`;
}

/**
 * 曲げる筋の形の面: 筋系の部品の面を体の座標（m）の Float32 に写す（GLB は量子化して部品ごとに縮めてある）。
 * 線維の向き（surfaceFiber）も体の座標の向きに回し、動かす前の位置を surfaceRest に入れる（模様を貼りつけたまま曲げる）
 */
function skinGeometry(source: THREE.Mesh): THREE.BufferGeometry {
  const from = source.geometry as THREE.BufferGeometry;
  const matrix = source.matrixWorld;
  const turn = new THREE.Matrix3().getNormalMatrix(matrix);
  const linear = new THREE.Matrix3().setFromMatrix4(matrix);
  const position = from.getAttribute("position");
  const normal = from.getAttribute("normal");
  const count = position.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(positions, 3 * i);
    if (normal) v.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize().toArray(normals, 3 * i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("surfaceRest", new THREE.BufferAttribute(positions.slice(), 3));
  const ao = from.getAttribute("surfaceAo");
  // くぼみの暗さは全身の中で求めたもの（深い筋ほど暗い）。筋の形だけを見せるので弱める
  if (ao) geometry.setAttribute("surfaceAo", new THREE.BufferAttribute(Float32Array.from({ length: count }, (_, i) => 1 - 0.3 * (1 - ao.getX(i))), 1));
  const fiber = from.getAttribute("surfaceFiber");
  if (fiber) {
    const fibers = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(fiber, i);
      const strength = v.length();
      if (strength) v.applyMatrix3(linear).setLength(strength).toArray(fibers, 3 * i);
    }
    geometry.setAttribute("surfaceFiber", new THREE.BufferAttribute(fibers, 3));
  }
  if (from.index) geometry.setIndex(Array.from(from.index.array));
  if (!normal) geometry.computeVertexNormals();
  return geometry;
}

/** 腱が別の部品になっている筋と、その腱（筋の形につないで一緒に曲げる） */
const TENDON_OF: Record<string, string> = { soleus: "calcaneal-tendon" };

/** 筋の面に腱の面をつなぐ（片方に無い値は、面の見え方が変わらない値で埋める） */
function joinTendon(muscle: THREE.BufferGeometry, tendon: THREE.BufferGeometry): THREE.BufferGeometry {
  const fill = (to: THREE.BufferGeometry, from: THREE.BufferGeometry) => {
    for (const [name, attribute] of Object.entries(from.attributes)) {
      if (to.getAttribute(name)) continue;
      const size = attribute.itemSize;
      to.setAttribute(name, new THREE.BufferAttribute(new Float32Array(to.getAttribute("position").count * size).fill(name === "surfaceAo" ? 1 : 0), size));
    }
  };
  fill(muscle, tendon);
  fill(tendon, muscle);
  const joined = mergeGeometries([muscle, tendon]);
  if (!joined) return muscle;
  for (const name of ["position", "normal"]) (joined.getAttribute(name) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  return joined;
}

export class AnatomyViewer {
  readonly ready: Promise<void>;
  /** タップされた部品IDとその点・面の外向き（何も無い所なら null） */
  /** 歯を押したときに、歯の生えている骨（上顎骨・下顎骨）を押したとみなす（骨を答える問題とレッスン。画面を移ると main.ts が戻す） */
  teethAsJaw = false;
  onPick: ((elementId: string | null, point: Vec3 | null, normal: Vec3 | null, tap?: PickTap) => void) | null = null;
  /** 部品ではなく、体の中の面（z＝前後の位置）のどこをタップしたかを受ける（はじめの体験の「心臓はどこ？」。部品のすき間でも当たる） */
  onAim: { z: number; at: (point: Vec3) => void } | null = null;
  private hoverName: ((elementId: string, point: Vec3) => string | null) | null = null;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 20);
  private readonly controls: OrbitControls;
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private readonly label: HTMLDivElement;
  private readonly hoverLabel: HTMLDivElement;
  private readonly groups = new Map<string, Promise<THREE.Group>>();
  /** 読み込み中のファイルの進み具合（3Dの上に「骨格系を読み込み中 1.2 / 3.5MB」を出す） */
  private readonly loading = new Map<string, { system: string; loaded: number; total: number }>();
  /** 読み込めなかった系統（ほかの系統が読み込めても印を消さない） */
  private readonly failed = new Set<string>();
  /** 裏で先に読んでいる系統（preload）。3Dの真ん中の札を出さず、読み終えても show で選ぶまで見せない */
  private readonly quiet = new Set<string>();
  private readonly loadingBox: HTMLDivElement;
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly materials = new Map<string, THREE.Material>();
  private index!: ModelIndex;
  private attachments: Attachments = {};
  /** 筋の形の計算にかかる時間（全部の筋で。ms）と、半分ずつ計算するときの番 */
  private skinCost = 0;
  private skinTurn = 0;
  /** 長い骨の面の表（部品ごとに1度だけ作る。src/bone-guard.ts） */
  private readonly boneShapes = new Map<string, BoneShape>();
  private elementTerms = new Map<string, string[]>();
  /** 男性の体・女性の体だけに出す部品（index.json の sex。content/sex.json） */
  private readonly sexOfElement = new Map<string, Sex>();
  /** 今の場面の体（refresh の sceneSex で決める） */
  private sex: Sex = "male";
  /** ほかの構造をおおったりふさいだりする形（大網・口腔など、veil の語）の部品。強調していないときはごく薄く見せ、タップでは選べない */
  private veiled = new Set<string>();
  /** 強調したときだけ描く部品（tuck の語。心外膜・心内膜・心膜） */
  private tucked = new Set<string>();
  private active = new Set<string>();
  private context = new Set<string>();
  /**
   * 添える系統の GLB に入っているが、選べる系統の語の部品（関節の場面の椎間円板＝頸椎・胸椎・腰椎の語と同じく骨格の GLB）と、その語の系統。
   * 添える系統の部品として薄くせず、その系統の部品として出してタップで選べるようにする
   */
  private borrowed = new Map<string, string>();
  private contextOpacity = 0.16;
  /** 断面（図鑑の「断面」）。切る面は renderer の clippingPlanes で、すべての材質に効く */
  private section: Section | null = null;
  /** 局所解剖の語（区画など）を見せるときに切る面。図鑑の断面（section）があればそちらを使う */
  private regionSection: Section | null = null;
  private readonly clipPlane = new THREE.Plane();
  /** 臓器の場面（SceneSpec の organ）。見せる部品と、箱で切る6枚の面 */
  private organ: { id: string; elements: Set<string>; planes: THREE.Plane[]; box: THREE.Box3 } | null = null;
  private highlighted: Highlight = new Map();
  private isolate = false;
  /** 強調した語を半透明にして、下の骨（筋の起始・停止のスポット）が透けて見えるようにする */
  private seeThrough = false;
  /** 強調の色を片側の部品だけに付ける（本人の右なら -1。骨学の学習で「本人の右の上腕骨」を示す）。null なら両側 */
  private highlightSide: -1 | 1 | null = null;
  /** 問題で答えをタップした所（青い小さな印） */
  private tapMark: { element: string; point: Vec3 } | null = null;
  /** タップした所の印。骨の裏に回っても見えるよう、奥行きを無視して描く */
  private readonly tapBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.003, 16, 12),
    new THREE.MeshBasicMaterial({ color: WRONG, depthTest: false, transparent: true, opacity: 0.9 }),
  );
  /** 半透明にしている部品（タップでは選べない） */
  private ghosted = new Set<string>();
  /** 図鑑で隠した部品・薄くした部品（解剖のように表の構造をはがして奥を見る）。強調した語の部品は隠さない */
  private peelHidden = new Set<string>();
  private peelFaded = new Set<string>();
  /** 見せる部品をこれだけにする（骨学の学習で、右の肩甲骨だけを見せるなど。null でやめる。src/osteology/scene.ts） */
  private visibleParts: Set<string> | null = null;
  /** 骨の部位を示すスポット。すべてのスポット用の材質でこの値を共有する */
  private readonly spotUniforms = {
    spotCount: { value: 0 },
    spots: { value: Array.from({ length: SPOT_MAX }, () => new THREE.Vector4()) },
    spotColors: { value: Array.from({ length: SPOT_MAX }, () => new THREE.Color()) },
    // 部位の表面の向き。肩甲骨のような薄い骨で、裏側の面まで塗らないようにする（0 なら向きを問わない）。
    // w は区域を切る面の枚数（0 なら球のスポット）。面 [nx, ny, nz, w] はそのあとの spots に入れる。
    // 面のピンは w が −1 − 面の番号（左右のあるものは、さらに −0.25。格子は areaData・areaInfo。placeAreas が並べる）
    spotNormals: { value: Array.from({ length: SPOT_MAX }, () => new THREE.Vector4()) },
    areaData: { value: new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat) as THREE.DataTexture },
    areaInfo: { value: new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType) as THREE.DataTexture },
    linePoints: { value: new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType) as THREE.DataTexture },
    spotPixel: { value: 0.002 },
  };
  private readonly markOverlay = new MarkOverlay(this.spotUniforms.spotPixel);
  /** 脳溝を示すひも（溝は脳回の間のすき間なので、面を塗ると切れ切れになる）。いまの場面のぶんだけを持つ */
  private readonly cords = new THREE.Group();
  private cordKey = "";
  /** いま絵に並べてある面のピン（同じ並びなら作り直さない） */
  private areaKey = "";
  private colors: Map<string, string> | null = null;
  /** 組織の凹凸・色むら・線維に使うノイズ（すべての表面の材質で共有） */
  private readonly noise = noiseTexture();
  /** 基本の用語（方向・面・運動）の図。矢印・面・動きの道すじ */
  private readonly figureGroup = new THREE.Group();
  private figureTerm: string | null = null;
  /** 図のラベルを置く点（矢印の先・面の角・動きの道すじの終わり） */
  private figureAnchor: THREE.Vector3 | null = null;
  /** 矢印の根もと（名札を矢印に重ねず、矢印の上か下に置くため） */
  private figureTail: THREE.Vector3 | null = null;
  /** 関節の動き。部品ごとに効く関節（content/joints.json の並び＝根元から先へ）。size は道すじの矢印の太さの目安（映す広さ m） */
  private motion: { from: Record<string, number>; to: Record<string, number>; start: number; size: number; meshes: Map<THREE.Mesh, string[]>; external?: boolean } | null = null;
  /** 関節と筋の動き（setKinetic）。外から決めた角度（poseKinetic）で骨を動かし、筋の語ごとの帯（紡錘の筋腹と細い腱）を出す */
  private kinetic: {
    muscles: string[]; bands: Map<string, KineticBand[]>; built: boolean; angles: Record<string, number>; geometry: { belly: THREE.BufferGeometry; tendon: THREE.BufferGeometry };
    /** 床に固定する関節（その関節の中心が動かないよう体全体を動かす）と、体全体の動き（骨格の群に掛ける） */
    plant?: string; root: THREE.Matrix4; roots: THREE.Object3D[];
    /** 隠す左側の骨の語と、その部品 */
    hideLeft: string[]; hidden: Set<string>;
    /** 筋の形（筋系を読み込んでから作る）・見せ方・筋の語ごとの今の見え方・体の前傾 */
    skins: KineticSkin[]; style: KineticStyle; looks: Map<string, KineticLook>; lean: number;
    /** 体全体の動き（歩行の骨盤の傾き・回旋・前傾 °）。ground のときは、どちらかの足がいつも床に着くよう上下にも動かす */
    body: KineticBody;
    /** 床に着ける足の点（足の骨の下の面の点。動かす前の位置）と、床の高さ・体を回す中心（左右の股関節の間） */
    ground: { ids: string[]; points: THREE.Vector3[] }[] | null; groundY: number; hips: THREE.Vector3;
    /**
     * トレッドミルのベルト（歩行）。床に着いている足（いちばん低い点の足）が後ろへ動いた分だけ縞を流す（足がベルトの上ですべらない）。
     * travel は流れた長さ（m）、last は前のコマの床に着いている足（左か右か）と、その点の前後の位置
     */
    belt: { spec: { width: number; length: number; spacing: number }; mesh: THREE.Mesh | null; travel: number; last: { left: boolean; z: number } | null };
    /** 動く関節（この関節で動く骨は明るく、ほかの骨は少し沈めて、見る所を目立たせる） */
    focus: Set<string>;
    /** 寝た姿勢（体全体を回す）と、その回転（向きの目印を体に合わせる）・初めの姿勢（床と器具の置き場を決める）・器具 */
    /** 骨のほかに見せる部品（眼球・歯）・見せない骨・骨を全部透かすか */
    extra: Set<string>; hide: Set<string>; glass: boolean;
    /** 奥の働く筋が見えるように透かすもの（骨の部品はいつも、筋の語は休んでいる間だけ） */
    veil: { bones: Set<string>; muscles: Set<string> };
    posture: THREE.Matrix4; prone: boolean; start: { angles: Record<string, number>; lean: number; body?: KineticBody }; propSpecs: KineticProp[]; props: KineticProps | null; propChains: Map<PropSite, string[]>;
    /** 明るく見せる骨（動く関節で動く骨と、動く関節の中心がその骨の範囲に入る骨＝関節の反対側の骨。buildKinetic で決める） */
    bright: Set<THREE.Mesh>;
  } | null = null;
  /** 関節と筋の動きの見せ方（画面を移っても前の選び方のまま） */
  private fleshStyle: KineticStyle = "flesh";
  /** 関節と筋の動きで、動く関節のほかの骨を透かすか（画面を移っても前の選び方のまま） */
  private kineticFade = true;
  /** 筋の動きを見せている筋（playAction）。骨だけを見せ、起始と停止を結ぶ帯（bands）を骨と一緒に動かす */
  private actionTerm: string | null = null;
  private bands: { path: Anchor[]; segments: THREE.Mesh[]; knots: THREE.Mesh[]; ends: [THREE.Mesh, THREE.Mesh] }[] = [];
  /** 局所解剖の語の囲みの線（今描いている語のIDを並べたもの） */
  private readonly regionGroup = new THREE.Group();
  private regionKey = "";
  private labelTerm: string | null = null;
  /** 名札の幅と高さ（px）。字を変えたら測り直す */
  private labelSize: [number, number] | null = null;
  /** 骨学試験の図（D）。見せる部品と左右、番号（点・面の向き・番号の札・引き出し線） */
  private drawing: {
    elements: Set<string>;
    side: DrawingSpec["side"];
    marks: { at: THREE.Vector3; n: THREE.Vector3 | null; tag: HTMLDivElement; line: HTMLDivElement }[];
  } | null = null;
  private readonly markLayer: HTMLDivElement;
  private dirty = true;
  /** 画素の細かさ（2まで）。描くのが重い端末では、動かしている間だけ下げる（frame） */
  private readonly fullRatio = Math.min(window.devicePixelRatio, 2);
  private frameGap = 0;
  private lastRender = 0;
  private showSeq = 0;
  private tween: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; start: number; duration: number } | null = null;
  /** アプリが最後に決めた視点（注視点・カメラの位置）。回して迷ったら「視点を戻す」でここへ戻る */
  private homeView: [THREE.Vector3, THREE.Vector3] | null = null;
  /** 「視点を戻す」ボタン。自分で回したり拡大したりしたときだけ出す */
  private readonly resetButton: HTMLButtonElement;
  /** 向きの目印（右上の小さな人と上・下・前・後・右・左の字、「〜から見ている」） */
  private readonly compass: { box: HTMLDivElement; svg: SVGSVGElement; caption: HTMLSpanElement };
  /** 向きを答える問題の間は目印を隠す（hideCompass） */
  private compassHidden = false;
  private compassShown = false;
  /** 3D模型の見せ方（setModel。null ならふだんの画面） */
  private model: { spec: ModelSpec; hidden: Set<string>; faded: Set<string>; selected: Set<string> } | null = null;
  /** 動きの図鑑の場面（setStage。null ならふだんの画面） */
  private stage: { solid: Set<string>; glass: Set<string>; ghost: Set<string>; glow: Set<string>; colors: Record<string, string>; strength: number; body: boolean } | null = null;
  /** 頂点を動かしている部品と、元に戻すための元の値 */
  private readonly deforms = new Map<string, { mesh: THREE.Mesh; position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; normal: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined; matrix: THREE.Matrix4; auto: boolean; live: THREE.BufferAttribute; rest: Float32Array }>();
  /** 動きの図鑑の粒（cells は赤血球の形・glow は光る粒。data.glow が 0 より大きい粒は光る粒で描く） */
  private dots: { cells: THREE.InstancedMesh; glow: THREE.InstancedMesh; data: Dots; radius: number; style: DotStyle } | null = null;
  /** 映画のような描画（src/cinematic.ts。動きの図鑑の間だけ）。一度作ったら使い回す */
  private cinema: Cinematic | null = null;
  /** からだの旅の「中から見る」の場面（無ければ体の場面を描く） */
  private ride: Ride | null = null;
  private rideCinema: Cinematic | null = null;
  private cinemaOn = false;
  /** 床（関節と筋の動き。映画のような描画の間だけ出す） */
  private floorSpec: { y: number; center: THREE.Vector3; radius: number } | null = null;
  /** 動きの図鑑の「わかりやすい模型」（setSchematic）。体の部品の代わりに置く作り物の立体 */
  private schematic: THREE.Object3D | null = null;
  /** 3Dの上の名前の札（setTags）。at は object の座標（object が無ければ体の座標） */
  private tags: SchematicTag[] = [];
  /** 札ごとの引き出し線と、前のフレームで選んだずらし方（src/tag-layout.ts） */
  private tagState: { line: HTMLDivElement; last: number }[] = [];
  private readonly tagLayer: HTMLDivElement;
  /** 3Dの下を覆う字幕の高さ（setFrameInset） */
  private frameInset = 0;
  /** 吹き出しの札の列の側（-1 左・1 右・0 まだ決めていない） */
  private calloutSide: -1 | 1 | 0 = 0;
  /** 札を置かない所（動きの図鑑の模型の、動いて見せたい所。見えない箱で、画面に映した四角をよける） */
  private tagClear: THREE.Object3D[] = [];
  /** 模型をタップしたとき（userData.pick のある部品。外れたら null） */
  onSchematicPick: ((id: string | null, point: Vec3 | null) => void) | null = null;
  /** 毎フレーム、描く前に呼ぶ（動きの図鑑の再生。null で止める）。now は performance.now() */
  onTick: ((now: number) => void) | null = null;
  /**
   * 指やマウスで視点を動かしたとき（manual が true）と、「視点を戻す」で戻ったとき（false）に呼ぶ。
   * 骨学の学習で「後ろから見ています」のような向きの言葉を、自分で回したら出し分ける。画面を移ると main.ts が null に戻す
   */
  onViewMoved: ((manual: boolean) => void) | null = null;
  /** 3D模型で名前の札を付ける部品（動かしても札がついてくる） */
  private labelElements: string[] | null = null;
  /** 3D模型で部品をドラッグして動かす（setModel の間だけ） */
  partDrag: PartDrag | null = null;
  /** ドラッグで動かしている部品と、動かした量（体の座標）。tap は押した所（動かさずに離したらタップにする） */
  private dragging: {
    pointer: number; elements: Set<string>; plane: THREE.Plane; from: THREE.Vector3; delta: THREE.Vector3;
    x: number; y: number; moved: boolean; tap: { element: string; point: Vec3; normal: Vec3 | null; layers: PickTap["layers"] };
  } | null = null;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });
    this.renderer.setPixelRatio(this.fullRatio);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    // 材質ごとの切る面（呼吸の立体の模型で、見る側の胸壁だけを切り取る）
    this.renderer.localClippingEnabled = true;
    host.prepend(this.renderer.domElement);
    // WebGL がいったん失われて戻ったとき（スマホでアプリを裏に回したときなど）は、描き直さないと画面が空のままになる
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.lightEnvironment();
      this.dirty = true;
    });
    this.markLayer = document.createElement("div");
    this.markLayer.className = "stage-marks";
    host.append(this.markLayer);
    this.tagLayer = document.createElement("div");
    this.tagLayer.className = "stage-tags";
    host.append(this.tagLayer);
    this.label = document.createElement("div");
    this.label.className = "stage-label";
    this.label.hidden = true;
    host.append(this.label);
    this.hoverLabel = document.createElement("div");
    this.hoverLabel.className = "stage-hover";
    this.hoverLabel.hidden = true;
    host.append(this.hoverLabel);
    this.resetButton = document.createElement("button");
    this.resetButton.type = "button";
    this.resetButton.className = "stage-reset";
    this.resetButton.textContent = "視点を戻す";
    this.resetButton.hidden = true;
    this.resetButton.addEventListener("click", () => this.resetView());
    host.append(this.resetButton);
    this.compass = this.makeCompass();
    host.append(this.compass.box);
    this.loadingBox = document.createElement("div");
    this.loadingBox.className = "stage-loading";
    this.loadingBox.setAttribute("role", "status");
    this.loadingBox.hidden = true;
    host.append(this.loadingBox);

    // 光はカメラに付ける（どの向きから見ても同じ明るさ）。左上の主な光・右の弱い光・後ろからの縁の光と、部屋の映り込み
    this.lightEnvironment();
    this.scene.add(new THREE.HemisphereLight("#fffaf2", "#5e5448", 0.25));
    for (const [x, y, z, intensity] of [[-0.55, 0.75, 1, 2.4], [0.9, 0.1, 0.5, 0.4], [0.15, 0.6, -1, 1.2]] as const) {
      const light = new THREE.DirectionalLight("#ffffff", intensity);
      light.position.set(x, y, z);
      light.target.position.set(0, 0, 0);
      this.camera.add(light, light.target);
    }
    this.scene.add(this.camera);
    this.tapBall.renderOrder = 10;
    this.tapBall.visible = false;
    this.scene.add(this.tapBall);
    this.scene.add(this.cords);
    this.scene.add(this.figureGroup, this.regionGroup);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    // 内耳（1cm ほど）の切り口や小さな部位まで寄れるように、3cm まで近づける（ダブルタップで寄るときは ZOOM_FLOOR まで）
    this.controls.minDistance = 0.03;
    this.controls.maxDistance = MAX_DISTANCE;
    // ピンチ・ホイールは、体の中心ではなく指（カーソル）の所へ向かって拡大する
    this.controls.zoomToCursor = true;
    // 指やマウスで実際に視点を動かしたときだけ「視点を戻す」を出す（タップしただけでは出さない）
    let handling = false;
    this.controls.addEventListener("start", () => {
      handling = true;
      this.controls.autoRotate = false;
    });
    this.controls.addEventListener("end", () => (handling = false));
    this.controls.addEventListener("change", () => {
      this.dirty = true;
      if (!handling) return;
      // 自分で動かし始めたら、アプリが動かしている途中のカメラは止める（指の動きと取り合わない）
      this.tween = null;
      if (this.homeView) this.resetButton.hidden = false;
      this.onViewMoved?.(true);
    });

    let down: { x: number; y: number; t: number } | null = null;
    /** 1回目のタップ（ダブルタップを見分ける） */
    let lastTap: { x: number; y: number; t: number } | null = null;
    // 画面に触れている指。2本目が触れたら（ピンチ）、指を離してもタップにしない
    const touching = new Set<number>();
    const lift = (event: PointerEvent) => touching.delete(event.pointerId);
    this.renderer.domElement.addEventListener("pointerdown", (event) => {
      touching.add(event.pointerId);
      this.hoverLabel.hidden = true;
      down = touching.size === 1 ? { x: event.clientX, y: event.clientY, t: performance.now() } : null;
    });
    this.renderer.domElement.addEventListener("pointercancel", lift);
    this.renderer.domElement.addEventListener("pointerup", (event) => {
      lift(event);
      // ドラッグ（回転）とタップを区別する
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8 || performance.now() - down.t > 600) return;
      down = null;
      if (this.ride) return;
      if (this.schematic && this.onSchematicPick) {
        const hit = this.pickSchematic(event.clientX, event.clientY);
        this.onSchematicPick(hit?.id ?? null, hit?.point ?? null);
        return;
      }
      if (this.onAim) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
        const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.onAim.z), new THREE.Vector3());
        if (point) this.onAim.at(point.toArray() as Vec3);
        return;
      }
      const hit = this.pick(event.clientX, event.clientY);
      if (this.onPick) {
        this.onPick(hit?.element ?? null, hit?.point ?? null, hit?.normal ?? null, { x: event.clientX, y: event.clientY, layers: hit?.layers ?? [] });
        return;
      }
      // タップで答えたり選んだりしない画面（レッスンの説明など）では、ダブルタップした所に寄る
      const now = performance.now();
      if (lastTap && now - lastTap.t < 350 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 40) {
        lastTap = null;
        if (hit) this.zoomAt(hit.point);
      } else {
        lastTap = { x: event.clientX, y: event.clientY, t: now };
      }
    });

    // マウスを重ねた所の名前（ボタンを押していないときだけ。光線を飛ばすので間を置いて調べる）
    let hoverAt: { x: number; y: number } | null = null;
    let hoverTimer = 0;
    this.renderer.domElement.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse" || event.buttons || !this.onHover || this.ride) {
        this.hoverLabel.hidden = true;
        return;
      }
      hoverAt = { x: event.clientX, y: event.clientY };
      if (hoverTimer) return;
      hoverTimer = window.setTimeout(() => {
        hoverTimer = 0;
        if (!hoverAt || !this.onHover) return;
        const hit = this.pick(hoverAt.x, hoverAt.y, false);
        const text = hit ? this.onHover(hit.element, hit.point) : null;
        this.hoverLabel.hidden = !text;
        if (!text) return;
        const rect = this.host.getBoundingClientRect();
        this.hoverLabel.textContent = text;
        this.hoverLabel.style.transform = `translate(${hoverAt.x - rect.left}px, ${hoverAt.y - rect.top}px)`;
      }, 70);
    });
    this.renderer.domElement.addEventListener("pointerleave", () => {
      hoverAt = null;
      this.hoverLabel.hidden = true;
    });

    // 3D模型: 「動かす」を押した部品を押したら、回す代わりにその部品を動かす。OrbitControls より先に受けるため、3Dの枠で capture する
    host.addEventListener("pointerdown", (event) => this.startPartDrag(event), { capture: true });
    host.addEventListener("pointermove", (event) => this.movePartDrag(event), { capture: true });
    host.addEventListener("pointerup", (event) => this.endPartDrag(event, false), { capture: true });
    host.addEventListener("pointercancel", (event) => this.endPartDrag(event, true), { capture: true });

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());

    this.ready = Promise.all([loadModelIndex(), loadAttachments()]).then(([index, attachments]) => {
      this.index = index;
      this.attachments = attachments;
      for (const sex of ["male", "female"] as const) for (const element of index.sex?.[sex] ?? []) this.sexOfElement.set(element, sex);
      for (const [termId, term] of Object.entries(index.terms)) {
        if (termById.get(termId)?.veil) for (const element of term.elements) this.veiled.add(element);
        if (termById.get(termId)?.tuck) for (const element of term.elements) this.tucked.add(element);
        // 骨・器官の部位は骨・器官と同じ部品なので、タップした部品の名前には使わない
        if (termById.get(termId)?.of) continue;
        for (const element of term.elements) {
          const list = this.elementTerms.get(element) ?? [];
          list.push(termId);
          this.elementTerms.set(element, list);
        }
      }
      // 小さい（部品の少ない）語を先に置く。タップした部品の名前は、それを含む一番細かい語で答える。
      for (const list of this.elementTerms.values()) {
        list.sort((a, b) => index.terms[a].elements.length - index.terms[b].elements.length);
      }
      this.overview(false);
    });
  }

  /** PC でカーソルを重ねた部品に出す名前（null なら出さない）。図鑑で使う */
  get onHover(): ((elementId: string, point: Vec3) => string | null) | null {
    return this.hoverName;
  }

  set onHover(name: ((elementId: string, point: Vec3) => string | null) | null) {
    this.hoverName = name;
    this.hoverLabel.hidden = true;
  }

  /** 筋の付着面（Z-Anatomy から作った起始・停止の面）があるか */
  hasAttachments(termId: string): boolean {
    return !!this.attachments[termId];
  }

  /** 部品を含む語（細かい順）。表示中の系統に限る。 */
  termsOf(elementId: string): string[] {
    // 骨格と一緒に出している歯は、消化器を見せていなくても名前が分かるようにする
    const tooth = this.meshes.get(elementId)?.userData.tooth && this.active.has("skeletal");
    return (this.elementTerms.get(elementId) ?? []).filter((id) => tooth || this.active.has(this.index.terms[id].system));
  }

  /** 歯の生えている骨の部品（下の歯は下顎骨、上の歯は同じ側の上顎骨）。歯でなければ null */
  private jawOf(elementId: string): string | null {
    const tooth = this.meshes.get(elementId);
    if (!tooth?.userData.tooth) return null;
    const { x, y } = this.restCenter(tooth);
    const jaws = this.index.terms[y < BITE ? "mandible" : "maxilla"]?.elements ?? [];
    return jaws.find((id) => jaws.length === 1 || (this.sideOf(id) ?? 0) * x > 0) ?? null;
  }

  async show(spec: SceneSpec): Promise<void> {
    // 画面をすばやく切り替えたとき、先に呼ばれた show の読み込みが後から終わって上書きしないようにする
    const seq = ++this.showSeq;
    await this.ready;
    const context = [...(spec.context ?? []), ...(spec.body ? ["body"] : [])];
    const wanted = [...spec.systems, ...context].filter((id) => this.index.systems[id]);
    if (this.index.systems[TEETH] && (wanted.includes("skeletal") || wanted.includes("digestive"))) wanted.push(TEETH);
    // 裏で読んでいた系統を見せるときは、残りの読み込みを札に出す
    for (const id of wanted) this.quiet.delete(id);
    if (this.loading.size) this.showLoading();
    await Promise.all(wanted.map((id) => this.group(id)));
    if (seq !== this.showSeq) return;
    this.active = new Set(spec.systems);
    this.context = new Set(context);
    const mouth = wanted.includes("digestive") ? "digestive" : "skeletal";
    for (const mesh of this.meshes.values()) if (mesh.userData.tooth) mesh.userData.system = mouth;
    this.borrowed.clear();
    for (const [elementId, mesh] of this.meshes) {
      const own = this.termsOf(elementId)[0];
      if (own && !this.active.has(mesh.userData.system as string) && this.context.has(mesh.userData.system as string)) this.borrowed.set(elementId, this.index.terms[own].system);
    }
    this.contextOpacity = spec.contextOpacity ?? 0.16;
    this.setOrgan(spec.organ ?? null);
    for (const [id, group] of await this.loadedGroups()) group.visible = wanted.includes(id);
    this.refresh();
  }

  /**
   * あとで見せる系統を、1つずつ裏で先に読んでおく（はじめの体験。src/ui/first-tour.ts）。画面は変えず、札も出さない。
   * 読めなくても何もしない（show のときにもう一度読む）。signal が止まったら、次の系統からは読まない
   */
  async preload(systems: string[], signal: AbortSignal): Promise<void> {
    await this.ready;
    for (const id of systems) {
      // いま見せる系統の読み込みを先に終わらせる（遅い回線で、裏の読み込みが割り込んで待たせないように）
      await Promise.allSettled([...this.groups].filter(([other]) => !this.quiet.has(other)).map(([, group]) => group));
      if (signal.aborted) return;
      if (!this.index.systems[id] || this.groups.has(id)) continue;
      this.quiet.add(id);
      await this.group(id).catch(() => undefined);
      this.quiet.delete(id);
    }
  }

  /** 臓器の場面にする（null でやめる）。臓器の語の部品だけを箱の中に切って見せる。表示する系統は show で読み込む */
  private setOrgan(id: string | null): void {
    if ((this.organ?.id ?? null) === id) return;
    const organ = id ? organById.get(id) : undefined;
    if (!organ?.box) {
      this.organ = null;
    } else {
      const [lo, hi] = organ.box;
      const planes = [0, 1, 2].flatMap((k) => [
        new THREE.Plane(new THREE.Vector3().setComponent(k, 1), -lo[k]),
        new THREE.Plane(new THREE.Vector3().setComponent(k, -1), hi[k]),
      ]);
      const elements = new Set(organTerms(organ).flatMap((termId) => this.index.terms[termId]?.elements ?? []));
      this.organ = { id: organ.id, elements, planes, box: new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi)) };
    }
    this.applyClip();
  }

  /** 今の臓器の場面（無ければ null） */
  get organId(): string | null {
    return this.organ?.id ?? null;
  }

  /**
   * 語を強調する。骨の部位は、その骨をふだんの色で見せ、部位の所だけを光らせる。
   * marks で、ほかの語（筋の起始・停止の部位など）を別の色で同時に示せる。
   * marks の "語ID@origin" "語ID@insertion" は、その筋の付着面（attachments-za.json）を示す。
   */
  highlight(termIds: string[], options: { isolate?: boolean; color?: string; marks?: [string, string][]; seeThrough?: boolean; keep?: string[]; side?: -1 | 1 } = {}): void {
    this.stopAction();
    this.highlightSide = options.side ?? null;
    this.highlighted = new Map([...termIds.map((id) => [id, options.color ?? HIGHLIGHT] as const), ...(options.marks ?? [])]);
    // keep の語は、強調の色ではなくふだんの色で見せる（isolate でも半透明にしない。only と同じ扱い）
    for (const id of options.keep ?? []) if (!this.highlighted.has(id)) this.highlighted.set(id, null);
    this.isolate = options.isolate ?? false;
    this.seeThrough = options.seeThrough ?? false;
    this.tapMark = null;
    this.refresh();
  }

  /** その語だけをふだんの色で見せ、ほかを半透明にする（骨の部位をタップで答えるとき） */
  only(termIds: string[]): void {
    this.stopAction();
    this.highlighted = new Map(termIds.map((id) => [id, null]));
    this.highlightSide = null;
    this.isolate = true;
    this.seeThrough = false;
    this.tapMark = null;
    this.refresh();
  }

  /**
   * 名前→位置で、答える前にタップで選んだ所を青で示す（決めるのはもう一度タップか「これで答える」。src/ui/quiz.ts の tapElement）。
   * termId があればその語を青く、無ければ（骨の部位の問題など）強調はそのままで、タップした点に小さな青い印だけを付ける。null で消す
   */
  select(tap: { element: string; point: Vec3 } | null, termId: string | null = null): void {
    if (termId) {
      this.stopAction();
      this.highlighted = new Map([[termId, WRONG]]);
      this.highlightSide = null;
      this.isolate = false;
      this.seeThrough = false;
    }
    this.tapMark = tap;
    this.refresh();
  }

  /** 正解（橙）と、間違えて選んだ所（青）を同時に示す。tap はタップした部品と点（小さな青い印） */
  reveal(correct: string, wrong: string | null, isolate = false, tap: { element: string; point: Vec3 } | null = null): void {
    this.stopAction();
    this.highlighted = new Map([[correct, HIGHLIGHT]]);
    this.highlightSide = null;
    if (wrong && wrong !== correct) this.highlighted.set(wrong, WRONG);
    this.isolate = isolate;
    this.seeThrough = false;
    this.tapMark = tap;
    this.refresh();
  }

  /**
   * 筋の作用を骨の動きで見せる（null でやめる）。骨格だけを見せ、作用の関節（term.motion）で骨を動かしながら、
   * 起始（緑）と停止（紫）を結ぶ帯を骨と一緒に動かす。帯が縮む＝筋が縮んで、停止の骨を起始の骨へ引き寄せる。
   * 返り値は、いちばん長さの変わる帯の、動かす前と後の長さ（m）。骨格をまだ読み込んでいなければ null。
   */
  playAction(termId: string | null): { from: number; to: number } | null {
    this.stopAction();
    const term = termId ? termById.get(termId) : undefined;
    if (!term?.motion) {
      this.refresh();
      return null;
    }
    this.actionTerm = term.id;
    this.motion = { from: term.motion.from ?? {}, to: term.motion.to, start: performance.now(), size: 0, meshes: new Map() };
    this.prepareMotion();
    if (!this.motion.meshes.size) {
      this.stopAction();
      this.refresh();
      return null;
    }
    const lengths = this.makeBands(term);
    this.refresh();
    this.viewAction(term.motion);
    return lengths;
  }

  /** 筋の動きを見せているか */
  get playing(): boolean {
    return !!this.actionTerm;
  }

  /**
   * 骨の姿勢だけを from → to にくり返し動かす（null でやめる）。神経を切ったときの手足の形（下垂手・下垂足など。src/ui/nerve-cut.ts）。
   * 起始・停止の帯は出さない。見せる部品は setStage で決めておく（動く骨は右側だけ）。いちばん大きく動く関節の軸の向きから映す
   */
  playPose(motion: Motion | null): void {
    this.stopAction();
    this.setFigure(null);
    if (motion) {
      this.motion = { from: motion.from ?? {}, to: motion.to, start: performance.now(), size: 0, meshes: new Map() };
      this.prepareMotion();
      if (this.motion.meshes.size) this.viewAction(motion, true);
      else this.stopMotion();
    }
    this.refresh();
  }

  /** 皮膚（体の外の形）の写し（からだの旅の小さな地図の影） */
  bodyGeometries(): THREE.BufferGeometry[] {
    return [...this.meshes].filter(([, mesh]) => mesh.userData.system === "body" && mesh.visible).flatMap(([id]) => this.partGeometry(id) ?? []);
  }

  /** 部品（読み込み済みのもの）の形を、体の座標（m）で写して返す（神経の信号の面を作る。src/nerve/signal.ts） */
  partGeometry(element: string): THREE.BufferGeometry | null {
    const mesh = this.meshes.get(element);
    if (!mesh) return null;
    mesh.updateMatrixWorld(true);
    const source = mesh.geometry as THREE.BufferGeometry;
    const from = source.getAttribute("position");
    const position = new Float32Array(from.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < from.count; i++) v.fromBufferAttribute(from, i).applyMatrix4(mesh.matrixWorld).toArray(position, i * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setIndex(source.index ? Array.from(source.index.array) : Array.from({ length: from.count }, (_, i) => i));
    geometry.computeVertexNormals();
    return geometry;
  }

  /** 次のコマを描く（setSchematic で置いた物の形や色を、呼んだ側で変えたあと） */
  redraw(): void {
    this.dirty = true;
  }

  /** 部品（読み込み済みのもの）の表面で、to にいちばん近い点。神経の切る所に印を置く（src/ui/nerve-cut.ts） */
  nearestPoint(elements: string[], to: Vec3): Vec3 | null {
    const target = new THREE.Vector3(...to);
    const v = new THREE.Vector3();
    let best: THREE.Vector3 | null = null;
    let bestDistance = Infinity;
    for (const id of elements) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      mesh.updateMatrixWorld();
      const position = mesh.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        const distance = v.distanceToSquared(target);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = v.clone();
        }
      }
    }
    return best ? (best.toArray() as Vec3) : null;
  }

  /** 断面で切る（null でやめる）。切り口は組織の色で平らに塗り、タップでも切り口の構造を選べる */
  setSection(section: Section | null): void {
    // 切る位置を動かすだけなら材質は替えない（つまみを動かしている間に何度も呼ばれる）
    const toggled = !section !== !this.section;
    this.section = section;
    this.applyClip();
    if (toggled) this.refresh();
    this.dirty = true;
  }

  /** 今切っている面（図鑑の断面、無ければ局所解剖の語の面） */
  private get cutting(): Section | null {
    return this.section ?? this.regionSection;
  }

  private applyClip(): void {
    const section = this.cutting;
    if (section?.normal) {
      this.clipPlane.set(new THREE.Vector3(...section.normal).normalize(), -section.at);
    } else if (section) {
      const normal = new THREE.Vector3().setComponent("xyz".indexOf(section.axis), section.keep);
      this.clipPlane.set(normal, -section.at * section.keep);
    }
    this.renderer.clippingPlanes = [...(this.organ?.planes ?? []), ...(section ? [this.clipPlane] : [])];
    this.dirty = true;
  }

  /** 切って見せている面（断面・臓器の箱）のどれかで切り取られた点か */
  private clippedAway(point: THREE.Vector3): boolean {
    return this.renderer.clippingPlanes.some((plane) => plane.distanceToPoint(point) < -1e-4);
  }

  /**
   * 切り口を正面から見る。水平断は上側を残したとき下から見る（前が画面の上・本人の右が画面の左＝CTの向き）。
   * 矢状断は右半分を左から（前が画面の左）、前頭断は後ろ半分を前から見る。
   * around を渡すと、その点（語の中心）のまわり half（m）を映す。無ければ体全体の切り口を映す。
   */
  viewSection(animate = true, around?: Vec3, half?: number): void {
    if (!this.section) return;
    const { axis, at, keep, normal, from } = this.section;
    if (normal) {
      // 斜めの面: 面の上の around（無ければ臓器の箱の中心）を、切り取った側（または from の向き）から見る
      const n = new THREE.Vector3(...normal).normalize();
      const middle = around ? new THREE.Vector3(...around) : this.organ?.box.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
      const target = middle.clone().addScaledVector(n, at - n.dot(middle));
      const span = half ?? (this.organ ? this.organ.box.getSize(new THREE.Vector3()).length() * 0.36 : 0.12);
      const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const direction = from ? new THREE.Vector3(...from).normalize() : n.clone().negate();
      this.moveTo(target, target.clone().add(direction.multiplyScalar(span / tan / Math.min(1, this.camera.aspect))), animate);
      return;
    }
    const k = "xyz".indexOf(axis);
    const [lo, hi] = this.index.bounds;
    const middle = around ?? ([0, 1, 2].map((i) => (lo[i] + hi[i]) / 2) as Vec3);
    const target = new THREE.Vector3(...([0, 1, 2].map((i) => (i === k ? at : middle[i])) as Vec3));
    const extent = half ? half / 0.55 : Math.max(...[0, 1, 2].filter((i) => i !== k).map((i) => hi[i] - lo[i]));
    // 切った面の、取り除いた側から見る。真上・真下から見るときは、前が画面の上に来るよう少し傾ける
    const direction = new THREE.Vector3().setComponent(k, -keep);
    if (axis === "y") direction.z = keep * 0.02;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = (extent * 0.55) / tan / Math.min(1, this.camera.aspect);
    this.moveTo(target, target.clone().add(direction.normalize().multiplyScalar(distance)), animate);
  }

  /** 語の部品を隠す・薄くする（図鑑で表の構造をはがす）。薄くした部品はタップで選べない */
  /** 見せる部品を elements だけにする（null でやめる）。隠した部品はタップでも選べない。画面を移ると main.ts が null に戻す */
  setVisibleParts(elements: string[] | null): void {
    this.visibleParts = elements ? new Set(elements) : null;
    this.refresh();
  }

  setPeel(hidden: string[], faded: string[]): void {
    const elements = (ids: string[]) => new Set(ids.flatMap((id) => this.index?.terms[id]?.elements ?? []));
    this.peelHidden = elements(hidden);
    this.peelFaded = elements(faded);
    this.refresh();
  }

  /** 今の視点（注視点・カメラの位置）。図鑑の「表示を保存」に使う */
  get view(): [Vec3, Vec3] {
    return [this.controls.target.toArray() as Vec3, this.camera.position.toArray() as Vec3];
  }

  /** 注視点とカメラを一緒に delta だけずらす（からだの旅で、旅をするものについていく）。向きと寄りは変えない。移る途中ならその行き先もずらす */
  pan(delta: Vec3): void {
    const d = new THREE.Vector3(...delta);
    this.controls.target.add(d);
    this.camera.position.add(d);
    if (this.tween) for (const v of [...this.tween.from, ...this.tween.to]) v.add(d);
    this.dirty = true;
  }

  /** 今映している所の半径（注視点のまわりで画面に入る球の半径 m。からだの旅で、旅をするものが画面から出そうかを見る） */
  viewRadius(): number {
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    return this.camera.position.distanceTo(this.controls.target) * tan * Math.min(1, this.camera.aspect);
  }

  /** 今の向き（from があればその向き）で、point を中心に半径 radius の球が入るように寄る */
  closeIn(point: Vec3, radius: number, animate = true, from?: Vec3): void {
    const target = new THREE.Vector3(...point);
    const direction = from ? new THREE.Vector3(...from).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const f = Math.min(0.72, this.frameInset / Math.max(1, this.host.clientHeight));
    const distance = radius / tan / Math.min(1 - f, this.camera.aspect);
    if (f > 0) {
      const up = new THREE.Vector3(0, 1, 0).addScaledVector(direction, -direction.y);
      if (up.lengthSq() < 1e-6) up.set(0, 0, -1);
      target.addScaledVector(up.normalize(), -distance * tan * f);
    }
    this.moveTo(target, target.clone().add(direction.multiplyScalar(distance)), animate);
  }

  /** 保存した視点へ移る */
  setView([target, position]: [Vec3, Vec3], animate = true): void {
    this.moveTo(new THREE.Vector3(...target), new THREE.Vector3(...position), animate);
  }

  /**
   * 骨学試験の図（D）を見せる（null でやめる）。from は図を見る向き（番号の点を、その向きから見える骨の面へ移すのに使う）。
   * 表示する系統を読み込んでから呼ぶ。
   */
  setDrawing(spec: DrawingSpec | null, from?: Vec3): void {
    this.markLayer.replaceChildren();
    this.camera.up.set(0, 1, 0);
    this.controls.enableRotate = true;
    if (!spec) {
      if (!this.drawing) return;
      this.drawing = null;
      this.setSection(null);
      this.refresh();
      return;
    }
    this.drawing = { elements: new Set(spec.terms.flatMap((id) => this.index.terms[id]?.elements ?? [])), side: spec.side, marks: [] };
    this.setSection(spec.cut ?? null);
    this.refresh();
    const meshes = [...this.drawing.elements].flatMap((id) => {
      const mesh = this.meshes.get(id);
      return mesh && this.onDrawingSide(mesh) ? [mesh] : [];
    });
    for (const mesh of meshes) mesh.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    const toward = from && new THREE.Vector3(...from).normalize();
    for (const mark of spec.marks) {
      let at = new THREE.Vector3(...mark.at);
      let n = mark.n ? new THREE.Vector3(...mark.n).normalize() : null;
      if (mark.project && toward) {
        const own = new Set(this.index.terms[mark.project]?.elements ?? []);
        raycaster.set(at.clone().addScaledVector(toward, 1), toward.clone().negate());
        const hit = raycaster.intersectObjects(meshes.filter((mesh) => own.has(mesh.name)), false)
          .find((h) => !this.clippedAway(h.point));
        if (hit && hit.distance < 1 - 0.002) {
          at = hit.point.clone();
          if (hit.face) {
            n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
            if (n.dot(toward) < 0) n.negate();
          }
        } else {
          // 手前に骨の面が無い（図の向きから見えている。突起の先や縁）ので、図の向きを表とする
          n = toward.clone();
        }
      }
      const tag = document.createElement("div");
      tag.className = "stage-mark";
      tag.textContent = mark.text;
      const line = document.createElement("div");
      line.className = "stage-mark-line";
      this.markLayer.append(line, tag);
      this.drawing.marks.push({ at, n, tag, line });
    }
    this.dirty = true;
  }

  /**
   * 図（D）を from の向きから映す。roll は画面の上を何度回すか（骨の向きを当てる問題。0 でなければ回す操作を止める）。
   * points があればその点のまわりを、無ければ見せている骨全体を映す。
   */
  frameDrawing(from: Vec3, roll = 0, points?: Vec3[], animate = true): void {
    const toward = new THREE.Vector3(...from).normalize();
    const forward = toward.clone().negate();
    const up = new THREE.Vector3(...drawingUp(from, roll));
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const corners: THREE.Vector3[] = points ? points.map((p) => new THREE.Vector3(...p)) : [];
    if (!points) {
      for (const id of this.drawing?.elements ?? []) {
        const mesh = this.meshes.get(id);
        if (!mesh || !this.onDrawingSide(mesh)) continue;
        mesh.geometry.computeBoundingBox();
        const { min, max } = mesh.geometry.boundingBox!;
        mesh.updateMatrixWorld();
        for (let i = 0; i < 8; i++) {
          corners.push(new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(mesh.matrixWorld));
        }
      }
    }
    if (!corners.length) return;
    // 切って見せる図（内頭蓋底など）は、切り取った側を枠に入れない
    const cut = this.cutting;
    if (cut && !points) {
      for (const corner of corners) {
        const k = "xyz".indexOf(cut.axis);
        corner.setComponent(k, cut.keep > 0 ? Math.max(corner.getComponent(k), cut.at) : Math.min(corner.getComponent(k), cut.at));
      }
    }
    const center = new THREE.Box3().setFromPoints(corners).getCenter(new THREE.Vector3());
    let halfW = 0, halfH = 0, depth = 0;
    for (const corner of corners) {
      const d = corner.clone().sub(center);
      halfW = Math.max(halfW, Math.abs(d.dot(right)));
      halfH = Math.max(halfH, Math.abs(d.dot(up)));
      depth = Math.max(depth, Math.abs(d.dot(forward)));
    }
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // 番号の札が外にはみ出さないよう余白をとる。手前に出た所は大きく映るので、奥行きの半分ほど引く
    const margin = points ? 1.7 : 1.42;
    const distance = Math.max(halfH / tan, halfW / (tan * this.camera.aspect), 0.02) * margin + depth * 0.6;
    if (roll) this.camera.up.copy(up);
    else this.camera.up.set(0, 1, 0);
    this.controls.enableRotate = !roll;
    this.moveTo(center, center.clone().addScaledVector(toward, distance), animate);
  }

  /** 図（D）の番号 i（0から）を目立たせて寄る（null で目立たせるのをやめる） */
  focusMark(i: number | null): void {
    for (const [k, mark] of (this.drawing?.marks ?? []).entries()) mark.tag.classList.toggle("on", k === i);
    const mark = i === null ? undefined : this.drawing?.marks[i];
    if (mark) {
      const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const direction = this.camera.position.clone().sub(this.controls.target).normalize();
      this.moveTo(mark.at.clone(), mark.at.clone().addScaledVector(direction, 0.045 / tan), true, false);
      if (this.homeView) this.resetButton.hidden = false;
    }
    this.dirty = true;
  }

  /** 図（D）で見せる側の部品か（右・左。正中の骨はどちらでも見せる） */
  private onDrawingSide(mesh: THREE.Mesh): boolean {
    const side = this.drawing?.side ?? "both";
    if (side === "both") return true;
    const x = this.restCenter(mesh).x;
    return side === "right" ? x < 0.01 : x > -0.01;
  }

  /** 語ごとの色分け（進捗表示）。null で系統の色に戻す。 */
  colorTerms(colors: Map<string, string> | null): void {
    this.colors = colors;
    this.refresh();
  }

  setLabel(termId: string | null, text = ""): void {
    this.labelTerm = termId;
    this.labelElements = null;
    this.label.textContent = text;
    this.labelSize = null;
    this.label.hidden = !termId;
    this.label.style.opacity = "1";
    this.dirty = true;
  }

  /**
   * 語に寄る。zoom を大きくするほど引いて周りも映す（答えが分かりすぎないように）。include の点も画面に入れる。
   * from はカメラを置く向き（骨・器官の部位はピンの向きが先。出題で見える向きから映すとき。src/point-views.ts）
   */
  focus(termId: string, zoom = 3.2, animate = true, include?: Vec3, from?: Vec3): void {
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const drawn = termById.get(termId);
    const view: View | undefined = drawn?.figure?.view ?? drawn?.region?.view;
    if (view) {
      // 基本の用語の図・局所解剖は、決めた向きから決めた広さを映す（縦長の画面では横も入るように引く）
      const target = new THREE.Vector3(...view.target);
      const distance = view.size / tan / Math.min(1, this.camera.aspect);
      this.moveTo(target, target.clone().add(new THREE.Vector3(...view.from).normalize().multiplyScalar(distance)), animate);
      return;
    }
    const pin = pins[termId];
    const term = this.index.terms[termId];
    if (!pin && !term) return;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (direction.lengthSq() === 0) direction.set(0, 0, 1);
    if (pin) {
      // 骨の部位は、部位の表面を正面から見る向きで、骨の周りが少し入る近さに寄る。
      // 器官の部位は器官が大きいので、器官の形が分かるところまで引く
      // 区域（骨頭・顆など）は、区域を囲む球の中心に寄り、区域の全体が入る近さにする
      // 面のピンも、範囲を囲む球の中心に寄って全体を映す
      const area = extentOf(termId);
      const target = new THREE.Vector3(...(area?.c ?? pin.region?.c ?? pinCenter(pin)));
      const reach = include ? target.distanceTo(new THREE.Vector3(...include)) * 1.3 : 0;
      const organ = term && termById.get(termId)?.system !== "skeletal" ? term.radius * 0.6 : 0;
      const spread = area ? area.r * zoom * 0.6 : pin.region ? pin.region.r * zoom * 0.7 : pinSpread(pin) * 1.4 + pin.r * zoom * 0.8;
      const half = Math.max(0.055, spread, reach, organ);
      const view = area?.v ?? pin.cam ?? pin.n ?? pin.v;
      if (view) {
        direction.set(...view).normalize();
        // 区域（骨頭・顆など）は真正面から見ると円盤に見えるので、前（前を向く部位なら外）へ傾けて丸みと付け根を見せる
        if (pin.region && !area && !pin.cam) {
          const side = Math.abs(direction.z) > 0.8 ? new THREE.Vector3(-Math.sign(pin.region.c[0] || -1), 0, 0) : new THREE.Vector3(0, 0, 1);
          side.addScaledVector(direction, -side.dot(direction)).normalize();
          direction.addScaledVector(side, 0.9).normalize();
          // 下や上を向く区域（大腿骨・脛骨の顆、坐骨結節など）は、見上げ・見下ろしが強いと体のほかの部分越しになって見にくいので、
          // 上下の傾きを抑えて横から見る（真下・真上なら前から）。内側からだと反対側の脚越しになるので、内側に向くときは前へ寄せる
          const MAX_TILT = 0.6;
          if (Math.abs(direction.y) > MAX_TILT) {
            const flat = new THREE.Vector3(direction.x, 0, direction.z);
            if (flat.lengthSq() < 1e-4) flat.set(0, 0, 1);
            flat.normalize();
            if (flat.x * Math.sign(pin.region.c[0] || -1) < 0) flat.z += Math.abs(flat.x);
            flat.normalize().multiplyScalar(Math.sqrt(1 - MAX_TILT * MAX_TILT));
            direction.set(flat.x, Math.sign(direction.y) * MAX_TILT, flat.z);
          }
        }
        // 真上・真下からだと回転の操作がしにくいので少し前に傾ける
        if (Math.abs(direction.y) > 0.96) direction.add(new THREE.Vector3(0, 0, 0.3)).normalize();
      }
      this.moveTo(target, target.clone().add(direction.multiplyScalar(half / tan)), animate);
      return;
    }
    // 見る向きを渡されればその向きから。前からは陰になる語（胸椎など）は、語に書いた向きから見る
    if (from) direction.set(...from).normalize();
    else if (drawn?.from) direction.set(...drawn.from).normalize();
    const { center: target, radius, box } = this.shownExtent(term);
    // 臓器の場面でほぼ真上から見る語（脊髄の前角・後角・伝導路）は、上の切り口＝横断面を見せる。縦に長いので、全体を入れる近さだと切り口が小さい
    if (this.organ && box && direction.y > 0.9) {
      // 脊柱は弓なりに曲がっているので、箱の真ん中ではなく、上の切り口の所の真ん中を見る
      const top = new THREE.Box3(), v = new THREE.Vector3();
      for (const id of term.elements) {
        const mesh = this.meshes.get(id);
        const position = mesh?.geometry.getAttribute("position");
        for (let i = 0; mesh && position && i < position.count; i++) {
          v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
          if (Math.abs(v.y - box.max.y) < 0.006) top.expandByPoint(v);
        }
      }
      if (!top.isEmpty()) top.getCenter(target);
      target.y = box.max.y;
      this.moveTo(target, target.clone().add(direction.multiplyScalar(0.024 / tan)), animate);
      return;
    }
    // 臓器の場面では臓器しか出ていないので、小さな語（弁など）にもっと寄れる。体の場面でも、とても小さな語（膝状体・自律神経の節など）は、
    // 点にしか見えないので少し寄る（名前→位置で答えを探すときは、答えが分かりすぎないように寄らない）
    const nearest = this.organ ? 0.07 : zoom > 5 ? 0.18 : THREE.MathUtils.clamp(radius * 10, 0.09, 0.18);
    const distance = Math.max(nearest, radius * zoom) / tan;
    this.moveTo(target, target.clone().add(direction.multiplyScalar(distance)), animate);
  }

  /** 骨の部位でも、ピンではなく骨全体に寄る（部位をタップで答えるとき）。from はカメラを置く向き（無ければ今の向き） */
  focusWhole(termId: string, zoom = 1.6, animate = true, from?: Vec3): void {
    const term = this.index.terms[termId];
    if (!term) return;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const direction = from ? new THREE.Vector3(...from).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    if (direction.lengthSq() === 0) direction.set(0, 0, 1);
    const target = new THREE.Vector3(...term.center);
    this.moveTo(target, target.clone().add(direction.multiplyScalar(Math.max(0.06, term.radius * zoom) / tan)), animate);
  }

  /** 2つの点（向きの問い方の2つの部位）が並んで入る近さで、from の向きから見る */
  focusPair(a: Vec3, b: Vec3, from: Vec3, animate = true): void {
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const pa = new THREE.Vector3(...a), pb = new THREE.Vector3(...b);
    const target = pa.clone().add(pb).multiplyScalar(0.5);
    const half = Math.max(0.05, pa.distanceTo(pb) * 0.9);
    const direction = new THREE.Vector3(...from).normalize();
    this.moveTo(target, target.clone().add(direction.multiplyScalar(half / tan / Math.min(1, this.camera.aspect))), animate);
  }

  /** 全身を正面から（臓器の場面では臓器を正面から） */
  overview(animate = true): void {
    if (this.organ) {
      this.viewOrgan([0, 0, 1], animate);
      return;
    }
    const [lo, hi] = this.index.bounds;
    const target = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    const height = hi[1] - lo[1];
    const distance = (height * 0.62) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.moveTo(target, target.clone().add(new THREE.Vector3(0, 0, distance)), animate);
  }

  /** 臓器の場面の全体を from の向きから見る */
  viewOrgan(from: Vec3, animate = true): void {
    if (!this.organ) return;
    const target = this.organ.box.getCenter(new THREE.Vector3());
    const half = this.organ.box.getSize(new THREE.Vector3()).length() * 0.36;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const direction = new THREE.Vector3(...from).normalize();
    // 真上・真下からだと回転の操作がしにくいので少し傾ける
    if (Math.abs(direction.y) > 0.96) direction.z += direction.y > 0 ? -0.05 : 0.05;
    this.moveTo(target, target.clone().add(direction.normalize().multiplyScalar(half / tan / Math.min(1, this.camera.aspect))), animate);
  }

  /**
   * 向きの目印を隠す（向きを答える問題の間・ホーム）。設定で出さないときは、hidden が false でも出さない。
   * 画面を移るときに main.ts が戻す
   */
  hideCompass(hidden: boolean): void {
    this.compassHidden = hidden;
    this.dirty = true;
  }

  /** 体の縦の軸のまわりにゆっくり回し続ける（ホーム）。指やマウスで動かすと止まる */
  spin(on: boolean): void {
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 0.6;
  }

  /** 回し続けているか（指やマウスで動かすと止まる） */
  get spinning(): boolean {
    return this.controls.autoRotate;
  }

  /** アプリが最後に決めた視点へ戻る（自分で回して迷ったとき） */
  resetView(): void {
    if (this.homeView) this.moveTo(...this.homeView, true);
    this.onViewMoved?.(false);
  }

  /** 動きの図鑑の場面にする（null でやめる）。表示する系統は show で読み込んでおく */
  setStage(spec: StageSpec | null): void {
    this.stage = spec && {
      solid: new Set(spec.solid), glass: new Set(spec.glass ?? []), ghost: new Set(spec.ghost ?? []), glow: new Set(spec.glow ?? []),
      colors: spec.colors ?? {}, strength: spec.glassStrength ?? 0.8, body: !!spec.body,
    };
    this.refresh();
  }

  /** 動きの図鑑の場面の部品の見せ方（refresh から） */
  private paintStagePart(elementId: string, mesh: THREE.Mesh, own: () => string): void {
    const { solid, glass, ghost, glow, colors, strength, body } = this.stage!;
    const color = colors[elementId] ?? own();
    const skin = body && mesh.userData.system === "body";
    mesh.visible = solid.has(elementId) || glass.has(elementId) || ghost.has(elementId) || glow.has(elementId) || skin;
    if (!mesh.visible) return;
    if (glow.has(elementId)) {
      mesh.material = this.material(`glow:${color}`, () => glowing(new THREE.MeshBasicMaterial({ color, toneMapped: false })));
      mesh.renderOrder = 3;
      return;
    }
    if (solid.has(elementId)) {
      mesh.material = this.solid(color, mesh);
      return;
    }
    mesh.material = glass.has(elementId) ? this.glass(color, strength) : skin ? this.ghost("#e8c9a8", 0.07) : this.ghost(color, 0.08);
    mesh.renderOrder = mesh.userData.system === "body" ? 2 : 1;
    this.ghosted.add(elementId);
  }

  /**
   * 部品の頂点を動かせるようにする（読み込み済みの部品だけ）。頂点を体の座標の Float32 に置き換え、部品の行列を外す
   * （見た目は変わらない。面の模様・スポットも体の座標で描くので）。restoreDeform で元に戻す
   */
  deformable(elements: string[]): Deformable[] {
    const out: Deformable[] = [];
    const v = new THREE.Vector3();
    for (const element of elements) {
      const mesh = this.meshes.get(element);
      if (!mesh) continue;
      const done = this.deforms.get(element);
      if (done) {
        out.push({ element, rest: done.rest, position: done.live.array as Float32Array });
        continue;
      }
      const geometry = mesh.geometry as THREE.BufferGeometry;
      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
      mesh.updateMatrixWorld(true);
      const world = mesh.matrixWorld.clone();
      const rest = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(world);
        rest[i * 3] = v.x;
        rest[i * 3 + 1] = v.y;
        rest[i * 3 + 2] = v.z;
      }
      const live = new THREE.BufferAttribute(rest.slice(), 3);
      live.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("position", live);
      if (normal) {
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(world);
        const normals = new Float32Array(normal.count * 3);
        for (let i = 0; i < normal.count; i++) {
          v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
          normals.set([v.x, v.y, v.z], i * 3);
        }
        geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      }
      this.deforms.set(element, { mesh, position, normal, matrix: mesh.matrix.clone(), auto: mesh.matrixAutoUpdate, live, rest });
      // 体の座標の頂点をそのまま描く（親の行列を打ち消す）
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(mesh.parent ? mesh.parent.matrixWorld.clone().invert() : new THREE.Matrix4());
      mesh.matrixWorldNeedsUpdate = true;
      // 動いても選べるよう、囲む球を少し大きく
      geometry.computeBoundingSphere();
      if (geometry.boundingSphere) geometry.boundingSphere.radius += 0.03;
      geometry.boundingBox = null;
      out.push({ element, rest, position: live.array as Float32Array });
    }
    return out;
  }

  /** deformable の position を書き換えたら呼ぶ */
  deformed(): void {
    for (const { live } of this.deforms.values()) live.needsUpdate = true;
    this.dirty = true;
  }

  /** 頂点を動かした部品をすべて元に戻す */
  restoreDeform(): void {
    for (const { mesh, position, normal, matrix, auto } of this.deforms.values()) {
      const geometry = mesh.geometry as THREE.BufferGeometry;
      geometry.setAttribute("position", position);
      if (normal) geometry.setAttribute("normal", normal);
      geometry.boundingSphere = null;
      geometry.boundingBox = null;
      geometry.computeBoundingSphere();
      mesh.matrix.copy(matrix);
      mesh.matrixAutoUpdate = auto;
      mesh.matrixWorldNeedsUpdate = true;
    }
    this.deforms.clear();
    this.dirty = true;
  }

  /**
   * 粒を用意する（capacity 個まで。radius は粒の半径 m）。null で消す。
   * style: cells＝赤血球の形（両面のくぼんだ円盤。光を受け、ゆっくり回る）、glow＝光る粒（光のにじみが出る）、plain＝照明に依らない丸（空気）。
   * どの形でも data.glow を 0 より大きくした粒は光る粒で描く（循環の「1滴」）
   */
  setDots(capacity: number | null, radius = 0.002, style: DotStyle = "plain"): Dots | null {
    if (this.dots) {
      for (const mesh of [this.dots.cells, this.dots.glow]) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      this.dots = null;
    }
    if (!capacity) {
      this.dirty = true;
      return null;
    }
    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color());
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      // 透かした壁（glass）より先に描き、壁の色が上にかかるようにする
      mesh.renderOrder = 0;
      this.scene.add(mesh);
      return mesh;
    };
    const cells = style === "cells"
      ? instanced(redCellGeometry(), new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.38, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.3, sheen: 0.4, sheenRoughness: 0.5, sheenColor: new THREE.Color("#ffd2c8") }))
      : instanced(new THREE.SphereGeometry(1, 12, 9), style === "glow" ? glowing(new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false })) : new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }));
    const glow = instanced(new THREE.SphereGeometry(1, 16, 12), glowing(new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false })));
    glow.renderOrder = 4;
    const data: Dots = { capacity, position: new Float32Array(capacity * 3), color: new Float32Array(capacity * 3), size: new Float32Array(capacity), glow: new Float32Array(capacity) };
    this.dots = { cells, glow, data, radius, style };
    return data;
  }

  /** 粒の position・color・size（・glow）を書き換えたら呼ぶ（count は使う粒の数） */
  dotsChanged(count: number): void {
    const dots = this.dots;
    if (!dots) return;
    const { cells, glow, data, radius, style } = dots;
    const n = Math.min(count, data.capacity);
    const cm = cells.instanceMatrix.array as Float32Array;
    const cc = cells.instanceColor!.array as Float32Array;
    const gm = glow.instanceMatrix.array as Float32Array;
    const gc = glow.instanceColor!.array as Float32Array;
    const spin = STILL ? 0 : performance.now() / 1000;
    const q = DOT_Q;
    const m = DOT_M;
    let a = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      const size = data.size[i];
      if (!(size > 0)) continue;
      const lit = data.glow[i] > 0;
      const r = size * radius * (lit ? 1 : style === "cells" ? 1.3 : 1);
      const px = data.position[i * 3], py = data.position[i * 3 + 1], pz = data.position[i * 3 + 2];
      const into = lit ? gm : cm;
      const colors = lit ? gc : cc;
      const k = lit ? b++ : a++;
      if (!lit && style === "cells") {
        // 粒ごとに決まった軸のまわりにゆっくり回る（赤血球が流れの中で転がる様子）
        const h = Math.sin(i * 12.9898) * 43758.5453;
        const u = h - Math.floor(h);
        const v = (h * 7.31) - Math.floor(h * 7.31);
        DOT_AXIS.set(Math.cos(6.283 * u) * Math.sqrt(1 - (2 * v - 1) ** 2), 2 * v - 1, Math.sin(6.283 * u) * Math.sqrt(1 - (2 * v - 1) ** 2));
        q.setFromAxisAngle(DOT_AXIS, u * 6.283 + spin * (0.6 + v * 1.2));
        m.compose(DOT_P.set(px, py, pz), q, DOT_S.set(r, r, r));
        m.toArray(into, k * 16);
      } else {
        const o = k * 16;
        into[o] = r; into[o + 1] = 0; into[o + 2] = 0; into[o + 3] = 0;
        into[o + 4] = 0; into[o + 5] = r; into[o + 6] = 0; into[o + 7] = 0;
        into[o + 8] = 0; into[o + 9] = 0; into[o + 10] = r; into[o + 11] = 0;
        into[o + 12] = px; into[o + 13] = py; into[o + 14] = pz; into[o + 15] = 1;
      }
      colors[k * 3] = data.color[i * 3];
      colors[k * 3 + 1] = data.color[i * 3 + 1];
      colors[k * 3 + 2] = data.color[i * 3 + 2];
    }
    cells.count = a;
    glow.count = b;
    cells.instanceMatrix.needsUpdate = true;
    cells.instanceColor!.needsUpdate = true;
    glow.instanceMatrix.needsUpdate = true;
    glow.instanceColor!.needsUpdate = true;
    this.dirty = true;
  }

  /** 見せている部品（場面）の全体が入るように from の向きから映す */
  frameStage(from: Vec3, elements: string[], zoom = 1): void {
    const box = new THREE.Box3();
    for (const id of elements) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      const geometry = mesh.geometry as THREE.BufferGeometry;
      geometry.computeBoundingBox();
      mesh.updateMatrixWorld();
      box.union(geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    }
    if (box.isEmpty()) return;
    const target = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.03, box.getSize(new THREE.Vector3()).length() / 2) / zoom;
    this.frameBox(target, radius, from);
  }

  /** target を中心に半径 radius の球が入るように from の向きから映す（下を字幕が覆う分は、その上の所に入るよう上へ寄せる） */
  private frameBox(target: THREE.Vector3, radius: number, from: Vec3): void {
    const direction = new THREE.Vector3(...from).normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const f = Math.min(0.72, this.frameInset / Math.max(1, this.host.clientHeight));
    const distance = (radius * 0.92) / tan / Math.min(1 - f, this.camera.aspect);
    if (f > 0) {
      const up = new THREE.Vector3(0, 1, 0).addScaledVector(direction, -direction.y);
      if (up.lengthSq() < 1e-6) up.set(0, 0, -1);
      target.addScaledVector(up.normalize(), -distance * tan * f);
    }
    this.moveTo(target, target.clone().add(direction.multiplyScalar(distance)), true);
  }

  /**
   * 動きの図鑑の「わかりやすい模型」を置く（null で外す）。体の部品は setStage({ solid: [] }) などで隠しておく。
   * 模型の部品の材質・形は呼んだ側が持ち、外すときに捨てる
   */
  setSchematic(object: THREE.Object3D | null): void {
    if (this.schematic) {
      this.scene.remove(this.schematic);
      this.schematic.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh && !(node as THREE.Line).isLine) return;
        mesh.geometry.dispose();
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
      });
    }
    this.schematic = object;
    if (object) {
      // 臓器の図から移ってきたときの臓器の箱で切る面が残ると、模型が切り取られて札だけが浮く。
      // 臓器の場面は show でしかやめないので、模型を置くときにここでやめる
      this.setOrgan(null);
      this.scene.add(object);
    } else {
      this.onSchematicPick = null;
      this.frameInset = 0;
    }
    this.dirty = true;
  }

  /** 模型の全体（only があればその部品）が入るように from の向きから映す */
  frameSchematic(from: Vec3, zoom = 1, only?: THREE.Object3D): void {
    const object = only ?? this.schematic;
    if (!object || !this.schematic) return;
    this.schematic.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;
    const target = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.02, box.getSize(new THREE.Vector3()).length() / 2) / zoom;
    this.frameBox(target, radius, from);
  }

  /** 3Dの上に名前の札を置く（null で消す）。札の要素は呼んだ側が作る（文字・色・リンクを替えてよい） */
  setTags(tags: SchematicTag[] | null): void {
    this.tags = tags ?? [];
    if (!tags) this.tagClear = [];
    this.tagState = this.tags.map(() => {
      const line = document.createElement("div");
      line.className = "stage-tag-line";
      line.hidden = true;
      return { line, last: 0 };
    });
    this.tagLayer.replaceChildren(...this.tagState.map((state) => state.line), ...this.tags.map((tag) => tag.element));
    this.dirty = true;
  }

  /** 札を置かない所（見えない箱。null で無し）。札はその外へ出して引き出し線で結ぶ（docs/動きの図鑑.md「動く所に札を置かない」） */
  setTagClear(objects: THREE.Object3D[] | null): void {
    this.tagClear = objects ?? [];
    this.dirty = true;
  }

  /** 箱（見えない物）を画面に映した四角（px）。画面の外なら null */
  private screenRect(object: THREE.Object3D, width: number, height: number): Rect | null {
    const mesh = object as THREE.Mesh;
    const bb = mesh.geometry ? (mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox!)) : new THREE.Box3().setFromObject(object);
    const matrix = mesh.geometry ? object.matrixWorld : new THREE.Matrix4();
    const v = new THREE.Vector3();
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(matrix).project(this.camera);
      x0 = Math.min(x0, ((v.x + 1) / 2) * width);
      x1 = Math.max(x1, ((v.x + 1) / 2) * width);
      y0 = Math.min(y0, ((1 - v.y) / 2) * height);
      y1 = Math.max(y1, ((1 - v.y) / 2) * height);
    }
    if (x1 < 0 || x0 > width || y1 < 0 || y0 > height) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** 3Dの下を字幕などが覆う高さ（px）。frameSchematic はその上の所に模型が入るように映す */
  setFrameInset(bottom: number): void {
    this.frameInset = Math.max(0, bottom);
  }

  private placeTags(): void {
    if (!this.tags.length) return;
    const v = new THREE.Vector3();
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    // 先に読む（札の大きさ・避ける所）。書くのはそのあと（読み書きを交互にすると、札ごとに配置を計算し直すので）
    const hostRect = this.host.getBoundingClientRect();
    const avoid: Rect[] = [];
    for (const node of this.host.querySelectorAll<HTMLElement>(":scope > button:not([hidden]), .stage-compass:not([hidden]), .stage-compass:not([hidden]) .stage-compass-caption:not(:empty), .stage-hint:not(:empty), .stage-tools > *, .stage-tip")) {
      const r = node.getBoundingClientRect();
      if (r.width && r.height) avoid.push({ x: r.left - hostRect.left, y: r.top - hostRect.top, w: r.width, h: r.height });
    }
    const items: { index: number; anchor: [number, number]; box: TagBox }[] = [];
    this.tags.forEach((tag, index) => {
      if (tag.element.hidden) return;
      v.set(...tag.at);
      if (tag.object) v.applyMatrix4(tag.object.matrixWorld);
      v.project(this.camera);
      // 見せていない札（スマホで CSS が隠すものなど）は置かない
      if (v.z > 1 || !tag.element.offsetWidth) return;
      // 画面の外の所の札は出さない（寄って見ているとき、端に札が並ばないように）
      if (Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) return;
      const x = ((v.x + 1) / 2) * width;
      const y = ((1 - v.y) / 2) * height;
      const w = tag.element.offsetWidth;
      const h = tag.element.offsetHeight;
      // 旅をするもの（1滴など）の札は、粒を隠さないよう上に浮かせて線で結ぶ
      const lift = tag.element.classList.contains("tracer") ? h / 2 + 18 : 0;
      items.push({ index, anchor: [x, y], box: { x, y: y - lift, w, h, last: this.tagState[index]?.last } });
    });
    // 吹き出しの札は横に1列、ほかの札は点のそばに（吹き出しの列の所は避ける）
    const callouts = items.filter((item) => this.tags[item.index].callout);
    const pairs = items.filter((item) => this.tags[item.index].pair);
    const plain = items.filter((item) => !this.tags[item.index].callout && !this.tags[item.index].pair);
    const subject = callouts.length || pairs.length ? this.kineticScreenRect(width, height) : undefined;
    const column = layoutCallouts(callouts.map((item) => item.box), avoid, width, height, this.calloutSide, 6, subject);
    this.calloutSide = callouts.length ? column.side : 0;
    const placeOf = new Map<(typeof items)[number], TagPlace>();
    callouts.forEach((item, k) => placeOf.set(item, column.places[k]));
    if (pairs.length) layoutPair(pairs.map((item) => item.box), avoid, width, height, subject).forEach((place, k) => placeOf.set(pairs[k], place));
    const columnRects = column.places.map((p, k) => ({ x: p.x - callouts[k].box.w / 2, y: p.y - callouts[k].box.h / 2, w: callouts[k].box.w, h: callouts[k].box.h }));
    // よける所があれば、大事な札（rank の小さい札）から順に、その外へ置く
    const clear = this.tagClear.flatMap((object) => this.screenRect(object, width, height) ?? []);
    if (clear.length) plain.sort((a, b) => (this.tags[a.index].rank ?? 2) - (this.tags[b.index].rank ?? 2));
    const others = clear.length
      ? layoutAround(plain.map((item) => item.box), [...avoid, ...columnRects], clear, width, height)
      : layoutTags(plain.map((item) => item.box), [...avoid, ...columnRects], width, height);
    plain.forEach((item, k) => placeOf.set(item, others[k]));
    const places = items.map((item) => placeOf.get(item)!);
    const shown = new Set<number>();
    items.forEach(({ index, anchor, box }, k) => {
      const place = places[k];
      const tag = this.tags[index];
      const state = this.tagState[index];
      state.last = place.choice;
      tag.element.style.transform = `translate(${place.x}px, ${place.y}px)`;
      tag.element.style.visibility = place.hidden ? "hidden" : "";
      const line = place.hidden ? null : leaderLine(anchor[0], anchor[1], place, box.w, box.h);
      state.line.hidden = !line;
      if (line) {
        state.line.style.transform = `translate(${line.x}px, ${line.y}px) rotate(${line.angle}rad)`;
        state.line.style.width = `${line.length}px`;
      }
      shown.add(index);
    });
    this.tags.forEach((tag, index) => {
      if (shown.has(index)) return;
      if (!tag.element.hidden) tag.element.style.visibility = "hidden";
      this.tagState[index].line.hidden = true;
    });
  }

  /** 関節と筋の動きの、明るく見せている骨（動く手足）の画面の上の範囲（吹き出しの札の列をその外に置く） */
  private kineticScreenRect(width: number, height: number): Rect | undefined {
    const kinetic = this.kinetic;
    if (!kinetic?.bright.size) return undefined;
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const v = new THREE.Vector3();
    for (const mesh of kinetic.bright) {
      if (!mesh.visible) continue;
      const bb = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox!);
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(mesh.matrixWorld).project(this.camera);
        const x = ((v.x + 1) / 2) * width;
        const y = ((1 - v.y) / 2) * height;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    if (!Number.isFinite(x0)) return undefined;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** 模型の当たった部品の pick と、当たった点（模型の root の座標） */
  private pickSchematic(clientX: number, clientY: number): { id: string; point: Vec3 } | null {
    if (!this.schematic) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    const meshes: THREE.Object3D[] = [];
    this.schematic.traverse((node) => {
      if ((node as THREE.Mesh).isMesh && this.isVisible(node)) meshes.push(node);
    });
    for (const hit of raycaster.intersectObjects(meshes, false)) {
      for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) {
        if (typeof node.userData.pick === "string") return { id: node.userData.pick, point: this.schematic.worldToLocal(hit.point.clone()).toArray() as Vec3 };
        if (node.userData.pick === false) break;
      }
    }
    return null;
  }

  /**
   * 3D模型の見せ方にする（null でやめ、動かした部品を元の位置へ戻す）。濃さが 0 より大きい系統を読み込んで出す。
   * スライダーを動かしている間も何度も呼ばれるので、読み込み済みの系統なら材質を替えて置き直すだけ
   */
  async setModel(spec: ModelSpec | null): Promise<void> {
    if (!spec) {
      this.controls.maxDistance = MAX_DISTANCE;
      this.dragging = null;
      this.partDrag = null;
      this.labelElements = null;
      if (!this.model) return;
      this.model = null;
      this.placeParts();
      this.label.hidden = true;
      this.refresh();
      return;
    }
    await this.ready;
    this.hoverLabel.hidden = true;
    this.model = { spec, hidden: new Set(spec.hidden), faded: new Set(spec.faded), selected: new Set(spec.selected) };
    const shown = Object.keys(spec.opacity).filter((id) => spec.opacity[id] > 0 && this.index.systems[id]);
    await this.show({ systems: shown.filter((id) => id !== "body"), body: shown.includes("body") });
    // 読み込んでいる間に別の画面へ移ったら（setModel(null)）何もしない
    if (this.model?.spec !== spec) return;
    this.placeParts();
  }

  /** 部品のある側（本人の右なら -1、左なら 1、正中なら 0）。まだ読み込んでいない部品は null */
  sideOf(elementId: string): -1 | 0 | 1 | null {
    const mesh = this.meshes.get(elementId);
    if (!mesh) return null;
    const x = this.restCenter(mesh).x;
    return x < -0.01 ? -1 : x > 0.01 ? 1 : 0;
  }

  /** 部品の元の位置の真ん中（動かす前。読み込んでいない部品は除く） */
  partCenter(elements: string[]): Vec3 | null {
    const sum = new THREE.Vector3();
    let count = 0;
    for (const id of elements) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      sum.add(this.restCenter(mesh));
      count++;
    }
    return count ? (sum.divideScalar(count).toArray() as Vec3) : null;
  }

  /** 部品を含む語（細かい順）。表示中の系統に限らない（3D模型で部品の名前とまとまりを決める） */
  partTerms(elementId: string): string[] {
    return this.elementTerms.get(elementId) ?? [];
  }

  /** 3D模型で、部品に名前の札を付ける（null で消す）。部品を動かしても札がついてくる */
  setPartLabel(elements: string[] | null, text = ""): void {
    this.labelTerm = null;
    this.labelElements = elements?.length ? elements : null;
    this.labelSize = null;
    this.label.textContent = text;
    this.label.hidden = !this.labelElements;
    this.dirty = true;
  }

  /** 3D模型の画面で、3Dの上と下に重ねているボタンの高さ（px）。映すときに、その間に収める。画面を離れるときに 0 に戻す */
  modelInset = { top: 0, bottom: 0 };

  /**
   * 3D模型で、見えている部品（only があればその部品、whole なら全身）の全体が、上下のボタンの間に入るように、from の向き（無ければ今の向き）から映す。
   * 動かした部品・分解した位置も入れる。margin は周りをどれだけ入れるか（1 でちょうど）
   */
  frameModel(from?: Vec3, only?: string[], options: { whole?: boolean; animate?: boolean; margin?: number } = {}): void {
    const box = new THREE.Box3();
    const wanted = only?.length ? new Set(only) : null;
    if (options.whole) {
      const [lo, hi] = this.index.bounds;
      box.set(new THREE.Vector3(...lo), new THREE.Vector3(...hi));
    } else {
      for (const [id, mesh] of this.meshes) {
        if (wanted ? !wanted.has(id) : mesh.userData.system === "body" || this.ghosted.has(id)) continue;
        if (!this.isVisible(mesh)) continue;
        mesh.geometry.computeBoundingBox();
        mesh.updateMatrixWorld();
        box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
      }
    }
    if (box.isEmpty()) {
      this.overview();
      return;
    }
    const toward = from ? new THREE.Vector3(...from).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    if (toward.lengthSq() === 0) toward.set(0, 0, 1);
    // 真上・真下からだと回転の操作がしにくいので少し前に傾ける
    if (Math.abs(toward.y) > 0.96) toward.add(new THREE.Vector3(0, 0, 0.12)).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(toward).normalize();
    const up = toward.clone().cross(right);
    const center = box.getCenter(new THREE.Vector3());
    const height = Math.max(1, this.host.clientHeight);
    const { top, bottom } = this.modelInset;
    const usable = Math.max(0.4, (height - top - bottom) / height);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // 小さすぎる部品に寄りすぎない（一辺 3cm ほどまで）
    let distance = 0.03 / tan;
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
      // 箱の角は体の形の外なので、手前に出る分は7割だけ見る
      const near = corner.dot(toward) * 0.7;
      distance = Math.max(distance, Math.abs(corner.dot(right)) / (tan * this.camera.aspect * 0.94) + near, Math.abs(corner.dot(up)) / (tan * usable * 0.96) + near);
    }
    distance *= options.margin ?? 1;
    // 下のボタンが高いと、全身を収めるのにふだんの限り（4m）より遠くから見る
    this.controls.maxDistance = Math.max(MAX_DISTANCE, distance * 1.15);
    // 上下のボタンの間の真ん中に来るように、注視点をずらす
    const target = center.addScaledVector(up, -((bottom - top) / height) * tan * distance);
    this.moveTo(target, target.clone().addScaledVector(toward, distance), options.animate !== false);
  }

  /** 3D模型で、部品（動かした位置）の真ん中が、画面の上下のボタンの間に見えているか */
  inView(elements: string[]): boolean {
    const box = new THREE.Box3();
    for (const id of elements) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      mesh.geometry.computeBoundingBox();
      mesh.updateMatrixWorld();
      box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    }
    if (box.isEmpty()) return true;
    const at = box.getCenter(new THREE.Vector3()).project(this.camera);
    const height = Math.max(1, this.host.clientHeight);
    return at.z < 1 && Math.abs(at.x) < 0.8 && at.y < 1 - (2 * this.modelInset.top) / height - 0.1 && at.y > -1 + (2 * this.modelInset.bottom) / height + 0.1;
  }

  /** 3D模型で、見ている所を画面の上へ px だけずらす（選んだ所が下のボタンに隠れないように） */
  nudge(px: number): void {
    const { target } = this.controls;
    const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.position.distanceTo(target)) / Math.max(1, this.host.clientHeight);
    const e = this.camera.matrixWorld.elements;
    const shift = new THREE.Vector3(e[4], e[5], e[6]).multiplyScalar(-px * perPixel);
    this.moveTo(target.clone().add(shift), this.camera.position.clone().add(shift), true, false);
  }

  /** 部品の GLB の系統（まだ読み込んでいなければ null）。3D模型で、探した部位の系統を出すのに使う */
  systemOfPart(elementId: string): string | null {
    return (this.meshes.get(elementId)?.userData.system as string | undefined) ?? null;
  }

  /** 画面の右の向き（体の座標）。3D模型の「外へ出す」で、部品を画面の横へずらすのに使う */
  get screenRight(): Vec3 {
    const e = this.camera.matrixWorld.elements;
    return [e[0], e[1], e[2]];
  }

  /** 3D模型の部品の色と見せ方（refresh から）。own は部品のもとの色 */
  private paintModelPart(elementId: string, mesh: THREE.Mesh, own: () => string): void {
    const { spec, hidden, faded, selected } = this.model!;
    const system = mesh.userData.system as string;
    const opacity = spec.opacity[system] ?? 0;
    const chosen = selected.has(elementId);
    const x = this.restCenter(mesh).x;
    // 片側だけ: 本人の右は -x。皮膚は両側のまま
    const offSide = spec.side !== "both" && system !== "body" && (spec.side === "right" ? x > 0.01 : x < -0.01);
    mesh.visible = opacity > 0 && !hidden.has(elementId) && !offSide && !(this.tucked.has(elementId) && !chosen);
    if (!mesh.visible) return;
    // 濃さは 5% きざみ（スライダーを動かしている間に材質を作りすぎないように）
    const level = Math.round(opacity * 20) / 20;
    const ghost = (material: THREE.Material, pickable = false) => {
      mesh.material = material;
      mesh.renderOrder = system === "body" ? 2 : 1;
      if (!pickable) this.ghosted.add(elementId);
    };
    if (system === "body") ghost(this.ghost("#e8c9a8", Math.max(0.03, level * 0.55)));
    // これだけを見ているときは、どれを選んだかは明らかなので、ふだんの色のまま（心臓の中の色分けなどが見えるように）
    else if (chosen && spec.solo) mesh.material = this.solid(own(), mesh);
    else if (chosen) mesh.material = this.solid(`#${new THREE.Color(own()).lerp(new THREE.Color(HIGHLIGHT), 0.55).getHexString()}`, mesh);
    else if (faded.has(elementId) || this.veiled.has(elementId)) ghost(this.ghost(own(), 0.14));
    else if (spec.solo && selected.size) ghost(this.ghost(own(), 0.06));
    // 6割より薄い系統はタップで選べない（奥の部品をタップできるように）
    else if (level < 1) ghost(this.ghost(own(), level), level >= 0.6);
    else mesh.material = this.solid(own(), mesh);
  }

  /** 3D模型で動かした部品・分解を置き直す（3D模型でなければ、動かした部品を元の位置へ戻す） */
  private placeParts(): void {
    const spec = this.model?.spec;
    let center: THREE.Vector3 | null = null;
    if (spec && spec.explode > 0) {
      // 分解の中心: 選んだ部品だけを見ているならその部品、ほかは見えている部品（皮膚は除く）の真ん中
      const focus = spec.solo && this.model!.selected.size ? this.model!.selected : null;
      const box = new THREE.Box3();
      for (const [id, mesh] of this.meshes) {
        if (mesh.userData.system === "body" || (focus ? !focus.has(id) : !this.isVisible(mesh))) continue;
        box.expandByPoint(this.restCenter(mesh));
      }
      if (!box.isEmpty()) center = box.getCenter(new THREE.Vector3());
    }
    const drag = this.dragging;
    for (const [id, mesh] of this.meshes) {
      const offset = spec?.offsets[id];
      const exploding = !!center && mesh.userData.system !== "body";
      const dragged = !!drag?.elements.has(id);
      if (!spec || (!offset && !exploding && !dragged)) {
        if (mesh.userData.modelRest) {
          mesh.position.copy(mesh.userData.modelRest as THREE.Vector3);
          delete mesh.userData.modelRest;
        }
        continue;
      }
      if (!mesh.userData.modelRest) {
        // 元の中心（restCenter）は動かす前に覚えておく
        this.restCenter(mesh);
        mesh.userData.modelRest = mesh.position.clone();
      }
      const delta = new THREE.Vector3();
      if (exploding) delta.copy(this.restCenter(mesh)).sub(center!).multiplyScalar(spec.explode * 1.4);
      if (offset) delta.add(new THREE.Vector3(...offset));
      if (dragged) delta.add(drag!.delta);
      // 動かす量は体の座標なので、親（GLB の場面）の座標に直して置く
      const parent = mesh.parent!;
      parent.updateWorldMatrix(true, false);
      const world = parent.localToWorld((mesh.userData.modelRest as THREE.Vector3).clone()).add(delta);
      mesh.position.copy(parent.worldToLocal(world));
    }
    this.dirty = true;
  }

  private startPartDrag(event: PointerEvent): void {
    if (this.dragging) {
      // 動かしている間の2本目の指は、回す操作に渡さない
      event.stopPropagation();
      return;
    }
    if (!this.model || !this.partDrag || event.target !== this.renderer.domElement) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!this.partDrag.enabled()) return;
    const hit = this.pick(event.clientX, event.clientY, false);
    if (!hit) return;
    // 選んだ部品が骨などの奥にあっても（縁と透かしで見えている）、その上を押せば動かせる
    let elements: string[] | null = null;
    const grabbed = hit.layers.find((layer) => (elements = this.partDrag!.start(layer.element))?.length);
    if (!grabbed || !elements) return;
    event.stopPropagation();
    event.preventDefault();
    const from = new THREE.Vector3(...grabbed.point);
    const facing = this.camera.getWorldDirection(new THREE.Vector3());
    this.dragging = {
      pointer: event.pointerId, elements: new Set(elements), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(facing, from),
      from, delta: new THREE.Vector3(), x: event.clientX, y: event.clientY, moved: false, tap: { ...hit, element: grabbed.element, point: grabbed.point },
    };
    this.hoverLabel.hidden = true;
    this.renderer.domElement.setPointerCapture?.(event.pointerId);
    this.host.classList.add("is-dragging");
  }

  private movePartDrag(event: PointerEvent): void {
    const drag = this.dragging;
    if (!drag) return;
    event.stopPropagation();
    if (event.pointerId !== drag.pointer) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.moved = true;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    const point = raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
    if (!point) return;
    drag.delta.copy(point).sub(drag.from);
    this.placeParts();
  }

  private endPartDrag(event: PointerEvent, cancel: boolean): void {
    const drag = this.dragging;
    if (!drag) return;
    event.stopPropagation();
    if (event.pointerId !== drag.pointer) return;
    this.dragging = null;
    this.host.classList.remove("is-dragging");
    if (cancel || !drag.moved) {
      this.placeParts();
      // 動かさずに離したらタップ（部品を選ぶ）
      if (!cancel) this.onPick?.(drag.tap.element, drag.tap.point, drag.tap.normal, { x: event.clientX, y: event.clientY, layers: drag.tap.layers });
      return;
    }
    const delta = drag.delta.toArray() as Vec3;
    // end で offsets を書きかえて setModel し直すまで、動かした位置のまま見せる
    const spec = this.model?.spec;
    if (spec) for (const id of drag.elements) {
      const [x, y, z] = spec.offsets[id] ?? [0, 0, 0];
      spec.offsets[id] = [x + delta[0], y + delta[1], z + delta[2]];
    }
    this.placeParts();
    this.partDrag?.end([...drag.elements], delta);
  }

  /** point に寄る（その点を真ん中にして、今の半分より近くへ）。「視点を戻す」で元に戻れる */
  private zoomAt(point: Vec3): void {
    const target = new THREE.Vector3(...point);
    const offset = this.camera.position.clone().sub(target);
    const distance = Math.max(ZOOM_FLOOR, offset.length() * 0.4);
    this.moveTo(target, target.clone().add(offset.setLength(distance)), true, false);
    if (this.homeView) this.resetButton.hidden = false;
  }

  /** remember が false のとき（自分で寄ったとき）は、「視点を戻す」の戻り先を変えない */
  private moveTo(target: THREE.Vector3, position: THREE.Vector3, animate: boolean, remember = true): void {
    if (remember) {
      this.homeView = [target.clone(), position.clone()];
      this.resetButton.hidden = true;
    }
    if (!animate) {
      this.controls.target.copy(target);
      this.camera.position.copy(position);
      this.tween = null;
      this.dirty = true;
      return;
    }
    const turn = orbitAngle(this.camera.position.clone().sub(this.controls.target).toArray(), position.clone().sub(target).toArray());
    this.tween = {
      from: [this.controls.target.clone(), this.camera.position.clone()],
      to: [target, position],
      start: performance.now(),
      // 大きく回り込むときは、向きの変化を目で追えるように少しゆっくり（45度までは今までどおり 0.45秒、真後ろへは 0.9秒）
      duration: 450 + 450 * Math.max(0, Math.min(1, (turn - Math.PI / 4) / (Math.PI * 0.75))),
    };
  }

  private async loadedGroups(): Promise<[string, THREE.Group][]> {
    // 裏で読んでいる途中の系統（preload）は待たない（読み終えても、show で選ぶまで見せない）
    return Promise.all([...this.groups].filter(([id]) => !this.quiet.has(id)).map(async ([id, group]) => [id, await group] as [string, THREE.Group]));
  }

  private group(systemId: string): Promise<THREE.Group> {
    let group = this.groups.get(systemId);
    if (!group) {
      const { url, bytes, za } = this.index.systems[systemId];
      // 面のピンの格子も一緒に読む（待たない。読み終える前は丸い印で示す）
      void loadAreas(systemId);
      const files = [{ url, bytes }, ...(za ? [za] : [])].map((file) => {
        this.loading.set(file.url, { system: systemId, loaded: 0, total: file.bytes });
        return this.loader.loadAsync(`${import.meta.env.BASE_URL}${file.url}`, (event) => {
          const progress = this.loading.get(file.url);
          if (!progress) return;
          progress.loaded = event.loaded;
          // 送られてくる大きさが分からないとき（圧縮して送るなど）は index.json の大きさを使う
          if (event.lengthComputable && event.total) progress.total = event.total;
          this.showLoading();
        }).finally(() => {
          this.loading.delete(file.url);
          this.showLoading();
        });
      });
      this.showLoading();
      group = Promise.all(files).then((gltfs) => {
        const root = new THREE.Group();
        for (const gltf of gltfs) root.add(gltf.scene);
        root.userData.system = systemId;
        root.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.userData.system = systemId === TEETH ? "digestive" : systemId;
            object.userData.tooth = systemId === TEETH;
            // GLB の頂点ごとの値（scripts/surface.mjs）: くぼみの暗さと、筋線維・神経の向き
            const geometry = object.geometry as THREE.BufferGeometry;
            for (const [from, to] of [["_ao", "surfaceAo"], ["_fiber", "surfaceFiber"]]) {
              if (!geometry.hasAttribute(from)) continue;
              geometry.setAttribute(to, geometry.getAttribute(from));
              geometry.deleteAttribute(from);
            }
            const fiber = geometry.getAttribute("surfaceFiber");
            let fibers = false;
            for (let i = 0; fiber && i < fiber.count && !fibers; i++) fibers = !!(fiber.getX(i) || fiber.getY(i) || fiber.getZ(i));
            object.userData.fibers = fibers;
            this.meshes.set(object.name, object);
          }
        });
        root.visible = !this.quiet.has(systemId);
        this.scene.add(root);
        return root;
      });
      this.groups.set(systemId, group);
      const settle = (ok: boolean) => {
        if (ok) this.failed.delete(systemId);
        else if (!this.quiet.has(systemId)) this.failed.add(systemId);
        // 読み込めなかった系統（オフラインでまだ保存していないなど）は、次に表示するときにやり直す
        if (!ok) this.groups.delete(systemId);
        this.showLoading();
      };
      group.then(() => settle(true), () => settle(false));
    }
    return group;
  }

  /** 3Dの真ん中の札: 読み込み中なら系統の名前と MB、読み込めなかった系統があればそのこと */
  private showLoading(): void {
    const files = [...this.loading.values()].filter((file) => !this.quiet.has(file.system));
    let text = "";
    if (files.length) {
      const names = [...new Set(files.map((file) => file.system))].map((id) => (id === TEETH ? "歯" : systemById.get(id)?.ja ?? "3D"));
      const mb = (value: number) => (value / 1e6).toFixed(1);
      const loaded = files.reduce((sum, file) => sum + file.loaded, 0);
      const total = files.reduce((sum, file) => sum + Math.max(file.total, file.loaded), 0);
      text = `${names.length > 2 ? `${names.slice(0, 2).join("・")}ほか` : names.join("・")}を読み込み中 ${mb(loaded)} / ${mb(total)}MB`;
    } else if (this.failed.size) {
      const names = [...this.failed].map((id) => systemById.get(id)?.ja ?? id);
      text = `${names.join("・")}の3Dを読み込めませんでした。通信できる所で開き直してください`;
    }
    this.loadingBox.textContent = text;
    this.loadingBox.hidden = !text;
    this.loadingBox.classList.toggle("failed", !files.length && !!text);
  }

  private material(key: string, make: () => THREE.Material): THREE.Material {
    let material = this.materials.get(key);
    if (!material) {
      material = make();
      this.materials.set(key, material);
    }
    return material;
  }

  /** 部屋の映り込み（つやのある所に柔らかい光が映る）。WebGL が戻ったときも作り直す */
  private lightEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment?.dispose();
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    pmrem.dispose();
  }

  /**
   * 部品の組織（質感）。筋の色の語（喉頭・咽頭・骨盤底の筋）と線維のある部品は筋・神経の質感にする。
   * 関節・靱帯の系統と筋膜・支帯は靱帯の質感、滑液包は内臓の質感（色は強調で変わるので、語のもとの色で決める）
   */
  private tissue(mesh: THREE.Mesh, color: string): string {
    if (mesh.userData.cartilage) return "cartilage";
    const system = mesh.userData.system as string;
    const term = termById.get(this.elementTerms.get(mesh.name)?.[0] ?? "");
    // 眼と口の語は語の質感で。透明な組織は、強調・進捗の色のときは不透明にする（色が見えるように）
    if (term?.tissue) return term.tissue === "clear" && !NATURAL.has(color) ? "organ" : term.tissue;
    const own = term?.color;
    if (own === SHEET || system === "joints") return "ligament";
    if (own === BURSA) return "organ";
    if (mesh.userData.fibers) return system === "nervous" ? "nerve" : "muscle";
    if (color === "#c75b4f") return "muscle";
    return TISSUE_OF[system] ?? "organ";
  }

  /** 不透明の表面。spots にすると、スポット（球）の中に入る所を塗る（縁を少し濃くして範囲を分かりやすくする） */
  private surface(color: string, tissue: string, spots = false, mark: MarkLook = PLAIN): THREE.Material {
    // 臓器の場面では箱の端で血管を切るので、断面と同じく切り口を塗る
    const cut = !!this.cutting || !!this.organ;
    return this.material(`${spots ? "spot" : "solid"}:${tissue}:${color}${cut ? ":cut" : ""}:${mark.lift}:${mark.thin}:${mark.clear}`, () => this.makeSurface(color, tissue, spots, cut, false, mark));
  }

  /** 表面の材質を作る（surface はこれを色ごとにしまって使い回す）。rest は曲げる筋の形（模様を動かす前の位置 surfaceRest で引く） */
  private makeSurface(color: string, tissue: string, spots: boolean, cut: boolean, rest = false, mark: MarkLook = PLAIN): THREE.MeshPhysicalMaterial {
    {
      const kind = TISSUES[tissue];
      const material = new THREE.MeshPhysicalMaterial({
        color, metalness: 0, roughness: kind.roughness,
        clearcoat: kind.clearcoat, clearcoatRoughness: 0.32,
        sheen: kind.sheen, sheenRoughness: 0.55, sheenColor: new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.5),
      });
      material.defines = {
        ...(kind.fibers ? { SURF_FIBERS: "" } : {}), ...(spots ? { USE_SPOTS: "" } : {}), ...(cut ? { SURF_SECTION: "" } : {}),
        ...(kind.inside !== undefined && !cut && NATURAL.has(color) ? { SURF_INSIDE: kind.inside.toFixed(3) } : {}),
        ...(kind.opacity ? { SURF_CLEAR: "" } : {}),
        ...(rest ? { SURF_REST: "" } : {}),
      };
      // 断面では裏側も描く（切り口から見える内側の面が切り口の色になる）
      if (cut) material.side = THREE.DoubleSide;
      if (kind.opacity) {
        material.transparent = true;
        material.opacity = kind.opacity;
        material.depthWrite = false;
      }
      // GLB に AO・線維の値が無い形（念のため）は、さえぎる物なし・線維なしとして描く
      // （three.js は型に無いが、どの材質でもこの値を見る）
      Object.assign(material, { defaultAttributeValues: { surfaceAo: [1], surfaceFiber: [0, 0, 0] } });
      const uniforms = {
        surfNoise: { value: this.noise },
        surfBump: { value: kind.bump },
        surfGrain: { value: kind.grain },
        surfMottle: { value: kind.mottle },
        surfDeepen: { value: NATURAL.has(color) ? kind.deepen : 0 },
        surfFiberScale: { value: kind.fiberScale ?? 1 },
        markPixel: this.spotUniforms.spotPixel,
        markLift: { value: mark.lift },
        markThin: { value: mark.thin },
        markClear: { value: mark.clear },
      };
      // 曲げる筋の形は、働き方の光の縞（muscleFlow）の値も持つ
      const flow = rest ? { flowColor: { value: new THREE.Color() }, flowLevel: { value: 0 }, flowDir: { value: 0 }, flowTime: { value: 0 }, flowShift: { value: 0 }, muscleLift: { value: 0 } } : {};
      if (rest) {
        material.userData.flow = flow;
        Object.assign(material, { defaultAttributeValues: { surfaceAo: [1], surfaceFiber: [0, 0, 0], muscleAlong: [0], muscleBell: [0] } });
      }
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, flow, spots ? this.spotUniforms : {});
        surfaceShader(shader);
      };
      return material;
    }
  }

  private solid(color: string, mesh: THREE.Mesh): THREE.Material {
    // 軟骨は、骨格・関節の色のときだけ軟骨の色にする（強調・進捗の色はそのまま）
    if (mesh.userData.cartilage && [systemById.get("skeletal")?.color, systemById.get("joints")?.color].includes(color)) color = CARTILAGE;
    return this.surface(color, this.tissue(mesh, color), false, TUBES.has(mesh.userData.system as string) ? TUBE : PLAIN);
  }

  /** 強調した部品の表面 */
  private marked(color: string, mesh: THREE.Mesh): THREE.Material {
    return this.surface(color, this.tissue(mesh, color), false, markLook(mesh.userData.system as string));
  }

  /**
   * ガラスのような半透明（臓器の場面の、周りを透かして見せるとき）。正面を向く所はごく薄く、輪郭に近い所ほど濃くして、
   * 重なっても霧のようにならず形の丸みが分かるようにする。strength は輪郭の濃さ
   */
  /** 正面ほど薄く輪郭ほど濃い半透明。base は正面の濃さ */
  private glass(color: string, strength: number, base = 0.05): THREE.Material {
    return this.material(`glass:${color}:${strength}:${base}`, () => {
      const material = new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true, depthWrite: false });
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `float glassFacing = abs(dot(normalize(normal), normalize(vViewPosition)));
diffuseColor.a = clamp(${base.toFixed(2)} + ${strength.toFixed(2)} * pow(1.0 - glassFacing, 2.0), 0.0, 0.9);
#include <opaque_fragment>`);
      };
      return material;
    });
  }

  private ghost(color: string, opacity: number): THREE.Material {
    return this.material(`ghost:${color}:${opacity}`, () =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.8, transparent: true, opacity, depthWrite: false }));
  }

  /** 材質に、手前へのずらし lift（m）と画面の上のふくらみ thin（px）を足す（表面の材質と同じ動かし方） */
  private nearer<T extends THREE.Material>(material: T, lift: number, thin: number): T {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { markPixel: this.spotUniforms.spotPixel, markLift: { value: lift }, markThin: { value: thin } });
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float markPixel;\nuniform float markLift;\nuniform float markThin;")
        .replace("#include <project_vertex>", `#include <project_vertex>\n${MARK_VERTEX}`);
    };
    material.customProgramCacheKey = () => "nearer";
    return material;
  }

  /** 脳溝のひもを作る。溝の口をまたぐ面の上の折れ線を、なめらかな曲線にして太さをつける。左右のあるものは左にも */
  private placeCords(lines: { line: Line; color: string }[]): void {
    const key = lines.map(({ line, color }) => `${line.id}:${color}`).join(" ");
    if (key === this.cordKey) return;
    this.cordKey = key;
    for (const child of this.cords.children) (child as THREE.Mesh).geometry.dispose();
    this.cords.clear();
    for (const { line, color } of lines) {
      const material = this.material(`cord:${color}`, () => this.nearer(new THREE.MeshStandardMaterial({ color, roughness: 0.55, emissive: color, emissiveIntensity: 0.18 }), 0.003, 0));
      // ふち: ひとまわりふくらませた裏の面だけを、濃い色で描く
      const edge = this.material(`cord-edge:${color}`, () => this.nearer(new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.35), side: THREE.BackSide }), 0.0024, 1.1));
      // 左右を別にたどった線（n）は、右の線は右だけ、左の線（右へ折り返してある）は左だけに置く
      const runs: { points: THREE.Vector3[]; sides: number[] }[] = [];
      for (let i = 0; i < line.points.length; i += 4) {
        if (line.points[i + 3] < 0.5) runs.push({ points: [], sides: !line.m ? [1] : !line.n ? [1, -1] : i / 4 < line.n ? [1] : [-1] });
        runs[runs.length - 1].points.push(new THREE.Vector3(line.points[i], line.points[i + 1], line.points[i + 2]));
      }
      const radius = line.w * 0.5;
      // 体の真ん中の線（上矢状洞溝など）は、ほかの骨に隠れた続きも薄く透かして、途切れて見えないようにする。
      // 左右のある線では反対側の線まで透けて二重に見えるので、しない
      const middle = !line.m && runs.every(({ points }) => points.every((p) => Math.abs(p.x) < 0.012));
      const veil = this.material(`cord-veil:${color}`, () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthFunc: THREE.GreaterDepth, depthWrite: false }));
      for (const { points: run, sides } of runs) for (const side of sides) {
        if (run.length < 2) continue;
        const curve = new THREE.CatmullRomCurve3(run.map((p) => new THREE.Vector3(p.x * side, p.y, p.z)), false, "centripetal");
        const add = (geometry: THREE.BufferGeometry, at?: THREE.Vector3) => {
          for (const look of middle ? [material, edge, veil] : [material, edge]) {
            const mesh = new THREE.Mesh(geometry, look);
            if (at) mesh.position.copy(at);
            this.cords.add(mesh);
          }
        };
        add(new THREE.TubeGeometry(curve, Math.min(240, Math.ceil(curve.getLength() / 0.0008)), radius, 10));
        // 端は丸くする
        for (const t of [0, 1]) add(new THREE.SphereGeometry(radius, 14, 10), curve.getPoint(t));
      }
    }
    this.cords.updateMatrixWorld(true);
  }

  /** 面のピンの格子を1枚の絵につなげて並べ、シェーダーに渡す */
  private placeAreas(areas: (Area | Line)[]): void {
    const key = areas.map((area) => area.id).join(" ");
    if (key === this.areaKey) return;
    this.areaKey = key;
    if (!areas.length) return;
    // 面の格子は1バイトずつ areaData に、線の点は4つずつ linePoints に並べる
    const start = new Map<string, number>();
    let size = 0, dots = 0;
    for (const area of areas) {
      if (start.has(area.id)) continue;
      start.set(area.id, isLine(area) ? dots : size);
      if (isLine(area)) dots += area.points.length / 4;
      else size += area.data.length;
    }
    const height = Math.max(1, Math.ceil(size / AREA_WIDTH));
    const data = new Uint8Array(AREA_WIDTH * height);
    const info = new Float32Array(areas.length * 12);
    const points = new Float32Array(256 * Math.max(1, Math.ceil(dots / 256)) * 4);
    areas.forEach((area, i) => {
      const at = start.get(area.id)!;
      if (isLine(area)) {
        points.set(area.points, at * 4);
        info.set([at, area.points.length / 4, area.w, area.n ?? 0, 0, 0, 0, 0, 0, 0, 0, 0], i * 12);
      } else {
        data.set(area.data, at);
        info.set([...area.lo, area.h, ...area.d, area.l, at, 0, area.w ?? 0, 0], i * 12);
      }
    });
    const { areaData, areaInfo, linePoints } = this.spotUniforms;
    for (const texture of [areaData, areaInfo, linePoints]) texture.value.dispose();
    linePoints.value = new THREE.DataTexture(points, 256, points.length / 1024, THREE.RGBAFormat, THREE.FloatType);
    linePoints.value.needsUpdate = true;
    areaData.value = new THREE.DataTexture(data, AREA_WIDTH, height, THREE.RedFormat);
    areaInfo.value = new THREE.DataTexture(info, 3, areas.length, THREE.RGBAFormat, THREE.FloatType);
    areaData.value.needsUpdate = areaInfo.value.needsUpdate = true;
  }

  private refresh(): void {
    const figureId = [...this.highlighted.keys()].find((id) => termById.get(id)?.figure) ?? null;
    if (this.kinetic) {
      this.prepareMotion();
      this.buildKinetic();
    } else if (this.actionTerm) this.prepareMotion();
    else if (figureId !== this.figureTerm) this.setFigure(figureId);
    else this.prepareMotion(); // 骨格を読み込む前に図を出したときは、読み込んでから動かす骨を集める
    // 局所解剖の語は、境界の語（強調の色）と中を通る語（もとの色）に開いて示す。ほかの語は隠す（骨格は薄く添える）
    const regions = [...this.highlighted.keys()].filter((id) => termById.get(id)?.region);
    const shownTerms: Highlight = new Map();
    // 境界の筋・靱帯などは半透明の橙にして、中を通る神経・血管が透けて見えるようにする（骨はそのまま）
    const thinBounds = new Set<string>();
    for (const [termId, color] of this.highlighted) {
      const region = termById.get(termId)?.region;
      if (!region) {
        if (!shownTerms.has(termId) || color) shownTerms.set(termId, color);
        continue;
      }
      for (const id of region.contents) if (!shownTerms.has(id)) shownTerms.set(id, color && naturalColor(termById.get(id)));
      for (const id of region.bounds) {
        shownTerms.set(id, color);
        if (termById.get(id)?.system !== "skeletal" && !region.section) thinBounds.add(id);
      }
    }
    this.setRegions(regions);
    // 断面で見せる局所解剖（区画など）では、ほかの語を隠さずにくすんだ色で不透明に描き、CT のような切り口にする
    const regionSection = regions.map((id) => termById.get(id)!.region!.section).find(Boolean) ?? null;
    const bothSides = regions.some((id) => termById.get(id)!.region!.both);
    if (JSON.stringify(regionSection) !== JSON.stringify(this.regionSection)) {
      this.regionSection = regionSection;
      this.applyClip();
    }
    const highlightedElements = new Map<string, string | null>();
    const thinElements = new Set<string>();
    const spotElements = new Set<string>();
    // cut があれば区域（骨の端や突起。pins の region）: 球は囲むだけで、面 [nx, ny, nz, w] の表側を塗る
    // area があれば面のピン・付着面（src/areas.ts）: 格子の範囲を塗る。左右のあるものは、シェーダーが左側を折り返して塗る
    type Spot = { at: Vec3; r: number; color: string; n?: Vec3; cut?: Cut[]; area?: Area | Line };
    const spots: Spot[] = [];
    const mirrored: Spot[] = [];
    const cords: { line: Line; color: string }[] = [];
    const spot = (at: Vec3, r: number, color: string, n?: Vec3, one = false, cut?: Cut[]) => {
      spots.push({ at, r, color, n, cut });
      // 左右がある骨は、左側にも折り返して示す（ピン・付着面は右側にある）。左右の無い器官の部位（one）は折り返さない。
      // 正中から 2 mm までは真ん中の部位とみなす（頭頂孔・尾骨角・披裂軟骨の突起は、正中から 1 cm もない所に左右がある）
      if (!one && Math.abs(at[0]) > 0.002) {
        mirrored.push({ at: [-at[0], at[1], at[2]], r, color, n: n && [-n[0], n[1], n[2]], cut: cut?.map(([x, y, z, w]) => [-x, y, z, w]) });
      }
    };
    for (const [termId, color] of shownTerms) {
      const [muscle, kind] = termId.split("@") as [string, "origin" | "insertion" | undefined];
      if (kind) {
        const surface = attachmentOf(termId);
        if (surface) {
          for (const bone of surface.bones) for (const element of this.index.terms[bone]?.elements ?? []) spotElements.add(element);
          if (color) for (const area of surface.areas) spots.push({ at: area.c, r: area.r, color, n: area.f, area });
          continue;
        }
        // 付着面をまだ読んでいなければ、読んでから描き直す（それまでは球の並び）
        if (color && attachPart(termId)) void loadAttachment(termId).then((ok) => ok && this.highlighted.has(termId) && this.refresh());
        for (const [on, x, y, z, r, ...n] of (color && this.attachments[muscle]?.[kind]) || []) {
          for (const element of this.index.terms[on]?.elements ?? []) spotElements.add(element);
          spot([x, y, z], r, color!, n.length ? (n as Vec3) : undefined);
        }
        continue;
      }
      const pin = color ? pins[termId] : undefined;
      for (const element of this.index.terms[termId]?.elements ?? []) {
        // 片側だけ強調するときは、反対側の部品をふだんの色のままにする（ピンのある部位には使わない）
        if (color && !pin && this.highlightSide && this.sideOf(element) !== this.highlightSide) continue;
        if (pin) spotElements.add(element);
        else if (!highlightedElements.has(element) || color) highlightedElements.set(element, color);
        if (!pin && thinBounds.has(termId)) thinElements.add(element);
      }
      if (!pin || !color) continue;
      const area = areaById(termId) ?? lineById(termId);
      if (area) {
        if (isLine(area) && area.t) {
          cords.push({ line: area, color });
          continue;
        }
        spots.push({ at: area.c, r: area.r, color, n: isLine(area) ? undefined : area.f, area });
        continue;
      }
      // 面のピンをまだ読んでいなければ、読んでから描き直す（それまでは丸い印）
      if (areaEntries[termId]) void loadAreas(areaEntries[termId].s).then((ok) => ok && areaById(termId) && this.index && this.refresh());
      if (pin.region) spot(pin.region.c, pin.region.r, color, pin.region.face, pin.one, pin.region.cut);
      else for (const at of pin.at) spot(at, pin.r, color, pin.n, pin.one);
    }
    // 筋の動きを見せるときは骨が動くので、骨の上のスポットは出さない
    if (this.actionTerm || this.kinetic) {
      spots.length = mirrored.length = cords.length = 0;
      spotElements.clear();
    }
    // 塗れる数を超えるときは左側への折り返しをやめる（右側だけでも全部を示す）。区域は切る面の数だけ枠を多く使う
    const slots = (list: Spot[]) => list.reduce((sum, item) => sum + 1 + (item.cut?.length ?? 0), 0);
    if (slots(spots) + slots(mirrored) + (this.tapMark ? 1 : 0) <= SPOT_MAX) spots.push(...mirrored);
    if (this.tapMark) {
      spots.unshift({ at: this.tapMark.point, r: 0.004, color: WRONG });
      spotElements.add(this.tapMark.element);
      this.tapBall.position.set(...this.tapMark.point);
    }
    this.tapBall.visible = !!this.tapMark;
    const { spots: spotData, spotColors, spotNormals } = this.spotUniforms;
    let used = 0;
    const areas: (Area | Line)[] = [];
    for (const item of spots) {
      const cut = item.cut ?? [];
      if (used + 1 + cut.length > SPOT_MAX) break;
      spotData.value[used].set(...item.at, item.r);
      spotColors.value[used].set(item.color);
      if (item.n) spotNormals.value[used].set(...item.n, 0).normalize();
      else spotNormals.value[used].set(0, 0, 0, 0);
      spotNormals.value[used].w = item.area ? -1 - areas.length - (item.area.m ? 0.25 : 0) : cut.length;
      if (item.area) areas.push(item.area);
      for (const [k, plane] of cut.entries()) spotData.value[used + 1 + k].set(...plane);
      used += 1 + cut.length;
    }
    this.spotUniforms.spotCount.value = used;
    this.placeAreas(areas);
    this.placeCords(cords);

    this.sex = this.sceneSex(shownTerms.keys());
    this.ghosted.clear();
    const femurSpotted = !!this.index.terms.femur?.elements.some((element) => spotElements.has(element));
    // 右の大脳半球の内側面・右肺の縦隔面のように、体の真ん中の側から見る部位だけを示すときは、手前になる左半分を外す（正中で切った図と
    // 同じ見え方。残すと、左の脳回や左肺の透けた輪郭が何重にも重なって、示した範囲が読めない）。舌状回のように、内側の斜め下を向く部位も同じ
    const colored = [...shownTerms].filter(([, color]) => color).map(([id]) => id);
    const halved = colored.length > 0 && colored.every((id) => {
      const pin = pins[id];
      const view = pin?.one ? extentOf(id)?.v ?? pin.cam ?? pin.n ?? pin.v : undefined;
      return !!view && view[0] > 0.7 * Math.hypot(...view) && pin.at.every(([x]) => x < 0.005 && x > -0.045);
    });
    // 小脳・脳幹の部位だけを示すときは、上にかぶさる大脳を外す（大脳を取って小脳を見せる図と同じ。透かすと何十もの脳回の輪郭が重なる）。
    // 小脳の陰になる菱形窩では、小脳も外す
    const uncapped = colored.length > 0 && colored.every((id) => /^(cerebellum|pons|medulla-oblongata)$/.test(termById.get(id)?.of ?? ""));
    const cover = new Set(!uncapped ? [] : ["cerebrum", ...(colored.every((id) => id === "rhomboid-fossa") ? ["cerebellum"] : [])].flatMap((id) => this.index.terms[id]?.elements ?? []));
    // 隠れた所の透かしと、範囲のふち（src/mark-overlay.ts）。断面では切り口の絵なので重ねない。動きの場面は自分の見せ方を持つ
    const overlay = !this.cutting && !this.kinetic && !this.actionTerm && !this.motion && !this.stage && !this.model && !this.schematic && !this.cinemaOn;
    const marks: MarkedPart[] = [];
    for (const [elementId, mesh] of this.meshes) {
      // もう片方の体の形（女性の体なら前立腺・男性の皮膚、男性の体なら子宮・女性の皮膚）は出さない
      const otherSex = (this.sexOfElement.get(elementId) ?? this.sex) !== this.sex;
      const system = mesh.userData.system as string;
      const base = systemById.get(this.borrowed.get(elementId) ?? system)?.color ?? "#cccccc";
      // 色分け（colorTerms）は、部品を含む語のうち色の指定がある語で塗る（肝臓の葉のように、もっと細かい区域の語があっても）
      const own = () => {
        const owners = this.elementTerms.get(elementId) ?? [];
        const painted = this.colors ? owners.find((id) => this.colors!.has(id)) : undefined;
        if (painted) return this.colors!.get(painted)!;
        return (owners[0] && termById.get(owners[0])?.color) || base;
      };
      mesh.renderOrder = 0;
      if (this.model) {
        this.paintModelPart(elementId, mesh, own);
        if (otherSex) mesh.visible = false;
        // 選んだ部品には縁を付け、手前に隠れた所も透かして見せる（橙に近い色の臓器でも、どれを選んだか分かるように）
        if (mesh.visible && this.model.selected.has(elementId) && !this.model.spec.solo && !this.cutting) {
          const { lift, thin } = markLook(system);
          marks.push({ mesh, color: HIGHLIGHT, fill: 0.42, lift, thin });
        }
        continue;
      }
      if (this.stage) {
        this.paintStagePart(elementId, mesh, own);
        if (otherSex) mesh.visible = false;
        continue;
      }
      // 関節の動きを示すときは、動く骨を光らせ、動かない皮膚は消す。筋の動きでは骨だけを見せる。
      // 局所解剖では、境界と中を通る語のほかは隠す（骨格は添える）
      const bone = system === "skeletal" || system === "body";
      const cutAway = halved && system !== "body" && this.sideOf(elementId) === 1 && !highlightedElements.has(elementId) && !spotElements.has(elementId);
      const capped = uncapped && !bone && !spotElements.has(elementId) && !highlightedElements.has(elementId) && (cover.has(elementId) || this.restCenter(mesh).y > CEREBELLUM_TOP);
      const outside = regions.length > 0 && !bone && !highlightedElements.has(elementId) && !spotElements.has(elementId);
      // 断面では区画の外の筋だけをくすんだ色で描く（細い神経・血管は切り口をごちゃつかせるので隠す）
      const hiddenByRegion = outside && (!regionSection || system !== "muscular");
      // 局所解剖は右側で示すので、左側の形は隠す（内側から見るとき反対側の脚がじゃまにならないように）。両側を見せる語（体幹の部位など）は隠さない
      const leftSide = regions.length > 0 && !bothSides && system !== "body" && this.restCenter(mesh).x > 0.02;
      const peeled = !highlightedElements.has(elementId) && !spotElements.has(elementId);
      // 臓器の場面では、臓器の語（と強調した語）のほかは出さない
      const outsideOrgan = !!this.organ && !this.organ.elements.has(elementId) && !highlightedElements.has(elementId) && !spotElements.has(elementId);
      // 長骨の中（切り口の部品 BI_…）は大腿骨と一緒に動かないので、骨を動かす間は出さない（元の位置にもう1本の大腿骨が残って見える）
      // 大腿骨の部位を示す間も出さない（緻密質の外の面が大腿骨の面とぴったり重なり、塗った所がちらついて欠ける）
      const boneInside = (!!this.motion || femurSpotted) && elementId.startsWith("BI_") && !highlightedElements.has(elementId);
      // 歯は骨と一緒に動かさないので、体を動かす場面では出さない
      const stillTooth = mesh.userData.tooth && !!(this.motion || this.actionTerm || this.kinetic);
      const jaw = mesh.userData.tooth ? this.jawOf(elementId) : null;
      mesh.visible = !otherSex && !cutAway && !capped && !boneInside && !stillTooth && !(this.motion && system === "body") && !((this.actionTerm || this.kinetic) && !bone && !this.kinetic?.extra.has(elementId)) && !this.kinetic?.hidden.has(elementId) && !hiddenByRegion && !leftSide && !outsideOrgan
        && !(peeled && this.peelHidden.has(elementId))
        && (!this.visibleParts || this.visibleParts.has(elementId) || (!!jaw && this.visibleParts.has(jaw)))
        && !(this.tucked.has(elementId) && !highlightedElements.has(elementId))
        && (!this.drawing || (this.drawing.elements.has(elementId) && this.onDrawingSide(mesh)));
      if (this.motion?.meshes.has(mesh) && !this.kinetic) {
        mesh.material = this.solid(HIGHLIGHT, mesh);
      } else if ((this.actionTerm || this.kinetic) && system === "skeletal") {
        // 関節と筋の動きでは、動く関節で動く骨のほかを少し沈める（見る所を目立たせる）
        // 関節と筋の動きでは、動く関節の骨のほかを透かす（見る所の手足が浮き立つ。Complete Anatomy などの「フェード」と同じ考え）
        const focused = !this.kinetic?.built || !this.kineticFade || (this.kinetic.bright.has(mesh) && !this.kinetic.glass);
        if (focused && this.kinetic?.veil.bones.has(elementId)) {
          mesh.material = this.glass(base, 0.6, 0.22);
          mesh.renderOrder = 2;
          this.ghosted.add(elementId);
        } else if (focused) mesh.material = this.solid(base, mesh);
        else {
          mesh.material = this.glass(KINETIC_DIM, 0.62, 0.1);
          mesh.renderOrder = 1;
          this.ghosted.add(elementId);
        }
      } else if (system === "body") {
        // 方向・面の図では、体の表面（浅・深の境）が分かるよう皮膚を少し濃くする
        mesh.material = this.ghost("#e8c9a8", this.figureTerm ? 0.2 : 0.1);
        mesh.renderOrder = 2;
        this.ghosted.add(elementId);
      } else if (highlightedElements.get(elementId)) {
        const thin = this.seeThrough || thinElements.has(elementId);
        const color = highlightedElements.get(elementId)!;
        // 起始・停止を見せるときの筋は、面が重なった所だけ濃くならないよう、部品はごく薄いガラスにして、透かしとふちで形を見せる
        mesh.material = !thin ? this.marked(color, mesh) : overlay ? this.glass(color, 0.35, 0.02) : this.ghost(color, this.seeThrough ? 0.45 : 0.32);
        if (thin) mesh.renderOrder = 1;
        if (overlay && mesh.visible) {
          const { lift, thin: wide } = markLook(system);
          marks.push({ mesh, color, fill: thin ? (this.seeThrough ? 0.2 : 0.24) : 0.5, through: thin, lift, thin: wide });
        }
      } else if (outside && regionSection) {
        mesh.material = this.solid(MUTED, mesh);
      } else if (regionSection && system === "skeletal" && !spotElements.has(elementId)) {
        mesh.material = this.solid(base, mesh);
      } else if (spotElements.has(elementId)) {
        // 骨の部位（筋の起始・停止を含む）は、添えるだけの系統の骨でも不透明にして示す
        const color = highlightedElements.has(elementId) ? own() : base;
        mesh.material = this.surface(system === "skeletal" ? color : pale(color), this.tissue(mesh, color), true);
      } else if (peeled && this.peelFaded.has(elementId)) {
        mesh.material = this.organ ? this.glass(own(), 0.7) : this.ghost(own(), 0.14);
        mesh.renderOrder = 1;
        this.ghosted.add(elementId);
      } else if (this.context.has(system) && !this.borrowed.has(elementId)) {
        mesh.material = this.ghost(base, this.contextOpacity);
        mesh.renderOrder = 1;
        this.ghosted.add(elementId);
      } else if (this.veiled.has(elementId) && !highlightedElements.has(elementId)) {
        // 臓器の場面では、輪郭ほど濃いガラスにして空所の形（鼻腔・口腔など）を追えるようにする。
        // 空所の中の細かい語（鼻道）で色分けしている部品は、正面も濃くして色の区域が分かるようにする
        const owners = this.elementTerms.get(elementId) ?? [];
        const painted = this.colors ? owners.find((id) => this.colors!.has(id)) : undefined;
        const inner = !!painted && !termById.get(painted)?.veil;
        mesh.material = this.organ ? this.glass(own(), 0.9, inner ? 0.35 : 0.05) : this.ghost(own(), 0.12);
        mesh.renderOrder = 1;
        this.ghosted.add(elementId);
      } else if (highlightedElements.has(elementId) || (jaw && !regions.length && (highlightedElements.has(jaw) || spotElements.has(jaw)))) {
        // 上顎骨・下顎骨を見せるときは、まわりを薄くしても歯は骨と一緒に見せる
        mesh.material = this.solid(own(), mesh);
      } else if (this.isolate || regions.length) {
        mesh.material = this.organ ? this.glass(own(), 0.55, 0.035) : this.ghost(base, 0.12);
        mesh.renderOrder = 1;
        this.ghosted.add(elementId);
      } else {
        mesh.material = this.solid(own(), mesh);
      }
    }
    this.markOverlay.set(marks);
    this.dirty = true;
  }

  /**
   * 場面の体（content/sex.json）。見せる語（termIds）のうち片方の性の形だけを持つ語が多ければその体（子宮なら女性、前立腺なら男性）。
   * そういう語が無いか同じ数（男女の両方の形を持つ尿道だけなど）のときは、女性生殖器・乳房・男性生殖器の臓器の図ならその体、
   * それでも決まらなければ設定の「3Dの体」
   */
  private sceneSex(termIds: Iterable<string>): Sex {
    let male = 0, female = 0;
    for (const id of termIds) {
      const sex = this.termSex(id);
      if (sex === "male") male++;
      else if (sex === "female") female++;
    }
    if (male !== female) return male > female ? "male" : "female";
    return (this.organ && organSex.get(this.organ.id)) || preferences.body;
  }

  /** 語の体: 部品がみな男性の形（と性の無い形）なら男性、みな女性の形なら女性、両方あるか性の形が無ければ null */
  private termSex(termId: string): Sex | null {
    let male = false, female = false;
    for (const element of this.index.terms[termId.split("@")[0]]?.elements ?? []) {
      const sex = this.sexOfElement.get(element);
      if (sex === "male") male = true;
      else if (sex === "female") female = true;
    }
    return male === female ? null : male ? "male" : "female";
  }

  /** 今の3Dの体（男性・女性） */
  get bodySex(): Sex {
    return this.sex;
  }

  /** 設定の「3Dの体」を変えたあとに描き直す（片方の性だけの語を強調しているときは、その体のまま） */
  bodyChanged(): void {
    this.refresh();
  }

  /** 基本の用語の図を出す（null で消す）。矢印・面はすぐに描き、関節の動きは骨格を読み込んでから始める */
  private setFigure(termId: string | null): void {
    this.figureTerm = termId;
    this.figureAnchor = null;
    this.figureTail = null;
    for (const child of [...this.figureGroup.children]) {
      this.figureGroup.remove(child);
      child.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) object.geometry.dispose();
      });
    }
    this.stopMotion();
    const figure = termId ? termById.get(termId)?.figure : undefined;
    if (!figure) return;
    // 矢印の太さは映す広さに合わせる（全身でも太ももの近くでも同じくらいに見える）
    const radius = THREE.MathUtils.clamp(figure.view.size * 0.012, 0.0025, 0.012);
    if (figure.guide) this.figureGroup.add(this.planeFigure(figure.guide, "#d9d3c7", 0.12));
    if (figure.plane) {
      this.figureGroup.add(this.planeFigure(figure.plane, HIGHLIGHT, 0.3));
      const [lo, hi] = this.index.bounds;
      const { axis, at } = figure.plane;
      this.figureAnchor = new THREE.Vector3(...(axis === "x" ? [at, hi[1], hi[2]] : axis === "y" ? [lo[0], at, hi[2]] : [lo[0], hi[1], at]) as Vec3);
    }
    for (const [from, to] of figure.arrows ?? []) {
      this.figureGroup.add(this.arrowFigure(new THREE.Vector3(...from), new THREE.Vector3(...to), HIGHLIGHT, radius));
      this.figureAnchor = new THREE.Vector3(...to);
      this.figureTail = new THREE.Vector3(...from);
    }
    if (figure.motion) {
      this.motion = { from: figure.motion.from ?? {}, to: figure.motion.to, start: performance.now(), size: figure.view.size, meshes: new Map() };
      this.prepareMotion();
    }
    this.dirty = true;
  }

  /** 筋の動きをやめる（帯と道すじを消し、骨を元の位置に戻す） */
  private stopAction(): void {
    if (!this.actionTerm) return;
    this.actionTerm = null;
    this.bands = [];
    this.setFigure(null);
  }

  /**
   * 筋の起始・停止の点（付着面と、起始・停止の骨の部位のピン）を骨ごとにまとめ、起始→停止の帯を作る。
   * 帯は motion.via の骨の部位（くるぶしなど、腱が向きを変える所）を通る。
   * 点ごとに、いちばん近い部品を動かす関節を使う（足の指の骨のうち母趾だけが動く、など）。
   */
  private makeBands(term: Term): { from: number; to: number } | null {
    const radius = THREE.MathUtils.clamp(this.motion!.size * 0.012, 0.003, 0.007);
    const ball = (color: string, size: number) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), this.overlay(color));
      mesh.renderOrder = 12;
      return mesh;
    };
    for (const path of this.bandPaths(term)) {
      const segments = path.slice(1).map(() => {
        const segment = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 12), this.overlay(BAND_COLOR));
        segment.renderOrder = 11;
        return segment;
      });
      const knots = path.slice(1, -1).map(() => ball(BAND_COLOR, radius));
      const ends: [THREE.Mesh, THREE.Mesh] = [ball(ORIGIN_COLOR, radius * 1.9), ball(INSERTION_COLOR, radius * 1.9)];
      this.figureGroup.add(...segments, ...knots, ...ends);
      this.bands.push({ path, segments, knots, ends });
    }
    this.updateBands(this.poseAt(0));
    // いちばん長さの変わる帯の、動かす前と後の長さ
    let best: { from: number; to: number } | null = null;
    for (const { path } of this.bands) {
      const length = (t: number) => {
        const points = this.placed(path, this.poseAt(t));
        return points.slice(1).reduce((sum, p, i) => sum + p.distanceTo(points[i]), 0);
      };
      const pair = { from: length(0), to: length(1) };
      if (!best || Math.abs(pair.to - pair.from) / pair.from > Math.abs(best.to - best.from) / best.from) best = pair;
    }
    return best;
  }

  /** 筋の起始→（via）→停止の道すじ。起始の骨ごと × 停止の骨ごとに1本 */
  private bandPaths(term: Term, left = false): Anchor[][] {
    // 左の筋は、右の付着の点を体の正中面で折り返す
    const flip = (point: THREE.Vector3) => (left ? point.setX(-point.x) : point);
    // 関節と筋の動きで、道すじを別に決めてある筋（骨間筋・あごと眼の筋）
    const own = this.kinetic ? MOTION_PATHS[term.id] : undefined;
    if (own) return own.map((path) => path.map(([bone, x, y, z]) => this.anchor(bone, flip(new THREE.Vector3(x, y, z)))));
    const anchors = (kind: "origin" | "insertion"): Anchor[] => {
      const byBone = new Map<string, THREE.Vector3[]>();
      const add = (bone: string, point: THREE.Vector3) => byBone.set(bone, [...(byBone.get(bone) ?? []), point]);
      for (const [bone, x, y, z] of this.attachments[term.id]?.[kind] ?? []) add(bone, new THREE.Vector3(x, y, z));
      for (const id of (kind === "origin" ? term.originAt : term.insertionAt) ?? []) {
        const bone = termById.get(id)?.of;
        if (bone && pins[id]) add(bone, new THREE.Vector3(...pinCenter(pins[id])));
      }
      return [...byBone].map(([bone, points]) => this.anchor(bone, flip(points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length))));
    };
    const via = (term.motion?.via ?? []).flatMap((id) => {
      const bone = termById.get(id)?.of;
      return bone && pins[id] ? [this.anchor(bone, flip(new THREE.Vector3(...pinCenter(pins[id]))))] : [];
    });
    return anchors("origin").flatMap((from) => anchors("insertion").map((to) => [from, ...via, to]));
  }

  /**
   * 関節と筋の動き（src/ui/joint-motions.ts）を始める（null でやめる）。骨格だけを見せ、joints の関節で動く骨を
   * poseKinetic の角度で動かす。muscles の筋の語ごとに、起始→停止の帯（いちばん長い区間を紡錘の筋腹、ほかを細い腱）を出す。
   * extra は骨のほかに見せる語（眼球・歯。その系統を読み込んでおく）、hide は見せない語（眼を上から見るときの前頭骨など）、glass は骨を全部透かす
   */
  setKinetic(spec: { joints: string[]; muscles: string[]; plant?: string; hideLeft?: string[]; focus?: string[]; ground?: boolean; belt?: { width: number; length: number; spacing: number }; posture?: KineticPosture; start?: { angles: Record<string, number>; lean: number; body?: KineticBody }; props?: KineticProp[]; extra?: string[]; hide?: string[]; glass?: boolean; veil?: string[] } | null): void {
    this.stopAction();
    this.setFigure(null);
    for (const root of this.kinetic?.roots ?? []) {
      root.matrix.identity();
      root.matrixAutoUpdate = true;
      root.matrixWorldNeedsUpdate = true;
    }
    for (const bands of this.kinetic?.bands.values() ?? []) for (const band of bands) band.material.dispose();
    for (const skin of this.kinetic?.skins ?? []) {
      skin.mesh.geometry.dispose();
      skin.material.dispose();
    }
    this.kinetic?.geometry.belly.dispose();
    this.kinetic?.geometry.tendon.dispose();
    this.kinetic?.props?.dispose();
    const belt = this.kinetic?.belt.mesh;
    if (belt) {
      belt.removeFromParent();
      belt.geometry.dispose();
      (belt.material as THREE.MeshBasicMaterial).map?.dispose();
      (belt.material as THREE.Material).dispose();
    }
    this.kinetic = null;
    this.setFloor(null);
    if (spec) {
      // 筋腹: 両端が細く中ほどが太い（高さ 1・半径 1 の紡錘）
      const profile = Array.from({ length: 13 }, (_, i) => {
        const y = i / 12;
        return new THREE.Vector2(0.28 + 0.72 * Math.sin(Math.PI * y) ** 0.85, y);
      });
      const tendon = new THREE.CylinderGeometry(1, 1, 1, 10);
      tendon.translate(0, 0.5, 0);
      this.kinetic = {
        muscles: spec.muscles, bands: new Map(), built: false, angles: {}, geometry: { belly: new THREE.LatheGeometry(profile, 18), tendon },
        plant: spec.plant, root: new THREE.Matrix4(), roots: [], hideLeft: spec.hideLeft ?? [], hidden: new Set(),
        skins: [], style: this.fleshStyle, looks: new Map(), lean: 0, focus: new Set(withFollowers(joints, spec.focus ?? spec.joints)), bright: new Set(),
        body: {}, ground: spec.ground ? [] : null, groundY: 0, hips: new THREE.Vector3(),
        posture: postureMatrix(spec.posture), prone: spec.posture === "prone", start: spec.start ?? { angles: {}, lean: 0 }, propSpecs: spec.props ?? [], props: null, propChains: new Map(),
        extra: new Set((spec.extra ?? []).flatMap((id) => this.index.terms[id]?.elements ?? [])), glass: !!spec.glass, hide: new Set((spec.hide ?? []).flatMap((id) => this.index.terms[id]?.elements ?? [])),
        veil: { bones: new Set((spec.veil ?? []).flatMap((id) => this.index.terms[id]?.elements ?? [])), muscles: new Set(spec.veil ?? []) },
        belt: { spec: spec.belt ?? { width: 0, length: 0, spacing: 1 }, mesh: null, travel: 0, last: null },
      };
      const zero = Object.fromEntries(spec.joints.map((id) => [id, 0]));
      this.motion = { from: zero, to: { ...zero }, start: 0, size: 0.3, meshes: new Map(), external: true };
      this.prepareMotion();
      this.buildKinetic();
    }
    this.refresh();
  }

  /** 骨格を読み込んでから帯を作る（読み込む前に setKinetic したときは refresh から） */
  private buildKinetic(): void {
    const kinetic = this.kinetic;
    if (!kinetic || kinetic.built || !this.motion?.meshes.size) return;
    kinetic.built = true;
    for (const element of kinetic.hide) kinetic.hidden.add(element);
    for (const term of kinetic.hideLeft) {
      for (const element of this.index.terms[term]?.elements ?? []) {
        const mesh = this.meshes.get(element);
        if (mesh && this.restCenter(mesh).x > 0.02) kinetic.hidden.add(element);
      }
    }
    // 体全体を動かすのは骨格の群（GLB の根）ごと
    const roots = new Set<THREE.Object3D>();
    for (const mesh of this.motion.meshes.keys()) {
      let node: THREE.Object3D = mesh;
      while (node.parent && node.parent !== this.scene) node = node.parent;
      roots.add(node);
    }
    kinetic.roots = [...roots];
    // 明るく見せる骨: 動く関節で動く骨と、関節の反対側の骨（関節の中心がその骨の箱の 1.5cm 以内。肘なら上腕骨、膝なら大腿骨、股関節なら寛骨）
    const pivots = [...kinetic.focus].flatMap((id) => (joints[id] ? [new THREE.Vector3(...joints[id].pivot)] : []));
    for (const mesh of this.meshes.values()) {
      if (mesh.userData.system !== "skeletal") continue;
      const ids = this.motion.meshes.get(mesh);
      if (ids?.some((id) => kinetic.focus.has(id))) {
        kinetic.bright.add(mesh);
        continue;
      }
      mesh.geometry.computeBoundingBox();
      mesh.updateMatrixWorld();
      const box = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.015);
      if (pivots.some((pivot) => box.containsPoint(pivot))) kinetic.bright.add(mesh);
    }
    // 床: 初めの姿勢でいちばん低い骨の下に、体の広さの舞台の円と影（映画のような描画の間だけ見える）
    const body = this.posedBox(() => true);
    if (!body.isEmpty()) {
      const center = body.getCenter(new THREE.Vector3());
      this.setFloor({ y: body.min.y, center, radius: Math.max(0.35, Math.hypot(body.max.x - body.min.x, body.max.z - body.min.z) / 2 + 0.2) });
    }
    // 歩行: 足の骨（足関節で動く骨）の下の面の点。毎コマ、いちばん低い点が床（動かす前の高さ）に着くよう体を上下させる
    if (kinetic.ground) {
      let lowest = Infinity;
      for (const [mesh, ids] of this.motion.meshes) {
        if (!ids.includes("ankle") && !ids.includes("ankle-l")) continue;
        const position = mesh.geometry.getAttribute("position");
        const rest = mesh.userData.rest as THREE.Matrix4;
        const all: THREE.Vector3[] = [];
        for (let i = 0; i < position.count; i++) all.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(rest));
        const bottom = Math.min(...all.map((p) => p.y));
        const near = all.filter((p) => p.y < bottom + 0.012);
        const step = Math.max(1, Math.floor(near.length / 40));
        const points = near.filter((_, i) => i % step === 0);
        if (!points.length) continue;
        kinetic.ground.push({ ids, points });
        lowest = Math.min(lowest, bottom);
      }
      kinetic.groundY = Number.isFinite(lowest) ? lowest : body.min.y;
      const hips = ["hip-flex", "hip-flex-l"].map((id) => new THREE.Vector3(...joints[id].pivot));
      kinetic.hips = hips[0].add(hips[1]).multiplyScalar(0.5);
      // トレッドミルのベルト（縞が後ろへ流れる。poseKinetic で床に着いている足と一緒に）
      const { width, length, spacing } = kinetic.belt.spec;
      if (width > 0) {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 256;
        const g = canvas.getContext("2d")!;
        g.fillStyle = "#2a2e34";
        g.fillRect(0, 0, 64, 256);
        g.fillStyle = "#3a4048";
        for (let k = 0; k < 4; k++) g.fillRect(0, k * 64, 64, 10);
        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(1, length / spacing / 4);
        texture.colorSpace = THREE.SRGBColorSpace;
        const belt = new THREE.Mesh(new THREE.PlaneGeometry(width, length), new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.9, depthWrite: false }));
        belt.rotation.x = -Math.PI / 2;
        belt.position.set(kinetic.hips.x, kinetic.groundY - 0.004, kinetic.hips.z);
        belt.renderOrder = -1;
        belt.userData.pick = false;
        this.scene.add(belt);
        kinetic.belt.mesh = belt;
      }
    }
    if (kinetic.propSpecs.length && !body.isEmpty()) {
      kinetic.props = new KineticProps(kinetic.propSpecs, this.propBody(body.min.y));
      this.scene.add(kinetic.props.group);
    }
    for (const id of kinetic.muscles) {
      const { base, left } = sideOf(id);
      const term = termById.get(base);
      if (!term) continue;
      const bands = this.bandPaths(term, left).map((path): KineticBand => {
        const material = new THREE.MeshStandardMaterial({ color: "#a8a196", emissive: "#a8a196", emissiveIntensity: 0.3, roughness: 0.55, depthTest: false, transparent: true, opacity: 0.5 });
        const parts = path.slice(1).map(() => {
          const mesh = new THREE.Mesh(kinetic.geometry.tendon, material);
          mesh.renderOrder = 11;
          return mesh;
        });
        this.figureGroup.add(...parts);
        return { path, parts, material, belly: 0 };
      });
      // 筋腹はいちばん長い区間（三角筋の起始→大結節、長腓骨筋の起始→外果の溝など）
      for (const band of bands) {
        const points = this.placed(band.path, {});
        let longest = 0;
        for (let i = 1; i < points.length; i++) if (points[i].distanceTo(points[i - 1]) > points[longest + 1].distanceTo(points[longest])) longest = i - 1;
        band.belly = longest;
        band.parts[longest].geometry = kinetic.geometry.belly;
      }
      if (bands.length) kinetic.bands.set(id, bands);
    }
    this.poseKinetic(kinetic.angles, {}, kinetic.lean);
    void this.buildSkins(kinetic);
  }

  /**
   * 筋の形を作る。帯を出せた筋の語ごとに、右側（語のあとに @l が付くものは左側）の筋の面（筋系の GLB）を体の座標に写し、帯と同じ道すじに結びつける（bindSkin）。
   * 筋系は読み込むだけで、ふだんの筋の面は出さない（refresh は関節と筋の動きの間、骨のほかを隠す）
   */
  private async buildSkins(kinetic: NonNullable<AnatomyViewer["kinetic"]>): Promise<void> {
    // 筋のある系統（眼を動かす筋は感覚器系）
    const systems = [...new Set([...kinetic.bands.keys()].map((id) => termById.get(sideOf(id).base)?.system ?? "muscular"))];
    const groups = await Promise.all(systems.map((system) => this.group(system).catch(() => null)));
    if (this.kinetic !== kinetic) return;
    for (const [i, root] of groups.entries()) {
      if (!root) continue;
      if (!this.active.has(systems[i]) && !this.context.has(systems[i])) root.visible = false;
      root.updateMatrixWorld(true);
    }
    const used = new Set<string>();
    const center = new THREE.Vector3();
    const natural = systemById.get("muscular")?.color ?? "#c75b4f";
    for (const [term, bands] of kinetic.bands) {
      const { base, left } = sideOf(term);
      for (const element of this.index.terms[base]?.elements ?? []) {
        const source = this.meshes.get(element);
        if (!source || used.has(element)) continue;
        source.geometry.computeBoundingBox();
        // その側（右は体の座標の x が負）の筋だけ
        const x = source.geometry.boundingBox!.getCenter(center).applyMatrix4(source.matrixWorld).x;
        if (left ? x <= 0 : x > 0) continue;
        used.add(element);
        let geometry = skinGeometry(source);
        const tendon = (this.index.terms[TENDON_OF[base]]?.elements ?? []).map((id) => this.meshes.get(id)).find((mesh) => {
          mesh?.geometry.computeBoundingBox();
          return mesh && mesh.geometry.boundingBox!.getCenter(center).applyMatrix4(mesh.matrixWorld).x > 0 === left;
        });
        if (tendon) geometry = joinTendon(geometry, skinGeometry(tendon));
        const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
        const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
        const fixed = base in MOTION_PATHS;
        const spots = fixed ? { origin: [], insertion: [] } : this.skinSpots(base, left, positions.array);
        const paths = this.strands(spots, bands, fixed).map((path) => this.wrapPath(path));
        const binding = bindSkin(positions.array, normals.array, paths.map((path) => ({ points: path.map((anchor) => anchor.rest.clone()) })), this.skinGrips(spots, paths), geometry.index?.array);
        // 光の縞の値: 筋腹の中央からの道すじの上の距離（道すじの全長を 1）
        const along = new Float32Array(binding.count);
        for (let i = 0; i < binding.count; i++) {
          const [from, to] = binding.bellies[binding.path[i]];
          along[i] = binding.at[i] - (from + to) / 2;
        }
        geometry.setAttribute("muscleAlong", new THREE.BufferAttribute(along, 1));
        geometry.setAttribute("muscleBell", new THREE.BufferAttribute(binding.bell, 1));
        const material = this.makeSurface(natural, "muscle", false, false, true);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `kinetic:${element}`;
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        this.figureGroup.add(mesh);
        material.userData.flow.muscleLift.value = MUSCLE_LIFT[base] ?? 0;
        kinetic.skins.push({ term, mesh, material, flow: material.userData.flow, binding, paths, guards: this.skinGuards(paths, binding.positions, left), position: positions, normal: normals });
      }
    }
    this.applyFleshStyle();
    this.refresh();
    this.poseKinetic(kinetic.angles, {}, kinetic.lean);
    this.cinema?.refreshCasters();
  }

  /**
   * 筋の形の道すじ: 帯の道すじの区間ごとに、起始の骨から停止の骨までの間の関節と骨をたどって点を足す
   * （OpenSim・MyoSuite の巻きつきの面の簡単な代わり）。
   * - 関節: 中心が区間のそば（8 cm 以内）を通るとき、中心をその区間に下ろした所に、関節の角度の半分だけ回る点（half）
   * - 間の骨: 関節と関節の間が 7 cm より長い所（上腕二頭筋の上腕骨、ハムストリングスの大腿骨、腓腹筋の脛骨など）に、その骨と一緒に動く点を2つ（18 cm より長ければ3つ）。
   *   腕を上げて肘を曲げても、筋腹が骨から弦のように離れない
   */
  private wrapPath(path: Anchor[]): SkinAnchor[] {
    const anchors: SkinAnchor[] = [path[0]];
    for (let i = 0; i < path.length - 1; i++) anchors.push(...this.wrapVias(path[i], path[i + 1]), path[i + 1]);
    return anchors;
  }

  private wrapVias(a: Anchor, b: Anchor): SkinAnchor[] {
    let common = 0;
    while (common < a.joints.length && common < b.joints.length && a.joints[common] === b.joints[common]) common++;
    const ab = b.rest.clone().sub(a.rest);
    const length = ab.length();
    if (length < 1e-4) return [];
    // 起始の骨から根元の側へさかのぼり、そこから停止の骨へ下りる順に、関節（中心がほぼ同じものはまとめる）と、それを越えた先の骨
    const crossings: { group: string[]; half: string[]; after: string[] }[] = [];
    const groupsOf = (ids: string[]): string[][] => {
      const groups: string[][] = [];
      for (const id of ids) {
        const last = groups[groups.length - 1];
        if (last && new THREE.Vector3(...joints[last[0]].pivot).distanceTo(new THREE.Vector3(...joints[id].pivot)) < 0.01) last.push(id);
        else groups.push([id]);
      }
      return groups;
    };
    const up = groupsOf(a.joints.slice(common));
    const down = groupsOf(b.joints.slice(common));
    const base = a.joints.slice(0, common);
    for (let k = up.length - 1; k >= 0; k--) {
      const inner = [...base, ...up.slice(0, k).flat()];
      crossings.push({ group: up[k], half: [...inner, ...up[k]], after: inner });
    }
    for (let k = 0; k < down.length; k++) {
      const outer = [...base, ...down.slice(0, k + 1).flat()];
      crossings.push({ group: down[k], half: outer, after: outer });
    }
    const vias: (SkinAnchor & { t: number })[] = [];
    let from = 0;
    const put = (t: number, ids: string[], half?: string[]) => {
      const via: SkinAnchor & { t: number } = { rest: a.rest.clone().addScaledVector(ab, t), joints: ids, half, t };
      // 前腕を回す関節の先（橈骨）では、尺骨のそばを通る筋は尺骨に残る
      const turn = ids[ids.length - 1];
      if (!half && (turn === "forearm" || turn === "forearm-l")) {
        via.half = [turn];
        via.part = this.radialShare(via.rest);
      }
      vias.push(via);
    };
    /** 骨に沿う所（t0〜t1）に、その骨と一緒に動く点を置き、最後の点の位置を返す */
    const along = (t0: number, t1: number, ids: string[]): number => {
      const span = (t1 - t0) * length;
      // 短い所（中手骨・指節骨の上など）は真ん中に1つ
      if (span < 0.03) return t0;
      // 上腕・大腿などの長い所は3つ（2つだと、間の曲線が隣の関節の曲がりに引かれて、腱が骨へ沈む）
      const marks = span < 0.07 ? [0.5] : span < 0.18 ? [0.25, 0.75] : [0.2, 0.5, 0.8];
      for (const mark of marks) put(t0 + (t1 - t0) * mark, ids);
      return t0 + (t1 - t0) * marks[marks.length - 1];
    };
    for (const [k, { group, half, after }] of crossings.entries()) {
      const real = group.filter((id) => !joints[id].slide);
      if (!real.length) continue;
      const pivot = new THREE.Vector3(...joints[real[0]].pivot);
      const t = THREE.MathUtils.clamp(pivot.clone().sub(a.rest).dot(ab) / (length * length), 0, 1);
      if (t < from) continue;
      const beside = a.rest.clone().addScaledVector(ab, t).distanceTo(pivot);
      // 初めの関節までの、起始の骨と一緒に動く所（肩が動かない動きの上腕二頭筋の上腕骨など）
      if (!from && !vias.length && beside < 0.08 && t * length > 0.07) from = along(0, t, a.joints);
      if (t > 0.08 && t < 0.92 && t - from > 0.03 && beside < 0.08) put(t, half, real);
      from = t;
      // 関節のそばを通らない筋（背中から肩甲骨へ渡る菱形筋・僧帽筋にとっての鎖骨など）は、その骨に沿ってはいない
      if (beside > 0.1) continue;
      // この関節を越えた骨の上の、次の関節までの間
      const next = crossings.slice(k + 1).find((c) => c.group.some((id) => !joints[id].slide));
      if (!next) break;
      const far = new THREE.Vector3(...joints[next.group.find((id) => !joints[id].slide)!].pivot);
      const end = THREE.MathUtils.clamp(far.clone().sub(a.rest).dot(ab) / (length * length), 0, 1);
      if (a.rest.clone().addScaledVector(ab, end).distanceTo(far) > 0.1) continue;
      from = along(t, end, after);
    }
    return vias.map(({ rest, joints: ids, half, part }) => ({ rest, joints: ids, half, part }));
  }

  /** 前腕の中の点が、どれだけ橈骨の側か（橈骨の軸の上で 1、尺骨の軸の上で 0） */
  private radialShare(point: THREE.Vector3): number {
    const far = (bone: string) => {
      const shape = this.longBone(bone, point.x > 0)?.shape;
      if (!shape) return 1;
      const d = point.clone().sub(shape.origin);
      return d.addScaledVector(shape.axis, -d.dot(shape.axis)).length();
    };
    const [radius, ulna] = [far("radius"), far("ulna")];
    return THREE.MathUtils.smoothstep(ulna / Math.max(1e-6, radius + ulna), 0.25, 0.75);
  }

  /** 長い骨の部品・動かす関節・面の表 */
  private longBone(bone: string, left: boolean): { shape: BoneShape; joints: string[] } | null {
    const element = this.index.terms[bone]?.elements.find((id) => {
      const mesh = this.meshes.get(id);
      return !!mesh && (this.restCenter(mesh).x > 0) === left;
    });
    const mesh = element ? this.meshes.get(element)! : null;
    if (!element || !mesh) return null;
    let shape = this.boneShapes.get(element);
    if (!shape) {
      const position = mesh.geometry.getAttribute("position");
      const matrix = (mesh.userData.rest as THREE.Matrix4 | undefined) ?? mesh.matrix;
      const points = new Float32Array(position.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(points, 3 * i);
      shape = boneShape(points, mesh.geometry.index?.array ?? null, bone === "humerus" || bone === "femur" ? 1.5 : 4);
      this.boneShapes.set(element, shape);
    }
    return { shape, joints: this.motion?.meshes.get(mesh) ?? [] };
  }

  /** 筋の道すじのそばを通る長い骨。道すじの点と一緒に動く骨だけ（腕の筋に大腿骨は要らない） */
  private skinGuards(paths: SkinAnchor[][], rest: Float32Array, left: boolean): KineticSkin["guards"] {
    const box = new THREE.Box3().setFromArray(rest).expandByScalar(0.02);
    const out: KineticSkin["guards"] = [];
    for (const bone of GUARD_BONES) {
      const found = this.longBone(bone, left);
      if (!found) continue;
      const { shape, joints: ids } = found;
      if (!paths.some((path) => path.some((anchor) => anchor.joints.join() === ids.join() || (anchor.half && ids.every((id, k) => anchor.joints[k] === id))))) continue;
      const near = new THREE.Box3().setFromPoints([shape.origin, shape.origin.clone().addScaledVector(shape.axis, shape.length)]).expandByScalar(shape.reach);
      if (!near.intersectsBox(box)) continue;
      const guard = new BoneGuard(shape, rest);
      if (guard.used) out.push({ guard, joints: ids });
    }
    return out;
  }

  /**
   * 筋の形の道すじ。帯（骨ごとに付着の真ん中を結ぶ1本）のうち、付着が広いもの（僧帽筋・前鋸筋・大胸筋・広背筋など）は、
   * 付着の広がりに沿って最大4本に分ける（1本だけだと、幅の広い筋の端が、真ん中の線維と一緒に回ってめくれる）
   */
  private strands(all: SkinSpots, bands: KineticBand[], fixed = false): Anchor[][] {
    const spots = (kind: "origin" | "insertion", joints: string[]): THREE.Vector3[] =>
      all[kind].filter((spot) => spot.joints.join() === joints.join()).map((spot) => spot.rest);
    // 点の並びのいちばん長い向きに沿って並べる（いちばん離れた2点を結ぶ向き）
    const sorted = (points: THREE.Vector3[]): { points: THREE.Vector3[]; span: THREE.Vector3 } => {
      const span = new THREE.Vector3();
      for (const p of points) for (const q of points) if (p.distanceToSquared(q) > span.lengthSq()) span.subVectors(q, p);
      const at = new Map(points.map((p) => [p, p.dot(span)]));
      return { points: [...points].sort((p, q) => at.get(p)! - at.get(q)!), span };
    };
    /** 並びを n 等分した k 番めの真ん中 */
    const part = (points: THREE.Vector3[], k: number, n: number): THREE.Vector3 => {
      const from = Math.floor((k * points.length) / n);
      const some = points.slice(from, Math.max(from + 1, Math.ceil(((k + 1) * points.length) / n)));
      return some.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(some.length);
    };
    if (fixed) return bands.map(({ path }) => path);
    // 何本もの指へ分かれる筋（指伸筋・浅指屈筋・深指屈筋）は、指ごとに道すじを分ける（1本だと、指を開いたときに腱がその指についていかない）。
    // 指を動かさない手首の動きでは分けない（分けると、手のひらの腱が骨から浮く）
    const fingers = new Map<string, Anchor[]>();
    for (const spot of all.insertion) fingers.set(spot.joints.join(), [...(fingers.get(spot.joints.join()) ?? []), spot]);
    const moving = [...(this.kinetic?.focus ?? [])].some((id) => /^mcp\d/.test(id));
    if (moving && fingers.size > 1 && [...fingers.values()].every(([spot]) => spot.joints.some((id) => /^mcp\d/.test(id)))) {
      return bands.flatMap(({ path }) => [...fingers.values()].map((spots): Anchor[] => [
        ...path.slice(0, -1),
        { rest: spots.reduce((sum, spot) => sum.add(spot.rest), new THREE.Vector3()).divideScalar(spots.length), joints: spots[0].joints },
      ]));
    }
    return bands.flatMap(({ path }) => {
      const [first, last] = [path[0], path[path.length - 1]];
      const a = sorted(spots("origin", first.joints));
      const b = sorted(spots("insertion", last.joints));
      const n = Math.min(4, 1 + Math.round(Math.max(a.span.length(), b.span.length()) / 0.06));
      if (n < 2 || path.length > 2 || a.points.length + b.points.length < 3) return [path];
      if (a.span.dot(b.span) < 0) b.points.reverse();
      // 扇形の筋（大胸筋など）は、付着のせまい側を1点に集める（分けると、骨が大きく回ったときに線維の束がすれ違って離れる）
      const [wide, narrow] = [Math.max(a.span.length(), b.span.length()), Math.min(a.span.length(), b.span.length())];
      const fan = narrow < 0.06 && wide > 2 * narrow;
      return Array.from({ length: n }, (_, k): Anchor[] => [
        { rest: fan && a.span.length() === narrow ? first.rest.clone() : part(a.points, k, n), joints: first.joints },
        { rest: fan && b.span.length() === narrow ? last.rest.clone() : part(b.points, k, n), joints: last.joints },
      ]);
    });
  }

  /**
   * 筋の付着の点と、その骨を動かす関節。付着面のデータ（attachments）が無い筋（僧帽筋・広背筋・菱形筋の起始など）は、
   * 起始・停止の骨（ピンのある骨）の面から 5 mm 以内にある筋の面の点を、付着の所とみなす
   */
  private skinSpots(termId: string, left: boolean, skin: ArrayLike<number>): SkinSpots {
    const term = termById.get(termId);
    const of = (kind: "origin" | "insertion"): SkinSpots["origin"] => {
      const known = this.attachments[termId]?.[kind] ?? [];
      if (known.length) {
        const out = known.map(([bone, x, y, z, r]) => ({ ...this.anchor(bone, new THREE.Vector3(left ? -x : x, y, z)), r: r ?? 0 }));
        // 棘突起ごとの点だけなので、間をうめる正中の縁も足す
        return known.some(([bone]) => SPINE.has(bone)) ? [...out, ...this.midline(skin, known.filter(([bone]) => SPINE.has(bone)).map(([bone, , y]) => ({ bone, y })))] : out;
      }
      const bones = new Set(((kind === "origin" ? term?.originAt : term?.insertionAt) ?? []).flatMap((id) => termById.get(id)?.of ?? []));
      const out: SkinSpots["origin"] = [];
      const box = new THREE.Box3().setFromArray(skin as number[]).expandByScalar(NEAR_BONE);
      const cellOf = (x: number, y: number, z: number) => `${Math.floor(x / NEAR_BONE)},${Math.floor(y / NEAR_BONE)},${Math.floor(z / NEAR_BONE)}`;
      const v = new THREE.Vector3();
      for (const bone of bones) {
        // 骨の点を 5 mm の升目に入れておき、筋の点のまわりの升目だけを調べる
        const cells = new Map<string, THREE.Vector3[]>();
        for (const element of this.index.terms[bone]?.elements ?? []) {
          const mesh = this.meshes.get(element);
          if (!mesh || element.startsWith("BI_")) continue;
          const matrix = (mesh.userData.rest as THREE.Matrix4 | undefined) ?? mesh.matrix;
          const position = mesh.geometry.getAttribute("position");
          for (let i = 0; i < position.count; i++) {
            v.fromBufferAttribute(position, i).applyMatrix4(matrix);
            if (!box.containsPoint(v)) continue;
            const key = cellOf(v.x, v.y, v.z);
            const cell = cells.get(key);
            if (cell) cell.push(v.clone());
            else cells.set(key, [v.clone()]);
          }
        }
        if (!cells.size) continue;
        const near: THREE.Vector3[] = [];
        for (let i = 0; i < skin.length; i += 3) {
          v.set(skin[i], skin[i + 1], skin[i + 2]);
          // 背骨から起こる筋（僧帽筋・広背筋など）は棘突起の上の靱帯にも付くので、正中の縁も付着の所
          let hit = SPINE.has(bone) && Math.abs(v.x) < 0.01;
          for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) for (let dz = -1; dz <= 1 && !hit; dz++) {
            const cell = cells.get(cellOf(v.x + dx * NEAR_BONE, v.y + dy * NEAR_BONE, v.z + dz * NEAR_BONE));
            hit = !!cell?.some((p) => p.distanceToSquared(v) < NEAR_BONE * NEAR_BONE);
          }
          if (hit) near.push(v.clone());
        }
        const step = Math.max(1, Math.floor(near.length / 60));
        for (let i = 0; i < near.length; i += step) out.push({ ...this.anchor(bone, near[i]), r: 0.002 });
      }
      return out;
    };
    return { origin: of("origin"), insertion: of("insertion") };
  }

  /** 背骨から起こる筋の、正中の縁の点（高さのいちばん近い椎骨に付ける） */
  private midline(skin: ArrayLike<number>, origins: { bone: string; y: number }[]): SkinSpots["origin"] {
    const edge: THREE.Vector3[] = [];
    for (let i = 0; i < skin.length; i += 3) if (Math.abs(skin[i]) < 0.01) edge.push(new THREE.Vector3(skin[i], skin[i + 1], skin[i + 2]));
    const step = Math.max(1, Math.floor(edge.length / 60));
    return edge.filter((_, i) => i % step === 0).map((point) => {
      const { bone } = origins.reduce((a, b) => (Math.abs(b.y - point.y) < Math.abs(a.y - point.y) ? b : a));
      return { ...this.anchor(bone, point), r: 0.002 };
    });
  }

  /** 筋の付着の点を、同じ骨から始まる・同じ骨で終わる道すじの端に結びつける */
  private skinGrips(spots: SkinSpots, paths: SkinAnchor[][]): SkinGrip[] {
    const grips = new Map<string, SkinGrip>();
    for (const [end, kind] of (["origin", "insertion"] as const).entries()) {
      for (const { rest, joints: ids, r } of spots[kind]) {
        const key = ids.join();
        const path = paths.findIndex((p) => p[end ? p.length - 1 : 0].joints.join() === key);
        if (path < 0) continue;
        const id = `${end}/${key}`;
        const grip = grips.get(id) ?? { path, end: end as 0 | 1, points: [] };
        grip.points.push({ x: rest.x, y: rest.y, z: rest.z, r });
        grips.set(id, grip);
      }
    }
    return [...grips.values()];
  }

  /** 関節と筋の動きで、動く関節のほかの骨を透かすか */
  setKineticFade(on: boolean): void {
    if (on === this.kineticFade) return;
    this.kineticFade = on;
    this.refresh();
  }

  /** 関節と筋の動きで、動く関節のほかの骨を透かしているか */
  get kineticFaded(): boolean {
    return this.kineticFade;
  }

  /** 関節と筋の動きの見せ方を変える（筋の形・透かして帯も・帯だけ） */
  setKineticStyle(style: KineticStyle): void {
    this.fleshStyle = style;
    if (!this.kinetic) return;
    this.kinetic.style = style;
    this.applyFleshStyle();
    this.poseKinetic(this.kinetic.angles, {}, this.kinetic.lean);
  }

  /** 筋の形の材質を見せ方に合わせる（透かすときは半透明にして、奥の筋と帯が見えるように） */
  private applyFleshStyle(): void {
    const kinetic = this.kinetic;
    if (!kinetic) return;
    const clear = kinetic.style === "both";
    for (const skin of kinetic.skins) {
      if (skin.material.transparent !== clear) {
        skin.material.transparent = clear;
        skin.material.depthWrite = !clear;
        skin.material.needsUpdate = true;
      }
      skin.material.opacity = clear ? 0.34 : 1;
    }
  }

  /** 筋の形を作れた（筋系を読み込んだ）か */
  get kineticFlesh(): boolean {
    return !!this.kinetic?.skins.length;
  }

  /** 床に固定する関節の中心が動かないよう、体全体を lean°（前へ倒す）回して動かす行列 */
  private kineticRoot(angles: Record<string, number>, lean: number, body: KineticBody = this.kinetic?.body ?? {}): THREE.Matrix4 {
    const upright = this.kineticUpright(angles, lean, body);
    return this.kinetic ? upright.premultiply(this.kinetic.posture) : upright;
  }

  /** 初めの姿勢の骨（keep で選ぶ）が入る箱（画面の座標）。隠した骨・長骨の中は入れない */
  private posedBox(keep: (element: string) => boolean): THREE.Box3 {
    const kinetic = this.kinetic!;
    const box = new THREE.Box3();
    const angles = expandRhythm(joints, kinetic.start.angles);
    const root = this.kineticRoot(angles, kinetic.start.lean, kinetic.ground ? {} : kinetic.start.body ?? {});
    for (const [element, mesh] of this.meshes) {
      if (mesh.userData.system !== "skeletal" || element.startsWith("BI_") || kinetic.hidden.has(element) || !keep(element)) continue;
      const ids = this.motion?.meshes.get(mesh);
      if (!ids) mesh.updateMatrix();
      mesh.geometry.computeBoundingBox();
      const matrix = root.clone();
      if (ids) matrix.multiply(this.poseMatrix(ids, angles)).multiply(mesh.userData.rest as THREE.Matrix4);
      else matrix.multiply(mesh.matrix);
      box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix));
    }
    return box;
  }

  /** 器具の置き場（握った手の中心・足首・座面・ベンチの面）を、骨の形と関節の中心から決める */
  private propBody(floor: number): PropBody {
    const kinetic = this.kinetic!;
    const pivot = (id: string) => new THREE.Vector3(...joints[id].pivot);
    // 握った手の中心: 第2・第5指の付け根の関節の間から、手のひらの側へ 2.3 cm、手首の側へ 0.9 cm（曲げた指と手のひらの間）。
    // palm は開いた手のひらに当たるもの（板・ボール）の中心
    const grip = (suffix: string) => {
      const [a, b] = [pivot(`mcp2${suffix}`), pivot(`mcp5${suffix}`)];
      const along = pivot(`wrist-flex${suffix}`).sub(a.clone().add(b).multiplyScalar(0.5)).normalize();
      const axis = b.clone().sub(a).normalize();
      const middle = a.clone().add(b).multiplyScalar(0.5);
      const palmar = axis.clone().cross(along).normalize();
      if (palmar.z < 0) palmar.negate();
      return {
        at: middle.clone().addScaledVector(palmar, 0.023).addScaledVector(along, 0.009).addScaledVector(axis, -0.008), axis,
        palm: middle.clone().add(new THREE.Vector3(0, 0, 0.03)).addScaledVector(along, -0.01),
      };
    };
    const grips = { hand: grip(""), "hand-l": grip("-l") };
    const [hip, hipL, knee, ankle, elbow, wrist, toes] = ["hip-flex", "hip-flex-l", "knee", "ankle", "elbow", "wrist-flex", "toes"].map(pivot);
    const hips = hip.clone().add(hipL).multiplyScalar(0.5);
    const shankAxis = knee.clone().sub(ankle).normalize();
    const wristAxis = elbow.clone().sub(wrist).normalize();
    const of = (...terms: string[]) => {
      const elements = new Set(terms.flatMap((term) => this.index.terms[term]?.elements ?? []));
      return this.posedBox((element) => elements.has(element));
    };
    const pelvis = of("hip-bone", "sacrum");
    // うつぶせでは頭を台の端から出す
    const trunk = kinetic.prone ? of("ribs", "sternum", "sacrum", "femur") : of("ribs", "thoracic-vertebrae", "sacrum", "scapula", "skull");
    const seat = pelvis.getCenter(new THREE.Vector3());
    // 右足（右の足の骨だけ）の、初めの姿勢の下の面
    const foot = new Set(["tarsal-bones", "metatarsals", "phalanges-foot"].flatMap((term) => this.index.terms[term]?.elements ?? []).filter((element) => {
      const mesh = this.meshes.get(element);
      return !!mesh && this.restCenter(mesh).x < 0;
    }));
    const sole = this.posedBox((element) => foot.has(element));
    const finger = (n: number) => pivot(`pip${n}`).add(pivot(`dip${n}`)).multiplyScalar(0.5);
    const thumb = pivot("thumb-ip");
    return {
      grips, shankAxis, wristAxis, floor,
      sites: {
        hand: grips.hand.at, "hand-l": grips["hand-l"].at,
        shank: ankle.clone().addScaledVector(shankAxis, 0.075),
        wrist: wrist.clone().addScaledVector(wristAxis, 0.035),
        foot: toes.clone().add(new THREE.Vector3(0.02, 0.01, -0.03)),
        // 骨盤の前（恥骨の上）
        hips: hips.clone().add(new THREE.Vector3(0, 0.03, 0.115)),
        // 足の指の腹・太ももの先の上（座って膝の上にのせた物）
        toes: toes.clone().add(new THREE.Vector3(0.01, -0.006, 0.035)),
        thigh: knee.clone().add(new THREE.Vector3(0, 0.075, 0.062)),
        "finger-1": thumb.clone().add(thumb.clone().sub(pivot("thumb-mp")).multiplyScalar(0.35)),
        "finger-2": finger(2), "finger-3": finger(3), "finger-4": finger(4), "finger-5": finger(5),
        // 足の指（母指は末節と基節の間、ほかは中節骨）
        "toe-1": new THREE.Vector3(-0.108, -0.0625, 0.213), "toe-2": new THREE.Vector3(-0.1323, -0.0637, 0.2161), "toe-3": new THREE.Vector3(-0.1453, -0.0649, 0.2073),
        "toe-4": new THREE.Vector3(-0.1552, -0.0659, 0.1921), "toe-5": new THREE.Vector3(-0.1624, -0.067, 0.1752),
        // あごの先（オトガイ）と、右の下の第1大臼歯のかむ面
        chin: new THREE.Vector3(0, 1.4235, 0.168), molar: new THREE.Vector3(-0.0235, 1.4645, 0.1395),
        eye: pivot("eye-yaw"), "eye-l": pivot("eye-yaw-l"),
        // 立った体の重心（床からの高さは身長の約 55%。まっすぐ立つと、下ろした線は足首の少し前を通る）
        mass: new THREE.Vector3(0, 0.88, 0.106),
      },
      seat: { x: seat.x, y: pelvis.min.y - 0.012, z: seat.z + 0.05 },
      step: { y: sole.min.y - 0.006, z0: sole.min.z, z1: sole.max.z },
      bench: { x: 0, y: trunk.min.y - 0.012, z0: trunk.min.z - (kinetic.prone ? 0.02 : 0.03), z1: (kinetic.prone ? trunk.max.z : pelvis.max.z) + 0.02 },
    };
  }

  /** 器具の付く所の今の行列（体の座標 → 画面） */
  private propPlace(angles: Record<string, number>): (site: PropSite) => THREE.Matrix4 {
    const kinetic = this.kinetic!;
    const bones: Record<PropSite, [string, THREE.Vector3] | null> = {
      hand: ["metacarpals", new THREE.Vector3(...joints.mcp3.pivot)], "hand-l": ["metacarpals", new THREE.Vector3(...joints["mcp3-l"].pivot)],
      wrist: ["radius", new THREE.Vector3(...joints["wrist-flex"].pivot)],
      shank: ["tibia", new THREE.Vector3(...joints.ankle.pivot)], foot: ["metatarsals", new THREE.Vector3(...joints.toes.pivot)], hips: null,
      toes: ["phalanges-foot", new THREE.Vector3(...joints.toes.pivot).add(new THREE.Vector3(0.01, -0.006, 0.035))], thigh: ["femur", new THREE.Vector3(...joints.knee.pivot)],
      "finger-1": ["phalanges-hand", new THREE.Vector3(...joints["thumb-ip"].pivot).multiplyScalar(1.6).sub(new THREE.Vector3(...joints["thumb-mp"].pivot).multiplyScalar(0.6))],
      ...Object.fromEntries([2, 3, 4, 5].map((n) => [`finger-${n}`, ["phalanges-hand", new THREE.Vector3(...joints[`pip${n}`].pivot).add(new THREE.Vector3(...joints[`dip${n}`].pivot)).multiplyScalar(0.5)]])) as Record<"finger-2" | "finger-3" | "finger-4" | "finger-5", [string, THREE.Vector3]>,
      "toe-1": ["phalanges-foot", new THREE.Vector3(-0.108, -0.0625, 0.213)],
      ...Object.fromEntries([[2, -0.1323, 0.2161], [3, -0.1453, 0.2073], [4, -0.1552, 0.1921], [5, -0.1624, 0.1752]].map(([n, x, z]) => [`toe-${n}`, ["phalanges-foot", new THREE.Vector3(x, -0.065, z)]])) as Record<"toe-2" | "toe-3" | "toe-4" | "toe-5", [string, THREE.Vector3]>,
      chin: ["mandible", new THREE.Vector3(0, 1.43, 0.16)], molar: ["mandible", new THREE.Vector3(0, 1.43, 0.16)],
      mass: null,
      eye: ["sclera", new THREE.Vector3(...joints["eye-yaw"].pivot)], "eye-l": ["sclera", new THREE.Vector3(...joints["eye-yaw-l"].pivot)],
    };
    return (site) => {
      let chain = kinetic.propChains.get(site);
      if (!chain) {
        const bone = bones[site];
        chain = bone ? this.anchor(...bone).joints : [];
        kinetic.propChains.set(site, chain);
      }
      return kinetic.root.clone().multiply(this.poseMatrix(chain, angles));
    };
  }

  /** 寝た姿勢に回す前の、体全体の行列 */
  private kineticUpright(angles: Record<string, number>, lean: number, body: KineticBody): THREE.Matrix4 {
    const kinetic = this.kinetic;
    if (kinetic?.ground?.length) {
      // 歩行: 左右の股関節の間を中心に骨盤の動きで体全体を回し、いちばん低い足の点が床に着く高さへ上下させる
      const hips = kinetic.hips;
      const rad = THREE.MathUtils.degToRad;
      const turn = new THREE.Matrix4().makeTranslation(hips.x, hips.y, hips.z)
        .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rad(body.pitch ?? 0), rad(body.yaw ?? 0), rad(body.roll ?? 0), "YZX")))
        .multiply(new THREE.Matrix4().makeTranslation(-hips.x, -hips.y, -hips.z));
      const { lowest } = this.groundContact(angles, turn);
      return new THREE.Matrix4().makeTranslation(0, kinetic.groundY - lowest.y, 0).multiply(turn);
    }
    const plant = kinetic?.plant;
    if (!plant || !this.motion) return new THREE.Matrix4();
    const rest = new THREE.Vector3(...joints[plant].pivot);
    let chain: string[] = [];
    for (const ids of this.motion.meshes.values()) if (ids.includes(plant)) chain = ids.slice(0, ids.indexOf(plant));
    const moved = rest.clone().applyMatrix4(this.poseMatrix(chain, angles));
    return new THREE.Matrix4().makeTranslation(rest.x, rest.y, rest.z)
      .multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(body.roll ?? 0)))
      .multiply(new THREE.Matrix4().makeRotationX(THREE.MathUtils.degToRad(lean)))
      .multiply(new THREE.Matrix4().makeTranslation(-moved.x, -moved.y, -moved.z));
  }

  /** 歩行の足のいちばん低い点（体全体を回したあと）と、それが左足か */
  private groundContact(angles: Record<string, number>, turn: THREE.Matrix4): { lowest: THREE.Vector3; left: boolean } {
    const lowest = new THREE.Vector3(0, Infinity, 0);
    let left = false;
    const p = new THREE.Vector3();
    for (const { ids, points } of this.kinetic?.ground ?? []) {
      const matrix = turn.clone().multiply(this.poseMatrix(ids, angles));
      for (const point of points) {
        p.copy(point).applyMatrix4(matrix);
        if (p.y < lowest.y) {
          lowest.copy(p);
          left = ids.includes("ankle-l");
        }
      }
    }
    return { lowest, left };
  }

  /** 帯の点（体全体の動きも掛ける） */
  private kineticPlaced(path: Anchor[], angles: Record<string, number>, root: THREE.Matrix4): THREE.Vector3[] {
    return this.placed(path, angles).map((point) => point.applyMatrix4(root));
  }

  /** 関節と筋の動きの姿勢（関節の角度°）と、筋の語ごとの帯の見え方（色・筋腹の半径 m・濃さ）。looks に無い筋は前のまま */
  poseKinetic(angles: Record<string, number>, looks: Record<string, KineticLook>, lean = 0, body?: KineticBody): void {
    const kinetic = this.kinetic;
    const motion = this.motion;
    if (!kinetic || !motion?.external) return;
    // 連動する関節（肩甲上腕リズム・膝蓋骨など）の角度を足す
    angles = expandRhythm(joints, angles);
    kinetic.angles = angles;
    kinetic.lean = lean;
    if (body) kinetic.body = body;
    const belt = kinetic.belt.mesh;
    if (belt) {
      // 床に着いている足の点が前のコマから後ろへ動いた分だけ、ベルトを流す（足を替えたコマは数えない）
      const rad = THREE.MathUtils.degToRad;
      const hips = kinetic.hips;
      const turn = new THREE.Matrix4().makeTranslation(hips.x, hips.y, hips.z)
        .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rad(kinetic.body.pitch ?? 0), rad(kinetic.body.yaw ?? 0), rad(kinetic.body.roll ?? 0), "YZX")))
        .multiply(new THREE.Matrix4().makeTranslation(-hips.x, -hips.y, -hips.z));
      const { lowest, left } = this.groundContact(angles, turn);
      const last = kinetic.belt.last;
      if (last && last.left === left && Math.abs(lowest.z - last.z) < 0.08) kinetic.belt.travel += last.z - lowest.z;
      kinetic.belt.last = { left, z: lowest.z };
      // 縞の絵は1枚に4本。1本分（spacing m）= offset 1/4
      (belt.material as THREE.MeshBasicMaterial).map!.offset.y = -(kinetic.belt.travel / kinetic.belt.spec.spacing) / 4;
      this.dirty = true;
    }
    for (const [id, look] of Object.entries(looks)) kinetic.looks.set(id, look);
    kinetic.root = this.kineticRoot(angles, lean);
    for (const root of kinetic.roots) {
      root.matrixAutoUpdate = false;
      root.matrix.copy(kinetic.root);
      root.matrixWorldNeedsUpdate = true;
    }
    for (const [mesh, ids] of motion.meshes) {
      mesh.matrix.multiplyMatrices(this.poseMatrix(ids, angles), mesh.userData.rest as THREE.Matrix4);
      mesh.matrixWorldNeedsUpdate = true;
    }
    const up = new THREE.Vector3(0, 1, 0);
    for (const [id, bands] of kinetic.bands) {
      const look = looks[id];
      for (const band of bands) {
        if (look) {
          band.material.color.set(look.color);
          band.material.emissive.set(look.color);
          band.material.opacity = look.opacity;
          band.radius = look.width;
          for (const part of band.parts) part.renderOrder = 11 + Math.round(look.opacity * 4);
        }
        const radius = band.radius ?? 0.003;
        const points = this.kineticPlaced(band.path, angles, kinetic.root);
        for (const [i, part] of band.parts.entries()) {
          const [a, b] = [points[i], points[i + 1]];
          const direction = b.clone().sub(a);
          const length = Math.max(direction.length(), 1e-4);
          const r = i === band.belly ? radius : Math.max(0.0012, radius * 0.3);
          part.position.copy(a);
          part.scale.set(r, length, r);
          part.quaternion.setFromUnitVectors(up, direction.normalize());
          // 筋の形だけを見せるときは帯を隠す（筋の形をまだ作れていなければ帯を出す）
          part.visible = kinetic.style !== "flesh" || !kinetic.skins.length;
        }
      }
    }
    this.poseSkins(angles);
    kinetic.props?.update(this.propPlace(angles));
    this.dirty = true;
  }

  /** 筋の形を、その姿勢の道すじに合わせて曲げ、働き方の色にする（見え方は kinetic.looks） */
  private poseSkins(angles: Record<string, number>): void {
    const kinetic = this.kinetic!;
    const chains = new Map<string, { matrix: THREE.Matrix4; turn: THREE.Quaternion }>();
    const chain = (ids: string[], half: string[] = [], part = 0.5) => {
      const key = half.length ? `${ids.join(",")}/${half.join(",")}/${part}` : ids.join(",");
      let hit = chains.get(key);
      if (!hit) {
        const halved = half.length ? { ...angles, ...Object.fromEntries(half.map((id) => [id, (angles[id] ?? 0) * part])) } : angles;
        const matrix = this.poseMatrix(ids, halved);
        hit = { matrix, turn: new THREE.Quaternion().setFromRotationMatrix(matrix) };
        chains.set(key, hit);
      }
      return hit;
    };
    const rest = new THREE.Color(FLESH_REST);
    const base = new THREE.Color(FLESH_BASE);
    const now = STILL ? 0 : performance.now() / 1000;
    const natural = new THREE.Color(systemById.get("muscular")?.color ?? "#c75b4f");
    const posture = Object.values(angles).map((v) => v.toFixed(3)).join();
    const begun = performance.now();
    let worked = 0;
    this.skinTurn = 1 - this.skinTurn;
    for (const [index, skin] of kinetic.skins.entries()) {
      const look = kinetic.looks.get(skin.term);
      const level = look?.level ?? 0;
      skin.mesh.visible = kinetic.style !== "bands" && (look?.opacity ?? 1) > 0;
      if (!skin.mesh.visible) continue;
      const flow = skin.flow;
      if (kinetic.veil.muscles.has(skin.term.replace(/@l$/, "")) && kinetic.style === "flesh") {
        // 浅い筋は、休んでいる間だけ透かして、奥の働く筋を見せる
        const clear = level < 0.1;
        if (skin.material.transparent !== clear) {
          skin.material.transparent = clear;
          skin.material.depthWrite = !clear;
          skin.material.needsUpdate = true;
        }
        skin.material.opacity = clear ? 0.16 + 0.84 * (level / 0.1) : 1;
      }
      // 縞の流れ: 向き（flowDir）× 経った時間を積み上げる（向きが少しずつ変わっても縞が跳ばない）
      if (!STILL) flow.flowShift.value += Math.min(0.1, Math.max(0, now - (skin.flowAt ?? now))) * flow.flowDir.value * 1.1;
      skin.flowAt = now;
      flow.flowTime.value = now;
      if (look?.dead) {
        // 神経を切って止まった筋（src/nerve/compare.ts）: 働き方によらず、その色のまま
        skin.material.color.set(look.color);
        skin.material.emissive.setRGB(0, 0, 0);
        flow.flowLevel.value = 0;
      } else if (!look || look.masked) {
        skin.material.color.copy(natural);
        skin.material.emissive.setRGB(0, 0, 0);
        flow.flowLevel.value = 0;
      } else if (level <= 0) {
        skin.material.color.copy(rest);
        skin.material.emissive.setRGB(0, 0, 0);
        flow.flowLevel.value = 0;
      } else {
        const tint = new THREE.Color(look.color);
        // 休み（くすんだ筋の色）から、活動 0.1 までのあいだに働き方の色へ移る（働きはじめ・休みに入るときに色が跳ばない）
        skin.material.color.copy(base).lerp(tint, 0.3 + 0.45 * level).lerp(rest, Math.max(0, 1 - level / 0.1));
        skin.material.emissive.copy(tint);
        skin.material.emissiveIntensity = 0.08 * level;
        // 光の縞: 働き方の色で、活動が大きいほど強く（縞の向きが無い見え方では出さない）
        flow.flowColor.value.copy(tint);
        flow.flowLevel.value = look.flow === undefined ? 0 : (0.25 + 0.75 * level) * Math.min(1, level / 0.1);
        flow.flowDir.value = look.flow ?? 0;
      }
      skin.mesh.matrix.copy(kinetic.root);
      skin.mesh.matrixWorldNeedsUpdate = true;
      // 止まっている間（姿勢も働きの大きさも前のコマと同じ）は、形を計算し直さない
      const key = `${posture}/${level.toFixed(2)}`;
      if (skin.posed === key) continue;
      // 遅い端末では、筋を半分ずつ交互に計算する（残りは次のコマで追いつく。はじめの1回は全部）
      if (skin.posed && this.skinCost > SKIN_BUDGET && index % 2 === this.skinTurn) continue;
      worked++;
      skin.posed = key;
      const poses: SkinPathPose[] = skin.paths.map((path) => {
        const placed = path.map((anchor) => chain(anchor.joints, anchor.half, anchor.part));
        return { points: path.map((anchor, i) => anchor.rest.clone().applyMatrix4(placed[i].matrix)), turns: placed.map((p) => p.turn) };
      });
      const guards = skin.guards.map(({ guard, joints: ids }) => guard.pose(chain(ids).matrix));
      deformSkin(skin.binding, poses, skin.paths.map(() => level), skin.position.array as Float32Array, skin.normal.array as Float32Array, guards);
      skin.position.needsUpdate = true;
      skin.normal.needsUpdate = true;
    }
    // 全部の筋を計算したときにかかる時間（ならした値。ms）
    if (worked) this.skinCost += (((performance.now() - begun) * kinetic.skins.length) / worked - this.skinCost) * 0.1;
  }

  /** 筋の語の筋腹の真ん中（体の座標。札を置く所）。帯が無ければ null */
  kineticPoint(id: string): Vec3 | null {
    const band = this.kinetic?.bands.get(id)?.[0];
    if (!band) return null;
    const points = this.kineticPlaced(band.path, this.kinetic!.angles, this.kinetic!.root);
    return points[band.belly].clone().add(points[band.belly + 1]).multiplyScalar(0.5).toArray() as Vec3;
  }

  /** 帯を出せた筋の語（起始と停止の点がある筋） */
  get kineticMuscles(): string[] {
    return [...(this.kinetic?.bands.keys() ?? [])];
  }

  /**
   * 関節と筋の動きの全体（poses のどの姿勢でも、動く骨と帯）が入るように from の向きから映す。
   * whole なら体全体（頭から足まで。歩行・片脚立ちのように体全体の釣り合いを見る動き）も入れる
   */
  frameKinetic(from: Vec3, poses: { angles: Record<string, number>; lean: number; body?: KineticBody }[], zoom = 1, whole = false, near: string[] | null = null, cover = 0): void {
    const motion = this.motion;
    if (!this.kinetic || !motion?.external || !motion.meshes.size) return;
    const points: THREE.Vector3[] = [];
    let skeleton: THREE.Box3 | null = null;
    if (whole) {
      skeleton = new THREE.Box3();
      for (const root of this.kinetic.roots) {
        const saved = root.matrix.clone();
        root.matrix.identity();
        root.updateMatrixWorld(true);
        skeleton.union(new THREE.Box3().setFromObject(root));
        root.matrix.copy(saved);
        root.updateMatrixWorld(true);
      }
    }
    // 動く関節で動く骨（と関節の反対側の骨）と、筋腹（帯のいちばん長い区間）だけを入れる（起始が遠い筋で、映す所が広がりすぎないように）
    const bright = this.kinetic.bright;
    // 骨を全部透かす動き（眼）は、骨のほかに見せる部品（眼球）と筋だけに合わせる
    const shown = this.kinetic.glass ? [...this.meshes].filter(([element]) => this.kinetic!.extra.has(element)).map(([, mesh]) => mesh) : [...bright];
    // near があれば、その関節で動く骨だけに寄る（手の形を見る。前腕の筋腹は入れない）
    const focused = near ? [...motion.meshes].filter(([, ids]) => ids.some((id) => near.includes(id))) : shown.map((mesh): [THREE.Mesh, string[]] => [mesh, motion.meshes.get(mesh) ?? []]);
    for (const pose of poses) {
      const { lean, body } = pose;
      const angles = expandRhythm(joints, pose.angles);
      const root = this.kineticRoot(angles, lean, body ?? {});
      if (skeleton && !skeleton.isEmpty()) {
        const { min, max } = skeleton;
        for (let k = 0; k < 8; k++) points.push(new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).applyMatrix4(root));
      }
      for (const [mesh, ids] of focused.length ? focused : [...motion.meshes]) {
        mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;
        // 動かない骨（関節の反対側の骨）は置いたままの行列に、体全体の動きだけを掛ける
        if (!ids.length) mesh.updateMatrix();
        const local = ids.length ? this.poseMatrix(ids, angles).multiply(mesh.userData.rest as THREE.Matrix4) : mesh.matrix;
        const matrix = root.clone().multiply(local);
        for (let k = 0; k < 8; k++) points.push(new THREE.Vector3(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(matrix));
      }
      // 両眼で見つめる物（近づいた所）も入れる
      if (this.kinetic.propSpecs.some(({ kind }) => kind === "target")) points.push(new THREE.Vector3(0, joints["eye-yaw"].pivot[1], joints["eye-yaw"].pivot[2] + 0.135).applyMatrix4(root));
      if (!near) for (const bands of this.kinetic.bands.values()) {
        for (const band of bands) {
          const placed = this.kineticPlaced(band.path, angles, root);
          points.push(placed[band.belly], placed[band.belly + 1]);
        }
      }
    }
    // 見る向きは体の向き（前から・右から）で決める。寝た姿勢では一緒に回す
    const toward = new THREE.Vector3(...from).transformDirection(this.kinetic.posture).toArray() as Vec3;
    if (points.length) this.framePoints(points, toward, zoom, cover);
  }

  /** 今の区分で使う器具だけを出す（ゴムバンドのかけ直し） */
  setKineticStage(key: string): void {
    if (this.kinetic?.props?.stage(key)) this.dirty = true;
  }

  /**
   * 点がすべて画面に入るように from の向きから映す（球で囲むより、細長い手足をぴったり映せる）。
   * cover は枠の上を声かけの文と札が覆う高さ（px。神経を切る）。その下の所に映す。
   * 点を画面の横・縦に投影し、いちばん外の点が枠（下を字幕が覆う分を除く）の 1/zoom に入る距離を求める
   */
  private framePoints(points: THREE.Vector3[], from: Vec3, zoom = 1, cover = 0): void {
    const back = new THREE.Vector3(...from).normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(back, -back.y);
    if (up.lengthSq() < 1e-6) up.set(0, 0, -1);
    up.normalize();
    const right = new THREE.Vector3().crossVectors(up, back).normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    const f = Math.min(0.72, this.frameInset / Math.max(1, this.host.clientHeight));
    const g = Math.min(0.5, cover / Math.max(1, this.host.clientHeight));
    // 横・縦の真ん中（投影した点の範囲の中ほど）を注視点に
    const box = new THREE.Box3().setFromPoints(points);
    const center = box.getCenter(new THREE.Vector3());
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const d = new THREE.Vector3();
    for (const p of points) {
      d.subVectors(p, center);
      x0 = Math.min(x0, d.dot(right));
      x1 = Math.max(x1, d.dot(right));
      y0 = Math.min(y0, d.dot(up));
      y1 = Math.max(y1, d.dot(up));
    }
    center.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
    // 点ごとに、枠に入るのに要る距離（手前の点ほど遠くから）。少し余白（1/zoom の 0.9）
    const fill = 0.9 * zoom;
    let distance = 0.15;
    for (const p of points) {
      d.subVectors(p, center);
      const z = d.dot(back);
      distance = Math.max(distance, Math.abs(d.dot(right)) / (tanH * fill) + z, Math.abs(d.dot(up)) / (tanV * (1 - f - g) * fill) + z);
    }
    // 下を字幕が覆う分、注視点を下げて（物を上へ寄せて）映す
    const target = center.clone().addScaledVector(up, distance * tanV * (g - f));
    this.moveTo(target, target.clone().addScaledVector(back, distance), true);
  }

  /** 帯の点を、その姿勢の位置へ動かす */
  private placed(path: Anchor[], angles: Record<string, number>): THREE.Vector3[] {
    return path.map(({ rest, joints: ids }) => rest.clone().applyMatrix4(this.poseMatrix(ids, angles)));
  }

  /** 骨の上の点と、その点のある部品を動かす関節（いちばん近い部品。動かない骨なら関節なし） */
  private anchor(bone: string, point: THREE.Vector3): Anchor {
    let nearest: THREE.Mesh | null = null;
    let distance = Infinity;
    for (const element of this.index.terms[bone]?.elements ?? []) {
      const mesh = this.meshes.get(element);
      if (!mesh) continue;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!.clone().applyMatrix4((mesh.userData.rest as THREE.Matrix4 | undefined) ?? mesh.matrix);
      const d = box.distanceToPoint(point);
      if (d < distance) {
        distance = d;
        nearest = mesh;
      }
    }
    return { rest: point, joints: (nearest && this.motion?.meshes.get(nearest)) ?? [] };
  }

  private updateBands(angles: Record<string, number>): void {
    const up = new THREE.Vector3(0, 1, 0);
    for (const { path, segments, knots, ends } of this.bands) {
      const points = this.placed(path, angles);
      for (const [i, segment] of segments.entries()) {
        const [a, b] = [points[i], points[i + 1]];
        const direction = b.clone().sub(a);
        segment.position.copy(a).add(b).multiplyScalar(0.5);
        segment.scale.set(1, Math.max(direction.length(), 1e-4), 1);
        segment.quaternion.setFromUnitVectors(up, direction.normalize());
      }
      for (const [i, knot] of knots.entries()) knot.position.copy(points[i + 1]);
      ends[0].position.copy(points[0]);
      ends[1].position.copy(points[points.length - 1]);
    }
  }

  /**
   * 筋の動きを映す。いちばん大きく動く関節の軸の向きから見る（回す面が正面に見える）。
   * 体の右側・前から見るように向きをそろえ、軸がほぼ縦（股関節の回旋）なら前の右上から見る。
   * motion.view が "back" なら右の後ろ上から見る（肩甲骨を動かす背中の筋）。
   */
  /** changed は形の変わる骨だけを映す（神経を切ったときの手足の形。腕を前に出したまま手首だけが動くとき、手に寄る） */
  private viewAction(motion: Motion, changed = false): void {
    const change = (id: string) => Math.abs((motion.to[id] ?? 0) - (motion.from?.[id] ?? 0));
    const main = Object.keys({ ...motion.from, ...motion.to }).sort((a, b) => change(b) - change(a))[0];
    const axis = new THREE.Vector3(...joints[main].axis).normalize();
    let direction: THREE.Vector3;
    if (motion.view === "back") direction = new THREE.Vector3(-0.35, 0.35, -1);
    else if (Math.abs(axis.y) > 0.7) direction = new THREE.Vector3(-0.35, 0.45, 1);
    else {
      direction = axis.clone();
      if (Math.abs(direction.x) >= Math.abs(direction.z) ? direction.x > 0 : direction.z < 0) direction.negate();
      direction.y += 0.15;
    }
    const box = new THREE.Box3();
    for (const t of [0, 0.5, 1]) {
      const angles = this.poseAt(t);
      for (const [mesh, ids] of this.motion!.meshes) {
        if (changed && !ids.some((id) => change(id) >= 1)) continue;
        box.expandByPoint(this.restCenter(mesh).applyMatrix4(this.poseMatrix(ids, angles)));
      }
      for (const { path } of this.bands) for (const point of this.placed(path, angles)) box.expandByPoint(point);
    }
    const target = box.getCenter(new THREE.Vector3());
    const half = Math.max(0.12, box.getSize(new THREE.Vector3()).length() * 0.5);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.moveTo(target, target.clone().add(direction.normalize().multiplyScalar((half * 1.05) / tan / Math.min(1, this.camera.aspect))), true);
  }

  /** 局所解剖の語の囲みの線を描く（右側だけ。左側の形は隠している）。開いた線（足弓）は端を閉じない */
  private setRegions(ids: string[]): void {
    const key = ids.join(",");
    if (key === this.regionKey) return;
    this.regionKey = key;
    for (const child of [...this.regionGroup.children]) {
      this.regionGroup.remove(child);
      child.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
    }
    for (const id of ids) {
      const region = termById.get(id)!.region!;
      if (!region.outline || region.outline.length < 2) continue;
      const radius = THREE.MathUtils.clamp(region.view.size * 0.008, 0.0015, 0.005);
      {
        const points = region.outline.map(([x, y, z]) => new THREE.Vector3(x, y, z));
        const curve = new THREE.CatmullRomCurve3(points, !region.open, "centripetal");
        const line = new THREE.Mesh(new THREE.TubeGeometry(curve, points.length * 16, radius, 8, !region.open), this.overlay(HIGHLIGHT));
        line.renderOrder = 10;
        this.regionGroup.add(line);
        if (region.open) continue;
        // 囲んだ所をごく薄く塗る（中心からの扇形）
        const inner = curve.getPoints(points.length * 16);
        const center = inner.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(inner.length);
        const positions: number[] = [];
        for (let i = 0; i < inner.length; i++) {
          const a = inner[i], b = inner[(i + 1) % inner.length];
          positions.push(...center.toArray(), ...a.toArray(), ...b.toArray());
        }
        const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        const fill = new THREE.Mesh(geometry, this.material(`regionFill`, () =>
          new THREE.MeshBasicMaterial({ color: HIGHLIGHT, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthTest: false, depthWrite: false })));
        fill.renderOrder = 9;
        this.regionGroup.add(fill);
      }
    }
    this.dirty = true;
  }

  /** 動かす骨（右側。環軸関節は正中の骨すべて）を集め、いちばん大きく動く骨の通り道を矢印で示す */
  private prepareMotion(): void {
    const motion = this.motion;
    if (!motion || motion.meshes.size) return;
    // 連動する関節（肩甲上腕リズム・膝蓋骨・頚椎。src/joint-rhythm.ts）も動かす
    const active = new Set(withFollowers(joints, [...Object.keys(motion.from), ...Object.keys(motion.to)]));
    for (const [jointId, joint] of Object.entries(joints)) {
      if (!active.has(jointId)) continue;
      const bones = joint.moves.flatMap((termId) => this.index.terms[termId]?.elements ?? []).filter((element) => !joint.only || joint.only.includes(element));
      for (const element of [...bones, ...(joint.discs ?? [])]) {
        const mesh = this.meshes.get(element);
        // 右の関節は右の部品（x ≤ 0）、左の関節（side: "left"。scripts/joints.mjs で折り返したもの）は左の部品、正中の関節は全部
        if (!mesh || (!joint.mid && (joint.side === "left" ? this.restCenter(mesh).x < 0 : this.restCenter(mesh).x > 0))) continue;
        const list = motion.meshes.get(mesh) ?? [];
        if (!list.includes(jointId)) list.push(jointId);
        motion.meshes.set(mesh, list);
      }
    }
    if (!motion.meshes.size) return; // まだ骨格を読み込んでいない
    if (motion.external) {
      // 関節と筋の動き: 角度は poseKinetic で外から決める（通り道の矢印は出さない）
      for (const mesh of motion.meshes.keys()) {
        mesh.updateMatrix();
        mesh.userData.rest = mesh.matrix.clone();
        mesh.matrixAutoUpdate = false;
      }
      return;
    }
    // 上下に動かすだけの関節（肩甲骨の挙上）は、その関節の pivot（肩の外側）を通り道の矢印の所にする
    let tip: { center: THREE.Vector3; joints: string[]; moved: number } | null = null;
    for (const [jointId, joint] of Object.entries(joints)) {
      if (!joint.slide || (motion.from[jointId] ?? 0) === (motion.to[jointId] ?? 0)) continue;
      const center = new THREE.Vector3(...joint.pivot);
      tip = { center, joints: [jointId], moved: center.clone().applyMatrix4(this.poseMatrix([jointId], motion.from)).distanceTo(center.clone().applyMatrix4(this.poseMatrix([jointId], motion.to))) };
    }
    for (const [mesh, ids] of motion.meshes) {
      mesh.updateMatrix();
      mesh.userData.rest = mesh.matrix.clone();
      mesh.matrixAutoUpdate = false;
      const center = this.restCenter(mesh);
      const moved = center.clone().applyMatrix4(this.poseMatrix(ids, this.poseAt(0))).distanceTo(center.clone().applyMatrix4(this.poseMatrix(ids, this.poseAt(1))));
      if (!tip || moved > tip.moved) tip = { center, joints: ids, moved };
    }
    const points = Array.from({ length: 25 }, (_, i) => tip!.center.clone().applyMatrix4(this.poseMatrix(tip!.joints, this.poseAt(i / 24))));
    // 筋の動き（映す広さを決めていない）では、動く骨の通り道の大きさから
    if (!motion.size) motion.size = Math.max(0.1, points[0].distanceTo(points[24]) * 1.2);
    const radius = THREE.MathUtils.clamp(motion.size * 0.008, 0.002, 0.006);
    this.figureGroup.add(this.pathFigure(points, PATH_COLOR, radius));
    this.figureAnchor = points[points.length - 1];
  }

  private stopMotion(): void {
    for (const mesh of this.motion?.meshes.keys() ?? []) {
      mesh.matrix.copy(mesh.userData.rest as THREE.Matrix4);
      mesh.matrixAutoUpdate = true;
      mesh.matrixWorldNeedsUpdate = true;
    }
    this.motion = null;
  }

  /** 部品の中心（動かす前の位置） */
  private restCenter(mesh: THREE.Mesh): THREE.Vector3 {
    if (!mesh.userData.center) {
      mesh.geometry.computeBoundingBox();
      const matrix = (mesh.userData.rest as THREE.Matrix4 | undefined) ?? (mesh.updateMatrix(), mesh.matrix);
      mesh.userData.center = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(matrix);
    }
    return (mesh.userData.center as THREE.Vector3).clone();
  }

  /** 動きの途中の姿勢（t＝0 で from、1 で to） */
  private poseAt(t: number): Record<string, number> {
    const { from, to } = this.motion!;
    const angles: Record<string, number> = {};
    for (const id of new Set([...Object.keys(from), ...Object.keys(to)])) angles[id] = (from[id] ?? 0) + ((to[id] ?? 0) - (from[id] ?? 0)) * t;
    return expandRhythm(joints, angles);
  }

  /** 部品に効く関節を、先の関節から順に回してから根元の関節で回す（joints は根元から先の順） */
  private poseMatrix(jointIds: string[], angles: Record<string, number>): THREE.Matrix4 {
    const matrix = new THREE.Matrix4();
    for (const id of jointIds) {
      const angle = angles[id] ?? 0;
      if (!angle) continue;
      const { pivot, axis, slide } = joints[id];
      if (slide) {
        matrix.multiply(new THREE.Matrix4().makeTranslation(new THREE.Vector3(...axis).normalize().multiplyScalar(angle / 1000)));
        continue;
      }
      matrix
        .multiply(new THREE.Matrix4().makeTranslation(...pivot))
        .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...axis).normalize(), THREE.MathUtils.degToRad(angle)))
        .multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
    }
    return matrix;
  }

  private animateMotion(): void {
    const motion = this.motion;
    if (!motion?.meshes.size || motion.external) return;
    const angles = this.poseAt(motionProgress((performance.now() - motion.start) / 1000));
    for (const [mesh, ids] of motion.meshes) {
      mesh.matrix.multiplyMatrices(this.poseMatrix(ids, angles), mesh.userData.rest as THREE.Matrix4);
      mesh.matrixWorldNeedsUpdate = true;
    }
    this.updateBands(angles);
    this.dirty = true;
  }

  /** 図の材質。体の中を通る矢印も見えるよう、奥行きを無視して手前に描く */
  private overlay(color: string): THREE.Material {
    return this.material(`overlay:${color}`, () =>
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.5, depthTest: false, transparent: true, opacity: 0.95 }));
  }

  private arrowFigure(from: THREE.Vector3, to: THREE.Vector3, color: string, radius: number): THREE.Object3D {
    const direction = to.clone().sub(from);
    const length = direction.length();
    const head = Math.min(length * 0.4, radius * 7);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length - head, 12), this.overlay(color));
    shaft.position.y = (length - head) / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(radius * 2.6, head, 20), this.overlay(color));
    tip.position.y = length - head / 2;
    shaft.renderOrder = tip.renderOrder = 10;
    const arrow = new THREE.Group().add(shaft, tip);
    arrow.position.copy(from);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    return arrow;
  }

  /** 動きの道すじ（曲がった矢印） */
  private pathFigure(points: THREE.Vector3[], color: string, radius: number): THREE.Object3D {
    const group = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3(points.slice(0, -2));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, radius, 8), this.overlay(color));
    tube.renderOrder = 10;
    group.add(tube, this.arrowFigure(points[points.length - 3], points[points.length - 1], color, radius));
    return group;
  }

  /** 体の面（体を囲む大きさの四角形と縁） */
  private planeFigure({ axis, at }: FigurePlane, color: string, opacity: number): THREE.Object3D {
    const [lo, hi] = this.index.bounds;
    const pad = 0.08;
    const size = (k: number) => hi[k] - lo[k] + pad * 2;
    const mid = (k: number) => (lo[k] + hi[k]) / 2;
    const geometry = axis === "x" ? new THREE.PlaneGeometry(size(2), size(1)) : axis === "y" ? new THREE.PlaneGeometry(size(0), size(2)) : new THREE.PlaneGeometry(size(0), size(1));
    const face = new THREE.Mesh(geometry, this.material(`plane:${color}:${opacity}`, () =>
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })));
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), this.material(`planeEdge:${color}`, () =>
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 })));
    face.renderOrder = edge.renderOrder = 3;
    const plane = new THREE.Group().add(face, edge);
    if (axis === "x") plane.rotation.y = Math.PI / 2;
    if (axis === "y") plane.rotation.x = -Math.PI / 2;
    plane.position.set(axis === "x" ? at : mid(0), axis === "y" ? at : mid(1), axis === "z" ? at : mid(2));
    return plane;
  }

  /** spread が false なら、外れても周りを探さない（マウスを重ねたとき） */
  private pick(clientX: number, clientY: number, spread = true): { element: string; point: Vec3; normal: Vec3 | null; layers: PickTap["layers"] } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const raycaster = new THREE.Raycaster();
    // 半透明の部品（周りを薄くしたときなど）は選べない
    const candidates = [...this.meshes.values()].filter((mesh) =>
      (this.active.has(mesh.userData.system as string) || this.borrowed.has(mesh.name)) && !this.ghosted.has(mesh.name) && this.isVisible(mesh));
    // 細い骨や血管は指で当てにくいので、外れたら周りを少しずつ広げて探す
    for (const radius of spread ? [0, 6, 12, 18] : [0]) {
      const steps = radius ? 8 : 1;
      for (let i = 0; i < steps; i++) {
        const x = clientX + radius * Math.cos((i / steps) * Math.PI * 2);
        const y = clientY + radius * Math.sin((i / steps) * Math.PI * 2);
        raycaster.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), this.camera);
        // 断面では、切り取った側（見えていない所）に当たったものは除く
        const hits = raycaster.intersectObjects(candidates, false);
        const hit = hits.find((h) => !this.clippedAway(h.point));
        if (hit) {
          const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
          // 裏から当たった面（向きがそろっていない部品）は、見ている側へ向け直す
          if (normal && normal.dot(raycaster.ray.direction) > 0) normal.negate();
          const jaw = this.teethAsJaw && !this.active.has("digestive") ? this.jawOf(hit.object.name) : null;
          const layers: PickTap["layers"] = [];
          for (const h of hits) {
            if (!this.clippedAway(h.point) && !layers.some((layer) => layer.element === h.object.name)) layers.push({ element: h.object.name, point: h.point.toArray() as Vec3 });
          }
          return { element: jaw ?? hit.object.name, point: hit.point.toArray() as Vec3, normal: (normal?.toArray() as Vec3) ?? null, layers };
        }
      }
    }
    return null;
  }

  private isVisible(object: THREE.Object3D): boolean {
    for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  }

  /** 画素の細かさを変える（映画のような描画の後処理の絵の大きさも合わせる） */
  private setRatio(ratio: number): void {
    this.renderer.setPixelRatio(ratio);
    if (this.cinemaOn && this.cinema) this.cinema.setSize(this.host.clientWidth, this.host.clientHeight);
    this.rideCinema?.setSize(this.host.clientWidth, this.host.clientHeight);
  }

  /**
   * 映画のような描画（陰り・光のにじみ・色の階調・ビネット・SMAA・背景・床。src/cinematic.ts）を使うか。
   * 動きの図鑑の画面に入るときに true、出るときに false。光る材質は使う間だけ明るくして、光のにじみを出す
   */
  setCinematic(on: boolean): void {
    if (on === this.cinemaOn) return;
    this.cinemaOn = on;
    if (!on) {
      // 後処理の絵（画面の大きさの半精度の絵がいくつか）は GPU のメモリを多く使うので、動きの図鑑を出たら捨てる
      this.cinema?.dispose();
      this.cinema = null;
      GLOW_GAIN.value = 1;
      this.dirty = true;
      return;
    }
    // 後処理のライブラリ（約 0.2 MB）は、はじめて動きの図鑑を開いたときに読み込む（それまでは今までどおり描く）
    void import("./cinematic").then(({ Cinematic }) => {
      if (!this.cinemaOn || this.cinema) return;
      try {
        this.cinema = new Cinematic(this.renderer, this.scene, this.camera);
      } catch {
        // 後処理を作れない端末は今までどおり描く
        return;
      }
      this.cinema.setSize(this.host.clientWidth || 1, this.host.clientHeight || 1);
      this.cinema.setFloor(this.floorSpec);
      GLOW_GAIN.value = GLOW_ON;
      this.dirty = true;
    }).catch(() => {
      // 読み込めないとき（オフラインで未保存など）は今までどおり描く
    });
  }

  /** 体の3Dの代わりに別の場面を見せる（null で体に戻す）。見せている間は、回す・タップで選ぶを止め、札・向きの目印を隠す */
  setRide(ride: Ride | null): void {
    if (ride === this.ride) return;
    this.ride = ride;
    this.controls.enabled = !ride;
    this.host.classList.toggle("riding", !!ride);
    this.hoverLabel.hidden = true;
    this.dirty = true;
    if (!ride) {
      this.rideCinema?.dispose();
      this.rideCinema = null;
      return;
    }
    this.resizeRide();
    // 光のにじみだけを掛ける（陰りは中の場面のシェーダーが描く）。読めない・作れない端末では、にじみ無しで描く
    void import("./cinematic").then(({ Cinematic }) => {
      if (this.ride !== ride || this.rideCinema) return;
      try {
        this.rideCinema = new Cinematic(this.renderer, ride.scene, ride.camera, 1, true);
        this.rideCinema.setSize(this.host.clientWidth || 1, this.host.clientHeight || 1);
      } catch {
        this.rideCinema = null;
      }
      this.dirty = true;
    }).catch(() => {});
  }

  private resizeRide(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!this.ride || !width || !height) return;
    this.ride.camera.aspect = width / height;
    this.ride.camera.updateProjectionMatrix();
    this.rideCinema?.setSize(width, height);
  }

  private renderRide(ride: Ride): void {
    // 体の断面・臓器の箱で切る面は、中の場面には効かせない
    const planes = this.renderer.clippingPlanes;
    this.renderer.clippingPlanes = [];
    const cinema = this.rideCinema && this.rideCinema.quality > 0 ? this.rideCinema : null;
    ride.frame(this.host.clientWidth, this.host.clientHeight, !!cinema);
    try {
      if (cinema) cinema.render();
      else this.renderer.render(ride.scene, ride.camera);
    } catch {
      this.rideCinema?.setLevel(0);
      this.renderer.render(ride.scene, ride.camera);
    }
    this.renderer.clippingPlanes = planes;
  }

  /** 3Dの絵（中から見るとき、指で見回す動きを受ける） */
  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** 3Dの枠（中から見るときの札を置く） */
  get frameElement(): HTMLElement {
    return this.host;
  }

  /** 映画のような描画の品質の段階（0〜3。重い端末では自動で下がる） */
  get cinemaLevel(): CinemaLevel | null {
    return this.cinemaOn && this.cinema ? this.cinema.quality : null;
  }

  setCinemaLevel(level: CinemaLevel): void {
    this.cinema?.setLevel(level);
    this.dirty = true;
  }

  /** 床（null で外す）。映画のような描画の間だけ見える */
  private setFloor(spec: { y: number; center: THREE.Vector3; radius: number } | null): void {
    this.floorSpec = spec;
    if (this.cinemaOn) this.cinema?.setFloor(spec);
    this.dirty = true;
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    if (this.cinemaOn && this.cinema) this.cinema.setSize(width, height);
    this.resizeRide();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private frame(): void {
    const now = performance.now();
    if (this.tween) {
      const t = Math.min(1, (performance.now() - this.tween.start) / this.tween.duration);
      const ease = 1 - (1 - t) ** 3;
      const { from, to } = this.tween;
      this.controls.target.lerpVectors(from[0], to[0], ease);
      // 体のまわりを回り込んで移る（まっすぐ移ると、前から後ろへ行くときに体の中を通り抜ける。src/orbit-path.ts）
      if (t === 1) this.camera.position.copy(to[1]);
      else this.camera.position.fromArray(orbitBetween(from[1].clone().sub(from[0]).toArray(), to[1].clone().sub(to[0]).toArray(), ease)).add(this.controls.target);
      if (t === 1) this.tween = null;
      this.dirty = true;
    }
    if (this.controls.update()) this.dirty = true;
    // 設定で目印を出し入れしたとき・問題で隠したときも描き直す
    if (this.compassShown !== (preferences.compass && !this.compassHidden)) this.dirty = true;
    this.animateMotion();
    if (this.onTick) {
      this.onTick(now);
      this.dirty = true;
    }
    // 3Dを隠している間（iPad の縦で3Dを使わない画面。styles.css の stage-folded）は描かない。dirty は残し、出したときに描く
    if (!this.host.clientWidth) return;
    if (!this.dirty) {
      // 止まったら、動かしている間だけ下げていた画素の細かさを戻して描き直す
      if (this.renderer.getPixelRatio() >= this.fullRatio || now - this.lastRender < 250) return;
      this.setRatio(this.fullRatio);
    } else if (now - this.lastRender < 100) {
      // 続けて描いている（回している）間の間隔を測る。平均で 30ms を超える端末では、動かしている間の細かさを下げる
      this.frameGap = this.frameGap * 0.9 + (now - this.lastRender) * 0.1;
      if (this.frameGap > 30 && this.renderer.getPixelRatio() > 1) this.setRatio(Math.max(1, this.fullRatio * 0.6));
    }
    this.dirty = false;
    this.lastRender = now;
    if (this.ride) {
      this.renderRide(this.ride);
      return;
    }
    this.spotUniforms.spotPixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.host.clientHeight;
    if (this.cinemaOn && this.cinema) {
      try {
        this.cinema.render();
      } catch {
        // 後処理で描けなかったら、この画面の間は後処理をやめて今までどおり描く
        this.cinema.setLevel(0);
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.renderer.render(this.scene, this.camera);
      if (this.markOverlay.active) this.markOverlay.render(this.renderer, this.camera);
    }
    this.placeLabel();
    this.placeMarks();
    this.placeTags();
    this.placeCompass();
  }

  private makeCompass(): { box: HTMLDivElement; svg: SVGSVGElement; caption: HTMLSpanElement } {
    const box = document.createElement("div");
    box.className = "stage-compass";
    box.setAttribute("role", "img");
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "-1 -1 2 2");
    svg.setAttribute("aria-hidden", "true");
    const caption = document.createElement("span");
    caption.className = "stage-compass-caption";
    box.append(svg, caption);
    return { box, svg, caption };
  }

  /**
   * 向きの目印を今のカメラの向きに合わせる。小さな人を正射影で描き（奥の線ほど薄く）、6つの字は、その向きが画面の上で指す方の縁に置く
   * （手前・奥を向く字は消える）。下に、カメラが体のどちら側にあるか（「右前から見ている」）
   */
  private placeCompass(): void {
    const show = preferences.compass && !this.compassHidden;
    this.compassShown = show;
    this.compass.box.hidden = !show;
    if (!show) return;
    const e = this.camera.matrixWorld.elements;
    // 寝た姿勢では、目印の人も体と同じ向きに（カメラの向きを体の座標に戻す）
    const lying = this.kinetic ? this.kinetic.posture.clone().invert() : null;
    const [right, up, toward] = [0, 4, 8].map((k): Vec3 => {
      const v = new THREE.Vector3(e[k], e[k + 1], e[k + 2]);
      return (lying ? v.transformDirection(lying) : v).toArray() as Vec3;
    });
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const scale = 0.66;
    const at = (p: Vec3) => [dot(p, right) * scale, -dot(p, up) * scale, dot(p, toward)] as const;
    const parts: { depth: number; node: SVGElement }[] = [];
    const torso = document.createElementNS(SVG, "polygon");
    torso.setAttribute("points", hull(COMPASS_TORSO.map((p) => at(p))).map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" "));
    torso.setAttribute("class", "compass-torso");
    parts.push({ depth: 0, node: torso });
    for (const line of COMPASS_FIGURE) {
      const [x1, y1, d1] = at(line.from), [x2, y2, d2] = at(line.to);
      const node = document.createElementNS(SVG, "line");
      for (const [key, value] of [["x1", x1], ["y1", y1], ["x2", x2], ["y2", y2]] as const) node.setAttribute(key, value.toFixed(3));
      node.setAttribute("class", `compass-${line.side}`);
      const depth = (d1 + d2) / 2;
      node.setAttribute("opacity", (depth < 0 ? 0.45 : 1).toString());
      parts.push({ depth, node });
    }
    const [hx, hy, hd] = at(COMPASS_HEAD);
    const head = document.createElementNS(SVG, "circle");
    head.setAttribute("cx", hx.toFixed(3));
    head.setAttribute("cy", hy.toFixed(3));
    head.setAttribute("r", (0.14 * scale).toFixed(3));
    head.setAttribute("class", "compass-head");
    parts.push({ depth: hd, node: head });
    parts.sort((a, b) => a.depth - b.depth);
    const words = COMPASS_WORDS.flatMap(([word, v]) => {
      const x = dot(v, right), y = -dot(v, up);
      const length = Math.hypot(x, y);
      if (length < 0.35) return [];
      const text = document.createElementNS(SVG, "text");
      text.setAttribute("x", ((x / length) * 0.8).toFixed(3));
      text.setAttribute("y", ((y / length) * 0.8).toFixed(3));
      text.setAttribute("opacity", Math.min(1, (length - 0.35) / 0.35).toFixed(2));
      text.setAttribute("class", word === "右" ? "compass-word compass-right" : "compass-word");
      text.textContent = word;
      return [text];
    });
    const ring = document.createElementNS(SVG, "circle");
    ring.setAttribute("r", "0.98");
    ring.setAttribute("class", "compass-ring");
    this.compass.svg.replaceChildren(ring, ...parts.map((part) => part.node), ...words);
    // カメラのある側。いちばん強い向きと、その 0.38 倍を超える向きをつなげる（右前・左後ろ上 など）
    const strongest = Math.max(...toward.map(Math.abs));
    const from = COMPASS_SIDES.flatMap(([plus, minus, axis, sign]) => {
      const value = toward[axis] * sign;
      return Math.abs(value) >= 0.38 && Math.abs(value) >= strongest * 0.38 ? [value > 0 ? plus : minus] : [];
    }).join("");
    this.compass.caption.textContent = `${from}から見ている`;
    this.compass.box.setAttribute("aria-label", `向き: ${from}から見ている`);
  }

  /**
   * 図（D）の番号の札を置く。札は番号の点の重心から外へ少し離し、点と引き出し線でつなぐ（教科書の図のように）。
   * 骨の裏に回った点（面の向きがカメラと反対）の札は薄くする。
   */
  private placeMarks(): void {
    const marks = this.drawing?.marks;
    if (!marks?.length) return;
    const { clientWidth: width, clientHeight: height } = this.host;
    const screen = marks.map((mark) => {
      const p = mark.at.clone().project(this.camera);
      return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height, behind: p.z > 1 };
    });
    const cx = screen.reduce((sum, p) => sum + p.x, 0) / screen.length;
    const cy = screen.reduce((sum, p) => sum + p.y, 0) / screen.length;
    const tags = screen.map(({ x, y }) => {
      const angle = Math.hypot(x - cx, y - cy) > 1 ? Math.atan2(y - cy, x - cx) : 0;
      return { x: x + Math.cos(angle) * 24, y: y + Math.sin(angle) * 24 };
    });
    // 重なった札は押し離す（近い部位が集まる骨の端で番号が読めるように）
    const gap = 23;
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < tags.length; i++) {
        for (let j = i + 1; j < tags.length; j++) {
          const dx = tags[j].x - tags[i].x, dy = tags[j].y - tags[i].y;
          const d = Math.hypot(dx, dy);
          if (d >= gap) continue;
          const [ux, uy] = d > 0.1 ? [dx / d, dy / d] : [Math.cos(i + j), Math.sin(i + j)];
          const push = (gap - d) / 2;
          tags[i].x -= ux * push; tags[i].y -= uy * push;
          tags[j].x += ux * push; tags[j].y += uy * push;
        }
      }
    }
    for (const [i, mark] of marks.entries()) {
      const { x, y, behind } = screen[i];
      // 札は3Dの枠の内側に収める（骨の端の部位で札が外に出ないように）
      const tag = { x: Math.min(width - 13, Math.max(13, tags[i].x)), y: Math.min(height - 13, Math.max(13, tags[i].y)) };
      mark.tag.style.transform = `translate(${tag.x}px, ${tag.y}px)`;
      // 引き出し線は点から札の縁まで
      mark.line.style.width = `${Math.max(0, Math.hypot(tag.x - x, tag.y - y) - 10)}px`;
      mark.line.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(tag.y - y, tag.x - x)}rad)`;
      // 輪郭の上の点（面がカメラに垂直）は見えているので、はっきり裏を向いたときだけ
      const facingAway = !!mark.n && mark.n.dot(this.camera.position.clone().sub(mark.at).normalize()) < -0.45;
      mark.tag.classList.toggle("back", behind || facingAway);
      mark.line.classList.toggle("back", behind || facingAway);
    }
  }

  /** 語の形の真ん中と大きさ。臓器の場面では、場面の箱に入っている所だけで測る（腕神経叢の場面の正中神経など、箱の外は描かれないので） */
  private shownExtent(term: { center: Vec3; radius: number; elements: string[] }): { center: THREE.Vector3; radius: number; box?: THREE.Box3 } {
    const whole: { center: THREE.Vector3; radius: number; box?: THREE.Box3 } = { center: new THREE.Vector3(...term.center), radius: term.radius };
    if (!this.organ) return whole;
    const box = new THREE.Box3();
    let cut = false;
    for (const id of term.elements) {
      const mesh = this.meshes.get(id);
      if (!mesh) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const own = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
      if (!this.organ.box.containsBox(own)) cut = true;
      own.intersect(this.organ.box);
      if (!own.isEmpty()) box.union(own);
    }
    if (box.isEmpty()) return whole;
    return cut ? { center: box.getCenter(new THREE.Vector3()), radius: box.getSize(new THREE.Vector3()).length() / 2, box } : { ...whole, box };
  }

  /** 名札を付ける形を囲む点（体の座標）。画面での上の端・下の端を測るのに使う */
  private labelPoints(): THREE.Vector3[] | null {
    const boxes = (ids: string[], visible: boolean) => {
      const box = new THREE.Box3();
      for (const id of ids) {
        const mesh = this.meshes.get(id);
        if (!mesh || (visible && !this.isVisible(mesh))) continue;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const own = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
        if (this.organ && !visible) own.intersect(this.organ.box);
        if (!own.isEmpty()) box.union(own);
      }
      if (box.isEmpty()) return null;
      const { min, max } = box;
      return [box.getCenter(new THREE.Vector3()), ...[min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new THREE.Vector3(x, y, z))))];
    };
    // 3D模型: 部品の今の位置（動かした・分解した所）の、見えている部分
    if (this.labelElements) return boxes(this.labelElements, true);
    if (!this.labelTerm || !this.index) return null;
    const term = termById.get(this.labelTerm);
    if (this.labelTerm === this.figureTerm && this.figureAnchor && this.figureTail) {
      return [this.figureAnchor.clone().lerp(this.figureTail, 0.5), this.figureAnchor.clone(), this.figureTail.clone()];
    }
    const single = this.labelTerm === this.figureTerm && this.figureAnchor ? this.figureAnchor.toArray() : term?.region?.view.target;
    if (single) return [new THREE.Vector3(...single)];
    const pin = pins[this.labelTerm];
    if (pin) {
      const extent = extentOf(this.labelTerm) ?? pin.region ?? { c: pinCenter(pin), r: pinSpread(pin) + pin.r };
      const at = new THREE.Vector3(...extent.c);
      const up = new THREE.Vector3(0, extent.r, 0).applyQuaternion(this.camera.quaternion);
      return [at, at.clone().add(up), at.clone().sub(up)];
    }
    const entry = this.index.terms[this.labelTerm];
    if (!entry) return null;
    return [this.shownExtent(entry).center, ...(boxes(entry.elements, false)?.slice(1) ?? [])];
  }

  /** 名札は、指した形に重ねず、形の上（入らなければ下）に置く。形が画面いっぱいなら画面の上の方に置く */
  private placeLabel(): void {
    if (this.label.hidden) return;
    const points = this.labelPoints();
    if (!points) {
      this.label.style.opacity = "0";
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!this.labelSize?.[0]) this.labelSize = [this.label.offsetWidth, this.label.offsetHeight];
    const [w, h] = this.labelSize;
    const [center, ...rest] = points.map((point) => point.project(this.camera));
    const y = (point: THREE.Vector3) => ((1 - point.y) / 2) * height;
    const ends = (rest.length ? rest : [center]).filter((point) => point.z <= 1).map(y);
    const top = Math.min(...ends, y(center)), bottom = Math.max(...ends, y(center));
    const { above, below } = labelSpot(top, bottom, h, height, Math.max(LABEL_BOTTOM, this.modelInset.bottom));
    const x = THREE.MathUtils.clamp(((center.x + 1) / 2) * width, w / 2 + 6, Math.max(w / 2 + 6, width - w / 2 - 6));
    this.label.style.transform = `translate(${x}px, ${above ?? below}px)`;
    this.label.classList.toggle("below", above === undefined);
    // 形が画面いっぱいで札が形に重なるときは、しっぽを出さない
    this.label.classList.toggle("tail", above === undefined ? true : above <= top);
    this.label.style.opacity = center.z > 1 ? "0" : "1";
  }
}

/** 名札と形のあいだ・画面の上のボタンの帯・下のボタンの帯の幅（px） */
const LABEL_GAP = 9, LABEL_TOP = 50, LABEL_BOTTOM = 58;

/** 名札の置き場所。above は札の下の端、below は札の上の端の高さ（px。どちらか1つ） */
export function labelSpot(top: number, bottom: number, label: number, height: number, under = LABEL_BOTTOM): { above?: number; below?: number } {
  const above = top - LABEL_GAP;
  if (above - label >= LABEL_TOP) return { above: Math.min(above, height - under) };
  if (bottom + LABEL_GAP + label <= height - under) return { below: Math.max(bottom + LABEL_GAP, LABEL_TOP) };
  return { above: LABEL_TOP + label };
}
