// 頭と首の正中（x = 0 の面）を通る部品を探す（下調べ）
import { loadParts, index, bbox } from "../ecg/geometry.mjs";
const parts = await loadParts(Object.keys(index.systems), "all");
const X = Number(process.env.X ?? 0);
const rows = [];
for (const [id, part] of parts) {
  const { lo, hi } = bbox(part.points);
  if (hi[1] < 1.25 || lo[1] > 1.75) continue; // 首から上（m）
  if (lo[0] > X || hi[0] < X) continue;
  // 面を横切る三角形の数
  const p = part.points, t = part.triangles;
  let n = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = p[t[i] * 3] - X, b = p[t[i + 1] * 3] - X, c = p[t[i + 2] * 3] - X;
    if (Math.min(a, b, c) < 0 && Math.max(a, b, c) > 0) n++;
  }
  if (n) rows.push([id, n, lo.map((v) => v.toFixed(3)).join(","), hi.map((v) => v.toFixed(3)).join(",")]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]));
for (const r of rows) console.log(r.join("\t"));
