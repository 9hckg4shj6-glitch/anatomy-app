// 呼吸の模型（src/motion-models/breathing.ts）の切り口の輪郭: アプリの3Dの形（public/models の GLB）を、胸の前頭断（z = Z）か
// 矢状断（x = X）の面で切り、部品ごとの輪郭の線を data-raw/breathing/ に書く（docs/動きの図鑑.md「呼吸の模型の作り直し」）。
//   PLANE=coronal Z=0.085 node scripts/breathing/slice.mjs   → data-raw/breathing/slice-coronal.json（と .svg）
//   PLANE=sagittal X=-0.065 node scripts/breathing/slice.mjs → data-raw/breathing/slice-sagittal.json
// 面の上の座標: 前頭断は (x, y)、矢状断は (z, y)。m
import fs from "node:fs";
import path from "node:path";
import { loadParts, index, bbox, ROOT } from "../ecg/geometry.mjs";
import { sliceLoops } from "../swallow/slice-lib.mjs";

const PLANE = process.env.PLANE ?? "coronal";
const AXIS = PLANE === "coronal" ? 2 : 0;
const VALUE = Number(PLANE === "coronal" ? process.env.Z ?? 0.085 : process.env.X ?? -0.065);
/** 胸から上腹部の箱（m） */
export const BOX = { x0: -0.2, x1: 0.2, y0: 0.93, y1: 1.45 };
// 部品と、それが入っている系統（筋・骨などの区分に使う）
/**
 * 前頭断の面の深さ（y ごと）。気管は上ほど前にあるので、気管分岐部より上は気管の中心線に沿って前へ曲げる（気管を上まで縦に切る）。
 * 曲げた面で切った切り口を、そのまま平らに並べる（1cm の間でなめらかに曲がりはじめ、傾きは 0.18）
 */
export function coronalDepth(y) {
  const d = y - 1.29;
  if (d <= 0) return VALUE;
  return VALUE + 0.18 * (d < 0.01 ? (d * d) / 0.02 : d - 0.005);
}
const parts = new Map();
const systemOf = new Map();
for (const system of Object.keys(index.systems)) {
  for (const [id, part] of await loadParts([system], "all")) {
    parts.set(id, part);
    systemOf.set(id, system);
  }
}
const best = new Map();
for (const [term, v] of Object.entries(index.terms)) {
  const els = Array.isArray(v) ? v : v.elements ?? v.parts ?? [];
  for (const e of els) {
    const b = best.get(e);
    if (!b || b[1] > els.length) best.set(e, [term, els.length]);
  }
}
const out = [];
for (const [id, part] of parts) {
  const { lo, hi } = bbox(part.points);
  if (hi[1] < BOX.y0 || lo[1] > BOX.y1 || lo[AXIS] > VALUE + 0.02 || hi[AXIS] < VALUE) continue;
  // 面の向きに並べかえる: 切る軸を 0 番に、面の上の横を 2 番に（sliceLoops は [2], [1] を返す）
  const p = part.points;
  const q = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    if (AXIS === 2) {
      q[i] = p[i + 2] - coronalDepth(p[i + 1]);
      q[i + 1] = p[i + 1];
      q[i + 2] = p[i];
    } else {
      q[i] = p[i] - VALUE;
      q[i + 1] = p[i + 1];
      q[i + 2] = p[i + 2];
    }
  }
  const loops = sliceLoops({ points: q, triangles: part.triangles }, 0).filter((l) => l.some(([, y]) => y > BOX.y0 && y < BOX.y1));
  if (!loops.length) continue;
  out.push({ id, system: systemOf.get(id), term: best.get(id)?.[0] ?? id, loops });
}
const file = path.join(ROOT, "data-raw/breathing", `slice-${PLANE}.json`);
fs.writeFileSync(file, JSON.stringify({ plane: PLANE, value: VALUE, parts: out }));
// 確かめる絵
const S = 3000;
const [h0, h1] = AXIS === 2 ? [BOX.x0, BOX.x1] : [-0.02, 0.26];
const col = (s) => `hsl(${[...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360},60%,45%)`;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(h1 - h0) * S}" height="${(BOX.y1 - BOX.y0) * S}" style="background:#fff">`;
for (const o of out) for (const l of o.loops) {
  svg += `<path d="M${l.map(([a, y]) => `${((a - h0) * S).toFixed(1)},${((BOX.y1 - y) * S).toFixed(1)}`).join("L")}Z" fill="${col(o.term)}" fill-opacity="0.2" stroke="${col(o.term)}" stroke-width="1"/>`;
}
for (const o of out) {
  const l = o.loops.reduce((a, b) => (a.length > b.length ? a : b));
  const [a, y] = l[0];
  svg += `<text x="${((a - h0) * S).toFixed(1)}" y="${((BOX.y1 - y) * S).toFixed(1)}" font-size="9" fill="#000">${o.term}</text>`;
}
fs.writeFileSync(file.replace(".json", ".svg"), svg + "</svg>");
console.log(PLANE, VALUE, out.length, "parts →", file);
