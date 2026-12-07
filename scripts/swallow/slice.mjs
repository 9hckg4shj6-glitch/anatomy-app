// 頭と首を正中の近く（x = X の面）で切った輪郭（下調べ。SVG に描く）
import fs from "node:fs";
import { loadParts, index, bbox } from "../ecg/geometry.mjs";
const X = Number(process.env.X ?? 0.002);
const parts = await loadParts(Object.keys(index.systems), "all");
// 部品 → いちばん狭い語
const best = new Map();
for (const [term, v] of Object.entries(index.terms)) {
  const els = Array.isArray(v) ? v : v.elements ?? v.parts ?? [];
  for (const e of els) { const b = best.get(e); if (!b || b[1] > els.length) best.set(e, [term, els.length]); }
}
export function sliceLoops(part, X) {
  const p = part.points, t = part.triangles;
  const segs = [];
  for (let i = 0; i < t.length; i += 3) {
    const v = [t[i], t[i + 1], t[i + 2]].map((k) => [p[k * 3] - X, p[k * 3 + 1], p[k * 3 + 2]]);
    const pts = [];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      if ((a[0] < 0) !== (b[0] < 0)) { const s = a[0] / (a[0] - b[0]); pts.push([a[2] + (b[2] - a[2]) * s, a[1] + (b[1] - a[1]) * s]); }
    }
    if (pts.length === 2) segs.push(pts);
  }
  // つなぐ
  const key = (q) => `${Math.round(q[0] * 1e6)},${Math.round(q[1] * 1e6)}`;
  const adj = new Map();
  segs.forEach((s, i) => { for (const q of s) { const k = key(q); if (!adj.has(k)) adj.set(k, []); adj.get(k).push(i); } });
  const used = new Uint8Array(segs.length);
  const loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = [segs[i][0], segs[i][1]];
    for (;;) {
      const k = key(loop[loop.length - 1]);
      const next = (adj.get(k) ?? []).find((j) => !used[j]);
      if (next === undefined) break;
      used[next] = 1;
      const s = segs[next];
      loop.push(key(s[0]) === k ? s[1] : s[0]);
    }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}
const out = [];
for (const [id, part] of parts) {
  const { lo, hi } = bbox(part.points);
  if (hi[1] < 1.3 || lo[1] > 1.66 || lo[0] > X || hi[0] < X) continue;
  const loops = sliceLoops(part, X).filter((l) => l.some(([, y]) => y > 1.3));
  if (!loops.length) continue;
  out.push({ id, term: best.get(id)?.[0] ?? id, loops });
}
fs.writeFileSync(process.env.OUT ?? "/private/tmp/claude-501/s/504926621755/scratchpad/slice.json", JSON.stringify(out));
// SVG
const S = 4000, x0 = -0.03, y0 = 1.66;
const col = (s) => `hsl(${[...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360},60%,45%)`;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${0.26 * S}" height="${0.38 * S}" style="background:#fff">`;
for (const o of out) for (const l of o.loops) {
  svg += `<path d="M${l.map(([z, y]) => `${((z - x0) * S).toFixed(1)},${((y0 - y) * S).toFixed(1)}`).join("L")}" fill="${col(o.term)}" fill-opacity="0.25" stroke="${col(o.term)}" stroke-width="1"/>`;
}
for (const o of out) { const l = o.loops.reduce((a, b) => (a.length > b.length ? a : b)); const [z, y] = l[0]; svg += `<text x="${((z - x0) * S).toFixed(1)}" y="${((y0 - y) * S).toFixed(1)}" font-size="9" fill="#000">${o.term}</text>`; }
svg += "</svg>";
fs.writeFileSync((process.env.OUT ?? "/private/tmp/claude-501/s/504926621755/scratchpad/slice.json").replace(".json", ".svg"), svg);
console.log(out.length, "parts");
