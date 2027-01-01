// 神経を切るの「しびれる所」（docs/神経を切る.md「皮膚」）: 右の上肢・下肢の皮膚を、感覚を伝える皮神経の受け持ちごとに分けた GLB を作る。
//   npx tsx scripts/nerve-skin/build.mjs            # 約20秒
//   npx tsx scripts/nerve-skin/build.mjs --shots <フォルダ>   # 確かめる絵（前・後ろ・外・内、手と足の拡大）も
// 形: BodyParts3D 4.0 の皮膚（FJ2810。© ライフサイエンス統合データベースセンター、CC BY 4.0）。
// 分け方: 皮膚の点ごとに、いちばん近い骨と、その骨の軸のまわりの向き（前＝0°・外側＝90°・後ろ＝180°・内側＝-90°）と軸の上の位置で決める。
// 受け持ちは教科書の皮神経の図の標準の形（1918年版グレイ解剖学の図 812〜815・826〜833〈公有〉と同じ区分）。実際には人による違いと、となりとの重なりがある。
// 出力: public/models/nerve-skin.<ハッシュ>.glb（部品の名前＝受け持ちの ID）と src/motion-models/nerve-skin-file.ts。名札の点と固有の領域は GLB の extras
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { MeshoptSimplifier } from "meshoptimizer";
import { db, loadDb, termMeshes } from "../pins/geometry.mjs";
import { normalsOf, writeGlb } from "../raw-mesh.mjs";

await loadDb();
await MeshoptSimplifier.ready;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const off = (a, u) => unit(add(a, u, -dot(a, u)));
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- 骨（右側）
const BONES = ["clavicle", "scapula", "humerus", "radius", "ulna", "carpal-bones", "metacarpals", "phalanges-hand", "ribs", "hip-bone", "sacrum", "femur", "patella", "tibia", "fibula", "tarsal-bones", "metatarsals", "phalanges-foot"];
const bones = BONES.flatMap((term) => termMeshes(term).map((m) => ({ term, name: m.name, positions: m.positions })));
const DIGIT = { thumb: 1, index: 2, middle: 3, ring: 4, little: 5, big: 1, second: 2, third: 3, fourth: 4, first: 1, fifth: 5 };
for (const bone of bones) {
  const word = bone.name.toLowerCase().match(/thumb|index|middle finger|ring|little|big|first|second|third|fourth|fifth/)?.[0]?.split(" ")[0];
  bone.digit = word ? DIGIT[word] : 0;
  const c = [0, 0, 0];
  for (let i = 0; i < bone.positions.length; i++) c[i % 3] += (bone.positions[i] * 3) / bone.positions.length;
  bone.center = c;
}
const find = (term, digit, part) => bones.find((b) => b.term === term && b.digit === digit && (!part || b.name.toLowerCase().startsWith(part)));

