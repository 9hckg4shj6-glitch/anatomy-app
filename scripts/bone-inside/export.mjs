// 長骨の中（骨学の学習「骨の形と内部構造」）を作るための元の形を書き出す（scripts/bone-inside/bone_inside.py が読む）。
// 左右の大腿骨（BodyParts3D）の形と、目印のピン（骨頭・小転子・内側上顆など）を書く。
// BodyParts3D の形はアプリの表示と同じ 3.0 の細かい形（HIRES）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。ピンは本人の右。
// 出力: data-raw/bone-inside/input.json。使い方: node scripts/bone-inside/export.mjs（そのあと python3 scripts/bone-inside/bone_inside.py）
import fs from "node:fs";
import path from "node:path";

process.env.HIRES ??= "1";
// 作った部品（scripts/made/）ではなく、元の BodyParts3D の形を読む
process.env.NO_MADE = "1";
const { db, loadDb } = await import("../pins/geometry.mjs");

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/bone-inside");
export const PINS = ["head-of-femur", "fovea-of-head-of-femur", "neck-of-femur", "greater-trochanter", "lesser-trochanter", "intertrochanteric-crest",
  "adductor-tubercle", "medial-epicondyle-of-femur", "lateral-epicondyle-of-femur", "medial-condyle-of-femur", "lateral-condyle-of-femur",
  "linea-aspera", "patellar-surface"];

await loadDb();
const { resolved, elementNames, mesh } = db();
const ids = resolved.get("femur");
if (!ids?.length) throw new Error("語 femur がありません");
const femur = ids.filter((id) => !/muscle[oe]\d*$/.test(elementNames.get(id) ?? "")).map((id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
});
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
const out = {
  femur,
  pins: Object.fromEntries(PINS.map((p) => {
    if (!pins[p]) throw new Error(`ピン ${p} がありません`);
    return [p, pins[p].at];
  })),
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const m of femur) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], m.positions[i + a]); hi[a] = Math.max(hi[a], m.positions[i + a]); }
  console.log(m.id, m.name, m.positions.length / 3, "点", lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","));
}
