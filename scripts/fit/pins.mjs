// 骨・器官の部位のピン（content/pins.json）を、めり込みを押し出すずらし（scripts/fit/）に合わせて動かす。
// ピンは決めたときの形の表面の点なので、部品をずらすとピンが表面から離れる（肺の心圧痕が 13mm 浮いた）。
// ピンにいちばん近い部品（元の形で測る）にずらしがあれば、その場でピンの点も動かす。
// 使い方:
//   node scripts/fit/pins.mjs          元の形の上のピンを、今の場でずらした形の上へ
//   node scripts/fit/pins.mjs --undo   ずらした形の上のピンを元の形の上へ戻す（場を作り直す前に、古い場で）
// 場を作り直すとき（fit.mjs）は、--undo → fit.mjs → このスクリプト、の順にする（docs/模型の点検.md）。
process.env.NO_FIT = "1";
import fs from "node:fs";
import path from "node:path";
import { loadDb, db } from "../pins/geometry.mjs";
import { displaceWith } from "./index.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PINS = path.join(ROOT, "content/pins.json");
const undo = process.argv.includes("--undo");

// 場を読む（index.mjs は NO_FIT のとき読まないので、ここで読む）
const header = JSON.parse(fs.readFileSync(path.join(ROOT, "data-raw/fit/fields.json"), "utf8"));
const bin = fs.readFileSync(path.join(ROOT, "data-raw/fit/fields.bin"));
const fieldOf = new Map();
for (const g of header.groups) {
  const D = new Float32Array(bin.buffer.slice(bin.byteOffset + g.offset, bin.byteOffset + g.offset + g.length * 4));
  for (const id of g.ids) fieldOf.set(id, { ...g, D });
}

await loadDb({ za: true });
const { terms, resolved, mesh } = db();
const byId = new Map(terms.map((t) => [t.id, t]));
const pins = JSON.parse(fs.readFileSync(PINS, "utf8"));
const dist2 = (pos, p) => {
  let best = Infinity;
  for (let i = 0; i < pos.length; i += 3) best = Math.min(best, (pos[i] - p[0]) ** 2 + (pos[i + 1] - p[1]) ** 2 + (pos[i + 2] - p[2]) ** 2);
  return best;
};
const round = (v) => Math.round(v * 10000) / 10000;
let moved = 0;
for (const [id, pin] of Object.entries(pins)) {
  const parent = byId.get(id)?.of;
  const parts = parent ? resolved.get(parent) ?? [] : [];
  if (!parts.some((x) => fieldOf.has(x))) continue;
  pin.at = pin.at.map((p) => {
    // ずらしの前のピンの位置（--undo なら p = q + D(q) を解いて q を求める）
    let q = p;
    if (undo) {
      const f0 = fieldOf.get(nearest(parts, p));
      if (!f0) return p;
      for (let k = 0; k < 5; k++) {
        const d = displaceWith(f0, Float32Array.from(q));
        q = p.map((v, c) => v - (d[c] - q[c]));
      }
      moved++;
      return q.map(round);
    }
    const f = fieldOf.get(nearest(parts, q));
    if (!f) return p;
    moved++;
    return [...displaceWith(f, Float32Array.from(q))].map(round);
  });
}
function nearest(parts, p) {
  let best = null;
  for (const x of parts) {
    const d = dist2(mesh(x).positions, p);
    if (!best || d < best.d) best = { x, d };
  }
  return best.x;
}
const lines = Object.keys(pins).sort().map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(pins[id])}`);
fs.writeFileSync(PINS, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${undo ? "元の形へ戻した" : "ずらした"}点: ${moved}`);
