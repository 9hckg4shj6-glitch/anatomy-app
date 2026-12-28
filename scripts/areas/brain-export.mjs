// Allen の脳地図（HRA の参照臓器 brain-male.glb、CC BY 4.0。人が1つずつ区分けした脳の回と核）の形を書き出す。
// 使い方: node scripts/areas/brain-export.mjs → data-raw/areas/allen.json・allen.bin（点 Float32・三角形 Uint32。座標は HRA のまま）
import fs from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const ROOT = path.resolve(import.meta.dirname, "../..");
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(ROOT, "data-raw/hra/brain-male.glb"));
const list = {}, chunks = [];
let at = 0;
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const m = node.getWorldMatrix();
  const pos = [], idx = [];
  for (const prim of mesh.listPrimitives()) {
    const a = prim.getAttribute("POSITION"), base = pos.length / 3, v = [0, 0, 0];
    for (let i = 0; i < a.getCount(); i++) {
      a.getElement(i, v);
      for (let k = 0; k < 3; k++) pos.push(m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k]);
    }
    const ix = prim.getIndices();
    for (let i = 0; i < (ix ? ix.getCount() : a.getCount()); i++) idx.push(base + (ix ? ix.getScalar(i) : i));
  }
  const p = Buffer.from(new Float32Array(pos).buffer), q = Buffer.from(new Uint32Array(idx).buffer);
  list[node.getName().replace(/^Allen_/, "")] = { points: [at, pos.length], indices: [at + p.length, idx.length] };
  chunks.push(p, q);
  at += p.length + q.length;
}
fs.writeFileSync(path.join(ROOT, "data-raw/areas/allen.bin"), Buffer.concat(chunks));
fs.writeFileSync(path.join(ROOT, "data-raw/areas/allen.json"), JSON.stringify(list));
console.log(`部品 ${Object.keys(list).length}・${(at / 1e6).toFixed(1)}MB`);
