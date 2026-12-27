import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { arrow, clear, growArrows, plastic, smoothstep } from "./common";
import labyrinth from "./labyrinth.json";
import type { SchematicModel, SchematicTagSpec } from "./schematic";

/**
 * 動きの図鑑「頭を回すと（半規管）」の模型（docs/動きの図鑑.md・docs/使えそうな素材とUI.md の①）。
 * 透かした頭の中に、実測の平均の形の内耳（IE-Map。scripts/ear/vestibular.mjs）を約5倍にして左右に置き、
 * 回転いすの1回（止まっている → 回り始める → 同じ速さで回り続ける → 止まる → 落ち着く）を見せる。
 * カメラは頭といっしょに回るので、外の輪（まわりの景色）が反対に回って見える。
 * どの管がどれだけ働くかは、頭の回転の軸と、管ごとの興奮する軸（計測の平均）の内積で決める。
 * クプラの傾きは、頭の回る速さの変化に押され、もとへ戻ろうとする1次のモデル（時間は縮めてある）
 */

export const VESTIBULAR_SPANS = [
  { key: "rest", from: 0, to: 0.1 },
  { key: "start", from: 0.1, to: 0.24 },
  { key: "steady", from: 0.24, to: 0.56 },
  { key: "stop", from: 0.56, to: 0.7 },
  { key: "after", from: 0.7, to: 1 },
];
/** クプラがもとへ戻る速さ（1周を1とした時定数。実際の時間より縮めた） */
const TAU = 0.1;

/** 頭の回る速さ（0〜1） */
export const headSpeed = (u: number): number => smoothstep(0.1, 0.22, u) * (1 - smoothstep(0.56, 0.68, u));

const STEPS = 500;
const CUPULA = (() => {
  const values = new Float32Array(STEPS + 1);
  let x = 0;
  // 2周目を使う（1周目の終わりの残りから始める）
  for (let lap = 0; lap < 2; lap++) for (let i = 0; i <= STEPS; i++) {
    values[i] = x;
    if (i < STEPS) x = x * Math.exp(-1 / STEPS / TAU) + headSpeed((i + 1) / STEPS) - headSpeed(i / STEPS);
  }
  const peak = values.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return values.map((v) => v / peak);
})();
/** クプラの傾き（−1〜1。プラスは回り始めと同じ側） */
export function cupula(u: number): number {
  const at = Math.min(1, Math.max(0, u)) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(at));
  return CUPULA[i] + (CUPULA[i + 1] - CUPULA[i]) * (at - i);
}

export type CanalName = "anterior" | "posterior" | "lateral";
type Side = "right" | "left";
const CANALS: CanalName[] = ["anterior", "posterior", "lateral"];
const JA: Record<CanalName, string> = { anterior: "前半規管", posterior: "後半規管", lateral: "外側半規管" };

/** 頭の回し方: 軸（右ねじの向き。x＝体の左・y＝上・z＝前）と、拡大して見せる管 */
export const TURNS: Record<string, { label: string; axis: Vec3; focus: [Side, CanalName] }> = {
  left: { label: "左へ", axis: [0, 1, 0], focus: ["left", "lateral"] },
  right: { label: "右へ", axis: [0, -1, 0], focus: ["left", "lateral"] },
  forward: { label: "うなずく向き", axis: [1, 0, 0], focus: ["left", "anterior"] },
  tilt: { label: "左へかしげる向き", axis: [0, 0, -1], focus: ["left", "posterior"] },
};

/** その回転で、その管がどれだけ興奮するか（−1〜1。マイナスは抑制）。左の耳の軸は、右の軸を左右に反転したもの */
export function canalDrive(axis: Vec3, side: Side, canal: CanalName): number {
  const [x, y, z] = labyrinth.canals[canal].axis;
  const n = side === "right" ? [x, y, z] : [x, -y, -z];
  return axis[0] * n[0] + axis[1] * n[1] + axis[2] * n[2];
}

/** 0.01mm の整数 → 模型の cm（約5倍に拡大） */
const K = 0.0054;
const EAR = 5.6;
const FLUID = 16;

function geometry(mesh: { p: number[]; f: number[] }, side: Side): THREE.BufferGeometry {
  const s = side === "left" ? -1 : 1;
  const position = new Float32Array(mesh.p.length);
  for (let i = 0; i < mesh.p.length; i += 3) {
    position[i] = mesh.p[i] * K * s;
    position[i + 1] = mesh.p[i + 1] * K;
    position[i + 2] = mesh.p[i + 2] * K;
  }
  const index = new Uint32Array(mesh.f);
  // 左右を反転すると面の向きが裏返るので、三角形の順を入れ替える
  if (side === "left") for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(position, 3));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeVertexNormals();
  return out;
}

