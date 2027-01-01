// 基本の用語（運動）で骨を動かすための関節（content/joints.json）を、骨の形と骨の部位のピンから求める。
// 関節ごとに、動かす骨（語ID）・回す中心 pivot・回す軸 axis（右側＝本人の右。正の角度でその運動の名前の向き）。
// slide の関節は回さずに axis の向きへ動かす（値は mm。肩甲骨の挙上で、鎖骨の外側端と一緒に肩甲骨と腕を持ち上げる）。
// アプリは左右のある骨は右側の部品を動かし（both のときは左側にも折り返す）、正中の骨（mid）は全部を動かす。
// 並びは体の中心から先へ。1つの部品に複数の関節が効くときは、先の関節から順に回してから根元の関節で回す。
// follow は連動（src/joint-rhythm.ts）: 先導する関節の角度から、この関節の角度を多項式で決めて足す（肩甲上腕リズム・膝蓋骨・頚椎）。
// 蝶番の関節（肘・手首・膝・足首・距骨下関節）の回す中心は、動かしても向かい合う骨の面のすき間が安静位のまま保たれる所を
// 骨の形から当てはめる（scripts/joint-check/fit.mjs。確かめは scripts/joint-check/audit.mjs）。docs/動きの図鑑.md「骨の動きの見直し」
// 使い方: node scripts/joints.mjs（data-raw/bp3d が要る。当てはめに数分かかる）
import fs from "node:fs";
import path from "node:path";
import { loadDb, termMeshes } from "./pins/geometry.mjs";
import { fitHinge, fitGlide, polyfit, about, apply, mul, invert, prepare, measure, minimize, cost, region, I } from "./joint-check/fit.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
await loadDb();

const add = (a, b) => a.map((v, k) => v + b[k]);
const sub = (a, b) => a.map((v, k) => v - b[k]);
const scale = (a, s) => a.map((v) => v * s);
const mid = (a, b) => scale(add(a, b), 0.5);
const unit = (a) => scale(a, 1 / Math.hypot(...a));
const pin = (id) => pins[id].at[0];
const round = (a) => a.map((v) => +v.toFixed(4));

function points(termId) {
  const out = [];
  for (const { positions } of termMeshes(termId, "right")) for (let i = 0; i < positions.length; i += 3) out.push([positions[i], positions[i + 1], positions[i + 2]]);
  return out;
}

const middle = (pts) => [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2);

/** 骨頭（上腕骨頭・大腿骨頭）の中心: ピンの近くの点に球を当てはめ、球面から離れた点（頚・結節）を除いて当てはめ直す */
function headCenter(termId, pinId, reach) {
  let pts = pinId ? points(termId).filter((p) => Math.hypot(...sub(p, pin(pinId))) < reach) : points(termId);
  let center = null, radius = 0;
  for (let round = 0; round < 4; round++) {
    // |p|² = 2c·p + (r² - |c|²) を最小二乗で解く
    const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], b = [0, 0, 0, 0];
    for (const p of pts) {
      const row = [2 * p[0], 2 * p[1], 2 * p[2], 1], y = p[0] ** 2 + p[1] ** 2 + p[2] ** 2;
      for (let i = 0; i < 4; i++) {
        b[i] += row[i] * y;
        for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j];
      }
    }
    const x = solve(A, b);
    center = x.slice(0, 3);
    radius = Math.sqrt(x[3] + center[0] ** 2 + center[1] ** 2 + center[2] ** 2);
    const keep = pts.filter((p) => Math.abs(Math.hypot(...sub(p, center)) - radius) < 0.003);
    if (keep.length < 50) break;
    pts = keep;
  }
  console.log(`${termId}: 骨頭の半径 ${(radius * 1000).toFixed(1)}mm`);
  return center;
}

/**
 * あごと眼の関節（動きの図鑑「あごを動かす」「眼を動かす」。docs/動きの図鑑.md「動きの種類を広げる」）。骨のほかに、下の歯と眼球の部品も動かす
 * （歯は消化器系・眼球は感覚器系の GLB なので、動きの画面がその系統を読み込んだときだけ動く）。
 * - あご: 口を開けると、下顎頭は回りながら関節結節の下へ前に滑る（回転と滑走）。滑りは開く角度に連動する（follow）。
 *   横へ動かすときは、動く側の下顎頭がほぼその場で回り、反対側の下顎頭が前へ出る
 * - 眼: 眼球の中心（強膜の丸みの中心）のまわりに、外・内と上・下
 */
function headJoints() {
  const lower = ["incisors", "canines", "premolars", "molars"].flatMap((id) => termMeshes(id, "all").filter(({ name }) => /lower/i.test(name)).map((m) => m.id));
  const moves = ["mandible", "incisors", "canines", "premolars", "molars"];
  const only = [...termMeshes("mandible", "all").map(({ id }) => id), ...lower];
  if (lower.length !== 16 && lower.length !== 14) console.log(`下の歯: ${lower.length} 本`);
  const right = pin("head-of-mandible");
  // ピンは下顎頭の上の面なので、頭の丸みの中心は 5 mm 下
  const head = [right[0], right[1] - 0.005, right[2]];
  const left = [-head[0], head[1], head[2]];
  const center = [0, head[1], head[2]];
  const eye = headCenter("sclera", null, Infinity);
  // 1° あたり mm の滑り（follow は ラジアン → m）
  const slideBy = (mm) => [0, +((mm / 1000) * (180 / Math.PI)).toFixed(5)];
  return {
    // 並びは根元から: 滑る・横へ回る のあとに、口を開ける回転（滑りの向きは頭の向きのまま）
    "jaw-forward": { ja: "顎関節", moves, only, pivot: center, axis: [0, 0, 1], mid: true, slide: true, plus: "前へ（mm）", follow: { "jaw-open": slideBy(0.42) } },
    "jaw-down": { ja: "顎関節", moves, only, pivot: center, axis: [0, -1, 0], mid: true, slide: true, plus: "下へ（mm）", follow: { "jaw-open": slideBy(0.2), "jaw-left": slideBy(0.15), "jaw-right": slideBy(0.15) } },
    "jaw-left": { ja: "顎関節", moves, only, pivot: left, axis: [0, 1, 0], mid: true, plus: "左へ（右の下顎頭が前へ出る）" },
    "jaw-right": { ja: "顎関節", moves, only, pivot: head, axis: [0, -1, 0], mid: true, plus: "右へ（左の下顎頭が前へ出る）" },
    "jaw-open": { ja: "顎関節", moves, only, pivot: center, axis: [1, 0, 0], mid: true, plus: "口を開ける" },
    // 口を開けると舌骨も下と後ろへ下がる（指2本分ほど開けて 1 cm ほど）。オトガイが下りても、舌骨との間の筋があごを引き下げ続けられる
    "hyoid-drop": { ja: "舌骨", moves: ["hyoid-bone"], pivot: round(middle(points("hyoid-bone"))), axis: unit([0, -1, -0.5]).map((v) => +v.toFixed(4)), mid: true, slide: true, plus: "下へ（mm）", follow: { "jaw-open": slideBy(0.6) } },
    "eye-yaw": { ja: "眼球", moves: ["eyeball"], pivot: eye, axis: [0, -1, 0], plus: "外転（外を向く）" },
    "eye-pitch": { ja: "眼球", moves: ["eyeball"], pivot: eye, axis: [-1, 0, 0], plus: "上を向く" },
  };
}

