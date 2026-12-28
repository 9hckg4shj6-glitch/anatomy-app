// 面のピン（scripts/areas/）のもとになる形を書き出す。アプリが読む GLB（public/models/）の形を、右側だけ、語ごとに分けられるように。
// 使い方: node scripts/areas/export.mjs → data-raw/areas/mesh.json（部品の一覧）・mesh.bin（点 Float32 と三角形 Uint32）
import fs from "node:fs";
import path from "node:path";
import { loadModels } from "../model-audit/load.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/areas");
fs.mkdirSync(OUT, { recursive: true });
const { index, parts } = await loadModels();
const list = {}, chunks = [];
let at = 0;
for (const p of parts.values()) {
  const pos = Buffer.from(p.positions.buffer, p.positions.byteOffset, p.positions.byteLength);
  const idx = Buffer.from(p.indices.buffer, p.indices.byteOffset, p.indices.byteLength);
  list[p.id] = { system: p.system, za: p.za, points: [at, p.positions.length], indices: [at + pos.length, p.indices.length], bounds: p.bounds };
  chunks.push(pos, idx);
  at += pos.length + idx.length;
}
const terms = Object.fromEntries(Object.entries(index.terms).map(([id, t]) => [id, { system: t.system, elements: t.elements }]));
fs.writeFileSync(path.join(OUT, "mesh.bin"), Buffer.concat(chunks));
fs.writeFileSync(path.join(OUT, "mesh.json"), JSON.stringify({ parts: list, terms, sex: index.sex }));
console.log(`部品 ${parts.size}・${(at / 1e6).toFixed(1)}MB`);
