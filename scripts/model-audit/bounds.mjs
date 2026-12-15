// 語の部品ごとの範囲（mm、x は本人の右が負・y 上・z 前）。使い方: node scripts/model-audit/bounds.mjs <語ID…|id:部品ID>
import { loadModels } from "./load.mjs";
const { index, parts } = await loadModels();
const f = (v) => v.map((x) => (x * 1000).toFixed(0).padStart(5)).join(",");
for (const t of process.argv.slice(2)) {
  const ids = t.startsWith("id:") ? t.slice(3).split(",") : index.terms[t]?.elements ?? [];
  for (const id of ids) {
    const p = parts.get(id);
    if (!p) { console.log(t, id, "無し"); continue; }
    const sex = index.sex?.female?.includes(id) ? "女" : index.sex?.male?.includes(id) ? "男" : "";
    console.log(t.padEnd(28), id.padEnd(30), p.system.padEnd(12), sex.padEnd(2), "lo", f(p.bounds[0]), " hi", f(p.bounds[1]));
  }
}