function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    const p = M.reduce((best, row, k) => (k >= i && Math.abs(row[i]) > Math.abs(M[best][i]) ? k : best), i);
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// 当てはめは数分かかるので、入力が同じなら前の答えを使う（data-raw/joint-fit.json。消せば計算し直す）
const CACHE_FILE = path.join(ROOT, "data-raw/joint-fit.json");
const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) : {};
function cached(key, compute) {
  if (!(key in cache)) {
    cache[key] = compute();
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
  }
  return cache[key];
}
// 手と足の種子骨（母指・母趾の付け根の掌側・底側）も一緒に動かす（無いと関節と筋の動きで宙に残る。docs/動きの図鑑.md）
const hand = ["carpal-bones", "metacarpals", "phalanges-hand", "sesamoid-bones-of-hand"];
const forearm = ["radius", "ulna", ...hand];
const arm = ["humerus", ...forearm];
const foot = ["tarsal-bones", "metatarsals", "phalanges-foot", "sesamoid-bones-of-foot"];
// 膝蓋骨は大腿骨について行き（股関節）、膝の角度に連動して大腿骨の上を滑る（patella・patella-y・patella-z）
const leg = ["tibia", "fibula", ...foot];
const skull = ["frontal-bone", "parietal-bone", "temporal-bone", "occipital-bone", "sphenoid-bone", "ethmoid-bone", "maxilla", "mandible",
  "zygomatic-bone", "nasal-bone", "lacrimal-bone", "palatine-bone", "vomer", "inferior-nasal-concha"];

const shoulder = headCenter("humerus", "head-of-humerus", 0.035);
const hip = headCenter("femur", "head-of-femur", 0.035);
// 肘の屈曲の軸は上腕骨小頭と滑車の中心を通る（ピンは前面にあるので1cm後ろへ）。向きは内側上顆→外側上顆
const elbow = add(mid(pin("capitulum-of-humerus"), pin("trochlea-of-humerus")), [0, 0, -0.01]);
const elbowAxis = unit(sub(pin("lateral-epicondyle-of-humerus"), pin("medial-epicondyle-of-humerus")));
// 前腕の回内・回外の軸は橈骨頭の中心と尺骨頭を通る（ピンは表面なので少し内へ）
const radialHead = add(pin("head-of-radius"), [0, -0.006, -0.004]);
const ulnarHead = add(pin("head-of-ulna"), [0.002, 0, 0.006]);
// 膝の屈曲の軸は大腿骨の内側上顆と外側上顆を結ぶ線のあたり
const knee = mid(pin("medial-epicondyle-of-femur"), pin("lateral-epicondyle-of-femur"));
const kneeAxis = unit(sub(pin("medial-epicondyle-of-femur"), pin("lateral-epicondyle-of-femur")));
// 足関節（距腿関節）の軸は内果と外果の先を結ぶ線
const ankle = mid(pin("medial-malleolus"), pin("lateral-malleolus"));
const ankleAxis = unit(sub(pin("lateral-malleolus"), pin("medial-malleolus")));
// 足の指（中足趾節関節）: 中足骨頭（前の端）を結ぶ線のまわりに回す。母趾（hallux）とほかの指（toes）で別の関節にして、
// 動かす部品を only で絞る（足の指の骨は1つの語「指骨（足）」なので）。軸は外側→内側（中足骨頭の並びに合わせて第2〜5趾は少し斜め）で、
// 正の角度で屈曲（指が下へ）
const metatarsalHeads = Object.fromEntries(termMeshes("metatarsals", "right").map(({ name, positions }) => {
  let best = null;
  for (let i = 0; i < positions.length; i += 3) if (!best || positions[i + 2] > best[2]) best = [positions[i], positions[i + 1], positions[i + 2]];
  // 頭の先から少し後ろ・上（頭の丸みの中心のあたり）
  return [name.toLowerCase().match(/(first|second|third|fourth|fifth)/)[1], add(best, [0, 0.004, -0.009])];
}));
const toeBones = termMeshes("phalanges-foot", "right");
const greatToe = toeBones.filter(({ name }) => /big toe/i.test(name)).map(({ id }) => id);
const lesserToes = toeBones.filter(({ name }) => !/big toe/i.test(name)).map(({ id }) => id);
// 手の指: 中手骨の頭（手根骨から遠い端）と底（近い端）。中手骨の向きは手根骨の中心から形の中心へ
const carpus = (() => {
  const pts = termMeshes("carpal-bones", "right").flatMap(({ bounds }) => [bounds[0], bounds[1]]);
  return scale(pts.reduce((sum, p) => add(sum, p), [0, 0, 0]), 1 / pts.length);
})();
const metacarpalEnds = Object.fromEntries(termMeshes("metacarpals", "right").map(({ name, positions }) => {
  let center = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) center = add(center, [positions[i], positions[i + 1], positions[i + 2]]);
  center = scale(center, 3 / positions.length);
  const axis = unit(sub(center, carpus));
  let head = null, base = null;
  for (let i = 0; i < positions.length; i += 3) {
    const p = [positions[i], positions[i + 1], positions[i + 2]];
    const s = p.reduce((sum, v, k) => sum + (v - center[k]) * axis[k], 0);
    if (!head || s > head.s) head = { s, p };
    if (!base || s < base.s) base = { s, p };
  }
  // 頭は丸みの中心のあたり（先から 8mm 戻る）、底は関節面から 4mm 入った所
  return [name.toLowerCase().match(/(first|second|third|fourth|fifth)/)[1], { head: add(head.p, scale(axis, -0.008)), base: add(base.p, scale(axis, 0.004)) }];
}));
const handBones = termMeshes("phalanges-hand", "right");
const thumbBones = handBones.filter(({ name }) => /thumb/i.test(name));
// 母指の種子骨は第1中手骨の頭と一緒に動く
const thumbSesamoids = (side) => termMeshes("sesamoid-bones-of-hand", side).map(({ id }) => id);
const fingerBones = handBones.filter(({ name }) => !/thumb/i.test(name)).map(({ id }) => id);
const firstMetacarpal = termMeshes("metacarpals", "right").filter(({ name }) => /first/i.test(name)).map(({ id }) => id);
// 母指の向き: 手根中手関節（第1中手骨の底）から末節骨の中心へ
const thumbTip = (() => {
  const { bounds } = thumbBones.find(({ name }) => /distal/i.test(name));
  return mid(bounds[0], bounds[1]);
})();
const thumbCmc = metacarpalEnds.first.base;
const thumbDir = unit(sub(thumbTip, thumbCmc));
// 指の1本ずつの関節（神経を切ったときの手の形。src/nerve-model.json）: 指節骨の端。前の骨の形の中心から次の骨の形の中心へ向かう向きでいちばん先の点から、
// 関節の丸みの中心のあたり（3mm 戻る）。指の名前は部品の名前（Proximal phalanx of right index finger など）から
const FINGERS = { index: 2, middle: 3, ring: 4, little: 5 };
const centerOf = ({ positions }) => {
  let c = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) c = add(c, [positions[i], positions[i + 1], positions[i + 2]]);
  return scale(c, 3 / positions.length);
};
const phalanx = (kind, finger) => handBones.find(({ name }) => new RegExp(`^${kind} phalanx of right ${finger}`, "i").test(name));
const tipToward = (bone, next) => {
  const from = centerOf(bone), dir = unit(sub(centerOf(next), from));
  let best = null;
  for (let i = 0; i < bone.positions.length; i += 3) {
    const p = [bone.positions[i], bone.positions[i + 1], bone.positions[i + 2]];
    const s = p.reduce((sum, v, k) => sum + (v - from[k]) * dir[k], 0);
    if (!best || s > best.s) best = { s, p };
  }
  return add(best.p, scale(dir, -0.003));
};
const fingerJoints = {};
for (const [finger, n] of Object.entries(FINGERS)) {
  const proximal = phalanx("proximal", finger), middle = phalanx("middle", finger), distal = phalanx("distal", finger);
  fingerJoints[n] = { proximal, middle, distal, pip: tipToward(proximal, middle), dip: tipToward(middle, distal) };
}
const thumbProximal = thumbBones.find(({ name }) => /proximal/i.test(name));
const thumbDistal = thumbBones.find(({ name }) => /distal/i.test(name));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// OpenSim・MyoSuite の座標（x 前・y 上・z 右）→ アプリの座標（x 本人の左・y 上・z 前）
const osim = (v) => [-v[2], v[1], v[0]];
// 肩甲骨の面の法線（後ろ外側向き）: 内側縁・関節窩・下角を通る面
const scapularNormal = (() => {
  const border = pins["medial-border-of-scapula"].at;
  const medial = scale(border.reduce((sum, p) => add(sum, p), [0, 0, 0]), 1 / border.length);
  const n = unit(cross(sub(pin("glenoid-cavity"), medial), sub(pin("inferior-angle-of-scapula"), medial)));
  return n[2] < 0 ? n : scale(n, -1);
})();
const capitate = (() => {
  const pts = termMeshes("capitate", "right").flatMap(({ bounds }) => [bounds[0], bounds[1]]);
  return mid(pts[0], pts[1]);
})();

