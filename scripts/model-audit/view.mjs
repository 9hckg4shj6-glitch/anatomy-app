// アプリの GLB の形を描いて目で確かめる（data-raw/model-audit/）。
// 使い方: node scripts/model-audit/view.mjs <名前> <view,view> <部品の選び方…>
//   選び方: sys:<系統>（系統の全部品）・id:<ID,ID>・re:<部品の名前の正規表現>・term:<語ID>、前に ~ を付けると薄く（ghost）
//   色は選び方ごとに変わる。box:x0,y0,z0,x1,y1,z1 で範囲の中の部品だけ
import fs from "node:fs";
import path from "node:path";
import { loadModels } from "./load.mjs";
import { partNames, partTerms } from "./names.mjs";
import { makeFrame, render } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/model-audit");
fs.mkdirSync(OUT, { recursive: true });
const PALETTE = ["#e9dfc9", "#d1495b", "#00798c", "#edae49", "#30638e", "#8e5572", "#66a182", "#e76f51", "#2a9d8f", "#6d597a", "#f4a261"];
const [name, views, ...specs] = process.argv.slice(2);
const { index, parts } = await loadModels();
const names = partNames(parts.keys());
const { owner } = partTerms();
const female = new Set(index.sex?.female ?? []);
const sex = process.env.SEX ?? "male";
const hidden = new Set(sex === "male" ? female : index.sex?.male ?? []);
let box = null;
let not = null;
const groups = [];
let ci = 0;
for (let spec of specs) {
  if (spec.startsWith("not:")) { not = new RegExp(spec.slice(4), "i"); continue; }
  if (spec.startsWith("box:")) { const v = spec.slice(4).split(",").map(Number); box = [v.slice(0, 3), v.slice(3)]; continue; }
  const ghost = spec.startsWith("~");
  if (ghost) spec = spec.slice(1);
  let color = null;
  const at = spec.indexOf("@");
  if (at > 0) { color = spec.slice(at + 1); spec = spec.slice(0, at); }
  const [kind, arg] = [spec.slice(0, spec.indexOf(":")), spec.slice(spec.indexOf(":") + 1)];
  let ids = [];
  if (kind === "sys") ids = [...parts.values()].filter((p) => p.system === arg).map((p) => p.id);
  if (kind === "id") ids = arg.split(",");
  if (kind === "re") { const re = new RegExp(arg, "i"); ids = [...parts.keys()].filter((id) => re.test(names.get(id)) || re.test(id)); }
  if (kind === "term") ids = arg.split(",").flatMap((t) => index.terms[t]?.elements ?? []);
  ids = ids.filter((id) => parts.has(id) && !hidden.has(id) && !(not && (not.test(id) || not.test(names.get(id)))));
  groups.push({ ids, ghost, color: color ? `#${color}` : PALETTE[ci++ % PALETTE.length] });
}
const inBox = (p) => !box || (p.bounds[0].every((v, k) => v < box[1][k]) && p.bounds[1].every((v, k) => v > box[0][k]));
const meshes = [], ghost = [];
for (const g of groups) for (const id of g.ids) {
  const p = parts.get(id);
  if (!inBox(p)) continue;
  (g.ghost ? ghost : meshes).push({ positions: p.positions, indices: p.indices, color: g.color });
}
for (const view of views.split(",")) {
  const frame = makeFrame(box ? [{ positions: Float32Array.from([...box[0], ...box[1]]) }] : meshes, view, Number(process.env.SIZE ?? 900), 0.05);
  const out = path.join(OUT, `${name}-${view}.png`);
  await render({ meshes, ghost, frame, out, grid: true, title: `${name} ${view}` });
  console.log(out);
}
