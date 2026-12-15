// 部品を平面で切った切り口の線を描く（data-raw/model-audit/<名前>.png）。重なりが本当にあるか・どちらが前かを確かめる。
// 使い方: node scripts/model-audit/section.mjs <名前> <軸>=<値 mm> <範囲 mm: u0,v0,u1,v1> <選び方…>
//   軸: y（輪切り。横が x・縦が z〈上が前〉）・x（矢状断。横が z〈右が前〉・縦が y）・z（前額断。横が x・縦が y）
//   x は本人の右が負。輪切りと前額断は、Netter の図と同じく本人の右を画面の左に描く（下から見た向きではない）
//   選び方は view.mjs と同じ（sys:・id:・re:・term:、~ で薄く、@色）。"all" はほかの全部品を薄い灰色で
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadModels } from "./load.mjs";
import { partNames, partTerms } from "./names.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/model-audit");
fs.mkdirSync(OUT, { recursive: true });
const PALETTE = ["#d1495b", "#00798c", "#edae49", "#30638e", "#8e5572", "#66a182", "#e76f51", "#2a9d8f", "#6d597a", "#f4a261", "#222222"];
const [name, planeArg, rangeArg, ...specs] = process.argv.slice(2);
const [axis, value] = planeArg.split("=");
const c = Number(value) / 1000;
const [u0, v0, u1, v1] = rangeArg.split(",").map((v) => Number(v) / 1000);
const { index, parts } = await loadModels();
const names = partNames(parts.keys());
const { owner } = partTerms();
const sex = process.env.SEX ?? "male";
const hidden = new Set(sex === "male" ? index.sex?.female ?? [] : index.sex?.male ?? []);
const A = { x: 0, y: 1, z: 2 }[axis];
// 画面の横 u・縦 v に使う軸（v は上向き）
const [U, V] = axis === "y" ? [0, 2] : axis === "x" ? [2, 1] : [0, 1];
const groups = [];
const taken = new Set();
let ci = 0;
for (let spec of specs) {
  if (spec === "all") { groups.push({ all: true, color: "#bbbbbb", ids: [] }); continue; }
  const ghost = spec.startsWith("~");
  if (ghost) spec = spec.slice(1);
  let color = null;
  const at = spec.indexOf("@");
  if (at > 0) { color = `#${spec.slice(at + 1)}`; spec = spec.slice(0, at); }
  const kind = spec.slice(0, spec.indexOf(":")), arg = spec.slice(spec.indexOf(":") + 1);
  let ids = [];
  if (kind === "sys") ids = [...parts.values()].filter((p) => p.system === arg).map((p) => p.id);
  if (kind === "id") ids = arg.split(",");
  if (kind === "re") { const re = new RegExp(arg, "i"); ids = [...parts.keys()].filter((id) => re.test(names.get(id)) || re.test(id)); }
  if (kind === "term") ids = arg.split(",").flatMap((t) => index.terms[t]?.elements ?? []);
  ids = ids.filter((id) => parts.has(id) && !hidden.has(id));
  for (const id of ids) taken.add(id);
  groups.push({ ids, ghost, color: color ?? PALETTE[ci++ % PALETTE.length], label: spec });
}
for (const g of groups) if (g.all) g.ids = [...parts.keys()].filter((id) => !taken.has(id) && !hidden.has(id) && parts.get(id).system !== "body");
const W = 900, H = Math.round((W * (v1 - v0)) / (u1 - u0));
const flipU = axis !== "x"; // 本人の右（-x）を画面の左に
const sx = (u) => (flipU ? (u - u0) : (u - u0)) / (u1 - u0) * W;
const sy = (v) => H - ((v - v0) / (v1 - v0)) * H;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H + 30}"><rect width="${W}" height="${H + 30}" fill="#f8f6f0"/>`;
// 1cm の格子
for (let u = Math.ceil(u0 * 100) / 100; u <= u1; u += 0.01) svg += `<line x1="${sx(u)}" y1="0" x2="${sx(u)}" y2="${H}" stroke="#c8d4e8" stroke-width="${Math.abs(Math.round(u * 100) % 5) === 0 ? 1.2 : 0.5}"/>`;
for (let v = Math.ceil(v0 * 100) / 100; v <= v1; v += 0.01) svg += `<line x1="0" y1="${sy(v)}" x2="${W}" y2="${sy(v)}" stroke="#c8d4e8" stroke-width="${Math.abs(Math.round(v * 100) % 5) === 0 ? 1.2 : 0.5}"/>`;
const legend = [];
for (const g of groups) {
  for (const id of g.ids) {
    const { positions: p, indices: ix, bounds } = parts.get(id);
    if (bounds[0][A] > c || bounds[1][A] < c) continue;
    let d = "";
    for (let t = 0; t < ix.length; t += 3) {
      const v = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
      const cut = [];
      for (let e = 0; e < 3; e++) {
        const a = v[e], b = v[(e + 1) % 3];
        const da = p[a + A] - c, db = p[b + A] - c;
        if ((da < 0) === (db < 0)) continue;
        const s = da / (da - db);
        cut.push([p[a + U] + s * (p[b + U] - p[a + U]), p[a + V] + s * (p[b + V] - p[a + V])]);
      }
      if (cut.length < 2) continue;
      d += `M${sx(cut[0][0]).toFixed(1)},${sy(cut[0][1]).toFixed(1)}L${sx(cut[1][0]).toFixed(1)},${sy(cut[1][1]).toFixed(1)}`;
    }
    if (!d) continue;
    svg += `<path d="${d}" stroke="${g.color}" stroke-width="${g.all || g.ghost ? 0.8 : 1.6}" stroke-opacity="${g.all || g.ghost ? 0.6 : 1}" fill="none"/>`;
    if (!g.all) legend.push([g.color, `${owner.get(id)?.ja ?? names.get(id)}`]);
  }
}
const seen = new Set();
let lx = 6;
for (const [color, label] of legend) {
  if (seen.has(color + label) || lx > W - 60) continue;
  seen.add(color + label);
  svg += `<text x="${lx}" y="${H + 20}" font-size="12" font-family="Hiragino Sans" fill="${color}">${label}</text>`;
  lx += 14 * label.length + 12;
}
svg += `<text x="${W - 160}" y="14" font-size="12" font-family="Hiragino Sans" fill="#333">${axis}=${value}mm ${axis === "x" ? "右が前" : axis === "y" ? "上が前・左が本人の右" : "左が本人の右"}</text></svg>`;
const out = path.join(OUT, `${name}.png`);
await sharp(Buffer.from(svg)).png().toFile(out);
console.log(out);