// ---------------------------------------------------------------- 当てはめ（骨の形から）
function hinge(name, spec) {
  const key = JSON.stringify([name, spec.center, spec.radius, spec.axis, spec.pivot, spec.angles]);
  const r = cached(key, () => fitHinge(spec));
  console.log(`${name}: 中心を ${(Math.hypot(...sub(r.pivot, spec.pivot)) * 1000).toFixed(1)}mm 動かした（すき間の安静位 ${r.rest[1]}mm → 角度ごと ${r.report.map(([a, , c]) => `${a}°:${c}`).join(" ")}）`);
  return r.pivot;
}
// 肘（腕尺関節・腕橈関節）: 尺骨と橈骨を上腕骨に対して
const elbowPivot = hinge("肘関節", {
  moving: [...termMeshes("ulna", "right"), ...termMeshes("radius", "right")], fixed: termMeshes("humerus", "right"),
  center: elbow, radius: 0.04, axis: elbowAxis, pivot: elbow, angles: [20, 50, 80, 110, 140],
});
// 前腕の回内・回外（上・下橈尺関節）: 軸は橈骨頭の中心と尺骨頭の中心を通る。ピン（骨の表面の点）からではなく、
// 骨の断面（橈骨頭の高さ・尺骨頭の高さ 1.7〜2cm の帯）の点の中心で求める（ピンからずらした軸では回内で橈骨が尺骨頭にめり込んだ）。
// すき間が一定になる所を当てはめると、尺骨頭から外れた軸でも一定になってしまうので当てはめない
function sliceCenter(term, from, to) {
  let c = [0, 0, 0], n = 0;
  for (const { positions } of termMeshes(term, "right")) {
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i + 1] < from || positions[i + 1] > to) continue;
      c = add(c, [positions[i], positions[i + 1], positions[i + 2]]);
      n++;
    }
  }
  return scale(c, 1 / n);
}
const ulnaLowest = Math.min(...points("ulna").map((p) => p[1]));
const radiusTop = Math.max(...points("radius").map((p) => p[1]));
const forearmFit = { pivot: sliceCenter("radius", radiusTop - 0.02, radiusTop - 0.003), axis: null };
forearmFit.axis = unit(sub(forearmFit.pivot, sliceCenter("ulna", ulnaLowest + 0.003, ulnaLowest + 0.02)));
// 手首（橈骨手根関節）: 手根骨を橈骨に対して。掌屈・背屈と橈屈・尺屈で別に
const wristFlexPivot = hinge("手関節（掌屈・背屈）", {
  moving: termMeshes("carpal-bones", "right"), fixed: termMeshes("radius", "right"), center: capitate, radius: 0.035, axis: [-1, 0, 0], pivot: capitate, angles: [-60, -30, 30, 60],
});
const wristDevPivot = hinge("手関節（橈屈・尺屈）", {
  moving: termMeshes("carpal-bones", "right"), fixed: termMeshes("radius", "right"), center: capitate, radius: 0.035, axis: [0, 0, -1], pivot: capitate, angles: [-30, -15, 10, 20],
});
// 膝（脛骨大腿関節）: 脛骨を大腿骨に対して
const kneePivot = hinge("膝関節", {
  moving: termMeshes("tibia", "right"), fixed: termMeshes("femur", "right"), center: knee, radius: 0.05, axis: kneeAxis, pivot: knee, angles: [20, 45, 70, 95, 120],
});
// 膝蓋骨（膝蓋大腿関節）: 大腿骨の膝蓋面の上を滑る。回る角度は MyoLeg（Rajagopal ら 2016）の膝蓋骨の連動（膝の角度ラジアンの多項式）、
// 位置は角度ごとに、膝蓋面とのすき間と膝蓋靱帯（膝蓋骨尖〜脛骨粗面）の長さが安静位のまま保たれるよう当てはめる
const PATELLA_ROT = [0.01051, 0.02476, -1.31647, 0.71634, -0.1383];
const patellaRot = (deg) => -(PATELLA_ROT.reduce((sum, c, k) => sum + c * ((deg * Math.PI) / 180) ** k, 0) - PATELLA_ROT[0]) * 180 / Math.PI;
const patellaCenter = (() => {
  const ps = points("patella");
  return scale(ps.reduce((s0, p) => add(s0, p), [0, 0, 0]), 1 / ps.length);
})();
const patellaFit = cached(JSON.stringify(["膝蓋骨", kneePivot, kneeAxis, patellaCenter, PATELLA_ROT]), () => {
  const apex = pin("apex-of-patella"), tuberosity = pin("tibial-tuberosity");
  const ligament = Math.hypot(...sub(apex, tuberosity));
  const angles = [0, 10, 20, 30, 45, 60, 75, 90, 105, 120, 140];
  const rows = fitGlide({
    moving: termMeshes("patella", "right"), fixed: termMeshes("femur", "right"), near: pin("patellar-surface"), radius: 0.04,
    axis: kneeAxis, center: patellaCenter, angles, rotate: patellaRot, dirs: [[0, 1, 0], [0, 0, 1]],
    extra: (m, a) => (Math.hypot(...sub(apply(m, apex), apply(about(kneePivot, kneeAxis, a), tuberosity))) - ligament) * 1000,
  });
  console.log(`膝蓋骨: ${rows.map((r) => `${r.a}°:すき間${r.gap[1]}mm・靱帯${r.extra >= 0 ? "+" : ""}${r.extra}mm`).join(" ")}`);
  const xs = rows.map((r) => (r.a * Math.PI) / 180);
  return { y: polyfit(xs, rows.map((r) => r.t[0]), 4).map((c) => +c.toFixed(6)), z: polyfit(xs, rows.map((r) => r.t[1]), 4).map((c) => +c.toFixed(6)) };
});
// 足首（距腿関節）: 距骨を脛骨・腓骨に対して
const anklePivot = hinge("距腿関節", {
  moving: termMeshes("talus", "right"), fixed: [...termMeshes("tibia", "right"), ...termMeshes("fibula", "right")], center: ankle, radius: 0.04, axis: ankleAxis, pivot: ankle, angles: [-40, -20, 10, 20],
});
// 距骨下関節: 軸は MyoLeg の距骨下関節の軸（前・上・内側へ。Inman の軸）。踵骨と舟状骨（距踵舟関節で一緒に動く）を距骨に対して
const subtalarAxis = unit(osim([0.787180, 0.604747, -0.120949]));
const subtalarPivot = hinge("距骨下関節", {
  moving: [...termMeshes("calcaneus", "right"), ...termMeshes("navicular", "right")], fixed: termMeshes("talus", "right"),
  center: pin("head-of-talus"), radius: 0.05, axis: subtalarAxis, pivot: pin("head-of-talus"), angles: [-20, -10, 10, 20, 30],
});

