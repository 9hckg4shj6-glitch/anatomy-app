// 心電図モニターの心臓に足す冠状動脈・心臓の静脈の元の形を書き出す（docs/心電図の心臓.md。scripts/ecg/heart.py が読む）。
// BodyParts3D の部品だけ（CC BY 4.0）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 使い方: node scripts/ecg/vessels.mjs（そのあと python3 -E scripts/ecg/heart.py）
// 出力: data-raw/ecg/vessels.json = { coronary: [{ name, artery, positions, indices }], veins: [...] }
//   artery: 1 右冠状動脈・2 左冠状動脈の主幹・3 前下行枝（前室間枝）・4 回旋枝（src/ecg-heart.ts の ARTERY と同じ）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
await loadDb({ za: false });
const { mesh, elementNames } = db();

/** 名前 → 枝の番号（中隔枝は心筋の中を通るので入れない。見えないうえ、切り口で点になって紛らわしい） */
const ARTERY = [
  [/^trunk of right coronary artery$|^marginal branch of right coronary artery$|ventricular branch of right coronary artery$|^posterior interventricular branch of right coronary artery$/, 1],
  [/^trunk of left coronary artery$/, 2],
  [/^trunk of anterior interventricular branch of left coronary artery$|^diagonal branch of anterior descending branch|anterior branch of anterior interventricular branch|^conus branch of anterior interventricular/, 3],
  [/^circumflex branch of left coronary artery$/, 4],
];
const VEINS = /^(great|middle|small) cardiac vein$/;

const plain = (id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const coronary = [];
const veins = [];
for (const [id, name] of elementNames) {
  if (!id.startsWith("FJ")) continue;
  const n = name.toLowerCase();
  const hit = ARTERY.find(([re]) => re.test(n));
  if (hit) coronary.push({ ...plain(id), artery: hit[1] });
  else if (VEINS.test(n)) veins.push(plain(id));
}
for (const k of [1, 2, 3, 4]) if (!coronary.some((c) => c.artery === k)) throw new Error(`冠状動脈の枝 ${k} がありません`);
const out = path.join(ROOT, "data-raw/ecg/vessels.json");
fs.writeFileSync(out, JSON.stringify({ coronary, veins }));
console.log(out, "冠状動脈", coronary.length, "静脈", veins.length);
