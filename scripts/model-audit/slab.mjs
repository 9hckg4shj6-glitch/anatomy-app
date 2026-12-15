// 正中付近（|x| < X mm）の薄い帯で、高さごとに部品の前後（z）の範囲を出す（食道・気管・椎体の並びなど）。
// 使い方: node scripts/model-audit/slab.mjs <y0 mm> <y1 mm> <間 mm> <語ID|id:部品ID>…   環境変数 X（既定 6）・NO_FIT は load の元の形ではない
import { loadModels } from "./load.mjs";
const [y0, y1, step, ...specs] = process.argv.slice(2);
const X = Number(process.env.X ?? 6) / 1000, CX = Number(process.env.CX ?? 0) / 1000;
const { index, parts } = await loadModels();
const female = new Set(index.sex?.female ?? []);
const groups = specs.map((s) => [s, (s.startsWith("id:") ? s.slice(3).split(",") : index.terms[s]?.elements ?? []).filter((id) => parts.has(id) && !female.has(id))]);
console.log("y".padStart(5), ...groups.map(([s]) => s.slice(0, 18).padStart(18)));
for (let y = Number(y0); y >= Number(y1); y -= Number(step)) {
  const yy = y / 1000, row = [];
  for (const [, ids] of groups) {
    let lo = Infinity, hi = -Infinity;
    for (const id of ids) {
      // 三角形と面 y = yy の交わりの線分の上の点
      const { positions: p, indices: ix } = parts.get(id);
      for (let t = 0; t < ix.length; t += 3) {
        const v = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
        const cut = [];
        for (let e = 0; e < 3; e++) {
          const a = v[e], b = v[(e + 1) % 3];
          const da = p[a + 1] - yy, db = p[b + 1] - yy;
          if ((da < 0) === (db < 0)) continue;
          const u = da / (da - db);
          cut.push([p[a] + u * (p[b] - p[a]), p[a + 2] + u * (p[b + 2] - p[a + 2])]);
        }
        if (cut.length < 2) continue;
        for (let k = 0; k <= 8; k++) {
          const x = cut[0][0] + (k / 8) * (cut[1][0] - cut[0][0]), z = cut[0][1] + (k / 8) * (cut[1][1] - cut[0][1]);
          if (Math.abs(x - CX) < X) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
        }
      }
    }
    row.push(lo === Infinity ? "-".padStart(18) : `${(lo * 1000).toFixed(0)}〜${(hi * 1000).toFixed(0)}`.padStart(18));
  }
  console.log(String(y).padStart(5), ...row);
}