// ---------------------------------------------------------------- 肩甲帯（Holzbaur 2005 の模型の肩甲上腕リズム）
// Holzbaur ら 2005 の模型（Stanford-VA upper limb model、BSD 3-Clause）の胸鎖関節・肩鎖関節の軸（胸郭の座標）と、上肢の挙上の角度に対する
// 係数（de Groot & Brand 2001）。MoBL-ARMS も同じ値
// 鎖骨は胸鎖関節で後退・挙上し、肩甲骨は鎖骨の外側端について行く（向きは戻す）うえで肩鎖関節で回る。上腕骨は肩甲骨の関節窩について行き、
// 向きは胸郭に対して肩関節の屈曲・外転・回旋で決まる（肩甲骨の回りを戻す）
const SC = add(pin("sternal-end-of-clavicle"), [-0.008, 0.004, 0]);
const SC_RETRACT = osim([0.0153, 0.9893, -0.1451]), SC_ELEVATE = osim([-0.9945, 0, -0.105]);
const AC_R2 = osim([0.1571, 0.9473, -0.2793]), AC_R3 = osim([-0.7541, 0.2976, 0.5855]), AC_R1 = osim([0.6377, 0.1186, 0.7611]);
const RHYTHM = { retract: -0.242, elevate: 0.1025, r2: -0.049, r3: 0.396, r1: 0.178 };
const deg = (rad) => (rad * 180) / Math.PI;
/** 上肢の挙上 E°・肩をすくめる g° のときの鎖骨と肩甲骨の行列（joints の並びと同じ順に掛ける）。r2・r1 は肩甲骨の内旋・後傾（°） */
function girdlePose(ac, E, g, r2 = RHYTHM.r2 * E, r1 = RHYTHM.r1 * E) {
  const clavicle = mul(about(SC, [0, 0, -1], g), mul(about(SC, SC_RETRACT, RHYTHM.retract * E), about(SC, SC_ELEVATE, RHYTHM.elevate * E)));
  const scapula = [about(ac, SC_ELEVATE, -RHYTHM.elevate * E), about(ac, SC_RETRACT, -RHYTHM.retract * E), about(ac, [0, 0, -1], -g),
    about(ac, AC_R2, r2), about(ac, AC_R3, RHYTHM.r3 * E), about(ac, AC_R1, r1)].reduce(mul, clavicle);
  return { clavicle, scapula };
}
// 肩鎖関節の回す中心: ピン（鎖骨の肩峰端の表面）の近くで、腕を上げる・肩をすくめるときに鎖骨と肩峰の面のすき間が変わらない所
const AC = cached(JSON.stringify(["肩鎖関節", pin("acromial-end-of-clavicle"), RHYTHM]), () => {
  const start = pin("acromial-end-of-clavicle");
  const prep = prepare(region(termMeshes("scapula", "right"), start, 0.03), termMeshes("clavicle", "right"), start, 0.03);
  const rest = measure(prep, I());
  const poses = [[40, 0], [80, 0], [120, 0], [150, 0], [0, 15], [0, 25], [0, -8]];
  const f = (x) => {
    const ac = add(start, x);
    return cost(prep, poses.map(([E, g]) => { const p = girdlePose(ac, E, g); return mul(invert(p.clavicle), p.scapula); }), rest);
  };
  const best = minimize(f, [0, 0, 0], [0.006, 0.006, 0.006], 120);
  console.log(`肩鎖関節: 中心を ${(Math.hypot(...best.x) * 1000).toFixed(1)}mm 動かした（${f([0, 0, 0]).toFixed(1)} → ${best.f.toFixed(1)}）`);
  return add(start, best.x);
});
// 肩甲骨が胸郭の上を滑る: 上方回旋は Holzbaur の割合のまま、内旋・外旋（r2）と後傾（r1）を挙上の角度ごとに当てはめ直す
// （BodyParts3D の胸郭と肩甲骨の形は Holzbaur の骨と違うので）。肩甲骨と肋骨の間には前鋸筋・肩甲下筋の層（約 1cm）があるので、
// 下角・上角・内側縁のすき間が安静位より広がるのは 8mm まで許し、狭まる（めり込む）のを強く避ける。肩甲骨全体のめり込みも見る
const scapulaGlide = cached(JSON.stringify(["肩甲胸郭2", AC, RHYTHM]), () => {
  const scapula = termMeshes("scapula", "right"), ribs = termMeshes("ribs", "right");
  const border = pins["medial-border-of-scapula"].at;
  const centers = [pin("inferior-angle-of-scapula"), pin("superior-angle-of-scapula"), border[Math.floor(border.length / 2)]];
  const preps = [...centers.map((c) => prepare(region(scapula, c, 0.03), ribs, c, 0.03)), prepare(scapula, ribs, pin("infraspinous-fossa"), 0.2)];
  const rests = preps.map((p) => measure(p, I()));
  const glide = (p, m, rest) => {
    const g = measure(p, m);
    const dc = (g.contact - rest.contact) * 1000, dm = (g.min - rest.min) * 1000;
    return 4 * Math.max(0, -dc - 1) ** 2 + 4 * Math.max(0, -dm - 1.5) ** 2 + Math.max(0, dc - 8) ** 2;
  };
  const rows = [];
  let prev = [RHYTHM.r2 * 20, RHYTHM.r1 * 20];
  for (const E of [20, 40, 60, 80, 100, 120, 140, 160]) {
    const mobl = [RHYTHM.r2 * E, RHYTHM.r1 * E];
    // Holzbaur の値から離れるほど少し不利に（めり込まないなら Holzbaur のまま）
    const f = ([r2, r1]) => {
      const m = girdlePose(AC, E, 0, r2, r1).scapula;
      return preps.reduce((sum, p, k) => sum + glide(p, m, rests[k]), 0) + 0.02 * ((r2 - mobl[0]) ** 2 + (r1 - mobl[1]) ** 2);
    };
    const starts = [prev, mobl].map((x) => minimize(f, x, [4, 4], 100));
    const best = starts.sort((a, b) => a.f - b.f)[0];
    prev = best.x;
    rows.push({ E, r2: best.x[0], r1: best.x[1], f: best.f });
  }
  console.log(`肩甲胸郭: ${rows.map((r) => `${r.E}°:内旋${(-r.r2).toFixed(0)}°・後傾${r.r1.toFixed(0)}°（${r.f.toFixed(1)}）`).join(" ")}`);
  const xs = [0, ...rows.map((r) => (r.E * Math.PI) / 180)];
  return {
    r2: polyfit(xs, [0, ...rows.map((r) => (r.r2 * Math.PI) / 180)], 3).map((c) => +c.toFixed(6)),
    r1: polyfit(xs, [0, ...rows.map((r) => (r.r1 * Math.PI) / 180)], 3).map((c) => +c.toFixed(6)),
  };
});
const girdleBones = ["clavicle", "scapula", ...arm];
const scapulaBones = ["scapula", ...arm];

