import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { Polyline } from "../motions";
import type { Dots } from "../viewer";
import { clear, plastic, slab, smoothLoop, smoothstep, type P2 } from "./common";
import type { SchematicModel, SchematicTagSpec } from "./schematic";

/**
 * 動きの図鑑「ものを飲み込む（嚥下）」の模型（docs/動きの図鑑.md「動きを増やす」）。頭と首を正中で切った断面（矢状断）を、
 * 右から見た教科書の模式図にならって立体の板にした作り物（cm。a＝前、y＝上の平面に作り、x の向きに厚みをつける）。
 * 準備期・口腔期（舌が食塊を後ろへ送る）→ 咽頭期（嚥下反射: 軟口蓋が鼻咽頭をふさぎ、舌骨と喉頭が前上へ動き、喉頭蓋が倒れ、
 * 声門が閉じ、咽頭収縮筋が絞り、食道入口部が開く。この間は息が止まる）→ 食道期（蠕動で胃へ）→ 息を吐いて呼吸に戻る、を1周で見せる。
 * 「誤嚥」を選ぶと、喉頭が十分に上がらず喉頭蓋・声門が閉じきらないため、食塊の一部が気管へ入り、むせる（咳で出す）。
 * 時間は順番が分かるように引き延ばした模式（実際の咽頭期は 0.5〜1 秒、食道を通るのは数秒）
 */

export const SWALLOW_SPANS = [
  { key: "prep", from: 0, to: 0.12 },
  { key: "oral", from: 0.12, to: 0.27 },
  { key: "trigger", from: 0.27, to: 0.37 },
  { key: "pharyngeal", from: 0.37, to: 0.52 },
  { key: "esophageal", from: 0.52, to: 0.86 },
  { key: "breathe", from: 0.86, to: 1 },
];

/** u の時点の動きの大きさ（0〜1）: 舌の先・舌の山の位置・舌根・軟口蓋・喉頭の挙上・喉頭蓋・声門・食道入口部・息 */
export function swallowState(u: number) {
  const tip = smoothstep(0.12, 0.18, u) * (1 - smoothstep(0.5, 0.6, u));
  const hump = smoothstep(0.14, 0.32, u); // 舌の山が前 → 後ろへ
  const humpOn = smoothstep(0.13, 0.17, u) * (1 - smoothstep(0.42, 0.5, u));
  const base = smoothstep(0.3, 0.4, u) * (1 - smoothstep(0.5, 0.6, u));
  const velum = smoothstep(0.24, 0.32, u) * (1 - smoothstep(0.5, 0.58, u));
  const elevate = smoothstep(0.29, 0.37, u) * (1 - smoothstep(0.5, 0.6, u));
  const epiglottis = smoothstep(0.35, 0.4, u) * (1 - smoothstep(0.5, 0.57, u));
  const glottis = smoothstep(0.3, 0.34, u) * (1 - smoothstep(0.52, 0.56, u));
  const ues = smoothstep(0.38, 0.41, u) * (1 - smoothstep(0.5, 0.53, u));
  // 息: 準備期・口腔期はふつうの呼吸、嚥下反射から食塊が食道へ入るまで止まる（嚥下性無呼吸）、そのあと吐いてから吸う
  // 喉頭蓋が起き上がって空気の道が開いてから、息を再開する
  const apnea = smoothstep(0.26, 0.29, u) * (1 - smoothstep(0.57, 0.6, u));
  // 息の流れ（正＝吸う・負＝吐く）。嚥下が終わった 0.58 から次の周の 0.27 まで（1周をまたいでつながる）を、吐く → 吸う → 吐く の1回半の波にする。
  // 両端で 0 になるので、止まる所・再開する所・1周の境目で流れが跳ばない（嚥下はふつう吐く途中で起こり、終わると吐いて再開する）
  const resume = (((u - 0.58) % 1) + 1) % 1;
  const breath = resume < 0.69 ? -Math.sin(3 * Math.PI * (resume / 0.69)) : 0;
  return { tip, hump, humpOn, base, velum, elevate, epiglottis, glottis, ues, apnea, breath };
}