const REST = new THREE.Color("#d8c9ae");
const EXCITED = new THREE.Color("#ff4b26");
const INHIBITED = new THREE.Color("#3f5fb8");
/** 拡大した膨大部（頭の右うしろの横に置く） */
const INSET: Vec3 = [-22.5, 0, 0];
/** まわりの景色の輪の半径 */
const ROOM = 15.6;

export function buildVestibular(): SchematicModel {
  const root = new THREE.Group();
  const tags: SchematicTagSpec[] = [];
  const tag = (key: string, text: string, kind: string, at: Vec3, note?: string, minor?: boolean) => {
    const spec: SchematicTagSpec = { key, text, kind, at, note, minor };
    tags.push(spec);
    return spec;
  };

  // ---------------------------------------------------------------- 頭（透かした作り物）
  const headMat = clear("#f0d8c6", 0.11, { side: THREE.FrontSide });
  const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), headMat);
  skull.scale.set(10.4, 12.5, 12.6);
  skull.position.set(0, -0.5, 0.6);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), headMat);
  nose.scale.set(1.2, 1.9, 1.9);
  nose.position.set(0, -2, 13.2);
  root.add(skull, nose);
  for (const s of [-1, 1]) {
    const auricle = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), headMat);
    auricle.scale.set(0.7, 3.2, 1.9);
    auricle.position.set(s * 10.7, -0.6, -0.8);
    auricle.rotation.y = s * 0.45;
    root.add(auricle);
  }
  root.traverse((o) => (o.userData.pick = false));

  // ---------------------------------------------------------------- 内耳（左右）
  const canals: { side: Side; canal: CanalName; material: THREE.MeshStandardMaterial; line: THREE.CatmullRomCurve3; tag: SchematicTagSpec }[] = [];
  const views: Partial<Record<Side, THREE.Group>> = {};
  const boneMat = clear("#d8c9ae", 0.42, { side: THREE.FrontSide });
  for (const side of ["right", "left"] as Side[]) {
    const s = side === "left" ? -1 : 1;
    const ear = new THREE.Group();
    ear.position.x = side === "left" ? EAR : -EAR;
    views[side] = ear;
    root.add(ear);
    for (const [key, pick] of [["vestibule", "vestibule"], ["cochlea", "cochlea"]] as const) {
      const mesh = new THREE.Mesh(geometry(labyrinth.meshes[key], side), boneMat);
      mesh.userData.pick = pick;
      ear.add(mesh);
    }
    for (const canal of CANALS) {
      const material = clear("#d8c9ae", 0.6, { side: THREE.FrontSide });
      const mesh = new THREE.Mesh(geometry(labyrinth.meshes[canal], side), material);
      mesh.userData.pick = canal;
      ear.add(mesh);
      const line = new THREE.CatmullRomCurve3(labyrinth.canals[canal].line.map(([x, y, z]) => new THREE.Vector3(x * K * s, y * K, z * K)));
      const mid = line.getPointAt(0.55);
      const label = tag(`${side}-${canal}`, `${side === "left" ? "左" : "右"} ${JA[canal]}`, "organ", [mid.x + ear.position.x, mid.y, mid.z]);
      canals.push({ side, canal, material, line, tag: label });
    }
  }
  tag("cochlea", "蝸牛（聞こえ）", "note", [-EAR + 0.4, -0.6, 3], undefined, true);

  // ---------------------------------------------------------------- まわりの景色の輪と、頭の回る向きの矢印（軸に垂直）
  const spin = new THREE.Group();
  const room = new THREE.Group();
  const roomMat = new THREE.MeshStandardMaterial({ color: "#8fa3a6", roughness: 0.8 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(ROOM, 0.14, 8, 96), roomMat);
  rim.rotation.x = Math.PI / 2;
  room.add(rim);
  for (let i = 0; i < 12; i++) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(i ? 0.5 : 1.6, i ? 0.7 : 2.2, 0.5), i ? roomMat : plastic("#e2a33c"));
    const a = (i / 12) * Math.PI * 2;
    post.position.set(Math.sin(a) * ROOM, 0.4, Math.cos(a) * ROOM);
    post.rotation.y = a;
    room.add(post);
  }
  const turnMat = new THREE.MeshBasicMaterial({ color: "#ffd23f", toneMapped: false });
  const turn = new THREE.Group();
  for (const start of [0.25, 0.25 + Math.PI]) {
    // 軸（+y）のまわりを右ねじの向きに進む弧（前 z → 左 x）と、先の三角
    const arc: THREE.Vector3[] = [];
    for (let k = 0; k <= 16; k++) arc.push(new THREE.Vector3(Math.sin(start + k * 0.055) * (ROOM - 2), 0, Math.cos(start + k * 0.055) * (ROOM - 2)));
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.85, 2, 16), turnMat);
    const end = start + 16 * 0.055;
    head.position.set(Math.sin(end) * (ROOM - 2), 0, Math.cos(end) * (ROOM - 2));
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(end), 0, -Math.sin(end)));
    turn.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc), 24, 0.3, 8), turnMat), head);
  }
  spin.add(room, turn);
  spin.traverse((o) => (o.userData.pick = false));
  root.add(spin);
  const roomTag = tag("room", "まわりの景色", "note", [0, 1.4, ROOM], undefined, true);

  // ---------------------------------------------------------------- 膨大部の拡大（半分に割った管・稜・有毛細胞・クプラ・神経）
  const inset = new THREE.Group();
  inset.position.set(...INSET);
  // 初めに見る向き（うしろの上）へ正面を向ける: 画面の右＝体の右
  inset.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0.527, 0.85), new THREE.Vector3(0, 0.85, -0.527)));
  root.add(inset);
  const wall = new THREE.Shape();
  const top = [[-6, 1.7], [-3.6, 1.8], [-2.4, 3.1], [0, 3.8], [2.4, 3.1], [3.6, 1.8], [6, 1.7]];
  wall.moveTo(-6, -1.7);
  wall.splineThru(top.map(([x, y]) => new THREE.Vector2(x, y)));
  wall.lineTo(6, -1.7);
  wall.splineThru([[3.4, -1.8], [2, -2.9], [0, -3.2], [-2, -2.9], [-3.4, -1.8], [-6, -1.7]].map(([x, y]) => new THREE.Vector2(x, y)));
  const fluidMesh = new THREE.Mesh(new THREE.ShapeGeometry(wall, 24), new THREE.MeshBasicMaterial({ color: "#27506a" }));
  fluidMesh.position.z = -1.1;
  fluidMesh.userData.pick = "endolymph";
  const outline = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wall.getPoints(24).map((p) => new THREE.Vector3(p.x, p.y, 0)), true), 200, 0.2, 8, true), plastic("#e3d3b6"));
  outline.position.z = -0.9;
  outline.userData.pick = "duct";
  const crest = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), plastic("#d98f86"));
  crest.scale.set(1.25, 1.35, 0.9);
  crest.position.set(0, -2.9, -0.4);
  crest.userData.pick = "crest";
  const nerve = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 4.4, 14), clear("#f0dc86", 0.5));
  nerve.position.set(0, -5.3, -0.4);
  nerve.userData.pick = "nerve";
  inset.add(fluidMesh, outline, crest, nerve);
  // クプラ: 稜の上から天井までのゼラチン。縦の点の高さに応じて曲げる
  const cupulaGeo = new THREE.CylinderGeometry(0.62, 1.05, 5.1, 20, 14);
  cupulaGeo.translate(0, 2.55, 0);
  cupulaGeo.scale(1, 1, 0.75);
  const cupulaRest = Float32Array.from(cupulaGeo.getAttribute("position").array);
  const cupulaMesh = new THREE.Mesh(cupulaGeo, clear("#9fe0e8", 0.62, { side: THREE.FrontSide }));
  cupulaMesh.position.set(0, -1.65, -0.3);
  cupulaMesh.userData.pick = "cupula";
  inset.add(cupulaMesh);
  const hairs: { mesh: THREE.Mesh; tall: boolean }[] = [];
  const hairMat = plastic("#fff2c9");
  const kinoMat = plastic("#e2574c");
  for (const x of [-0.66, 0, 0.66]) {
    for (const k of [0, 1, 2]) {
      const height = 0.9 + k * 0.4;
      const hair = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, height, 8).translate(0, height / 2, 0), k === 2 ? kinoMat : hairMat);
      hair.position.set(x + (k - 1) * 0.19, -1.72 - Math.abs(x) * 0.3, 0.55);
      hair.userData.pick = "hair";
      hairs.push({ mesh: hair, tall: k === 2 });
      hair.userData.x = x;
      hair.userData.k = k;
      inset.add(hair);
    }
  }
  const flowArrows = new THREE.Group();
  const flowMat = new THREE.MeshBasicMaterial({ color: "#7fd4ff", toneMapped: false });
  for (const x of [-5, 2.6]) {
    const a = arrow(2.6, 0.2, flowMat);
    a.position.set(x, 0.6, 0.4);
    a.userData.length = 1;
    a.userData.x = x;
    flowArrows.add(a);
  }
  inset.add(flowArrows);
  const inWorld = (x: number, y: number, z = 0): Vec3 => {
    const p = new THREE.Vector3(x, y, z).applyQuaternion(inset.quaternion).add(inset.position);
    return [p.x, p.y, p.z];
  };
  const insetTag = tag("inset", "", "chamber", inWorld(0, 6));
  const cupulaTag = tag("cupula", "クプラ", "organ", inWorld(0, 3));
  tag("crest", "膨大部稜（有毛細胞）", "organ", inWorld(1.1, -2.7), undefined, true);
  tag("nerve", "前庭神経", "organ", inWorld(0, -7), undefined, true);
  tag("utricle", "卵形嚢の側", "note", inWorld(-6, -2.6), undefined, true);

  const SPIKES = 9;
  const capacity = 6 * FLUID + SPIKES;
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  /** 神経の興奮の数の積み重ね（頻度を足していく。粒の間隔が頻度を表す） */
  let spikePhase = 0;
  let lastU = 0;

  return {
    root, tags, zoom: 1.24,
    clear: [views.left!, views.right!, inset],
    views: [
      ["うしろの上から", [0.03, 1, -0.62]],
      ["真上から", [0, 1, -0.12]],
      ["左の内耳", [0.75, 0.5, 0.7], views.left, 0.95],
      ["クプラを拡大", [0.02, 1, -0.62], inset, 0.95],
    ],
    dots: { capacity, radius: 0.0021, style: "plain" },
    picks: {
      vestibule: ["前庭", "vestibule"], cochlea: ["蝸牛", "cochlea"], anterior: ["前半規管", "anterior-semicircular-canal"], posterior: ["後半規管", "posterior-semicircular-canal"],
      lateral: ["外側半規管", "lateral-semicircular-canal"], crest: ["膨大部稜", "ampullary-crest"], cupula: ["クプラ（有毛細胞の毛がささるゼラチン）", "ampullary-crest"],
      hair: ["有毛細胞の毛", "ampullary-crest"], endolymph: ["内リンパ", "membranous-labyrinth"], duct: ["膜半規管", "membranous-labyrinth"], nerve: ["前庭神経", "vestibular-nerve"],
    },
    options: { label: "頭の回し方", values: Object.entries(TURNS).map(([value, t]) => ({ value, label: t.label })), initial: "left" },
    update(u, _dt, ctx) {
      const how = TURNS[ctx.option] ?? TURNS.left;
      const speed = headSpeed(u);
      const bend = cupula(u);
      // 輪と矢印を回転の軸に合わせる。頭から見るので、景色は頭と反対に回る
      q.setFromUnitVectors(up, at.set(...how.axis));
      spin.quaternion.copy(q);
      room.rotation.y = -turned(u);
      turn.visible = speed > 0.02;
      turn.scale.setScalar(0.94 + 0.06 * speed);
      at.set(0, 1.6, ROOM).applyQuaternion(room.quaternion).applyQuaternion(spin.quaternion);
      roomTag.at = [at.x, at.y, at.z];

      // 半規管の色・札・中の液
      const dots = ctx.dots;
      canals.forEach((c, k) => {
        const drive = canalDrive(how.axis, c.side, c.canal) * bend;
        c.material.color.copy(REST).lerp(drive > 0 ? EXCITED : INHIBITED, Math.min(1, Math.abs(drive) * 1.15));
        c.material.opacity = 0.55 + 0.3 * Math.min(1, Math.abs(drive));
        // 札は、この回し方で働く管だけ（6本全部に付けると、小さい内耳が札で隠れる）
        const works = Math.abs(canalDrive(how.axis, c.side, c.canal)) > 0.4;
        const state = ctx.quiz || Math.abs(drive) < 0.16 ? "" : drive > 0 ? "：興奮 ↑" : "：抑制 ↓";
        c.tag.text = works ? `${c.side === "left" ? "左" : "右"}の${JA[c.canal]}${state}` : "";
        // スマホで再生している間も出す（schematic-scene は、番号と旅をするものの札だけを残す）
        c.tag.kind = "tracer";
        if (!dots) return;
        // 膨大部から離れる向きを＋に: 外側半規管は卵形嚢へ向かう流れ（−）で、前・後半規管は離れる流れ（＋）で興奮する
        const shift = drive * (c.canal === "lateral" ? -1 : 1) * 0.13;
        for (let i = 0; i < FLUID; i++) {
          const n = k * FLUID + i;
          const t = (((i + 0.5) / FLUID + shift) % 1 + 1) % 1;
          c.line.getPointAt(t, at);
          dots.position[n * 3] = (at.x + (c.side === "left" ? EAR : -EAR)) * 0.01;
          dots.position[n * 3 + 1] = at.y * 0.01;
          dots.position[n * 3 + 2] = at.z * 0.01;
          dots.color.set([0.5, 0.86, 1], n * 3);
          dots.size[n] = 0.75 * smoothstep(0, 0.05, t) * (1 - smoothstep(0.95, 1, t));
          dots.glow[n] = 0;
        }
      });

      // 拡大: 外側半規管は卵形嚢の側（左）へ曲がると興奮、前・後半規管は反対
      const [side, canal] = how.focus;
      const drive = Math.max(-1, Math.min(1, canalDrive(how.axis, side, canal) * bend * 1.1));
      const toward = canal === "lateral" ? -1 : 1;
      const lean = drive * toward;
      insetTag.text = `左の${JA[canal]}の膨大部（拡大）`;
      const p = cupulaGeo.getAttribute("position") as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      for (let i = 0; i < a.length; i += 3) {
        // 上と下は壁に付いたまま、中ほどがふくらむように曲がる
        a[i] = cupulaRest[i] + lean * 1.7 * Math.sin((cupulaRest[i + 1] / 5.1) * Math.PI * 0.86);
      }
      p.needsUpdate = true;
      cupulaTag.at = inWorld(lean * 1.6, 0.9, 0.6);
      cupulaTag.text = ctx.quiz || Math.abs(drive) < 0.16 ? "クプラ" : drive > 0 ? "クプラ：長い毛（赤）の側へ → 興奮" : "クプラ：長い毛と反対へ → 抑制";
      for (const { mesh } of hairs) {
        // いちばん長い毛（動毛）は、興奮する側にある
        mesh.position.x = mesh.userData.x + (mesh.userData.k - 1) * 0.19 * toward;
        mesh.rotation.z = -lean * 0.62;
      }
      growArrows(flowArrows, Math.min(1, Math.abs(lean) * 1.3));
      for (const child of flowArrows.children) {
        child.rotation.z = lean > 0 ? -Math.PI / 2 : Math.PI / 2;
        child.position.x = (child.userData.x as number) + (lean > 0 ? 0 : 2.6);
      }
      if (dots) {
        // 前庭神経の興奮: ふだんも一定の頻度で送っていて、興奮で増え、抑制で減る
        const rate = 1 + 1.1 * Math.max(-0.75, drive);
        const passed = ((u - lastU) % 1 + 1) % 1;
        spikePhase = (spikePhase + Math.min(passed, 0.02) * 60 * rate) % 1;
        lastU = u;
        const gap = 1.5 / rate;
        for (let i = 0; i < SPIKES; i++) {
          const n = 6 * FLUID + i;
          const d = (i + spikePhase) * gap;
          const at = inWorld(0, -3.7 - d, 0.1);
          for (let k = 0; k < 3; k++) dots.position[n * 3 + k] = at[k] * 0.01;
          dots.color.set([1, 0.82, 0.2], n * 3);
          dots.size[n] = d < 3.6 ? 1.35 : 0;
          dots.glow[n] = 0;
        }
      }
      return { count: capacity };
    },
  };
}

/** 頭の回った角度（ラジアン。速さを足し上げた値。1周の終わりでちょうど元の向きに戻るよう3回転） */
const TURNED = (() => {
  const values = new Float32Array(STEPS + 1);
  for (let i = 1; i <= STEPS; i++) values[i] = values[i - 1] + headSpeed((i - 0.5) / STEPS);
  return values.map((v) => (v / values[STEPS]) * Math.PI * 2 * 3);
})();
function turned(u: number): number {
  const at = Math.min(1, Math.max(0, u)) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(at));
  return TURNED[i] + (TURNED[i + 1] - TURNED[i]) * (at - i);
}