// ---------------------------------------------------------------- 頚椎
// 首を回す動きの約半分は環軸関節（環椎が歯突起のまわりに回る）、残りは第2〜第7頚椎の間で少しずつ。横に倒す動きは
// 環椎後頭関節が少しと、第2〜第7頚椎の間でほぼ等しく（環軸関節はほとんど倒れない）。高さごとに、それより上の椎骨と頭を回す
const cervical = termMeshes("cervical-vertebrae", "all");
const skullIds = skull.flatMap((t) => termMeshes(t, "all").map(({ id }) => id));
const centroid = ({ positions }) => {
  let c = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) c = add(c, [positions[i], positions[i + 1], positions[i + 2]]);
  return scale(c, 3 / positions.length);
};
const VERTEBRAE = ["Atlas", "Axis", "Third cervical vertebra", "Fourth cervical vertebra", "Fifth cervical vertebra", "Sixth cervical vertebra", "Seventh cervical vertebra"]
  .map((name) => cervical.find((m) => m.name === name));
// 椎間円板は「頚椎」「胸椎」「腰椎」の語には入れない（円板まで骨の色に光らないように）ので、「椎間円板」の語から取り、関節の discs に
// 分けて書く（骨と一緒に動かす部品）。上から順に、第2頚椎の下〜第7頚椎の下・第1〜第12胸椎の下・第1〜第5腰椎の下の23個
const DISKS = termMeshes("intervertebral-disc", "all").map((m) => ({ ...m, c: centroid(m) })).sort((a, b) => b.c[1] - a.c[1]);
if (DISKS.length !== 23) throw new Error(`椎間円板が ${DISKS.length} 個（23個のはず）`);
const disks = DISKS.slice(0, 6);
const thoracicDisks = DISKS.slice(6, 18);
const lumbarDisks = DISKS.slice(18);
const idsOf = (list) => list.map(({ id }) => id);
// 第N頚椎の円板は第N・第N+1 の間。第2・第3頚椎の間は、1つ下の円板の中心を椎骨の中心の差だけ上へずらした所を中心にする
const diskBelow = (n) => (n > 2 ? disks[n - 2] : null);
// 高さ（上の椎骨の番号 2〜6）ごとの割合: 回旋・側屈・屈曲と伸展（うなずく動きは環椎後頭関節が約2割、環軸関節が約1割、残りは下の頚椎。
// 下の頚椎では第4〜第6頚椎の間がいちばん大きい）
const NECK_SHARE = { 2: [0.12, 0.17, 0.1], 3: [0.11, 0.2, 0.14], 4: [0.1, 0.2, 0.17], 5: [0.1, 0.19, 0.17], 6: [0.07, 0.16, 0.12] };
const neckLevels = {};
for (const upper of [6, 5, 4, 3, 2]) {
  const disk = diskBelow(upper);
  const center = disk ? disk.c : add(diskBelow(upper + 1).c, sub(centroid(VERTEBRAE[upper - 1]), centroid(VERTEBRAE[upper])));
  const above = idsOf(VERTEBRAE.slice(0, upper));
  // この高さより上の円板（第2・第3頚椎の間の動きでは無い）
  const discs = idsOf(disks.slice(0, upper - 2));
  const moves = ["cervical-vertebrae", ...skull];
  const only = [...above, ...skullIds];
  const [rot, side, flex] = NECK_SHARE[upper];
  neckLevels[`neck-rot-c${upper}`] = { ja: `第${upper}・第${upper + 1}頚椎の間`, moves, only, discs, pivot: center, axis: [0, 1, 0], mid: true, plus: "左を向く回旋", follow: { neck: [0, rot] } };
  neckLevels[`neck-side-c${upper}`] = { ja: `第${upper}・第${upper + 1}頚椎の間`, moves, only, discs, pivot: center, axis: [0, 0, 1], mid: true, plus: "右への側屈", follow: { "neck-side": [0, side] } };
  neckLevels[`neck-flex-c${upper}`] = { ja: `第${upper}・第${upper + 1}頚椎の間`, moves, only, discs, pivot: center, axis: [1, 0, 0], mid: true, plus: "屈曲（前へ曲げる）", follow: { "neck-flex": [0, flex] } };
}
neckLevels["neck-c1"] = { ja: "環軸関節", moves: ["atlas", ...skull], pivot: pin("dens-of-axis"), axis: [0, 1, 0], mid: true, plus: "左を向く回旋", follow: { neck: [0, 0.5] } };
neckLevels["neck-flex-c1"] = { ja: "環軸関節", moves: ["atlas", ...skull], pivot: pin("dens-of-axis"), axis: [1, 0, 0], mid: true, plus: "屈曲（前へ曲げる）", follow: { "neck-flex": [0, 0.1] } };
// 環椎後頭関節: 後頭顆の間（正中）で頭だけを倒す
const condyle = pin("occipital-condyle");
neckLevels["neck-c0"] = { ja: "環椎後頭関節", moves: skull, pivot: [0, condyle[1], condyle[2]], axis: [0, 0, 1], mid: true, plus: "右への側屈", follow: { "neck-side": [0, 0.08] } };
neckLevels["neck-flex-c0"] = { ja: "環椎後頭関節", moves: skull, pivot: [0, condyle[1], condyle[2]], axis: [1, 0, 0], mid: true, plus: "屈曲（うなずく）", follow: { "neck-flex": [0, 0.2] } };

