// 拍動する心臓に足す大血管（大動脈弓と枝・左右の肺動脈・下行大動脈）の元の形を書き出す（docs/拍動する心臓.md。scripts/heartbeat/build.py が読む）。
// BodyParts3D の部品だけ（CC BY 4.0）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 使い方: node scripts/heartbeat/vessels.mjs → data-raw/heartbeat/vessels.json
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
await loadDb({ za: false });
const { mesh, elementNames } = db();
const WANT = [
  [/^arch of aorta$|^aortic arch$/, "arch"], [/^(descending )?thoracic aorta$|^descending aorta$/, "desc"],
  [/^brachiocephalic (artery|trunk)$/, "bct"], [/^left common carotid artery$/, "lcca"], [/^left subclavian artery$|^trunk of left subclavian artery$/, "lsa"],
  [/^right pulmonary artery$|^trunk of right pulmonary artery$/, "rpa"], [/^left pulmonary artery$|^trunk of left pulmonary artery$/, "lpa"],
];
const out = [];
for (const [id, name] of elementNames) {
  if (!id.startsWith("FJ")) continue;
  const hit = WANT.find(([re]) => re.test(name.toLowerCase()));
  if (!hit) continue;
  const m = mesh(id);
  out.push({ id, name, key: hit[1], positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) });
}
fs.mkdirSync(path.join(ROOT, "data-raw/heartbeat"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "data-raw/heartbeat/vessels.json"), JSON.stringify(out));
for (const v of out) {
  const y = v.positions.filter((_, i) => i % 3 === 1);
  console.log(v.key, v.id, v.name, v.indices.length / 3, "三角形 高さ", Math.min(...y).toFixed(3), Math.max(...y).toFixed(3));
}
