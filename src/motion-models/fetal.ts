import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { Polyline } from "../motions";
import type { Dots } from "../viewer";
import { clear, curvePoints, plastic, random, smoothstep, tube } from "./common";
import type { SchematicModel, SchematicTagSpec } from "./schematic";

/**
 * 動きの図鑑「胎児循環と生まれたときの変化」の模型（docs/動きの図鑑.md「動きを増やす」）。前から見た教科書の模式図を立体にした作り物（cm）。
 * 胎盤・臍帯（臍静脈1本・臍動脈2本）・肝臓と静脈管・下大静脈・上大静脈・4つの部屋と卵円孔（弁つき）・肺動脈と動脈管・大動脈・つぶれた肺。
 * 血液の粒は道ごとに流れる量に比例した速さで進み、色は酸素の量（酸素飽和度）。光る「1滴」が胎盤から3つの短絡を通って胎盤へ戻る。
 * 最後に生まれたときの変化（臍帯を止める・肺が広がる・卵円孔と動脈管が閉じる・残るものの名前）を見せる。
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

/** 酸素飽和度（0.4〜1）→ 色（青 → 紫 → 赤） */
function satColor(sat: number, out: THREE.Color): THREE.Color {
  const t = Math.min(1, Math.max(0, (sat - 0.4) / 0.5));
  const blue = new THREE.Color("#3b64c8");
  const purple = new THREE.Color("#8b47b3");
  const red = new THREE.Color("#d8333a");
  return t < 0.45 ? out.copy(blue).lerp(purple, t / 0.45) : out.copy(purple).lerp(red, (t - 0.45) / 0.55);
}

interface Stream {
  key: string;
  line: Polyline;
  /** 流れる量（心拍出量を 100 とした割合）。胎児と生まれた後 */
  fetal: number;
  after: number;
  /** 酸素飽和度（初め → 終わり）。胎児と生まれた後 */
  sat: [number, number];
  satAfter: [number, number];
  width: number;
  dots: number[];
  /** 閉じる短絡（卵円孔・動脈管・静脈管・臍帯）: 閉じるときに粒を消す */
  closes?: keyof ReturnType<typeof birthState>;
}

/** 心臓のまわり（胸）を大きく見せる: 心臓の中心から、胸の高さほど 1.55 倍に広げる（肝臓より下はそのまま） */
const HEART_CENTER: Vec3 = [0, 1, 0];
function H(p: Vec3): Vec3 {
  const s = 1 + 0.55 * smoothstep(-9, -3.5, p[1]);
  return [HEART_CENTER[0] + (p[0] - HEART_CENTER[0]) * s, HEART_CENTER[1] + (p[1] - HEART_CENTER[1]) * s, HEART_CENTER[2] + (p[2] - HEART_CENTER[2]) * s];
}
const HS = 1.55;

