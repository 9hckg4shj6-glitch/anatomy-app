// 粗い形をさがす: 部品ごとに三角形の数・辺の長さ・角ばり（隣り合う面の折れ角）・見た目のずれ（辺の長さ×折れ角÷8＝なめらかな面からのへこみ）を出す。
// 使い方: node scripts/model-audit/coarse.mjs [出力.json]
// 「角ばり」は、とがった縁（60°より大きい折れ）を除いた、辺の長さで重みを付けた折れ角の平均。
import fs from "node:fs";
import path from "node:path";
import { loadModels, MODELS } from "./load.mjs";

const { index, parts } = await loadModels();
const termsOf = new Map();
for (const [id, t] of Object.entries(index.terms)) for (const e of t.elements) termsOf.set(e, [...(termsOf.get(e) ?? []), id]);

function measure(p) {
  // 同じ位置の点をまとめる（量子化で分かれた点をつなぐ）
  const key = new Map(), weld = new Uint32Array(p.positions.length / 3);
  const P = [];
  for (let i = 0; i < weld.length; i++) {
    const k = [0, 1, 2].map((a) => Math.round(p.positions[i * 3 + a] * 2e5)).join(",");
    if (!key.has(k)) { key.set(k, P.length); P.push([p.positions[i * 3] * 1000, p.positions[i * 3 + 1] * 1000, p.positions[i * 3 + 2] * 1000]); }
    weld[i] = key.get(k);
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const edges = new Map(); let area = 0, vol = 0, tri = 0;
  for (let t = 0; t < p.indices.length; t += 3) {
    const [a, b, c] = [weld[p.indices[t]], weld[p.indices[t + 1]], weld[p.indices[t + 2]]];
    if (a === b || b === c || a === c) continue;
    const n = cross(sub(P[b], P[a]), sub(P[c], P[a])); const l = Math.hypot(...n);
    if (l < 1e-9) continue;
    tri++; area += l / 2; vol += (P[a][0] * n[0] + P[a][1] * n[1] + P[a][2] * n[2]) / 6;
    const u = n.map((x) => x / l);
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const k = i < j ? `${i}_${j}` : `${j}_${i}`;
      if (!edges.has(k)) edges.set(k, { l: Math.hypot(...sub(P[i], P[j])), n: [] });
      edges.get(k).n.push(u);
    }
  }
  let sum = 0, w = 0, len = 0, sag = 0, open = 0;
  for (const e of edges.values()) {
    len += e.l;
    if (e.n.length < 2) { open++; continue; }
    const d = Math.min(1, Math.max(-1, e.n[0][0] * e.n[1][0] + e.n[0][1] * e.n[1][1] + e.n[0][2] * e.n[1][2]));
    const ang = Math.acos(d);
    if (ang > Math.PI / 3) continue;
    sum += ang * e.l; sag += (ang * e.l * e.l) / 8; w += e.l;
  }
  const size = Math.hypot(...[0, 1, 2].map((k) => (p.bounds[1][k] - p.bounds[0][k]) * 1000));
  return { tri, points: P.length, area: +area.toFixed(1), volume: +Math.abs(vol).toFixed(1), size: +size.toFixed(1), edge: +(len / Math.max(1, edges.size)).toFixed(2), angle: +((sum / Math.max(w, 1e-9)) * 57.3).toFixed(1), sag: +(sag / Math.max(w, 1e-9)).toFixed(3), open: +(open / Math.max(1, edges.size)).toFixed(3) };
}

const rows = [...parts.values()].map((p) => ({ id: p.id, name: p.extras?.name ?? p.extras?.en ?? "", system: p.system, za: p.za, ...measure(p), terms: termsOf.get(p.id) ?? [] }));
const out = process.argv[2] ?? "data-raw/coarse/parts.json";
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(rows));
console.log(`部品 ${rows.length} → ${out}`);
