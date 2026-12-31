/**
 * 語から体験への道（src/experiences.ts）の元を作る: content/experiences.json
 *   node scripts/experiences.mjs        … 作り直す（動きの図鑑・からだの旅・骨学の学習・心電図の見本を足した・直したとき）
 *   node scripts/experiences.mjs --check … 今の中身と同じか確かめるだけ（違えば失敗）
 *
 * 動きの図鑑の筋は public/motions/joints/<ID>.json の活動から（同じ3Dの部品を持つ語どうしでつなぐ。大腿四頭筋 ← 外側広筋など）。
 * それらは開いたときに読む重いデータなので、語のカードと「調べる」で使う分だけをここで小さくまとめておく
 */
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

/** 筋の活動がこれより小さい動きにはつながない（最大の 5%。働いていると言えるだけの大きさ） */
const ACTIVE = 0.05;
/** いくつもの関節を一緒に使う動き（筋の代表の動きとしては、1つの関節の動きより後に） */
const COMPOUND = new Set(["bench-press", "overhead-press", "row", "pulldown", "squat", "sit-stand", "step-up", "lift", "gait", "single-leg", "leg-raise", "bridge", "seated-calf", "reach-out", "sway", "hip-hike", "plank", "side-plank"]);
const MOVES = ["屈曲", "伸展", "外転", "内転", "外旋", "内旋", "回旋", "回外", "回内", "背屈", "掌屈", "底屈", "側屈", "挙上", "下制", "橈屈", "尺屈", "内がえし", "外がえし", "上転", "下転"];
/** 筋の作用の文に、その動きの関節と運動が書いてあるか（「膝関節の伸展」） */
const inAction = (action, joint) => MOVES.some((move) => joint.includes(move) && action.includes(move)) &&
  ["肩関節", "肘関節", "手関節", "股関節", "膝関節", "足関節", "前腕", "指", "肩甲骨", "脊柱", "頚", "頭", "下顎", "眼球", "足"].some((part) => action.includes(part) && (joint.includes(part) || (part === "前腕" && joint.includes("橈尺")) || (part === "肩甲骨" && joint.includes("肩甲")) || (part === "足" && joint.includes("距骨下"))));

/** 1つの語につなぐ動きの数 */
const MOTIONS_PER_TERM = 2;

/** 関節と運動の語 → 関節と筋の動き */
const JOINT_TERMS = {
  "shoulder-joint": ["shoulder-abd", "shoulder-flex"], "sternoclavicular-joint": ["shrug"], "acromioclavicular-joint": ["shoulder-abd"],
  "elbow-joint": ["elbow-flex", "elbow-ext"], "humero-ulnar-joint": ["elbow-flex"], "humeroradial-joint": ["elbow-flex"],
  "proximal-radio-ulnar-joint": ["forearm-rot"], "distal-radio-ulnar-joint": ["forearm-rot"], "radiocarpal-joint": ["wrist-flex", "wrist-ext"],
  "metacarpophalangeal-joints": ["finger-spread", "grip"], "hip-joint": ["hip-flex", "gait"], "knee-joint": ["knee-ext", "squat"],
  "ankle-joint": ["heel-raise", "ankle-df"], "subtalar-joint": ["foot-inv"], "metatarsophalangeal-joints": ["toes"],
  "temporomandibular-joint": ["jaw-open", "jaw-forward"], "atlanto-occipital-joint": ["neck-flex"], "median-atlanto-axial-joint": ["neck-rot"], "lateral-atlanto-axial-joint": ["neck-rot"],
  flexion: ["elbow-flex", "knee-flex"], extension: ["elbow-ext", "knee-ext"], abduction: ["shoulder-abd", "hip-abd"], adduction: ["shoulder-add", "hip-add"], rotation: ["shoulder-rot", "neck-rot"],
  pronation: ["forearm-rot"], supination: ["forearm-rot"], dorsiflexion: ["ankle-df"], "plantar-flexion": ["heel-raise"], elevation: ["shrug"],
};

/** 筋の代表の動きを決めておくもの（計算の活動の大きさだけでは、ふつう思い浮かべる動きが先に来ない筋）。その動きで働いていないものは使わない */
const FIRST = {
  "quadriceps-femoris": "knee-ext", "gluteus-medius": "single-leg",
  "biceps-brachii": "elbow-flex", "long-head-of-biceps-brachii": "elbow-flex",
  sartorius: "cross-leg", "flexor-digitorum-profundus": "finger-tip", "flexor-digitorum-superficialis": "finger-tip", "flexor-pollicis-longus": "thumb-up",
  soleus: "seated-calf", "extensor-carpi-radialis-longus": "wrist-ext", "extensor-carpi-ulnaris": "wrist-ext",
   "tibialis-posterior": "foot-inv", hamstrings: "knee-flex", "pectoralis-major": "bench-press",
};