// ---------------------------------------------------------------- 体幹（腰椎）
// 歩くときの骨盤と胸郭の動きの差と、体幹の動き（起こす・反らす・横に倒す・ひねる）。側屈と屈曲は腰椎の5つの高さ（第1腰椎/第2腰椎〜
// 第5腰椎/仙骨）に等しく分け、その高さより上の骨（腰椎・胸椎・肋骨・胸骨・肩甲帯と腕・頚椎・頭）を回す。腰椎の部品は only で絞り、
// それより上の骨（Z-Anatomy の肋軟骨も入る語）は語ごと動かす（同じ角度の2つの関節）。
// 回旋は、腰椎の椎間関節の面が前後を向いていて左右へは1つの高さで1〜2°しか回らないので、大部分を胸椎の下半分（第7胸椎〜第1腰椎）に分ける
// （White & Panjabi の動く範囲の割合）。肋骨は第1〜第10を胸骨とひとまとまりに（肋軟骨でつながっている）、第11・第12は自分の胸椎と一緒に回す
const lumbar = termMeshes("lumbar-vertebrae", "all").map((m) => ({ ...m, c: centroid(m) }));
const UPPER_BODY = ["thoracic-vertebrae", "ribs", "costal-cartilages", "sternum", "hyoid-bone", "cervical-vertebrae", ...skull, "clavicle", "scapula", ...arm];
// 回旋の割合: 腰椎は1つの高さに 0.05、第N胸椎の下は THORAX_ROT（合わせて 1）
const LUMBAR_ROT = 0.05;
const THORAX_ROT = { 12: 0.05, 11: 0.07, 10: 0.13, 9: 0.16, 8: 0.17, 7: 0.17 };
const trunkLevels = {};
for (let n = 5; n >= 1; n--) {
  const disk = lumbarDisks[n - 1];
  const above = lumbar.filter((m) => m.c[1] > disk.c[1] + 0.002).map(({ id }) => id);
  for (const [kind, axis, plus] of [["rot", [0, 1, 0], "左を向く回旋"], ["side", [0, 0, 1], "右への側屈"], ["flex", [1, 0, 0], "屈曲（前へ曲げる）"]]) {
    const common = { ja: `第${n}腰椎の下`, pivot: disk.c, axis, mid: true, plus, follow: { [`trunk-${kind}`]: [0, kind === "rot" ? LUMBAR_ROT : 0.2] } };
    trunkLevels[`trunk-${kind}-l${n}`] = { ...common, moves: ["lumbar-vertebrae"], only: above, discs: idsOf(lumbarDisks.slice(0, n - 1)) };
    trunkLevels[`trunk-${kind}-l${n}-up`] = { ...common, moves: UPPER_BODY, discs: idsOf([...disks, ...thoracicDisks]) };
  }
}
const THORACIC = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
const thoracic = termMeshes("thoracic-vertebrae", "all").map((m) => ({ ...m, c: centroid(m) }));
const ribs = termMeshes("ribs", "all");
for (const n of Object.keys(THORAX_ROT).map(Number).sort((a, b) => b - a)) {
  const named = (list, k) => list.filter(({ name }) => new RegExp(`\\b${THORACIC[k - 1]}\\b`, "i").test(name));
  // 第12胸椎の下は、上の円板から椎骨1つ分ずらした所を中心にする
  const vertebra = (k) => named(thoracic, k)[0];
  const pivot = n < 12 ? thoracicDisks[n - 1].c : add(thoracicDisks[n - 2].c, sub(vertebra(n).c, vertebra(n - 1).c));
  const above = thoracic.filter((m) => m.c[1] > pivot[1] + 0.002).map(({ id }) => id);
  const carried = THORACIC.flatMap((_, i) => (i + 1 <= Math.max(n, 10) ? named(ribs, i + 1).map(({ id }) => id) : []));
  const common = { ja: `第${n}胸椎の下`, pivot, axis: [0, 1, 0], mid: true, plus: "左を向く回旋", follow: { "trunk-rot": [0, THORAX_ROT[n]] } };
  trunkLevels[`trunk-rot-t${n}`] = { ...common, moves: ["thoracic-vertebrae", "ribs"], only: [...above, ...carried], discs: idsOf(thoracicDisks.slice(0, n - 1)) };
  trunkLevels[`trunk-rot-t${n}-up`] = { ...common, moves: UPPER_BODY.filter((t) => t !== "thoracic-vertebrae" && t !== "ribs"), discs: idsOf(disks) };
}

