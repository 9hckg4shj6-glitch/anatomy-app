// 骨のすき間の点検: 骨ごとに、いちばん近いほかの骨までの距離（GLB の形）。関節でつながるはずの骨が離れて浮いていないかを見る。
// 使い方: node scripts/model-audit/gaps.mjs [しきい値mm=3]
import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { loadModels } from "./load.mjs";
import { partNames, partTerms } from "./names.mjs";

const LIMIT = Number(process.argv[2] ?? 3) / 1000;
const { parts } = await loadModels({ systems: ["skeletal"] });
const names = partNames(parts.keys());
const { owner } = partTerms();
const bones = [...parts.values()];
for (const b of bones) {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(b.positions, 3));
  g.setIndex(new BufferAttribute(b.indices, 1));
  b.bvh = new MeshBVH(g);
}
const near = (a, b, pad) => a.bounds[0].every((v, k) => v < b.bounds[1][k] + pad) && b.bounds[0].every((v, k) => v < a.bounds[1][k] + pad);
const rows = [];
const p = new Vector3(), hit = {};
for (const a of bones) {
  let best = Infinity, who = null;
  for (const b of bones) {
    if (a === b || !near(a, b, 0.03)) continue;
    for (let i = 0; i < a.positions.length; i += 3 * 4) {
      p.set(a.positions[i], a.positions[i + 1], a.positions[i + 2]);
      b.bvh.closestPointToPoint(p, hit, 0, best);
      if (hit.distance !== undefined && hit.distance < best) { best = hit.distance; who = b.id; }
      hit.distance = undefined;
    }
  }
  if (best > LIMIT) rows.push([best, a.id, who]);
}
rows.sort((x, y) => y[0] - x[0]);
for (const [d, a, b] of rows) console.log(`${(d * 1000).toFixed(1).padStart(6)}mm  ${a} ${owner.get(a)?.ja ?? ""}（${names.get(a)}） ← いちばん近い ${b ? `${owner.get(b)?.ja ?? ""}（${names.get(b)}）` : "なし"}`);
console.log(`${bones.length} 部品のうち ${rows.length} が ${LIMIT * 1000}mm より離れている`);
