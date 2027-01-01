// 「からだの旅」の受容体の形を軽くして GLB にする（docs/からだの旅.md「受容体」）。
// 使い方: python3 -E scripts/journey/molecules.py && node scripts/journey/molecules.mjs
// 出力: public/models/receptors.<ハッシュ>.glb と src/motion-models/receptors-file.ts（nm。穴の軸が y、膜の外側の面が y = 0）
import path from "node:path";
import { bakeAo } from "../surface.mjs";
import { readRaw, reduce, writeGlb } from "../raw-mesh.mjs";

const raw = readRaw(path.resolve(import.meta.dirname, "../../data-raw/journey-molecules"));
const out = {};
for (const name of ["ampa", "nachr"]) {
  const mesh = reduce(raw.meshes[name].position, raw.meshes[name].index, 2200, {}, 0.2);
  const [ao] = bakeAo([mesh], [mesh], { distance: 3 });
  const colors = new Float32Array(ao.length * 3);
  ao.forEach((v, i) => colors.fill(0.3 + 0.7 * v, i * 3, i * 3 + 3));
  out[name] = { ...mesh, colors };
}
await writeGlb("receptors", out, { ts: { by: "scripts/journey/molecules.mjs", note: "からだの旅のシナプスの受容体。PDB の実測構造" } });