const joints = {
  // 体幹の回旋・側屈・伸展（歩行で骨盤に対する胸郭の動き）。骨は下の trunk-…-l1〜l5 が腰椎の高さごとに分けて動かす
  "trunk-rot": { ja: "腰椎", moves: [], pivot: lumbarDisks[2].c, axis: [0, 1, 0], mid: true, plus: "左を向く回旋" },
  "trunk-side": { ja: "腰椎", moves: [], pivot: lumbarDisks[2].c, axis: [0, 0, 1], mid: true, plus: "右への側屈" },
  "trunk-flex": { ja: "腰椎", moves: [], pivot: lumbarDisks[2].c, axis: [1, 0, 0], mid: true, plus: "屈曲（前へ曲げる）" },
  ...trunkLevels,
  // 肩甲骨の挙上・下制（肩をすくめる）: 鎖骨を胸鎖関節で回し、肩甲骨と腕は鎖骨の外側端について上下する（向きは girdle-un で戻す）
  girdle: { ja: "胸鎖関節", moves: girdleBones, pivot: SC, axis: [0, 0, -1], plus: "挙上" },
  // 肩甲骨の前方突出（外転）・後退（内転）: 鎖骨を胸鎖関節で縦の軸のまわりに回し、肩甲骨は胸郭に沿って前外側へ回り込む
  "girdle-protract": { ja: "胸鎖関節", moves: girdleBones, pivot: SC, axis: [0, 1, 0], plus: "前方突出（外転）" },
  // 腕を上げるときの鎖骨の後退・挙上（連動）
  "sc-retract": { ja: "胸鎖関節", moves: girdleBones, pivot: SC, axis: SC_RETRACT, plus: "後退の向きを負", follow: { elevation: [0, RHYTHM.retract] } },
  "sc-elevate": { ja: "胸鎖関節", moves: girdleBones, pivot: SC, axis: SC_ELEVATE, plus: "挙上", follow: { elevation: [0, RHYTHM.elevate] } },
  // 肩甲骨は鎖骨の外側端について行くだけで、鎖骨と一緒には回らない（肩鎖関節のまわりに戻す。後に回したものから先に戻す）
  "scap-unelevate": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: SC_ELEVATE, plus: "（戻す）", follow: { elevation: [0, -RHYTHM.elevate] } },
  "scap-unretract": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: SC_RETRACT, plus: "（戻す）", follow: { elevation: [0, -RHYTHM.retract] } },
  "girdle-un": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: [0, 0, -1], plus: "（戻す）", follow: { girdle: [0, -1] } },
  // 肩甲骨の回り（肩鎖関節）: 内旋・外旋（r2）・上方回旋（r3。肩甲骨の面に直角な軸）・後傾（r1。肩甲棘に沿う軸）。
  // 腕を上げると連動し、scapula-rot（上方回旋）でも同じ割合で回す
  "scap-r2": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: AC_R2, plus: "（肩甲骨の内旋の向きを負）", follow: { elevation: scapulaGlide.r2, "scapula-rot": [0, RHYTHM.r2 / RHYTHM.r3] } },
  "scap-r3": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: AC_R3, plus: "上方回旋", follow: { elevation: [0, RHYTHM.r3], "scapula-rot": [0, 1] } },
  "scap-r1": { ja: "肩鎖関節", moves: scapulaBones, pivot: AC, axis: AC_R1, plus: "後傾", follow: { elevation: scapulaGlide.r1, "scapula-rot": [0, RHYTHM.r1 / RHYTHM.r3] } },
  // 肩甲骨の上方回旋（運動の用語・筋の作用で決める角度）。骨は scap-r1〜r3 が動かす（腕も一緒に動く）
  "scapula-rot": { ja: "肩甲骨", moves: [], pivot: AC, axis: AC_R3, plus: "上方回旋" },
  // 上腕骨は肩甲骨の関節窩について行き、腕を上げるときの肩甲骨の回りは戻す（向きは胸郭に対する肩関節の角度で決まる）
  "hum-un-r1": { ja: "肩関節", moves: arm, pivot: shoulder, axis: AC_R1, plus: "（戻す）", follow: { elevation: scapulaGlide.r1.map((c) => -c) } },
  "hum-un-r3": { ja: "肩関節", moves: arm, pivot: shoulder, axis: AC_R3, plus: "（戻す）", follow: { elevation: [0, -RHYTHM.r3] } },
  "hum-un-r2": { ja: "肩関節", moves: arm, pivot: shoulder, axis: AC_R2, plus: "（戻す）", follow: { elevation: scapulaGlide.r2.map((c) => -c) } },
  // 肩関節の屈曲・外転・回旋の角度は、胸郭に対する上腕の角度（腕を上げる角度。肩甲骨の動きは上の連動が受け持つ）
  "shoulder-flex": { ja: "肩関節", moves: arm, pivot: shoulder, axis: [-1, 0, 0], plus: "屈曲" },
  "shoulder-abd": { ja: "肩関節", moves: arm, pivot: shoulder, axis: [0, 0, -1], plus: "外転" },
  "shoulder-rot": { ja: "肩関節", moves: arm, pivot: shoulder, axis: unit(sub(elbow, shoulder)), plus: "外旋" },
  elbow: { ja: "肘関節", moves: forearm, pivot: elbowPivot, axis: elbowAxis, plus: "屈曲" },
  forearm: { ja: "上・下橈尺関節", moves: ["radius", ...hand], pivot: forearmFit.pivot, axis: forearmFit.axis, plus: "回内" },
  "wrist-flex": { ja: "手関節", moves: hand, pivot: wristFlexPivot, axis: [-1, 0, 0], plus: "屈曲（掌屈）" },
  "wrist-dev": { ja: "手関節", moves: hand, pivot: wristDevPivot, axis: [0, 0, -1], plus: "橈屈" },
  // 母指の手根中手関節（鞍関節）: 第1中手骨と母指の骨だけを動かす。手のひらは前を向くので、掌側外転は前へ、屈曲は手のひらを横切って内側へ。
  // 対立はこの2つを合わせて示す
  "thumb-abd": {
    ja: "母指の手根中手関節", moves: ["metacarpals", "phalanges-hand", "sesamoid-bones-of-hand"], only: [...firstMetacarpal, ...thumbBones.map(({ id }) => id), ...thumbSesamoids("right")],
    pivot: thumbCmc, axis: unit(cross(thumbDir, [0, 0, 1])), plus: "掌側外転",
  },
  "thumb-flex": {
    ja: "母指の手根中手関節", moves: ["metacarpals", "phalanges-hand", "sesamoid-bones-of-hand"], only: [...firstMetacarpal, ...thumbBones.map(({ id }) => id), ...thumbSesamoids("right")],
    pivot: thumbCmc, axis: unit(cross(thumbDir, [1, 0, 0])), plus: "屈曲",
  },
  // 母指の中手指節関節・指節間関節（屈曲の軸は手根中手関節の屈曲と同じ向き）
  "thumb-mp": {
    ja: "母指の中手指節関節", moves: ["phalanges-hand"], only: [thumbProximal.id, thumbDistal.id],
    pivot: metacarpalEnds.first.head, axis: unit(cross(thumbDir, [1, 0, 0])), plus: "屈曲",
  },
  "thumb-ip": {
    ja: "母指の指節間関節", moves: ["phalanges-hand"], only: [thumbDistal.id],
    pivot: tipToward(thumbProximal, thumbDistal), axis: unit(cross(thumbDir, [1, 0, 0])), plus: "屈曲",
  },
  // 第2〜5指の中手指節関節: 中手骨の頭を結ぶ線のまわりに回す（正で屈曲＝指が前へ）。指の骨は1つの語「指骨（手）」なので only で絞る
  fingers: {
    ja: "第2〜5指の中手指節関節", moves: ["phalanges-hand"], only: fingerBones,
    pivot: mid(metacarpalEnds.second.head, metacarpalEnds.fifth.head), axis: unit(sub(metacarpalEnds.second.head, metacarpalEnds.fifth.head)), plus: "屈曲",
  },
  // 第2〜5指の1本ずつ（中手指節関節・近位指節間関節・遠位指節間関節）。軸は第2〜5指の中手指節関節と同じ向き。神経を切ったときの手の形で使う
  ...Object.fromEntries(Object.entries(FINGERS).flatMap(([finger, n]) => {
    const { proximal, middle, distal, pip, dip } = fingerJoints[n];
    const name = { 2: "示指", 3: "中指", 4: "環指", 5: "小指" }[n];
    const axis = unit(sub(metacarpalEnds.second.head, metacarpalEnds.fifth.head));
    const head = metacarpalEnds[{ 2: "second", 3: "third", 4: "fourth", 5: "fifth" }[n]].head;
    return [
      [`mcp${n}`, { ja: `${name}の中手指節関節`, moves: ["phalanges-hand"], only: [proximal.id, middle.id, distal.id], pivot: head, axis, plus: "屈曲" }],
      // 指を開く・閉じる（動きの図鑑）。手のひらに直角な軸で、正の角度で親指の側へ
      [`mcp${n}-abd`, { ja: `${name}の中手指節関節`, moves: ["phalanges-hand"], only: [proximal.id, middle.id, distal.id], pivot: head, axis: [0, 0, -1], plus: "橈側へ" }],
    ];
  })),
  ...Object.fromEntries(Object.entries(FINGERS).map(([, n]) => {
    const { middle, distal, pip } = fingerJoints[n];
    const name = { 2: "示指", 3: "中指", 4: "環指", 5: "小指" }[n];
    return [`pip${n}`, { ja: `${name}の近位指節間関節`, moves: ["phalanges-hand"], only: [middle.id, distal.id], pivot: pip, axis: unit(sub(metacarpalEnds.second.head, metacarpalEnds.fifth.head)), plus: "屈曲" }];
  })),
  ...Object.fromEntries(Object.entries(FINGERS).map(([, n]) => {
    const { distal, dip } = fingerJoints[n];
    const name = { 2: "示指", 3: "中指", 4: "環指", 5: "小指" }[n];
    return [`dip${n}`, { ja: `${name}の遠位指節間関節`, moves: ["phalanges-hand"], only: [distal.id], pivot: dip, axis: unit(sub(metacarpalEnds.second.head, metacarpalEnds.fifth.head)), plus: "屈曲" }];
  })),
  "hip-flex": { ja: "股関節", moves: ["femur", "patella", ...leg], pivot: hip, axis: [-1, 0, 0], plus: "屈曲" },
  "hip-abd": { ja: "股関節", moves: ["femur", "patella", ...leg], pivot: hip, axis: [0, 0, -1], plus: "外転" },
  "hip-rot": { ja: "股関節", moves: ["femur", "patella", ...leg], pivot: hip, axis: unit(sub(ankle, hip)), plus: "外旋" },
  knee: { ja: "膝関節", moves: leg, pivot: kneePivot, axis: kneeAxis, plus: "屈曲" },
  // 膝蓋骨: 大腿骨に対して上下・前後に滑り（slide。値は mm）、膝の屈曲と同じ向きに回る
  "patella-y": { ja: "膝蓋大腿関節", moves: ["patella"], pivot: patellaCenter, axis: [0, 1, 0], slide: true, plus: "上へ（mm）", follow: { knee: patellaFit.y } },
  "patella-z": { ja: "膝蓋大腿関節", moves: ["patella"], pivot: patellaCenter, axis: [0, 0, 1], slide: true, plus: "前へ（mm）", follow: { knee: patellaFit.z } },
  patella: { ja: "膝蓋大腿関節", moves: ["patella"], pivot: patellaCenter, axis: kneeAxis, plus: "屈曲", follow: { knee: [0, ...PATELLA_ROT.slice(1).map((c) => -c)] } },
  ankle: { ja: "距腿関節", moves: foot, pivot: anklePivot, axis: ankleAxis, plus: "背屈" },
  // 距骨下関節: 軸は踵骨の後外側から距骨頭へ、前・上・内側へ傾いて通る（MyoLeg の軸。約37°上向き）。内反は足の裏が内を向き、
  // 前足が内へ振れる（回外）。距骨は動かさない
  subtalar: {
    ja: "距骨下関節", moves: ["calcaneus", "navicular", "cuboid", "cuneiforms", "metatarsals", "phalanges-foot", "sesamoid-bones-of-foot"],
    pivot: subtalarPivot, axis: subtalarAxis, plus: "内反",
  },
  hallux: {
    ja: "母趾の中足趾節関節", moves: ["phalanges-foot"], only: greatToe,
    pivot: metatarsalHeads.first, axis: unit([1, 0, 0.15]), plus: "屈曲",
  },
  toes: {
    ja: "第2〜5趾の中足趾節関節", moves: ["phalanges-foot"], only: lesserToes,
    pivot: mid(metatarsalHeads.second, metatarsalHeads.fifth), axis: unit([1, 0.05, 0.35]), plus: "屈曲",
  },
  // 首の回旋・側屈（運動の用語で決める角度）。骨は下の neck-c… が、頚椎の高さごとに分けて動かす
  neck: { ja: "頚椎", moves: [], pivot: pin("dens-of-axis"), axis: [0, 1, 0], mid: true, plus: "左を向く回旋" },
  "neck-side": { ja: "頚椎", moves: [], pivot: add(pin("dens-of-axis"), [0, -0.035, 0]), axis: [0, 0, 1], mid: true, plus: "右への側屈" },
  "neck-flex": { ja: "頚椎", moves: [], pivot: add(pin("dens-of-axis"), [0, -0.035, 0]), axis: [1, 0, 0], mid: true, plus: "屈曲（前へ曲げる）" },
  ...neckLevels,
  ...headJoints(),
};
// 左の手足の関節（<ID>-l。動きの図鑑の歩行・片脚立ちで左脚と腕の振りを動かす。docs/動きの図鑑.md「動きを増やす」）。
// 右の関節を体の正中面で折り返す: 中心は x を反対に、回す軸は (x, -y, -z)（鏡に映した回転は向きが逆になるので、軸も反対にして
// 同じ角度で同じ名前の運動になるように）、slide の向きは (-x, y, z)。side: "left" の関節は左の部品（x > 0）だけを動かす。
// 手足の指の骨は左の部品の ID で絞る（指は、両手でバーやダンベルを握る動きで使う）
const leftToes = termMeshes("phalanges-foot", "left").filter(({ name }) => /\bleft\b/i.test(name));
const leftHand = (pattern) => termMeshes("phalanges-hand", "left").filter(({ name }) => /\bleft\b/i.test(name) && pattern.test(name)).map(({ id }) => id);
const LEFT_HAND = Object.fromEntries(Object.entries(FINGERS).flatMap(([finger, n]) => [
  [`mcp${n}`, leftHand(new RegExp(`left ${finger} finger`, "i"))],
  [`mcp${n}-abd`, leftHand(new RegExp(`left ${finger} finger`, "i"))],
  [`pip${n}`, leftHand(new RegExp(`(middle|distal) phalanx of left ${finger} finger`, "i"))],
  [`dip${n}`, leftHand(new RegExp(`distal phalanx of left ${finger} finger`, "i"))],
]));
const leftThumb = termMeshes("phalanges-hand", "left").filter(({ name }) => /\bleft thumb/i.test(name));
const leftFirstMetacarpal = termMeshes("metacarpals", "left").filter(({ name }) => /first/i.test(name) && /left/i.test(name)).map(({ id }) => id);
const LEFT_THUMB = {
  "thumb-abd": [...leftFirstMetacarpal, ...leftThumb.map(({ id }) => id), ...thumbSesamoids("left")], "thumb-flex": [...leftFirstMetacarpal, ...leftThumb.map(({ id }) => id), ...thumbSesamoids("left")],
  "thumb-mp": leftThumb.map(({ id }) => id), "thumb-ip": leftThumb.filter(({ name }) => /distal/i.test(name)).map(({ id }) => id),
};
const LEFT_ONLY = {
  ...LEFT_THUMB,
  ...LEFT_HAND,
  hallux: leftToes.filter(({ name }) => /big toe/i.test(name)).map(({ id }) => id),
  toes: leftToes.filter(({ name }) => !/big toe/i.test(name)).map(({ id }) => id),
};
const MIRRORED = ["eye-yaw", "eye-pitch", "girdle", "girdle-protract", "sc-retract", "sc-elevate", "scap-unelevate", "scap-unretract", "girdle-un", "scap-r2", "scap-r3", "scap-r1",
  "scapula-rot", "hum-un-r1", "hum-un-r3", "hum-un-r2", "shoulder-flex", "shoulder-abd", "shoulder-rot", "elbow", "forearm",
  "wrist-flex", "wrist-dev", "hip-flex", "hip-abd", "hip-rot", "knee", "patella-y", "patella-z", "patella", "ankle", "subtalar", "hallux", "toes", ...Object.keys(LEFT_THUMB), ...Object.keys(LEFT_HAND)];
