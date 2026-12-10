// 脳と脊髄の膜（硬膜・くも膜・軟膜・硬膜下腔・くも膜下腔・くも膜顆粒）と嗅球・嗅索を作るための元の形を書き出す
// （scripts/meninges/meninges.py が読む）。
// - 脳: 大脳・間脳・中脳・橋・延髄・小脳の語の部品（BodyParts3D）。脳の底の視交叉・漏斗・乳頭体なども脳の面に入れる。
// - 頭蓋: 前頭骨・頭頂骨・後頭骨・側頭骨・蝶形骨・篩骨（BodyParts3D）。硬膜の外の面はこの内面に付く。
// - Z-Anatomy（骨に合わせた形）: 大脳鎌・小脳テント・上矢状静脈洞・横静脈洞・脊髄硬膜・脊髄の白質・灰白質・馬尾・嗅神経（I）。
// - 椎骨（BodyParts3D）: 脊髄の膜を椎孔の中に収めるため。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/meninges/input.json
// 使い方: node scripts/meninges/export.mjs（そのあと python3 scripts/meninges/meninges.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/meninges");

export const GROUPS = {
  brain: ["cerebrum", "midbrain", "pons", "medulla-oblongata", "cerebellum", "thalamus", "hypothalamus", "corpus-callosum",
    "mammillary-body", "tuber-cinereum", "optic-chiasm", "optic-tract"],
  skull: ["frontal-bone", "parietal-bone", "occipital-bone", "temporal-bone", "sphenoid-bone", "ethmoid-bone"],
  vertebrae: ["cervical-vertebrae", "thoracic-vertebrae", "lumbar-vertebrae", "sacrum"],
};
export const ZA = {
  falx: "falx cerebri",
  tentorium: ["right tentorium cerebelli", "left tentorium cerebelli"],
  sss: "superior sagittal sinus",
  transverse: ["right transverse sinus", "left transverse sinus"],
  spinalDura: "spinal dura",
  cord: ["white matter of spinal cord", "grey matter of spinal cord", "gray matter of spinal cord"],
  cauda: "cauda equina",
  olfactory: ["right olfactory nerve (i)", "left olfactory nerve (i)"],
  pituitary: ["adenohypophysis", "neurohypophysis"],
};

await loadDb({ za: true });
const { resolved, elementNames, mesh } = db();
const plain = (id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const zaByName = new Map();
for (const [id, n] of elementNames) if (id.startsWith("ZA_")) zaByName.set(n.toLowerCase(), [...(zaByName.get(n.toLowerCase()) ?? []), id]);
const out = {};
for (const [group, terms] of Object.entries(GROUPS)) {
  out[group] = terms.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids) throw new Error(`語 ${t} がありません`);
    return ids;
  }).map(plain);
}
for (const [key, names] of Object.entries(ZA)) {
  out[key] = [names].flat().flatMap((n) => zaByName.get(n) ?? []).map(plain);
  if (!out[key].length) throw new Error(`Z-Anatomy に ${names} がありません`);
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) console.log(k, v.length, v.map((m) => m.name).slice(0, 6).join(", "));
