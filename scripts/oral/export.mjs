// 口腔前庭・固有口腔・口蓋舌弓・口蓋咽頭弓・咽頭扁桃・舌扁桃を作るための元の形を書き出す（scripts/oral/oral.py が読む）。
// - 口のまわり: 舌・歯・歯肉・硬口蓋の粘膜・口唇・口輪筋・頬筋・下顎骨・上顎骨・口腔底の筋と舌下腺。
// - 咽頭: Z-Anatomy の軟口蓋・口蓋垂・咽頭の3つの部分（中の空所の形）・口蓋扁桃・耳管と、BodyParts3D の咽頭の筋・頭長筋・後頭骨。
// アプリの表示と同じ BodyParts3D 3.0 の細かい形（HIRES）と、作った形（硬口蓋の粘膜・上の歯肉）で書き出す。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/oral/input.json
// 使い方: node scripts/oral/export.mjs（そのあと python3 scripts/oral/oral.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/oral");

export const GROUPS = {
  tongue: ["tongue"],
  teeth: ["incisors", "canines", "premolars", "molars"],
  gingiva: ["gingiva"],
  hardPalate: ["hard-palate"],
  lip: ["lip"],
  orbicularis: ["orbicularis-oris"],
  buccinator: ["buccinator"],
  mandible: ["mandible"],
  maxilla: ["maxilla", "palatine-bone"],
  floor: ["mylohyoid", "genioglossus", "hyoglossus", "sublingual-gland"],
  softPalate: ["soft-palate"],
  uvula: ["uvula"],
  naso: ["nasopharynx"],
  oro: ["oropharynx"],
  laryngo: ["laryngopharynx"],
  oral: ["oral-cavity"],
  tonsil: ["palatine-tonsil"],
  palatopharyngeus: ["palatopharyngeus"],
  constrictor: ["superior-pharyngeal-constrictor"],
  salpingo: ["salpingopharyngeus"],
  levator: ["levator-veli-palatini"],
  epiglottis: ["epiglottis"],
  tube: ["auditory-tube"],
  longus: ["longus-capitis"],
  occipital: ["occipital-bone"],
};
export const PINS = ["terminal-sulcus-of-tongue", "foramen-caecum-of-tongue", "vallate-papillae", "fauces", "root-of-tongue",
  "pharyngeal-opening-of-auditory-tube", "pharyngeal-tubercle"];

await loadDb({ za: true });
const { resolved, elementNames, mesh } = db();
const plain = (id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const out = {};
for (const [group, terms] of Object.entries(GROUPS)) {
  out[group] = [...new Set(terms.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids) throw new Error(`語 ${t} がありません`);
    // 骨の付着面などの子の部品（名前に o/e と番号が付く）は除く
    return ids.filter((id) => !/muscle[oe]\d*$/.test(elementNames.get(id) ?? ""));
  }))].map(plain);
}
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
out.pins = Object.fromEntries(PINS.map((p) => {
  if (!pins[p]) throw new Error(`ピン ${p} がありません`);
  return [p, pins[p].at];
}));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) {
  if (k === "pins") continue;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of v) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  console.log(k.padEnd(16), String(v.length).padStart(3), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","), v.map((m) => `${m.name}(${m.positions.length / 3})`).slice(0, 4).join(", "));
}
