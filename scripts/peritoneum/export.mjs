// 腹膜（壁側腹膜・臓側腹膜・腹膜腔・網嚢・網嚢孔・肝十二指腸間膜・肝腎陥凹）を作るための元の形を書き出す
// （scripts/peritoneum/peritoneum.py が読む）。
// - wall・diaphragm・floor: 腹腔と骨盤腔を囲む壁（腹壁の筋・腰椎と骨盤・肋骨）と、上の横隔膜・下の骨盤底の筋。壁側腹膜はこの内面に沿う。
// - intra: 腹膜内器官（臓側腹膜に包まれ、間膜でつり下げられる器官）。
// - retro: 腹膜の後ろ（と骨盤では下）にある器官と大きな血管。壁側腹膜はその前（上）の面をおおう。
// - folds: 間膜（Z-Anatomy の大網・小網・横行結腸間膜と、BodyParts3D の腸間膜・虫垂間膜）。
// - porta: 肝十二指腸間膜の中を通る門脈・固有肝動脈・総胆管（と総肝管）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/peritoneum/input.json
// 使い方: node scripts/peritoneum/export.mjs（そのあと python3 scripts/peritoneum/peritoneum.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/peritoneum");

export const GROUPS = {
  wall: ["rectus-abdominis", "transversus-abdominis", "internal-oblique", "quadratus-lumborum", "psoas-major", "iliacus",
    "hip-bone", "sacrum", "coccyx", "lumbar-vertebrae", "intervertebral-disc", "obturator-internus", "piriformis",
    "pubic-symphysis", "ribs", "costal-cartilages", "thoracic-vertebrae"],
  diaphragm: ["diaphragm"],
  floor: ["levator-ani", "coccygeus"],
  liver: ["liver"],
  stomach: ["stomach", "abdominal-part-of-esophagus"],
  spleen: ["spleen"],
  gallbladder: ["gallbladder"],
  small: ["jejunum", "ileum"],
  cecum: ["cecum", "appendix"],
  transverse: ["transverse-colon"],
  sigmoid: ["sigmoid-colon"],
  kidney: ["kidney", "adrenal-gland"],
  vessels: ["abdominal-aorta", "inferior-vena-cava", "common-iliac-artery", "common-iliac-vein", "external-iliac-artery", "external-iliac-vein",
    "internal-iliac-artery", "internal-iliac-vein", "ureter"],
  pancreas: ["pancreas"],
  duodenum: ["duodenum"],
  ascending: ["ascending-colon"],
  descending: ["descending-colon"],
  rectum: ["rectum"],
  pelvic: ["urinary-bladder", "prostate", "seminal-gland"],
  mesentery: ["mesentery", "mesoappendix"],
  porta: ["hepatic-portal-vein", "proper-hepatic-artery", "bile-duct", "common-hepatic-duct", "common-hepatic-artery"],
  caudate: ["liver-segment-1"],
};
export const ZA = {
  greater: "greater omentum",
  lesser: "lesser omentum",
  mesocolon: "mesocolon",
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
  out[group] = [...new Set(terms.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids) throw new Error(`語 ${t} がありません`);
    return ids;
  }))].map(plain);
}
for (const [key, names] of Object.entries(ZA)) {
  out[key] = [names].flat().flatMap((n) => zaByName.get(n) ?? []).map(plain);
  if (!out[key].length) throw new Error(`Z-Anatomy に ${names} がありません`);
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of v) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  console.log(k.padEnd(11), String(v.length).padStart(3), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","), v.map((m) => m.name).slice(0, 5).join(", "));
}
