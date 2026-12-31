// 呼吸の立体の模型（全体像）の部品を、アプリの3Dの形（public/models の GLB）から抜き出す（docs/動きの図鑑.md「呼吸の模型を全体像に」）。
//   node scripts/breathing/export3d.mjs   → data-raw/breathing/parts3d.json（部品ごとの点と三角形・区分。体の座標 m）
// 続けて python3 scripts/breathing/field3d.py（動きの形）、node scripts/breathing/glb3d.mjs（public/motions/breathing-3d.glb）
import fs from "node:fs";
import path from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import { loadParts, index, ROOT, centroid } from "../ecg/geometry.mjs";

const els = (term) => {
  const v = index.terms[term];
  if (!v) throw new Error(`語が無い: ${term}`);
  return Array.isArray(v) ? v : v.elements ?? v.parts ?? [];
};
const RIBS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
/** 区分 → 部品（語） */
const GROUPS = [
  ["vertebra", ["thoracic-vertebrae", "lumbar-vertebrae"]],
  ["clavicle", ["clavicle"]],
  ["sternum", ["sternum"]],
  ["cartilage", ["costal-cartilages"]],
  ["intercostal", ["external-intercostal", "internal-intercostal"]],
  ["airway", ["trachea", "main-bronchus", "right-superior-lobar-bronchus", "middle-lobar-bronchus", "right-inferior-lobar-bronchus", "left-superior-lobar-bronchus", "left-inferior-lobar-bronchus", "segmental-bronchi"]],
  ["diaphragm", ["diaphragm"]],
  ["heart", ["fibrous-pericardium"]],
  ["artery", ["ascending-aorta", "aortic-arch", "thoracic-aorta", "pulmonary-trunk"]],
  ["vein", ["superior-vena-cava", "inferior-vena-cava"]],
  ["esophagus", ["esophagus"]],
  ["liver", ["liver"]],
  ["stomach", ["stomach"]],
  ["spleen", ["spleen"]],
  ["kidney", ["kidney"]],
];
// 肺区域 → 肺葉
const LOBE = { r: { 1: "ru", 2: "ru", 3: "ru", 4: "rm", 5: "rm" }, l: {} };
const lobeOf = (id) => {
  const m = id.match(/^ZL_s(\d+)(?:_\d+)?_([rl])$/);
  if (!m) return null;
  const [, seg, side] = m;
  if (side === "r") return LOBE.r[seg] ?? "rl";
  return Number(seg) <= 5 ? "lu" : "ll";
};

const want = new Map(); // 部品 → [区分, 語]
for (const [group, terms] of GROUPS) for (const term of terms) for (const e of els(term)) if (!want.has(e)) want.set(e, [group, term]);
for (const [k, name] of RIBS.entries()) for (const e of els(`${name}-rib`)) want.set(e, [`rib${k + 1}`, `${name}-rib`]);
for (const e of els("lung")) want.set(e, [`lung-${lobeOf(e)}`, "lung"]);
// 腎臓は外の形（皮質）だけ
for (const [e, [g]] of [...want]) if (g === "kidney" && !/cortex/.test(e)) want.delete(e);

const parts = await loadParts(Object.keys(index.systems).filter((s) => s !== "body"), new Set(want.keys()));
/** 区分ごとの、点の数の上限の目安（細かい部品は間引く） */
const target = (group) => ({ vertebra: 0.3, liver: 0.45, intercostal: 0.15, kidney: 0.5, sternum: 0.2, airway: 0.3, cartilage: 0.3 })[group] ??
  (group.startsWith("lung") ? 0.6 : group.startsWith("rib") ? 0.4 : 0.3);
const out = [];
let total = 0;
await MeshoptSimplifier.ready;
for (let [id, part] of parts) {
  const [group, term] = want.get(id);
  // 腰椎は上の2つ（L1・L2 のあたり）まで
  if (group === "vertebra" && Math.max(...part.points.filter((_, i) => i % 3 === 1)) < 0.96) continue;
  // 同じ所の点を1つにまとめる（三角形ごとに点が分かれていると間引けない）
  const weld = new Map();
  const welded = [];
  const remap = new Uint32Array(part.points.length / 3);
  for (let v = 0; v < remap.length; v++) {
    const key = [0, 1, 2].map((k) => Math.round(part.points[v * 3 + k] * 1e5)).join(",");
    let w = weld.get(key);
    if (w === undefined) {
      w = welded.length / 3;
      weld.set(key, w);
      welded.push(part.points[v * 3], part.points[v * 3 + 1], part.points[v * 3 + 2]);
    }
    remap[v] = w;
  }
  part = { points: Float64Array.from(welded), triangles: Uint32Array.from(part.triangles, (v) => remap[v]) };
  // 間引く（形の誤差は部品の大きさの 0.6% まで）
  const positions = Float32Array.from(part.points);
  const count = Math.floor((part.triangles.length * target(group)) / 3) * 3;
  // 主役（肺・横隔膜・心臓・気道）は細かく残し、背骨・肋間筋は大きく間引く。肺区域は隣と継ぎ目がずれないよう縁を固定
  const fine = group.startsWith("lung") || group === "diaphragm" || group === "heart";
  const error = fine ? 0.002 : group === "vertebra" ? 0.012 : group === "liver" || group === "kidney" ? 0.0025 : group === "intercostal" ? 0.015 : 0.006;
  const [simplified] = MeshoptSimplifier.simplify(part.triangles, positions, 3, Math.max(count, 36), error, group.startsWith("lung") ? ["LockBorder"] : []);
  // 使う点だけに詰める
  const map = new Map();
  const points = [];
  const triangles = [];
  for (const v of simplified) {
    if (!map.has(v)) {
      map.set(v, points.length / 3);
      points.push(...[0, 1, 2].map((k) => Math.round(part.points[v * 3 + k] * 1e5) / 1e5));
    }
    triangles.push(map.get(v));
  }
  total += points.length / 3;
  out.push({ id, group, term, side: Math.sign(centroid(part.points)[0]), points, triangles });
}
out.sort((a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id));
const counts = {};
for (const p of out) counts[p.group] = (counts[p.group] ?? 0) + p.points.length / 3;
console.log(counts, "点の合計", total, "部品", out.length, "抜けた部品", [...want.keys()].filter((e) => !parts.has(e)).length);
const file = path.join(ROOT, "data-raw/breathing/parts3d.json");
fs.writeFileSync(file, JSON.stringify(out));
console.log(file, fs.statSync(file).size);