for (const id of MIRRORED) {
  const joint = joints[id];
  const { only: _only, follow, ...rest } = joint;
  joints[`${id}-l`] = {
    ...rest,
    pivot: [-joint.pivot[0], joint.pivot[1], joint.pivot[2]],
    axis: joint.slide ? [-joint.axis[0], joint.axis[1], joint.axis[2]] : [joint.axis[0], -joint.axis[1], -joint.axis[2]],
    side: "left",
    ...(LEFT_ONLY[id] ? { only: LEFT_ONLY[id] } : {}),
    // 連動は左の関節に（上肢の挙上は elevation-l）
    ...(follow ? { follow: Object.fromEntries(Object.entries(follow).map(([leader, poly]) => [`${leader}-l`, poly])) } : {}),
  };
}
for (const joint of Object.values(joints)) {
  joint.pivot = round(joint.pivot);
  joint.axis = round(joint.axis);
  if (joint.follow) for (const leader of Object.keys(joint.follow)) joint.follow[leader] = joint.follow[leader].map((c) => +c.toFixed(6));
}
fs.writeFileSync(path.join(ROOT, "content/joints.json"), `${JSON.stringify(joints, null, 1).replace(/\[\s+([^\[\]{}]*?)\s+\]/g, (_, inner) => `[${inner.replace(/\s+/g, " ")}]`)}\n`);
console.log(`content/joints.json: ${Object.keys(joints).length} 関節`);
