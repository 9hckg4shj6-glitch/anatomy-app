// 模型とピンの欠け 段階3 その5（鼡径部・関節・腎傍脂肪体・第3大臼歯・爪）の形を作るための元の形を書き出す
// （scripts/more-shapes/more_shapes.py が読む）。範囲ごとに、目印の骨・筋・器官の形を書く:
// - teeth: 上下左右の第1・第2大臼歯・上顎骨・下顎骨・歯肉（第3大臼歯を第2大臼歯の奥に置く）
// - nail: 皮膚（手と足の先だけ）と手足の指の末節骨・中節骨（爪を指先の背側の皮膚の上に作る）
// - shoulder: 肩甲骨・鎖骨・上腕骨・棘上筋・肩峰下包・三角筋（烏口肩峰靱帯）
// - elbow: 尺骨・上腕骨・橈骨・上腕三頭筋・皮膚（肘頭皮下包）
// - knee: 大腿骨・脛骨・腓骨・膝蓋骨・半月・大腿四頭筋・膝蓋靱帯・膝蓋上包・皮膚（関節軟骨・大腿四頭筋腱）
// - inguinal: 寛骨・鼡径靱帯・横筋筋膜・腹直筋・腹横筋・内腹斜筋・下腹壁動静脈・外腸骨と大腿の動静脈・精索・精管・恥骨筋・腸腰筋
// - renal: 腎臓・腎筋膜・脂肪被膜・腰方形筋・大腰筋・腹横筋・横筋筋膜・横隔膜・結腸・肝臓・脾臓・第12肋骨・寛骨（腎傍脂肪体）
// BodyParts3D の形はアプリの表示と同じ 3.0 の細かい形（HIRES）で書く。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 出力: data-raw/more-shapes/input.json。使い方: node scripts/more-shapes/export.mjs（そのあと python3 scripts/more-shapes/more_shapes.py）
import fs from "node:fs";
import path from "node:path";

process.env.HIRES ??= "1";
const { db, loadDb } = await import("../pins/geometry.mjs");

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/more-shapes");

/** 語（または "/正規表現" の部品名）の一覧。box（mm, [lo, hi]）があれば、その中の三角形だけ書く */
export const GROUPS = {
  teeth: {
    molar1: ["first-molar"], molar2: ["second-molar"], premolar2: ["second-premolar"], maxilla: ["maxilla"], mandible: ["mandible"],
    gingiva: ["gingiva"],
  },
  nail: {
    skin: { of: ["/^skin$"], box: [[[-345, 560, 120], [-260, 790, 200]], [[260, 560, 120], [345, 790, 200]], [[-160, -85, 60], [-20, -30, 250]], [[20, -85, 60], [160, -30, 250]]] },
    distal: ["distal-phalanges-of-hand", "distal-phalanges-of-foot"], middle: ["middle-phalanges-of-hand", "middle-phalanges-of-foot"],
    proximal: ["proximal-phalanges-of-hand", "proximal-phalanges-of-foot"],
  },
  shoulder: {
    scapula: ["scapula"], clavicle: ["clavicle"], humerus: { of: ["humerus"], box: [[[-400, 1150, -100], [400, 1450, 200]]] },
    supraspinatus: ["supraspinatus"], bursa: ["subacromial-bursa"], deltoid: ["deltoid"], cc: ["coracoclavicular-ligament"],
  },
  elbow: {
    ulna: { of: ["ulna"], box: [[[-400, 950, -100], [400, 1150, 200]]] }, humerus: { of: ["humerus"], box: [[[-400, 950, -100], [400, 1150, 200]]] },
    radius: { of: ["radius"], box: [[[-400, 950, -100], [400, 1150, 200]]] }, triceps: { of: ["triceps-brachii"], box: [[[-400, 950, -100], [400, 1150, 200]]] },
    anconeus: ["anconeus"],
    skin: { of: ["/^skin$"], box: [[[-290, 960, -30], [-150, 1130, 150]], [[150, 960, -30], [290, 1130, 150]]] },
  },
  knee: {
    femur: { of: ["femur"], box: [[[-200, 330, -50], [200, 560, 200]]] }, tibia: { of: ["tibia"], box: [[[-200, 250, -50], [200, 420, 200]]] },
    fibula: { of: ["fibula"], box: [[[-200, 250, -50], [200, 420, 200]]] }, patella: ["patella"],
    meniscus: ["medial-meniscus", "lateral-meniscus"], patlig: ["patellar-ligament"], rf: ["rectus-femoris"], vl: ["vastus-lateralis"],
    vm: ["vastus-medialis"], vi: ["vastus-intermedius"], suprapatellar: ["suprapatellar-bursa"], fatpad: ["infrapatellar-fat-pad"],
    prepatellar: ["prepatellar-bursa"], retinacula: ["patellar-retinacula"],
    skin: { of: ["/^skin$"], box: [[[-180, 280, -10], [-10, 600, 200]], [[10, 280, -10], [180, 600, 200]]] },
  },
  inguinal: {
    hip: ["hip-bone"], symphysis: ["pubic-symphysis"], ligament: ["inguinal-ligament"], fascia: { of: ["transversalis-fascia"], box: [[[-200, 760, -100], [200, 1000, 250]]] },
    rectus: { of: ["rectus-abdominis"], box: [[[-200, 760, -100], [200, 1000, 250]]] }, transversus: { of: ["transversus-abdominis"], box: [[[-200, 760, -100], [200, 1000, 250]]] },
    internal: { of: ["internal-oblique"], box: [[[-200, 760, -100], [200, 1000, 250]]] }, external: { of: ["external-oblique"], box: [[[-200, 760, -100], [200, 1000, 250]]] },
    epigastric_a: ["inferior-epigastric-artery"], epigastric_v: ["inferior-epigastric-vein"],
    iliac_a: ["external-iliac-artery"], iliac_v: ["external-iliac-vein"],
    femoral_a: { of: ["femoral-artery"], box: [[[-200, 700, -100], [200, 1000, 250]]] }, femoral_v: { of: ["femoral-vein"], box: [[[-200, 700, -100], [200, 1000, 250]]] },
    cord: ["spermatic-cord"], deferens: ["ductus-deferens"], testicular_a: { of: ["testicular-artery"], box: [[[-200, 760, -100], [200, 1000, 250]]] },
    testicular_v: { of: ["testicular-vein"], box: [[[-200, 760, -100], [200, 1000, 250]]] },
    pectineus: ["pectineus"], psoas: { of: ["psoas-major"], box: [[[-200, 700, -100], [200, 1000, 250]]] }, iliacus: ["iliacus"],
    nodes: ["deep-inguinal-nodes"], femoral_n: { of: ["femoral-nerve"], box: [[[-200, 700, -100], [200, 1000, 250]]] },
  },
  renal: {
    kidney: ["kidney"], fascia: ["renal-fascia"], fat: ["perirenal-fat-capsule"], adrenal: ["adrenal-gland"],
    ql: ["quadratus-lumborum"], psoas: { of: ["psoas-major"], box: [[[-200, 850, -150], [200, 1200, 200]]] },
    transversus: { of: ["transversus-abdominis"], box: [[[-250, 850, -150], [250, 1200, 200]]] },
    tfascia: { of: ["transversalis-fascia"], box: [[[-250, 850, -150], [250, 1200, 200]]] }, diaphragm: ["diaphragm"],
    ascending: ["ascending-colon"], descending: ["descending-colon"], liver: ["liver"], spleen: ["spleen"], rib12: ["twelfth-rib"],
    rib11: ["eleventh-rib"], hip: ["hip-bone"], ureter: { of: ["ureter"], box: [[[-250, 850, -150], [250, 1200, 200]]] },
    vertebrae: { of: ["/^(first|second|third|fourth|fifth) lumbar vertebra$|^(eleventh|twelfth) thoracic vertebra$"] },
    aorta: ["abdominal-aorta"], ivc: { of: ["inferior-vena-cava"], box: [[[-250, 850, -150], [250, 1200, 200]]] },
  },
};
export const PINS = ["pubic-tubercle", "pecten-pubis", "anterior-superior-iliac-spine", "iliopubic-eminence", "acromion", "coracoid-process",
  "olecranon", "base-of-patella", "apex-of-patella", "medial-condyle-of-femur", "lateral-condyle-of-femur", "patellar-surface",
  "intercondylar-eminence", "medial-condyle-of-tibia", "lateral-condyle-of-tibia", "glenoid-cavity", "head-of-humerus", "iliac-crest",
  "tibial-tuberosity"];