// 近い骨を引く格子（12mm）
const CELL = 0.012;
const grid = new Map();
bones.forEach((bone, b) => {
  for (let i = 0; i < bone.positions.length; i += 3) {
    const key = `${Math.floor(bone.positions[i] / CELL)},${Math.floor(bone.positions[i + 1] / CELL)},${Math.floor(bone.positions[i + 2] / CELL)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)).push(b, i);
  }
});
function nearest(p, reach = 9) {
  const c = p.map((v) => Math.floor(v / CELL));
  let best = Infinity, hit = -1;
  for (let r = 0; r <= reach; r++) {
    if (best < ((r - 1) * CELL) ** 2) break;
    for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
      if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== r) continue;
      const list = grid.get(`${c[0] + x},${c[1] + y},${c[2] + z}`);
      if (!list) continue;
      for (let k = 0; k < list.length; k += 2) {
        const q = bones[list[k]].positions, i = list[k + 1];
        const d = (q[i] - p[0]) ** 2 + (q[i + 1] - p[1]) ** 2 + (q[i + 2] - p[2]) ** 2;
        if (d < best) { best = d; hit = list[k]; }
      }
    }
  }
  return hit < 0 ? null : bones[hit];
}

// ---------------------------------------------------------------- 手足の軸
const J = JSON.parse(fs.readFileSync("content/joints.json", "utf8"));
const SHOULDER = J["shoulder-flex"].pivot, ELBOW = J.elbow.pivot, WRIST = J["wrist-flex"].pivot;
const HIP = J["hip-flex"].pivot, KNEE = J.knee.pivot, ANKLE = J.ankle.pivot;
/** 軸 a→b の上の位置 t（0〜1）と、まわりの向き（°。前 0・外側 90・後ろ ±180・内側 -90） */
function around(p, a, b, lateral = [-1, 0, 0]) {
  const u = unit(sub(b, a)), length = Math.hypot(...sub(b, a));
  const d = sub(p, a), t = dot(d, u) / length;
  const lat = off(lateral, u), ant = off([0, 0, 1], u);
  const side = off(add(lat, ant, -dot(lat, ant)), u);
  return { t, deg: (Math.atan2(dot(d, side), dot(d, ant)) * 180) / Math.PI };
}
const wrap = (deg, from) => ((((deg - from) % 360) + 360) % 360) + from;

// 手のひらの向き: 中手骨の並び（示指→小指）と指の軸から
const mc = [2, 3, 4, 5].map((k) => find("metacarpals", k));
const handAxis = unit(sub(find("phalanges-hand", 3, "proximal").center, mc[1].center));
const handRadial = off(sub(mc[0].center, mc[3].center), handAxis);
const palmar = (() => {
  const n = unit([handAxis[1] * handRadial[2] - handAxis[2] * handRadial[1], handAxis[2] * handRadial[0] - handAxis[0] * handRadial[2], handAxis[0] * handRadial[1] - handAxis[1] * handRadial[0]]);
  return n[2] > 0 ? n : n.map((v) => -v); // 解剖学的正位で手のひらは前
})();
const digitFrame = (k) => {
  const [a, b] = k === 1 ? ["proximal", "distal"].map((s) => find("phalanges-hand", 1, s)) : ["proximal", "distal"].map((s) => find("phalanges-hand", k, s));
  const axis = unit(sub(b.center, a.center));
  // 母指は、ほかの指に対して手のひらの面が内（尺側）へ向いている
  const face = k === 1 ? unit(add(palmar.map((v) => v * 0.6), handRadial, -0.8)) : palmar;
  const pal = off(face, axis);
  const rad = off(add(k === 1 ? add(handRadial, palmar, 0.8) : handRadial, pal, -dot(handRadial, pal)), axis);
  return { a: a.center, b: b.center, axis, pal, rad, length: Math.hypot(...sub(b.center, a.center)) };
};
const digits = Object.fromEntries([1, 2, 3, 4, 5].map((k) => [k, digitFrame(k)]));
const ringAxis = { at: mc[2].center, dir: unit(sub(digits[4].a, mc[2].center)) };

function handTerritory(p, bone, normal) {
  if (bone.digit && bone.term === "phalanges-hand") {
    const f = digits[bone.digit];
    const d = sub(p, f.a);
    const along = dot(d, f.axis) / f.length;
    const front = dot(unit(add(d, f.axis, -dot(d, f.axis))), f.pal) > -0.2;
    const radialSide = dot(d, f.rad) > 0;
    const k = bone.digit;
    const ulnar = k === 5 || (k === 4 && !radialSide);
    if (front) return ulnar ? "ulnar-palmar" : "median-digits";
    // 背側: 示指・中指・環指の橈側の先（近位指節間関節より先）は正中神経、小指と環指の尺側の先は尺骨神経の掌側の枝、母指は橈骨神経
    if (k === 1) return along > 1.12 ? "median-digits" : "radial-hand";
    if (along > 0.62) return ulnar ? "ulnar-palmar" : "median-digits";
    return ulnar ? "ulnar-dorsal" : "radial-hand";
  }
  const front = dot(normal, palmar) > -0.12;
  const radialSide = dot(sub(p, add(ringAxis.at, ringAxis.dir, dot(sub(p, ringAxis.at), ringAxis.dir))), handRadial) > 0;
  if (!front) return radialSide ? "radial-hand" : "ulnar-dorsal";
  if (!radialSide) return "ulnar-palmar";
  const thumbSide = bone.digit === 1 && dot(normal, handRadial) > 0.55;
  if (thumbSide) return "radial-hand";
  const along = dot(sub(p, mc[1].center), handAxis);
  return along > 0.022 ? "median-digits" : "median-palm";
}

function armTerritory(p, normal, bone) {
  if (["metacarpals", "phalanges-hand"].includes(bone.term) || (bone.term === "carpal-bones" && dot(sub(p, WRIST), handAxis) > 0.004)) return handTerritory(p, bone, normal);
  const upper = around(p, SHOULDER, ELBOW), lower = around(p, ELBOW, WRIST);
  if (lower.t < 0 || (upper.t < 1 && ["humerus", "scapula", "clavicle", "ribs"].includes(bone.term))) {
    const { t, deg } = upper;
    if (t < 0.03) return "supraclavicular";
    const a = wrap(deg, -145);
    if (a < mix(-20, 5, smoothstep(0.2, 0.9, t))) return "medial-brachial";
    const back = 172 - 32 * smoothstep(0.42, 0.62, t);
    if (a < back) return t < 0.55 ? "axillary" : "radial-arm";
    return "radial-arm-back";
  }
  const { t, deg } = lower;
  const a = wrap(deg, -165);
  if (t > 1.0 && a > 60 && a < 170) return "radial-hand";
  if (a >= 2 && a < 128) return "musculocutaneous";
  if (a >= 128 && a < 128 + 67 - 25 * t) return "radial-forearm";
  return "medial-antebrachial";
}

// 足: 第1〜第5の列（中足骨の中心 → 中節・末節）
const mt = [1, 2, 3, 4, 5].map((k) => find("metatarsals", k));
const toe = [1, 2, 3, 4, 5].map((k) => find("phalanges-foot", k, "distal"));
const footAxis = unit(sub(mt[1].center, bones.find((b) => /calcaneus/i.test(b.name)).center));
const footOut = off(sub(mt[4].center, mt[0].center), footAxis); // 小趾の側
/** 列 k の線からの、小趾の側へのずれ（m） */
const beside = (p, k) => {
  const a = mt[k - 1].center, u = unit(sub(toe[k - 1].center, a));
  const d = sub(p, a);
  return dot(add(d, u, -dot(d, u)), footOut);
};
function footTerritory(p, normal, bone) {
  const sole = normal[1] < -0.35 && p[1] < -0.02;
  const front = dot(sub(p, mt[1].center), footAxis);
  if (sole) {
    if (/calcaneus/i.test(bone.name) || front < -0.085) return "calcaneal";
    return beside(p, 4) < 0 ? "medial-plantar" : "lateral-plantar";
  }
  if (front < -0.075) return dot(sub(p, ANKLE), footOut) < 0 ? "saphenous" : "sural";
  // 母趾と第2趾の向かい合う側だけが深腓骨神経
  if (front > 0.018 && beside(p, 1) > 0.002 && beside(p, 2) < -0.001) return "deep-fibular";
  if (beside(p, 1) < -0.012 && front < 0.02) return "saphenous";
  if (beside(p, 5) > (front > 0.02 ? 0.002 : -0.002)) return "sural";
  return "superficial-fibular";
}
function legTerritory(p, normal, bone) {
  if (["tarsal-bones", "metatarsals", "phalanges-foot"].includes(bone.term) && p[1] < 0.012) return footTerritory(p, normal, bone);
  const upper = around(p, HIP, KNEE), lower = around(p, KNEE, ANKLE);
  if (lower.t < 0) {
    const { t, deg } = upper;
    const a = wrap(deg, -135);
    // 上の端は鼡径靱帯に沿って、内側ほど低く切る（陰部の皮膚は入れない）
    if (t < 0.1 + 0.17 * smoothstep(10, -45, a) || p[0] > -0.014 || (p[2] > 0.12 && p[0] > -0.062 && p[1] > 0.645)) return null;
    if (a > 38 - 10 * t && a < 128) return "lateral-femoral";
    if (a >= 128) return "posterior-femoral";
    const medialEnd = mix(-28, -95, smoothstep(0.55, 0.82, t));
    if (a < medialEnd) return t < 0.86 ? "obturator" : "saphenous";
    return "femoral";
  }
  const { t, deg } = lower;
  const a = wrap(deg, -150);
  if (a < -4 + 6 * t) return "saphenous";
  const front = mix(135, 98, smoothstep(0.35, 0.6, t));
  if (a < front) return t < 0.42 ? "lateral-sural" : "superficial-fibular";
  return t < 0.32 ? "posterior-femoral" : "sural";
}

// ---------------------------------------------------------------- 皮膚の点
const raw = db().mesh("FJ2810");
const weld = new Map();
const at = [];
const ids = new Uint32Array(raw.indices ? raw.positions.length / 3 : raw.positions.length / 3);
for (let i = 0; i < ids.length; i++) {
  const key = `${raw.positions[i * 3].toFixed(5)},${raw.positions[i * 3 + 1].toFixed(5)},${raw.positions[i * 3 + 2].toFixed(5)}`;
  let id = weld.get(key);
  if (id === undefined) { weld.set(key, (id = at.length / 3)); at.push(raw.positions[i * 3], raw.positions[i * 3 + 1], raw.positions[i * 3 + 2]); }
  ids[i] = id;
}
const source = raw.indices ? Uint32Array.from(raw.indices, (i) => ids[i]) : ids;
let positions = Float32Array.from(at);
let faces = [];
for (let t = 0; t < source.length; t += 3) {
  const [a, b, c] = [source[t], source[t + 1], source[t + 2]];
  if (a === b || b === c || a === c) continue;
  const x = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
  if (x > 0.01) continue;
  faces.push(a, b, c);
}
console.log("皮膚", positions.length / 3, "点", source.length / 3, "三角形、右", faces.length / 3);
const normals = normalsOf(positions, Uint32Array.from(faces));
const names = [];
const idOf = (name) => { let i = names.indexOf(name); if (i < 0) i = names.push(name) - 1; return i; };
idOf("");
const label = new Int16Array(positions.length / 3);
const ARM = new Set(["clavicle", "scapula", "humerus", "radius", "ulna", "carpal-bones", "metacarpals", "phalanges-hand"]);
const used = new Uint8Array(label.length);
for (const i of faces) used[i] = 1;
for (let i = 0; i < label.length; i++) {
  if (!used[i]) continue;
  const p = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]], n = [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
  if (p[1] > 1.40) continue;
  // 上肢: 肩の高さより下で、胸の外（腕の軸から 7cm 以内）。下肢: 股関節より下
  const upper = around(p, SHOULDER, ELBOW);
  const u = unit(sub(ELBOW, SHOULDER)), d = sub(p, SHOULDER), r = Math.hypot(...add(d, u, -dot(d, u)));
  const bone = nearest(p);
  if (!bone) continue;
  let name = null;
  if (p[1] > 0.62 && ARM.has(bone.term) && (p[0] < -0.19 || (upper.t > -0.2 && r < 0.068 && p[0] < -0.118 - 0.02 * smoothstep(0.0, 0.3, upper.t)))) name = armTerritory(p, n, bone);
  else if (p[1] < HIP[1] - 0.03 && p[0] < -0.004 && !ARM.has(bone.term)) name = legTerritory(p, n, bone);
  label[i] = name ? idOf(name) : 0;
}
// となりの点の多数決で、境目のぎざぎざと飛び地を消す
const near = Array.from({ length: label.length }, () => []);
for (let t = 0; t < faces.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) near[faces[t + a]].push(faces[t + b]), near[faces[t + b]].push(faces[t + a]);
for (let pass = 0; pass < 6; pass++) {
  const next = label.slice();
  for (let i = 0; i < label.length; i++) {
    if (!used[i]) continue;
    const votes = new Map([[label[i], 1.5]]);
    for (const j of near[i]) votes.set(label[j], (votes.get(label[j]) ?? 0) + 1);
    next[i] = [...votes].sort((a, b) => b[1] - a[1])[0][0];
  }
  label.set(next);
}
// 飛び地（小さい島）は、まわりの受け持ちに入れる
const seen = new Uint8Array(label.length);
for (let i = 0; i < label.length; i++) {
  if (!used[i] || seen[i]) continue;
  const island = [i];
  seen[i] = 1;
  const edge = new Map();
  for (let k = 0; k < island.length; k++) for (const j of near[island[k]]) {
    if (label[j] !== label[i]) edge.set(label[j], (edge.get(label[j]) ?? 0) + 1);
    else if (!seen[j]) { seen[j] = 1; island.push(j); }
  }
  if (island.length < 90 && edge.size) { const to = [...edge].sort((a, b) => b[1] - a[1])[0][0]; for (const k of island) label[k] = to; }
}
const triLabel = new Int16Array(faces.length / 3);
for (let t = 0; t < triLabel.length; t++) {
  const [a, b, c] = [0, 1, 2].map((k) => label[faces[t * 3 + k]]);
  triLabel[t] = a === b || a === c ? a : b === c ? b : Math.max(a, b, c);
}
// 境目の点をならす（境目の線に沿って、境目のとなりの点の真ん中へ寄せる）
const touch = Array.from({ length: label.length }, () => new Set());
for (let t = 0; t < triLabel.length; t++) for (let k = 0; k < 3; k++) touch[faces[t * 3 + k]].add(triLabel[t]);
const border = [];
for (let i = 0; i < label.length; i++) if (touch[i].size > 1) border.push(i);
const isBorder = new Set(border);
for (let pass = 0; pass < 14; pass++) {
  const next = new Map();
  for (const i of border) {
    const list = [...new Set(near[i])].filter((j) => isBorder.has(j) && [...touch[i]].filter((v) => touch[j].has(v)).length > 1);
    if (list.length < 2) continue;
    const m = [0, 0, 0];
    for (const j of list) for (let k = 0; k < 3; k++) m[k] += positions[j * 3 + k] / list.length;
    next.set(i, m);
  }
  for (const [i, m] of next) for (let k = 0; k < 3; k++) positions[i * 3 + k] += (m[k] - positions[i * 3 + k]) * 0.5;
}
const smooth = normalsOf(positions, Uint32Array.from(faces));

// ---------------------------------------------------------------- 受け持ちごとの形
const TOTAL = 30000;
const kept = triLabel.reduce((n, v) => n + (v ? 1 : 0), 0);
const out = {}, extras = { tags: {}, cores: {} };
for (const [k, name] of names.entries()) {
  if (!k) continue;
  const index = [];
  for (let t = 0; t < triLabel.length; t++) if (triLabel[t] === k) index.push(faces[t * 3], faces[t * 3 + 1], faces[t * 3 + 2]);
  if (!index.length) { console.log("空:", name); continue; }
  const target = Math.max(200, Math.round((index.length / 3 / kept) * TOTAL));
  const [simple] = MeshoptSimplifier.simplify(Uint32Array.from(index), positions, 3, target * 3, 0.004, ["LockBorder"]);
  const [remap, count] = MeshoptSimplifier.compactMesh(simple);
  const p = new Float32Array(count * 3), n = new Float32Array(count * 3);
  for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) for (let c = 0; c < 3; c++) { p[remap[i] * 3 + c] = positions[i * 3 + c]; n[remap[i] * 3 + c] = smooth[i * 3 + c]; }
  out[name] = { positions: p, normals: n, indices: simple };
  // 名札の点: 受け持ちの真ん中にいちばん近い皮膚の点
  const c = [0, 0, 0];
  for (let i = 0; i < p.length; i++) c[i % 3] += (p[i] * 3) / p.length;
  let best = Infinity;
  for (let i = 0; i < p.length; i += 3) { const d = Math.hypot(p[i] - c[0], p[i + 1] - c[1], p[i + 2] - c[2]); if (d < best) { best = d; extras.tags[name] = [p[i], p[i + 1], p[i + 2]].map((v) => +v.toFixed(4)); } }
}
// 固有の領域（重なりが無く、その神経だけが受け持つ所）: 感覚を確かめる決まった所に近い、受け持ちの中の点
const mid = (a, b, k = 0.5) => a.map((v, i) => v + (b[i] - v) * k);
const CORES = {
  axillary: [add(mid(SHOULDER, ELBOW, 0.3), [-0.05, 0, 0]), 0.032],
  "radial-hand": [add(mid(mc[0].center, find("metacarpals", 1).center, 0.45), palmar, -0.03), 0.016],
  musculocutaneous: [add(mid(ELBOW, WRIST, 0.45), [-0.05, 0, 0.02]), 0.035],
  "median-digits": [add(digits[2].b, digits[2].pal, 0.012), 0.017],
  "ulnar-palmar": [add(digits[5].b, digits[5].pal, 0.012), 0.017],
  femoral: [add(mid(HIP, KNEE, 0.6), [0, 0, 0.09]), 0.05],
  obturator: [add(mid(HIP, KNEE, 0.5), [0.09, 0, 0.01]), 0.04],
  "deep-fibular": [mid(find("phalanges-foot", 1, "proximal").center, find("phalanges-foot", 2, "proximal").center), 0.014],
  "superficial-fibular": [add(mt[2].center, [0, 0.03, 0]), 0.022],
  "medial-plantar": [add(mt[1].center, [0, -0.04, 0]), 0.022],
  "lateral-plantar": [add(mt[4].center, [0, -0.04, 0]), 0.016],
};
for (const [name, [point, radius]] of Object.entries(CORES)) {
  const p = out[name].positions;
  let best = Infinity, hit = null;
  for (let i = 0; i < p.length; i += 3) { const d = Math.hypot(p[i] - point[0], p[i + 1] - point[1], p[i + 2] - point[2]); if (d < best) { best = d; hit = [p[i], p[i + 1], p[i + 2]]; } }
  extras.cores[name] = [...hit.map((v) => +v.toFixed(4)), radius];
}
await writeGlb("nerve-skin", out, { extras, quantizePosition: 14, ts: { by: "scripts/nerve-skin/build.mjs", note: "皮神経の受け持ちごとに分けた右の上肢・下肢の皮膚" } });

// ---------------------------------------------------------------- 確かめる絵
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (shots) {
  const PALETTE = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6", "#bcf60c", "#fabebe", "#008080", "#e6beff", "#9a6324", "#800000", "#aaffc3", "#808000", "#ffd8b1", "#000075", "#808080", "#d2f53c", "#ff7f50", "#6a5acd"];
  const color = Object.fromEntries(Object.keys(out).map((name, i) => [name, PALETTE[i % PALETTE.length].match(/\w\w/g).map((v) => parseInt(v, 16))]));
  const draw = async (file, right, up, box, W) => {
    const back = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
    const H = Math.round((W * (box[3] - box[2])) / (box[1] - box[0])), s = W / (box[1] - box[0]);
    const z = new Float32Array(W * H).fill(-Infinity), px = new Uint8Array(W * H * 3).fill(250);
    for (const [name, m] of Object.entries(out)) for (let t = 0; t < m.indices.length; t += 3) {
      const v = [0, 1, 2].map((k) => { const i = m.indices[t + k] * 3, q = [m.positions[i], m.positions[i + 1], m.positions[i + 2]]; return [(dot(q, right) - box[0]) * s, (box[3] - dot(q, up)) * s, dot(q, back), dot([m.normals[i], m.normals[i + 1], m.normals[i + 2]], back)]; });
      const area = (v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[2][0] - v[0][0]) * (v[1][1] - v[0][1]);
      if (Math.abs(area) < 1e-6) continue;
      for (let y = Math.max(0, Math.floor(Math.min(...v.map((q) => q[1])))); y <= Math.min(H - 1, Math.max(...v.map((q) => q[1]))); y++) for (let x = Math.max(0, Math.floor(Math.min(...v.map((q) => q[0])))); x <= Math.min(W - 1, Math.max(...v.map((q) => q[0]))); x++) {
        const w1 = ((x - v[0][0]) * (v[2][1] - v[0][1]) - (v[2][0] - v[0][0]) * (y - v[0][1])) / area, w2 = ((v[1][0] - v[0][0]) * (y - v[0][1]) - (x - v[0][0]) * (v[1][1] - v[0][1])) / area, w0 = 1 - w1 - w2;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const depth = w0 * v[0][2] + w1 * v[1][2] + w2 * v[2][2];
        if (depth <= z[y * W + x]) continue;
        z[y * W + x] = depth;
        const light = 0.45 + 0.55 * Math.abs(w0 * v[0][3] + w1 * v[1][3] + w2 * v[2][3]);
        for (let c = 0; c < 3; c++) px[(y * W + x) * 3 + c] = color[name][c] * light;
      }
    }
    await sharp(Buffer.from(px), { raw: { width: W, height: H, channels: 3 } }).png().toFile(path.join(shots, file));
  };
  fs.mkdirSync(shots, { recursive: true });
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], nX = [-1, 0, 0], nZ = [0, 0, -1];
  await draw("arm-front.png", X, Y, [-0.35, -0.1, 0.63, 1.4], 260);
  await draw("arm-back.png", nX, Y, [0.1, 0.35, 0.63, 1.4], 260);
  await draw("leg-front.png", X, Y, [-0.2, 0.05, -0.09, 0.8], 230);
  await draw("leg-back.png", nX, Y, [-0.05, 0.2, -0.09, 0.8], 230);
  await draw("leg-out.png", Z, Y, [-0.08, 0.25, -0.09, 0.8], 300);
  await draw("leg-in.png", nZ, Y, [-0.25, 0.08, -0.09, 0.8], 300);
  await draw("hand-front.png", X, Y, [-0.35, -0.2, 0.63, 0.85], 420);
  await draw("hand-back.png", nX, Y, [0.2, 0.35, 0.63, 0.85], 420);
  await draw("foot-top.png", X, nZ, [-0.19, -0.02, -0.25, 0.0], 400);
  await draw("foot-sole.png", X, Z, [-0.19, -0.02, 0.0, 0.25], 400);
  console.log(Object.entries(color).map(([k, v]) => `${k}: ${v}`).join("\n"));
}