/** 臓器の動き → 語（画面の「関係する語」と同じ考え。src/schematic-motions.ts に書いてあるものは、そこから読む） */
const ORGAN_MOTION_TERMS = {
  "muscle-contraction": ["sarcomere", "z-disc", "actin-filament", "myosin-filament", "m-line", "neuromuscular-junction"],
  breathing: ["diaphragm", "central-tendon-of-diaphragm", "external-intercostal", "internal-intercostal", "lung", "costodiaphragmatic-recess", "anterior-scalene"],
  heartbeat: ["heart", "right-atrium", "left-atrium", "right-ventricle", "left-ventricle", "tricuspid-valve", "mitral-valve", "aortic-valve", "pulmonary-valve", "papillary-muscles", "chordae-tendineae"],
  conduction: ["sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch", "purkinje-fibers"],
  circulation: ["pulmonary-trunk", "pulmonary-veins", "superior-vena-cava", "inferior-vena-cava", "aortic-arch", "hepatic-portal-vein", "capillary"],
};

/** 胚の育ちに出てくる語 */
const EMBRYO_TERMS = ["yolk-sac", "physiological-umbilical-herniation", "somite", "pharyngeal-arches", "fertilization", "implantation", "neural-tube"];

const server = await createServer({ root, configFile: false, logLevel: "error", server: { middlewareMode: true, watch: null, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: "custom" });
let out;
try {
  const load = (file) => server.ssrLoadModule(file);
  const { MOTIONS } = await load("/src/motion-list.ts");
  const { JOINT_MOTIONS } = await load("/src/joint-motions.ts");
  const { SCHEMATIC_MOTIONS } = await load("/src/schematic-motions.ts");
  const { JOURNEYS } = await load("/src/journeys.ts");
  const { ECG_EXAMPLES } = await load("/src/ecg-examples.ts");
  out = build({ MOTIONS, JOINT_MOTIONS, SCHEMATIC_MOTIONS, JOURNEYS, ECG_EXAMPLES });
} finally {
  await server.close();
}

function build({ MOTIONS, JOINT_MOTIONS, SCHEMATIC_MOTIONS, JOURNEYS, ECG_EXAMPLES }) {
  const terms = new Map();
  for (const file of fs.readdirSync(path.join(root, "content/terms"))) for (const unit of read(`content/terms/${file}`).units ?? []) for (const term of unit.terms) terms.set(term.id, term);
  const index = read("public/models/index.json").terms;
  const lessons = read("content/osteology/index.json");

  /** 行き先（ID → 題・探す言葉）。ID の頭は m 動き・j 旅・e 心電図・o 骨学・b 胚の育ち */
  const items = {};
  const map = new Map();
  const add = (termId, item) => {
    if (!terms.has(termId)) return;
    const list = map.get(termId) ?? map.set(termId, []).get(termId);
    if (!list.includes(item)) list.push(item);
  };

  // 動きの図鑑
  for (const motion of MOTIONS) items[`m:${motion.id}`] = [motion.ja, motion.en];
  for (const motion of JOINT_MOTIONS) items[`m:${motion.id}`] = [motion.ja, `${motion.en} ${motion.joint}`];
  for (const info of SCHEMATIC_MOTIONS) for (const id of info.related) add(id, `m:${info.id}`);
  for (const [motion, ids] of Object.entries(ORGAN_MOTION_TERMS)) for (const id of ids) add(id, `m:${motion}`);
  for (const [id, motions] of Object.entries(JOINT_TERMS)) for (const motion of motions) add(id, `m:${motion}`);
  // 筋: 主に動かす筋に書いてある動き → 活動の大きい順
  const work = new Map();
  const jointOf = new Map(JOINT_MOTIONS.map((motion) => [motion.id, motion.joint]));
  for (const motion of JOINT_MOTIONS) {
    const elementsOf = (id) => index[id]?.elements ?? [];
    const main = new Set(motion.main.flatMap((id) => elementsOf(id.replace("@l", ""))));
    for (const { term, act } of read(`public/motions/joints/${motion.id}.json`).muscles) {
      const peak = Math.max(...act);
      if (peak < ACTIVE) continue;
      for (const element of elementsOf(term.replace("@l", ""))) {
        const list = work.get(element) ?? work.set(element, new Map()).get(element);
        list.set(motion.id, Math.max(list.get(motion.id) ?? 0, peak + (main.has(element) ? 1 : 0)));
      }
    }
  }
  for (const term of terms.values()) {
    if (!term.nerve) continue;
    const best = new Map();
    for (const element of index[term.id]?.elements ?? []) for (const [id, score] of work.get(element) ?? []) best.set(id, Math.max(best.get(id) ?? 0, score));
    for (const [id, score] of best) best.set(id, score + (inAction(term.action ?? "", jointOf.get(id)) ? 1 : 0) - (COMPOUND.has(id) ? 0.5 : 0));
    const first = FIRST[term.id];
    if (first && best.has(first)) best.set(first, 9);
    else if (first) console.warn(`  ${term.ja}は「${items[`m:${first}`][0]}」ではほとんど働いていない（ほかの動きへつなぐ）`);
    for (const [id] of [...best].sort((a, b) => b[1] - a[1]).slice(0, MOTIONS_PER_TERM)) add(term.id, `m:${id}`);
  }

  // からだの旅（その所を通る目当てが分かれば、その目当てへ）
  for (const journey of JOURNEYS) {
    items[`j:${journey.id}`] = [journey.title, journey.missions.map((mission) => mission.label).join(" ")];
    for (const stop of journey.stops) {
      const mission = journey.missions.find((item) => item.checkpoints.slice(0, -1).includes(stop.id));
      if (stop.term) add(stop.term, mission && mission !== journey.missions[0] ? `j:${journey.id}/${mission.id}` : `j:${journey.id}`);
    }
  }

  // 心電図（刺激伝導系の語はモニターへ、ほかは「どこで起きているか」の1つ目の語から、その見本へ）
  items["e:"] = ["心電図モニター", "electrocardiogram ECG 12誘導 不整脈"];
  for (const id of ["heart", "sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "purkinje-fibers", "conducting-system-of-heart"]) add(id, "e:");
  const taken = new Set();
  for (const example of ECG_EXAMPLES) {
    items[`e:${example.id}`] = [`${example.ja}の心電図`, `${example.en ?? ""}`.trim()];
    const first = example.where.terms[0];
    if (!first || map.get(first)?.includes("e:") || taken.has(first)) continue;
    taken.add(first);
    add(first, `e:${example.id}`);
  }

  // 胚の育ち
  items["b:"] = ["胚の育ち（4〜8週）", "embryo 発生 胎児 体節 手足の芽"];
  for (const id of EMBRYO_TERMS) add(id, "b:");

  // 骨学の学習: 目印のレッスン → 骨に出会う・はじめの一歩 → 全身をめぐる → 見分ける・ことば の順に1つ
  const review = (lesson) => /review|まとめ/.test(lesson.id + lesson.title);
  const rank = (lesson, id) => {
    const base = review(lesson) ? 90 : lesson.kind === "words" ? 60 : lesson.kind === "compare" ? 50 : !lesson.kind ? 0 : lesson.starter || lesson.meet ? 10 : 20;
    return base + (lesson.targetIds.includes(id) ? 0 : 5);
  };
  const lessonOf = new Map();
  for (const lesson of lessons.lessons) {
    items[`o:${lesson.id}`] = [lesson.title, lesson.summary ?? ""];
    for (const id of new Set([...lesson.targetIds, ...(lesson.names ?? [])])) {
      const score = rank(lesson, id);
      if (score < 90 && score < (lessonOf.get(id)?.[1] ?? 99)) lessonOf.set(id, [lesson.id, score]);
    }
  }
  for (const [id, [lesson]] of lessonOf) add(id, `o:${lesson}`);
  return { items, terms: Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1))) };
}

const about = "語から体験への道（scripts/experiences.mjs が作る。手で直さない）。items は行き先（頭の字が m 動きの図鑑・j からだの旅・e 心電図・o 骨学の学習・b 胚の育ち）→ [題, 探す言葉]、terms は 語 → 行き先";
const lines = (object) => Object.entries(object).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n");
const text = `{\n  "about": ${JSON.stringify(about)},\n  "items": {\n${lines(out.items)}\n  },\n  "terms": {\n${lines(out.terms)}\n  }\n}\n`;
const file = path.join(root, "content/experiences.json");
if (process.argv.includes("--check")) {
  if (fs.readFileSync(file, "utf8") !== text) {
    console.error("content/experiences.json が古いです。npm run build:experiences を実行してください");
    process.exit(1);
  }
  console.log("語から体験への道 OK");
} else {
  fs.writeFileSync(file, text);
  console.log(`語から体験への道: 行き先 ${Object.keys(out.items).length}・語 ${Object.keys(out.terms).length}`);
}