/** 食塊の位置（a, y）と、細長さ（1＝丸い）。esophagus は食道の中にいるか */
const BOLUS_PATH: [number, number, number][] = [
  // [u, a, y]
  [0, 2.7, 4.35], [0.12, 2.7, 4.35], [0.2, 1.6, 4.25], [0.27, 0.4, 3.5], [0.33, -0.9, 2.2], [0.38, -1.35, 0.4],
  [0.43, -1.5, -3.2], [0.48, -1.45, -6.4], [0.53, -1.4, -8.2], [0.84, -1.4, -15.6], [0.86, -1.4, -16.4], [1, -1.4, -16.4],
];
/** BOLUS_PATH の a・y の、点ごとの傾き（単調な3次の曲線〈Fritsch–Carlson〉。止まる所・向きが変わる所は 0 で行き過ぎない） */
const BOLUS_SLOPES = [1, 2].map((c) => {
  const n = BOLUS_PATH.length;
  const d = BOLUS_PATH.slice(0, -1).map((p, k) => (BOLUS_PATH[k + 1][c] - p[c]) / (BOLUS_PATH[k + 1][0] - p[0]));
  const m = BOLUS_PATH.map((_, k) => (k === 0 || k === n - 1 ? 0 : d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2));
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) continue;
    const a = m[k] / d[k];
    const b = m[k + 1] / d[k];
    const r = a * a + b * b;
    if (r > 9) {
      const t = 3 / Math.sqrt(r);
      m[k] = t * a * d[k];
      m[k + 1] = t * b * d[k];
    }
  }
  return m;
});

/**
 * 食塊の位置（a, y）と、細長さ（1＝丸い）・見える大きさ（0〜1）。通る点のあいだを単調な3次の曲線でつなぐ
 * （点ごとに smoothstep でつなぐと、点を通るたびに止まりかけて、食塊が「進んでは止まる」動きに見えた）
 */
function bolusAt(u: number): { a: number; y: number; stretch: number; show: number } {
  let k = 0;
  while (k < BOLUS_PATH.length - 2 && u > BOLUS_PATH[k + 1][0]) k++;
  const [u0] = BOLUS_PATH[k];
  const [u1] = BOLUS_PATH[k + 1];
  const h = u1 - u0;
  const t = h > 0 ? Math.min(1, Math.max(0, (u - u0) / h)) : 0;
  const t2 = t * t;
  const t3 = t2 * t;
  const hermite = (c: 1 | 2) => {
    const m = BOLUS_SLOPES[c - 1];
    return (2 * t3 - 3 * t2 + 1) * BOLUS_PATH[k][c] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * BOLUS_PATH[k + 1][c] + (t3 - t2) * h * m[k + 1];
  };
  const stretch = 1 + 0.9 * smoothstep(0.34, 0.4, u) * (1 - smoothstep(0.84, 0.86, u));
  // 1周の初めに口の中で大きくなって現れ、胃へ入ると小さくなって消える
  return { a: hermite(1), y: hermite(2), stretch, show: smoothstep(0, 0.012, u) * (1 - smoothstep(0.85, 0.87, u)) };
}

const DEPTH = 3.2;

/** 板（a, y の輪郭を x の厚みに）。毎コマ形を作り直せる */
class Plate {
  readonly mesh: THREE.Mesh;
  constructor(parent: THREE.Object3D, material: THREE.Material, pick: string, private readonly depth = DEPTH) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.userData.pick = pick;
    parent.add(this.mesh);
  }
  set(outline: P2[]): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = slab(outline, [], this.depth, 0.18);
  }
}

