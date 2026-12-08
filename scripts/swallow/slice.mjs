// 頭と首を正中の近く（x = X の面）で切った輪郭（下調べ。SVG に描く）
import fs from "node:fs";
import { loadParts, index, bbox } from "../ecg/geometry.mjs";
import { sliceLoops } from "./slice-lib.mjs";
const X = Number(process.env.X ?? 0.002);
const parts = await loadParts(Object.keys(index.systems), "all");
// 部品 → いちばん狭い語
const best = new Map();
for (const [term, v] of Object.entries(index.terms)) {
  const els = Array.isArray(v) ? v : v.elements ?? v.parts ?? [];
  for (const e of els) { const b = best.get(e); if (!b || b[1] > els.length) best.set(e, [term, els.length]); }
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