await loadDb({ za: true });
const { resolved, elementNames, mesh } = db();
const plain = (id, boxes) => {
  const m = mesh(id);
  let indices = Array.from(m.indices);
  if (boxes) {
    const p = m.positions, keep = [];
    const inside = (i) => boxes.some(([lo, hi]) => [0, 1, 2].every((k) => p[i * 3 + k] * 1000 >= lo[k] && p[i * 3 + k] * 1000 <= hi[k]));
    for (let t = 0; t < indices.length; t += 3) if (inside(indices[t]) || inside(indices[t + 1]) || inside(indices[t + 2])) keep.push(indices[t], indices[t + 1], indices[t + 2]);
    indices = keep;
  }
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices };
};
const idsOf = (spec) => {
  if (spec.startsWith("/")) {
    const re = new RegExp(spec.slice(1), "i");
    const ids = [...elementNames].filter(([, n]) => re.test(n)).map(([id]) => id);
    if (!ids.length) throw new Error(`部品 ${spec} がありません`);
    return ids;
  }
  const ids = resolved.get(spec);
  if (!ids) throw new Error(`語 ${spec} がありません`);
  // 骨の付着面などの子の部品（名前に o/e と番号が付く）は除く
  return ids.filter((id) => !/muscle[oe]\d*$/.test(elementNames.get(id) ?? ""));
};
const out = {};
for (const [region, groups] of Object.entries(GROUPS)) {
  out[region] = {};
  for (const [group, def] of Object.entries(groups)) {
    const { of, box } = Array.isArray(def) ? { of: def } : def;
    out[region][group] = [...new Set(of.flatMap(idsOf))].map((id) => plain(id, box)).filter((m) => m.indices.length);
  }
}
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
out.pins = Object.fromEntries(PINS.map((p) => {
  if (!pins[p]) throw new Error(`ピン ${p} がありません`);
  return [p, pins[p].at];
}));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [region, groups] of Object.entries(out)) {
  if (region === "pins") continue;
  for (const [k, v] of Object.entries(groups)) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const m of v) for (const i of m.indices) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], m.positions[i * 3 + a]); hi[a] = Math.max(hi[a], m.positions[i * 3 + a]); }
    console.log(`${region}.${k}`.padEnd(22), String(v.length).padStart(3), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","), v.map((m) => `${m.name}(${m.positions.length / 3})`).slice(0, 3).join(", "));
  }
}