export function buildSwallow(): SchematicModel {
  // 板は a（前）・y（上）の平面に作り、y 軸のまわりに -90° 回して a を体の前（+z）、厚みを左右（x）にする
  const root = new THREE.Group();
  const plane = new THREE.Group();
  plane.rotation.y = -Math.PI / 2;
  root.add(plane);
  const tags: SchematicTagSpec[] = [];
  const tag = (key: string, text: string, kind: string, at: [number, number], note?: string, only?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at: toWorld(at[0], at[1], 1.8), note, only, minor: ["hard-palate", "nasal", "spine", "trachea"].includes(key) };
    tags.push(t);
    return t;
  };

  // ---------------------------------------------------------------- 形の材質
  const bone = plastic("#efe6d6");
  const cartilage = plastic("#dccfae");
  const mucosa = plastic("#d47a7a", { roughness: 0.55 });
  const muscle = plastic("#c15f5f", { roughness: 0.6 });
  const tongueMat = plastic("#d86c6c", { roughness: 0.5 });
  const skin = clear("#f6dccf", 0.05);

  // 輪郭（顔と首。うすく）
  const profile = new Plate(plane, skin, "skin", DEPTH * 3.2);
  profile.set(smoothLoop([[8.2, 7.2], [7.0, 10.5], [3.6, 13.4], [-2.4, 14.4], [-7.6, 12.4], [-9.4, 6], [-8.6, -2], [-7.4, -17], [4.2, -17], [4.2, -6.4], [5.2, -2.2], [7.4, -0.6], [7.8, 1.6], [7.2, 3.0], [8.0, 4.6], [9.4, 6.6]], 80));
  profile.mesh.position.z = 0;
  // 頸椎（椎体）
  for (let k = 0; k < 7; k++) {
    const y = 6.4 - k * 2.9;
    const v = new Plate(plane, bone, "cervical-vertebrae");
    v.set([[-3.9, y + 1.1], [-5.9, y + 1.1], [-5.9, y - 1.1], [-3.9, y - 1.1]]);
  }
  // 硬口蓋（鼻腔の床・口の天井）と上の歯
  new Plate(plane, bone, "hard-palate").set(smoothLoop([[6.2, 5.6], [3.6, 5.5], [0.8, 5.25], [0.6, 4.7], [3.6, 4.85], [6.2, 4.9]], 40));
  new Plate(plane, bone, "teeth").set([[6.3, 4.9], [5.6, 4.9], [5.7, 3.6], [6.4, 3.6]]);
  // 下顎（オトガイと体。舌の下）
  new Plate(plane, bone, "mandible").set(smoothLoop([[6.6, 3.2], [7.0, 0.2], [5.4, -1.0], [2.6, -0.6], [2.4, 0.1], [5.0, -0.2], [5.8, 0.8], [5.8, 3.2]], 50));
  // 鼻腔の天井と鼻咽頭の後ろ（咽頭の上の壁）
  new Plate(plane, mucosa, "nasal-cavity").set(smoothLoop([[7.2, 9.2], [3.2, 10.4], [-1.0, 10.2], [-3.2, 8.6], [-3.4, 7.8], [-1.2, 9.2], [3.0, 9.6], [7.0, 8.6]], 50));

  // ---------------------------------------------------------------- 動く板
  const tongue = new Plate(plane, tongueMat, "tongue");
  const velum = new Plate(plane, mucosa, "soft-palate");
  const back = new Plate(plane, muscle, "pharynx");
  const front = new Plate(plane, muscle, "esophagus");
  const epiglottis = new Plate(plane, cartilage, "epiglottis", DEPTH * 0.8);
  const hyoid = new Plate(plane, bone, "hyoid-bone", DEPTH * 1.4);
  const thyroid = new Plate(plane, cartilage, "thyroid-cartilage");
  const cricoid = new Plate(plane, cartilage, "cricoid-cartilage");
  const arytenoid = new Plate(plane, mucosa, "larynx");
  const folds = new Plate(plane, plastic("#e8d6c4"), "vocal-fold", DEPTH * 0.8);
  const trachea = new Plate(plane, clear("#dccfae", 0.75), "trachea");
  const bolusMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), plastic("#e8b450", { roughness: 0.35 }));
  bolusMesh.userData.pick = "bolus";
  plane.add(bolusMesh);
  const cough = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), clear("#ff6b6b", 0.35, { emissive: "#5a0a0a" }));
  cough.visible = false;
  plane.add(cough);

  // ---------------------------------------------------------------- 札
  tag("tongue", "舌", "organ", [3.4, 2.4]);
  tag("hard-palate", "硬口蓋", "note", [3.6, 6.1]);
  const velumTag = tag("soft-palate", "軟口蓋", "valve", [0, 3.4]);
  tag("nasal", "鼻腔", "note", [3.2, 8.1]);
  const pharynxTag = tag("pharynx", "咽頭", "vessel", [-2.2, 3.4]);
  const epiTag = tag("epiglottis", "喉頭蓋", "valve", [0.3, 0.8]);
  const hyoidTag = tag("hyoid", "舌骨", "chamber", [1.8, -1.4]);
  const larynxTag = tag("larynx", "喉頭（声門）", "chamber", [1.0, -4.6]);
  tag("trachea", "気管", "vessel", [1.4, -10]);
  const uesTag = tag("ues", "食道入口部（輪状咽頭筋）", "valve", [-1.4, -6.6]);
  tag("esophagus", "食道", "vessel", [-1.4, -12]);
  const bolusTag = tag("bolus", "食塊", "tracer", [2.8, 4.7]);
  tag("spine", "頸椎", "note", [-4.9, -3]);
  const aspTag = tag("aspiration", "気管へ入る（誤嚥）", "tracer", [1.0, -6], undefined, "aspiration");
  const coughTag = tag("cough", "むせる（咳で出す）", "tracer", [1.2, -3], undefined, "aspiration");
  const breathTag = tag("breath", "息", "note", [1.0, -8.2]);

  // 空気の道（鼻から気管へ）と、誤嚥の粒の道（咽頭 → 喉頭 → 気管）
  const airPath = Polyline.of(([[7.4, 7.4], [4.0, 7.6], [0.4, 7.8], [-2.0, 6.4], [-1.8, 2.8], [-1.2, 0], [0.6, -2.4], [1.0, -4.4], [1.2, -7], [1.2, -12.5]] as P2[]).map(([a, y]) => [a, y, 0] as Vec3));
  const aspPath = Polyline.of(([[-1.3, 0.4], [-0.4, -1.6], [0.8, -3.6], [1.1, -6], [1.2, -9]] as P2[]).map(([a, y]) => [a, y, 0] as Vec3));
  const AIR = 34;
  const ASP = 10;
  const air = Array.from({ length: AIR }, (_, i) => (i + 0.37 * (i % 3)) / AIR);
  const tmp = new Float32Array(3);
  const v = new THREE.Vector3();

  function toWorld(a: number, y: number, x = 0): Vec3 {
    // plane の回転（y 軸のまわりに -90°）: 板の (a, y, z) → 体の (x = -z, y, z = a)
    return [-x, y, a];
  }

  return {
    root,
    tags,
    views: [["右から", [-1, 0.06, 0.05]], ["斜め", [-0.85, 0.25, 0.5]], ["のど", [-1, 0.06, 0.05], undefined, 1.7]],
    zoom: 1.08,
    dots: { capacity: AIR + ASP, radius: 0.0026, style: "plain" },
    options: { label: "飲み込み方", values: [{ value: "normal", label: "ふつう" }, { value: "aspiration", label: "誤嚥（喉頭が閉じきらない）" }], initial: "normal" },
    picks: {
      tongue: ["舌", "tongue"], "soft-palate": ["軟口蓋", "soft-palate"], "hard-palate": ["硬口蓋", "hard-palate"], pharynx: ["咽頭の後ろの壁（咽頭収縮筋）", "pharynx"],
      esophagus: ["食道", "esophagus"], epiglottis: ["喉頭蓋", "epiglottis"], "hyoid-bone": ["舌骨", "hyoid-bone"], "thyroid-cartilage": ["甲状軟骨", "thyroid-cartilage"],
      "cricoid-cartilage": ["輪状軟骨", "cricoid-cartilage"], larynx: ["喉頭", "larynx"], "vocal-fold": ["声帯（声門）", "vocal-fold"], trachea: ["気管", "trachea"],
      bolus: ["食塊（飲み込む食べ物）"], "cervical-vertebrae": ["頸椎", "cervical-vertebrae"], mandible: ["下顎骨", "mandible"], teeth: ["歯"], "nasal-cavity": ["鼻腔", "nasal-cavity"], skin: ["顔と首の輪郭"],
    },
    update(u: number, dt: number, ctx: { dots: Dots | null; option: string }) {
      const asp = ctx.option === "aspiration";
      const s = swallowState(u);
      const elev = s.elevate * (asp ? 0.45 : 1);
      const epi = s.epiglottis * (asp ? 0.35 : 1);
      const glot = s.glottis * (asp ? 0.2 : 1);
      const dA = 0.9 * elev;
      const dY = 2.0 * elev;
      const b = bolusAt(u);

      // 舌: 先が口蓋へ、山が前から後ろへ動いて食塊を押し、舌根が後ろへ
      const humpA = 4.4 - 4.2 * s.hump;
      const raise = (a: number) => s.humpOn * 1.1 * Math.exp(-(((a - humpA) / 1.0) ** 2));
      const tongueOutline: P2[] = [
        [5.6, 2.9 + 1.4 * s.tip], [4.6, 3.6 + 0.85 * s.tip + raise(4.6)], [3.6, 3.75 + raise(3.6)], [2.6, 3.65 + raise(2.6)], [1.6, 3.55 + raise(1.6)],
        [0.7 - 1.2 * s.base, 3.0 + raise(0.7)], [0.05 - 1.4 * s.base, 1.7 + 0.3 * dY], [-0.1 - 1.0 * s.base + dA * 0.4, 0.5 + 0.5 * dY],
        [0.7 + dA, -0.6 + 0.6 * dY], [2.6 + dA * 0.4, -0.5 + 0.3 * dY], [4.6, 0.4], [5.6, 2.0 + 0.6 * s.tip],
      ];
      tongue.set(smoothLoop(tongueOutline, 64));
      // 軟口蓋: 硬口蓋の後ろの端を軸に、垂れた所から後ろ上へ（鼻咽頭をふさぐ）
      const ang = THREE.MathUtils.degToRad(-125 - 50 * s.velum);
      const pivot: P2 = [0.8, 4.9];
      const dir: P2 = [Math.cos(ang), Math.sin(ang)];
      const nrm: P2 = [-dir[1], dir[0]];
      const len = 3.2;
      velum.set(smoothLoop([
        [pivot[0] + nrm[0] * 0.35, pivot[1] + nrm[1] * 0.35], [pivot[0] + dir[0] * len * 0.6 + nrm[0] * 0.42, pivot[1] + dir[1] * len * 0.6 + nrm[1] * 0.42],
        [pivot[0] + dir[0] * len, pivot[1] + dir[1] * len], [pivot[0] + dir[0] * len * 0.6 - nrm[0] * 0.42, pivot[1] + dir[1] * len * 0.6 - nrm[1] * 0.42],
        [pivot[0] - nrm[0] * 0.35, pivot[1] - nrm[1] * 0.35],
      ], 30));
      velumTag.at = toWorld(pivot[0] + dir[0] * len * 0.7, pivot[1] + dir[1] * len * 0.7, 1.8);

      // 咽頭の後ろの壁と食道の後ろの壁: 上から下へ絞る波（咽頭収縮筋）、食塊の所だけ開く。食道入口部は閉じていて、咽頭期だけ開く
      // 食道の前の壁は、食塊が食道へ入ると上の方まで開く
      const frontOpen = smoothstep(-5.0, -6.6, b.y);
      const R = 0.55 * (1 + 0.2 * (b.stretch - 1));
      // 食塊の所で壁が開く: 食塊が咽頭へ下りてくると開きはじめ、胃へ入ると閉じる（切りかえずに大きさで）
      const openWeight = b.show * (1 - smoothstep(0.4, 1.6, b.y));
      const open = (y: number) => (openWeight > 0 ? openWeight * R * Math.exp(-(((y - b.y) / (R * 1.6 * b.stretch)) ** 2)) : 0);
      // 咽頭収縮筋の絞る波: 咽頭期に起こり、食塊が胃へ入るとおさまる
      const wave = smoothstep(0.36, 0.39, u) * (1 - smoothstep(0.82, 0.86, u));
      const squeeze = (y: number) => wave * 0.9 * Math.exp(-(((y - (b.y + 1.5 * b.stretch)) / 0.9) ** 2));
      const backEdge = (y: number) => {
        const pharynx = -2.55;
        const eso = -1.5;
        const t = smoothstep(-5.2, -6.6, y);
        const base = pharynx + (eso - pharynx) * t;
        const uesOpen = s.ues * (asp ? 0.6 : 1) * 0.7 * Math.exp(-(((y + 6.2) / 0.9) ** 2));
        return base + squeeze(y) * (y < 6 ? 1 : 0) - open(y) - uesOpen;
      };
      const ys: number[] = [];
      for (let y = 8; y >= -16.5; y -= 0.35) ys.push(y);
      back.set([...ys.map((y): P2 => [backEdge(y), y]), [-3.4, -16.5], [-3.4, 8]]);
      // 食道の前の壁（気管の後ろ）: 輪状軟骨の下から
      const frontEdge = (y: number) => -1.3 + open(y) * (y < -5.6 ? 1 : frontOpen) + s.ues * (asp ? 0.6 : 1) * 0.5 * Math.exp(-(((y + 6.2) / 0.9) ** 2)) - squeeze(y) * (y < -6 ? 0.8 : 0);
      const fys = ys.filter((y) => y <= -5.8 + dY * 0.4);
      front.set([...fys.map((y): P2 => [frontEdge(y), y]), [-0.2, -16.5], [-0.2, fys[0]]]);

      // 舌骨・喉頭（甲状軟骨・輪状軟骨・披裂部・声帯）・気管: 一緒に前上へ
      const m = (pts: P2[]) => pts.map(([a, y]): P2 => [a + dA, y + dY]);
      hyoid.set(smoothLoop(m([[0.6, -0.8], [1.9, -0.7], [2.1, -1.2], [0.7, -1.4]]), 20));
      thyroid.set(smoothLoop(m([[1.4, -1.9], [2.6, -2.3], [2.5, -4.6], [1.9, -4.8], [1.9, -2.6]]), 30));
      cricoid.set(smoothLoop(m([[0.2, -4.9], [2.2, -5.0], [2.1, -6.1], [0.2, -6.4], [-0.25, -5.6]]), 30));
      arytenoid.set(smoothLoop(m([[-0.3, -2.0], [0.2, -2.2], [0.1, -4.7], [-0.5, -4.6]]), 24));
      // 声門: 閉じると声帯が真ん中で合わさる
      const gap = 0.55 * (1 - glot);
      folds.set(m([[0.15, -4.25], [1.0 - gap, -4.4], [0.15, -4.55]]));
      trachea.set(m([[0.35, -6.4], [2.0, -6.4], [2.0, -16.5 - dY], [0.35, -16.5 - dY]]));
      // 喉頭蓋: 付け根（甲状軟骨の内側）を軸に、立った所から後ろ下へ倒れて喉頭の入口をふさぐ
      const eBase: P2 = [1.1 + dA, -2.3 + dY];
      const eAng = THREE.MathUtils.degToRad(103 + 92 * epi);
      const eDir: P2 = [Math.cos(eAng), Math.sin(eAng)];
      const eN: P2 = [-eDir[1], eDir[0]];
      const eLen = 3.4;
      epiglottis.set(smoothLoop([
        [eBase[0] + eN[0] * 0.15, eBase[1] + eN[1] * 0.15], [eBase[0] + eDir[0] * eLen * 0.55 + eN[0] * 0.32, eBase[1] + eDir[1] * eLen * 0.55 + eN[1] * 0.32],
        [eBase[0] + eDir[0] * eLen, eBase[1] + eDir[1] * eLen], [eBase[0] + eDir[0] * eLen * 0.55 - eN[0] * 0.22, eBase[1] + eDir[1] * eLen * 0.55 - eN[1] * 0.22],
        [eBase[0] - eN[0] * 0.15, eBase[1] - eN[1] * 0.15],
      ], 30));
      epiTag.at = toWorld(eBase[0] + eDir[0] * eLen * 0.75, eBase[1] + eDir[1] * eLen * 0.75, 1.8);
      hyoidTag.at = toWorld(1.8 + dA, -1.4 + dY, 1.8);
      hyoidTag.note = elev > 0.3 ? "前上へ" : undefined;
      larynxTag.at = toWorld(1.0 + dA, -4.4 + dY, 1.8);
      larynxTag.note = glot > 0.5 ? "声門が閉じる" : undefined;
      velumTag.note = s.velum > 0.5 ? "鼻へ行く道をふさぐ" : undefined;
      uesTag.note = s.ues > 0.3 ? "開く" : "閉じている";
      pharynxTag.note = wave > 0 && b.y > -6 ? "上から絞る" : undefined;

      // 食塊
      bolusMesh.visible = b.show > 0.02;
      v.set(b.a, b.y, 0);
      bolusMesh.position.copy(v);
      bolusMesh.scale.set(b.show / Math.sqrt(b.stretch), 0.62 * b.stretch * b.show, DEPTH * 0.36 * b.show);
      bolusTag.at = toWorld(b.a, b.y, 1.8);

      // 誤嚥: 食塊の一部が喉頭から気管へ入り、咳で押し戻される
      const aspIn = asp ? smoothstep(0.39, 0.47, u) * (1 - smoothstep(0.56, 0.64, u)) : 0;
      const coughing = asp && u > 0.55 && u < 0.68;
      cough.visible = coughing;
      if (coughing) {
        const t = (u - 0.55) / 0.13;
        cough.position.set(1.0 + dA, -3 + 6 * t, 0);
        cough.scale.setScalar(2.2 * Math.sin(Math.PI * t));
      }

      // 粒: 息（鼻 → 気管。吸うと下へ・吐くと上へ。嚥下の間は止まる）と、誤嚥した食べ物
      const dots = ctx.dots;
      if (dots) {
        const flowing = (1 - s.apnea) * Math.abs(s.breath);
        for (let i = 0; i < AIR; i++) {
          air[i] = (air[i] + (Math.sign(s.breath) * flowing * Math.min(dt, 0.1) * 0.9 + 1)) % 1;
          airPath.at(air[i] * airPath.length, tmp);
          const p = toWorld(tmp[0] + (tmp[1] < -2 ? dA : 0), tmp[1] + (tmp[1] < -2 ? dY : 0), 0);
          dots.position.set([p[0] * 0.01, p[1] * 0.01, p[2] * 0.01], i * 3);
          // 吸う（水色）・吐く（灰色）の色と大きさを、流れに合わせてなめらかに（流れが止まると小さくなって消える）
          const inhale = smoothstep(-0.15, 0.15, s.breath);
          dots.color.set([0.62 - 0.2 * inhale, 0.66 + 0.12 * inhale, 0.72 + 0.26 * inhale], i * 3);
          dots.size[i] = smoothstep(0.02, 0.14, flowing);
          dots.glow[i] = 0;
        }
        for (let j = 0; j < ASP; j++) {
          const k = AIR + j;
          const f = Math.min(1, aspIn * (0.4 + 0.6 * ((j * 37) % 10) / 10)) * (coughing ? 1 - (u - 0.55) / 0.13 : 1);
          aspPath.at(f * aspPath.length, tmp);
          const p = toWorld(tmp[0] + dA * 0.6, tmp[1] + dY * 0.6, ((j % 3) - 1) * 0.5);
          dots.position.set([p[0] * 0.01, p[1] * 0.01, p[2] * 0.01], k * 3);
          dots.color.set([0.95, 0.66, 0.2], k * 3);
          dots.size[k] = asp ? 1.3 * smoothstep(0, 0.08, aspIn) : 0;
          dots.glow[k] = 0;
        }
      }
      aspTag.at = toWorld(1.4 + dA * 0.6, -6.6 + dY * 0.6, 1.8);
      aspTag.text = aspIn > 0.1 ? "気管へ入る（誤嚥）" : "";
      coughTag.text = coughing ? "むせる（咳で出す）" : "";
      breathTag.note = s.apnea > 0.5 ? "止まる（嚥下性無呼吸）" : s.breath > 0.15 ? "吸う" : s.breath < -0.15 ? "吐く" : undefined;
      return { count: AIR + ASP };
    },
  };
}