export function buildFetal(): SchematicModel {
  const root = new THREE.Group();
  const rnd = random(23);
  const tags: SchematicTagSpec[] = [];
  // スマホでは出さない札（部屋・血管の名前の一部。短絡・胎盤・肺・臍帯は出す）
  const MINOR = new Set(["liver", "ivc", "svc", "aorta", "pulmonary-trunk", "head", "legs", "rv", "lv"]);
  const tag = (key: string, text: string, kind: string, at: Vec3, note?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at: H(at), note, minor: MINOR.has(key) };
    tags.push(t);
    return t;
  };

  // ---------------------------------------------------------------- 体の輪郭（うすく）
  const skin = clear("#f3d9cb", 0.05);
  const head = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), skin);
  head.position.set(0, 31, -2);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(15, 22, 12, 24), skin);
  torso.position.set(0, -2, -2);
  torso.scale.set(1, 1, 0.5);
  head.userData.pick = torso.userData.pick = "body";
  root.add(head, torso);

  // ---------------------------------------------------------------- 心臓（4つの部屋）
  const chamber = (pick: string, color: string, at: Vec3, size: Vec3) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), clear(color, 0.3));
    m.position.set(...H(at));
    m.scale.set(size[0] * HS, size[1] * HS, size[2] * HS);
    heart.push(m);
    m.userData.pick = pick;
    root.add(m);
    return m;
  };
  const heart: THREE.Object3D[] = [];
  const RA: Vec3 = [-3.4, 1.2, 0.5], LA: Vec3 = [2.4, 2.2, -0.8], RV: Vec3 = [-1.0, -2.4, 1.2], LV: Vec3 = [2.6, -2.6, 0.2];
  chamber("ra", "#9b8fd6", RA, [2.4, 2.3, 2]);
  chamber("la", "#c98bb8", LA, [2.1, 1.9, 1.8]);
  chamber("rv", "#9b8fd6", RV, [2.6, 2.4, 1.8]);
  chamber("lv", "#c98bb8", LV, [2.4, 2.8, 2]);
  // 心房中隔と卵円孔の弁（一次中隔。左心房の側にある扉で、右 → 左にだけ開く）
  const septum = new THREE.Mesh(new THREE.BoxGeometry(0.45 * HS, 3.4 * HS, 2.2 * HS), plastic("#d9c2b4"));
  septum.position.set(...H([-0.4, 2.2, 0]));
  septum.rotation.z = 0.25;
  septum.userData.pick = "septum";
  root.add(septum);
  const hole = new THREE.Mesh(new THREE.TorusGeometry(0.6 * HS, 0.16 * HS, 10, 24), plastic("#f3e6d8"));
  hole.position.set(...H([-0.35, 1.6, 0.4]));
  hole.rotation.y = Math.PI / 2;
  hole.userData.pick = "foramen-ovale";
  root.add(hole);
  const flapPivot = new THREE.Group();
  flapPivot.position.set(...H([0.0, 0.8, 0.4]));
  const flap = new THREE.Mesh(new THREE.BoxGeometry(0.2 * HS, 1.5 * HS, 1.5 * HS), plastic("#e89a5c"));
  flap.position.set(0, 0.85 * HS, 0);
  flap.userData.pick = "flap";
  flapPivot.add(flap);
  root.add(flapPivot);
  heart.push(septum, hole, flapPivot);

  // ---------------------------------------------------------------- 血管の道（中心線。cm）
  const P = {
    placenta: [17, -30, 6] as Vec3,
    navel: [0, -15.5, 5] as Vec3,
    liverIn: [-1.5, -9.5, 2] as Vec3,
    ivcJoin: [-3.0, -7.5, 0.6] as Vec3,
    raIn: [-3.4, -0.6, 0.5] as Vec3,
  };
  const cordUV = (() => {
    const pts: Vec3[] = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      const a = t * Math.PI * 7;
      pts.push([P.placenta[0] + (P.navel[0] - P.placenta[0]) * t + Math.cos(a) * 0.9, P.placenta[1] + (P.navel[1] - P.placenta[1]) * t + Math.sin(a) * 0.5, P.placenta[2] + (P.navel[2] - P.placenta[2]) * t + Math.sin(a) * 0.9]);
    }
    return pts;
  })();
  const cordUA = (side: number) => {
    const pts: Vec3[] = [];
    for (let k = 0; k <= 24; k++) {
      const t = 1 - k / 24;
      const a = t * Math.PI * 7 + Math.PI * (side > 0 ? 0.66 : 1.33);
      pts.push([P.placenta[0] + (P.navel[0] - P.placenta[0]) * t + Math.cos(a) * 1.1, P.placenta[1] + (P.navel[1] - P.placenta[1]) * t + Math.sin(a) * 0.6, P.placenta[2] + (P.navel[2] - P.placenta[2]) * t + Math.sin(a) * 1.1]);
    }
    return pts;
  };
  const route: Record<string, Vec3[]> = {
    uv: [...cordUV, [-0.5, -13, 4], P.liverIn],
    dv: [P.liverIn, [-2.2, -8.6, 1.5], P.ivcJoin],
    liver: [P.liverIn, [-5.5, -10.5, 1.5], [-6, -8.4, 1], [-4.2, -7.2, 0.6], P.ivcJoin],
    "ivc-low": [[-3.2, -26, 0], [-3.1, -17, 0.2], [-3.0, -11, 0.5], P.ivcJoin],
    ivc: [P.ivcJoin, [-3.2, -4, 0.6], P.raIn],
    svc: [[-3.0, 13, 0], [-3.4, 8, 0.2], [-3.5, 3.6, 0.4]],
    "ra-c": [P.raIn, [-3.8, 1, 0.8], [-3.2, 2.6, 0.6]],
    fo: [[-2.6, 1.4, 0.4], [-0.4, 1.6, 0.4], [1.6, 2.0, -0.4]],
    tv: [[-3.4, 1.8, 0.6], [-2.4, -0.6, 1.2], [-1.2, -2.8, 1.4]],
    pt: [[-1.0, -3.0, 1.4], [-0.2, -0.5, 1.8], [0.4, 3.0, 1.6], [0.9, 5.4, 1.0]],
    da: [[0.9, 5.4, 1.0], [2.6, 6.2, 0.4], [4.6, 5.6, -0.6]],
    "pa-r": [[0.9, 5.4, 1.0], [-2, 5.4, 0.2], [-6, 4.4, -0.4], [-8.2, 3.2, -0.6]],
    "pa-l": [[0.9, 5.4, 1.0], [3.4, 4.6, 0.6], [6.6, 3.8, -0.2], [8.4, 3.0, -0.6]],
    "pv-r": [[-8, 1.4, -0.8], [-4, 1.8, -1.2], [1.0, 2.0, -1.2]],
    "pv-l": [[8, 1.4, -0.8], [5, 1.8, -1.2], [3.2, 2.2, -1.0]],
    mv: [[2.4, 2.0, -0.6], [2.6, 0.2, 0], [2.6, -2.6, 0.4]],
    aao: [[2.2, -3.0, 0.4], [1.2, -0.4, 0.6], [0.6, 3.5, 0.6], [0.8, 7.2, 0.2], [2.8, 8.4, -0.3], [4.6, 7.0, -0.6]],
    head: [[0.8, 7.6, 0.2], [0.4, 10, 0.2], [0, 13, 0]],
    isthmus: [[4.6, 7.0, -0.6], [4.8, 5.8, -0.7]],
    dao: [[4.8, 5.6, -0.7], [4.6, -2, -0.8], [3.6, -12, -0.6], [2.2, -19, -0.4], [1.6, -21, -0.2]],
    "ua-r": [[1.6, -21, -0.2], [-1.8, -22.5, 0.6], [-2.6, -20, 2.4], [-0.8, -17, 4.4], P.navel],
    "ua-l": [[1.6, -21, -0.2], [4.2, -22.8, 0.6], [3.8, -19.6, 2.4], [1.2, -17, 4.4], P.navel],
    legs: [[1.6, -21, -0.2], [2.4, -25, -0.2], [2.8, -28, -0.2]],
    "cord-ua-r": cordUA(1),
    "cord-ua-l": cordUA(-1),
    villi: [[17, -30, 6], [19, -29, 7], [21, -31, 6], [18, -32, 5], [15.5, -30.5, 6.4], [17, -30, 6]],
  };
  // 頭の毛細血管（1滴が頭から上大静脈へ戻るつなぎ）
  const headLoop: Vec3[] = ([[0, 13, 0], [-0.6, 16, -0.5], [-2.2, 16.4, -0.6], [-3.0, 13, 0]] as Vec3[]).map(H);
  for (const key of Object.keys(route)) route[key] = route[key].map(H);

  // ---------------------------------------------------------------- 管の形
  const vessel = (pick: string, points: Vec3[], radius: number, color: string, opacity = 0.42) => {
    const m = new THREE.Mesh(tube(points, radius, Math.max(24, points.length * 10), 12), clear(color, opacity));
    m.userData.pick = pick;
    root.add(m);
    return m;
  };
  const venous = "#6f7fd0", arterial = "#d0606a", mixed = "#a46ab8";
  const cordUVMesh = vessel("umbilical-vein", cordUV, 0.55, arterial);
  const cordUAMeshes = [vessel("umbilical-arteries", route["cord-ua-r"], 0.38, venous), vessel("umbilical-arteries", route["cord-ua-l"], 0.38, venous)];
  vessel("umbilical-vein", route.uv.slice(cordUV.length - 1), 0.55, arterial);
  const dvMesh = vessel("ductus-venosus", route.dv, 0.42, arterial);
  vessel("inferior-vena-cava", [...route["ivc-low"], ...route.ivc.slice(1)], 0.75, mixed);
  vessel("superior-vena-cava", route.svc, 0.7, venous);
  vessel("pulmonary-trunk", route.pt, 0.75, venous);
  const daMesh = vessel("ductus-arteriosus", route.da, 0.62, venous);
  vessel("pulmonary-arteries", route["pa-r"], 0.42, venous);
  vessel("pulmonary-arteries", route["pa-l"], 0.42, venous);
  vessel("pulmonary-veins", route["pv-r"], 0.38, venous);
  vessel("pulmonary-veins", route["pv-l"], 0.38, venous);
  vessel("aorta", route.aao, 0.72, mixed);
  vessel("head-arteries", route.head, 0.45, mixed);
  vessel("aorta", [...route.isthmus, ...route.dao.slice(1)], 0.66, mixed);
  const uaMeshes = [vessel("umbilical-arteries", route["ua-r"], 0.38, venous), vessel("umbilical-arteries", route["ua-l"], 0.38, venous)];
  vessel("aorta", route.legs, 0.45, mixed);

  // 胎盤・肝臓・肺
  const placenta = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.6, 1.6, 40), clear("#b2475a", 0.55, { emissive: "#2a0710" }));
  placenta.position.set(18, -30.5, 5.5);
  placenta.rotation.x = 0.5;
  placenta.userData.pick = "placenta";
  root.add(placenta);
  const liver = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), clear("#9a4d3e", 0.22));
  liver.position.set(-3.8, -9.6, 0.5);
  liver.scale.set(7.2, 3.4, 3.2);
  liver.userData.pick = "liver";
  root.add(liver);
  const lungMat = clear("#b5707a", 0.55);
  const lungs = [-1, 1].map((side) => {
    const lung = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), lungMat);
    lung.position.set(...H([side * 8.6, 2.6, -1.2]));
    lung.userData.pick = "lung";
    root.add(lung);
    return lung;
  });

  // ---------------------------------------------------------------- 流れ（道ごとの粒）
  const S = (key: string, sat: [number, number], satAfter: [number, number], width: number, closes?: Stream["closes"], points = route[key]): Stream =>
    ({ key, line: Polyline.of(curvePoints(points, Math.max(20, points.length * 8))), fetal: FETAL_FLOWS[key][0], after: FETAL_FLOWS[key][1], sat, satAfter, width, dots: [], closes });
  const streams: Stream[] = [
    S("villi", [0.55, 0.85], [0.55, 0.85], 1.2, "cord"),
    S("uv", [0.85, 0.83], [0.83, 0.83], 1.1, "cord"),
    S("dv", [0.83, 0.82], [0.82, 0.82], 0.8, "cord"),
    S("liver", [0.83, 0.6], [0.7, 0.6], 1.4),
    S("ivc-low", [0.42, 0.42], [0.62, 0.62], 1.1),
    S("ivc", [0.7, 0.7], [0.62, 0.62], 1.3),
    S("svc", [0.4, 0.42], [0.65, 0.65], 1.1),
    S("ra-c", [0.7, 0.7], [0.63, 0.63], 1, "foramen"),
    S("fo", [0.7, 0.68], [0.63, 0.63], 0.8, "foramen"),
    S("tv", [0.52, 0.52], [0.63, 0.63], 1.3),
    S("pt", [0.52, 0.52], [0.63, 0.63], 1.3),
    S("da", [0.52, 0.52], [0.63, 0.63], 1.1, "ductus"),
    S("pa-r", [0.52, 0.52], [0.63, 0.63], 0.6),
    S("pa-l", [0.52, 0.52], [0.63, 0.63], 0.6),
    S("pv-r", [0.5, 0.5], [0.98, 0.98], 0.6),
    S("pv-l", [0.5, 0.5], [0.98, 0.98], 0.6),
    S("mv", [0.65, 0.65], [0.98, 0.98], 1.2),
    S("aao", [0.65, 0.65], [0.98, 0.98], 1.3),
    S("head", [0.65, 0.65], [0.98, 0.98], 0.9),
    S("isthmus", [0.65, 0.65], [0.98, 0.98], 0.8),
    S("dao", [0.58, 0.58], [0.98, 0.98], 1.3),
    S("ua-r", [0.58, 0.57], [0.98, 0.98], 0.7, "cord"),
    S("ua-l", [0.58, 0.57], [0.98, 0.98], 0.7, "cord"),
    S("cord-ua-r", [0.57, 0.56], [0.57, 0.56], 0.7, "cord"),
    S("cord-ua-l", [0.57, 0.56], [0.57, 0.56], 0.7, "cord"),
    S("legs", [0.58, 0.58], [0.98, 0.98], 0.9),
  ];
  const SPACING = 1.25; // 粒の間（cm）
  let capacity = 0;
  for (const s of streams) {
    const n = Math.max(3, Math.round(s.line.length / SPACING));
    s.dots = Array.from({ length: n }, (_, i) => (i + rnd() * 0.6) / n);
    capacity += n;
  }
  // 1滴の道すじ（区分ごとに道をつなぐ）
  const legs: Vec3[][] = ([
    [...route.villi.slice(0, 3), ...cordUV.slice(1)],
    [...route.uv.slice(cordUV.length), ...route.dv.slice(1), ...route.ivc.slice(1), ...route["ra-c"].slice(1)],
    [...route.fo, ...route.mv],
    [...route.aao.slice(0, 4), ...route.head.slice(1), ...headLoop.slice(1), ...route.svc.slice(1), [-3.2, 2.2, 0.6]],
    [...route.tv, ...route.pt.slice(1), ...route.da.slice(1), ...route.dao.slice(1)],
    [...route["ua-l"], ...route["cord-ua-l"].slice(1), [17, -30, 6]],
  ] as Vec3[][]).map((points) => curvePoints(points, Math.max(30, points.length * 6)));
  const tracerLines = legs.map((points) => Polyline.of(points));
  capacity += 1;

  // ---------------------------------------------------------------- 札
  tag("placenta", "胎盤", "organ", [18, -27.5, 6], "酸素をもらう");
  const uvTag = tag("umbilical-vein", "臍静脈", "vessel", [-0.5, -13, 4.6], "酸素の多い血液");
  const uaTag = tag("umbilical-arteries", "臍動脈（2本）", "vessel", [-2.6, -20, 2.8]);
  const dvTag = tag("ductus-venosus", "静脈管", "conduction", [-2.2, -8.6, 2.2]);
  tag("liver", "肝臓", "organ", [-8.6, -10.5, 1.2]);
  tag("ivc", "下大静脈", "vessel", [-3.1, -15, 0.8]);
  tag("svc", "上大静脈", "vessel", [-3.4, 8, 0.8]);
  tag("ra", "右心房", "chamber", [-5.6, 1.4, 1.2]);
  tag("la", "左心房", "chamber", [3.8, 3.4, 0]);
  tag("rv", "右心室", "chamber", [-1.6, -4.6, 2.2]);
  tag("lv", "左心室", "chamber", [3.8, -4.6, 1.0]);
  const foTag = tag("foramen-ovale", "卵円孔", "conduction", [-0.4, 1.6, 1.4], "右心房 → 左心房");
  const daTag = tag("ductus-arteriosus", "動脈管", "conduction", [2.6, 6.4, 1.0], "肺動脈 → 大動脈");
  tag("aorta", "大動脈", "vessel", [5.2, 0, 0]);
  tag("pulmonary-trunk", "肺動脈", "vessel", [-0.2, 0.2, 2.6]);
  const lungTag = tag("lung", "肺（つぶれている）", "organ", [-8.6, 5.2, -0.6]);
  tag("head", "頭・腕へ", "note", [0, 13.6, 0.4]);
  tag("legs", "胴・脚へ", "note", [2.8, -28.4, 0]);

  // 心臓を大きく見る範囲（見えない箱。心臓と大血管の付け根）
  const heartBox = new THREE.Mesh(new THREE.BoxGeometry(17, 15, 4), new THREE.MeshBasicMaterial({ visible: false }));
  heartBox.position.set(...H([0, 1.5, 0]));
  heartBox.userData.pick = false;
  root.add(heartBox);

  // ---------------------------------------------------------------- 動かす
  const color = new THREE.Color();
  const tmp = new Float32Array(3);
  const flowScale = 0.07; // 割合 1 あたりの速さ（cm/秒）
  return {
    root,
    tags,
    views: [["前", [0, 0.05, 1]], ["斜め", [-0.5, 0.2, 0.85]], ["心臓を大きく", [0, 0.05, 1], heartBox, 0.62]],
    zoom: 1.02,
    dots: { capacity, radius: 0.0034, style: "cells" },
    picks: {
      placenta: ["胎盤", "placenta"], "umbilical-vein": ["臍静脈（酸素の多い血液）", "umbilical-vein"], "umbilical-arteries": ["臍動脈（2本）", "umbilical-arteries"],
      "ductus-venosus": ["静脈管（臍静脈 → 下大静脈）", "ductus-venosus"], liver: ["肝臓", "liver"], "inferior-vena-cava": ["下大静脈", "inferior-vena-cava"],
      "superior-vena-cava": ["上大静脈", "superior-vena-cava"], ra: ["右心房", "right-atrium"], la: ["左心房", "left-atrium"], rv: ["右心室", "right-ventricle"], lv: ["左心室", "left-ventricle"],
      septum: ["心房中隔"], "foramen-ovale": ["卵円孔（右心房 → 左心房）", "foramen-ovale-of-heart"], flap: ["卵円孔の弁（一次中隔）", "foramen-ovale-of-heart"],
      "pulmonary-trunk": ["肺動脈幹", "pulmonary-trunk"], "ductus-arteriosus": ["動脈管（肺動脈 → 大動脈）", "ductus-arteriosus"], "pulmonary-arteries": ["肺動脈"],
      "pulmonary-veins": ["肺静脈", "pulmonary-veins"], aorta: ["大動脈", "aorta"], "head-arteries": ["頭・腕へ行く動脈"], lung: ["肺", "lung"], body: ["胎児の体"],
    },
    update(u: number, dt: number, ctx: { dots: Dots | null }) {
      // 1周の終わり（REWIND の間）に、生まれた後の形から次の周の胎児の形へゆっくり戻す（一瞬で戻すと、胎盤・肺・弁が跳んで見えた）
      const back = 1 - smoothstep(REWIND[0], REWIND[1], u);
      const b0 = birthState(u);
      const b = { cord: b0.cord * back, lungs: b0.lungs * back, foramen: b0.foramen * back, ductus: b0.ductus * back, after: b0.after * back };
      // 臍帯を止める・胎盤が離れる
      placenta.visible = b.cord < 0.98;
      (placenta.material as THREE.MeshStandardMaterial).opacity = 0.55 * (1 - b.cord);
      for (const m of [cordUVMesh, ...cordUAMeshes]) (m.material as THREE.MeshStandardMaterial).opacity = 0.42 * (1 - 0.85 * b.cord);
      for (const m of [dvMesh, ...uaMeshes]) (m.material as THREE.MeshStandardMaterial).opacity = 0.42 * (1 - 0.6 * b.after);
      // 肺が広がる
      for (const [i, lung] of lungs.entries()) {
        const s = HS * (1 + 0.45 * b.lungs);
        lung.scale.set(2.2 * s, 3.4 * s, 1.6 * s);
        lung.position.x = (i ? 1 : -1) * (8.6 + 1.0 * b.lungs) * HS;
      }
      lungMat.color.set("#b5707a").lerp(color.set("#f2b8bf"), b.lungs);
      lungMat.opacity = 0.55 - 0.2 * b.lungs;
      // 卵円孔の弁が閉じる（左心房の圧が上がって、弁が中隔に押しつけられる）・動脈管が縮む
      flapPivot.rotation.z = 0.25 + 0.9 * (1 - b.foramen);
      daMesh.scale.setScalar(1);
      (daMesh.material as THREE.MeshStandardMaterial).opacity = 0.42 * (1 - 0.7 * b.ductus);
      // 残るものの名前
      foTag.text = b.foramen > 0.5 ? "卵円窩（卵円孔が閉じた跡）" : "卵円孔";
      foTag.note = b.foramen > 0.5 ? undefined : "右心房 → 左心房";
      daTag.text = b.ductus > 0.5 ? "動脈管索（動脈管が閉じた跡）" : "動脈管";
      daTag.note = b.ductus > 0.5 ? undefined : "肺動脈 → 大動脈";
      uvTag.note = b.after > 0.5 ? undefined : "酸素の多い血液";
      dvTag.text = b.after > 0.5 ? "静脈管索" : "静脈管";
      uvTag.text = b.after > 0.5 ? "肝円索（臍静脈の跡）" : "臍静脈";
      uaTag.text = b.after > 0.5 ? "臍動脈索（臍動脈の跡）" : "臍動脈（2本）";
      lungTag.text = b.lungs > 0.5 ? "肺（広がって血液が流れる）" : "肺（つぶれている）";

      // 粒
      const dots = ctx.dots;
      if (!dots) return { count: 0 };
      let k = 0;
      const step = Math.min(dt, 0.1);
      for (const s of streams) {
        const shut = s.closes ? b[s.closes] : 0;
        const rate = s.fetal + (s.after - s.fetal) * b.lungs;
        const speed = (rate * flowScale) / s.width;
        const length = s.line.length || 1;
        const sat0 = s.sat[0] + (s.satAfter[0] - s.sat[0]) * b.lungs;
        const sat1 = s.sat[1] + (s.satAfter[1] - s.sat[1]) * b.lungs;
        for (let i = 0; i < s.dots.length; i++) {
          s.dots[i] = (s.dots[i] + (speed * step) / length) % 1;
          const f = s.dots[i];
          s.line.at(f * length, tmp);
          dots.position[k * 3] = tmp[0] * 0.01;
          dots.position[k * 3 + 1] = tmp[1] * 0.01;
          dots.position[k * 3 + 2] = tmp[2] * 0.01;
          satColor(sat0 + (sat1 - sat0) * f, color);
          dots.color[k * 3] = color.r;
          dots.color[k * 3 + 1] = color.g;
          dots.color[k * 3 + 2] = color.b;
          const fade = Math.min(1, f / 0.06, (1 - f) / 0.06);
          dots.size[k] = rate < 0.5 ? 0 : (1 - shut) * Math.max(0.35, fade);
          dots.glow[k] = 0;
          k++;
        }
      }
      // 1滴（胎児の区分の間だけ）
      const leg = FETAL_SPANS.findIndex((span) => u >= span.from && u < span.to);
      if (leg >= 0 && leg < tracerLines.length) {
        const span = FETAL_SPANS[leg];
        const line = tracerLines[leg];
        line.at(((u - span.from) / (span.to - span.from)) * line.length, tmp);
        const sat = [0.84, 0.75, 0.68, 0.55, 0.52, 0.57][leg];
        satColor(sat, color);
        dots.position.set([tmp[0] * 0.01, tmp[1] * 0.01, tmp[2] * 0.01], k * 3);
        dots.color.set([color.r, color.g, color.b], k * 3);
        dots.size[k] = 2.4;
        dots.glow[k] = 1;
      } else {
        dots.size[k] = 0;
        dots.glow[k] = 0;
      }
      k++;
      return { count: k };
    },
  };
}
