// 骨格筋の収縮の模型の形を軽くして GLB にする（docs/骨格筋と胎児循環.md）。
// 使い方: python3 -E scripts/sarcomere/molecules.py && python3 -E scripts/sarcomere/cell.py && node scripts/sarcomere/glb.mjs
// 出力: public/models/sarcomere.<ハッシュ>.glb と src/motion-models/sarcomere-file.ts（cm。分子は 1 nm = extras.nm cm）
// 色（COLOR_0）は、くぼみの陰り × 部品の中の色の差。部品の地の色は src/motion-models/sarcomere.ts が決める。
import path from "node:path";
import { Matrix4 } from "three";
import { bakeAo } from "../surface.mjs";
import { merge, moved, readRaw, reduce, writeGlb } from "../raw-mesh.mjs";

const RAW = path.resolve(import.meta.dirname, "../../data-raw/sarcomere");
const mol = readRaw(RAW), cell = readRaw(path.join(RAW, "cell"));
const nm = cell.header.nm;
const scaled = new Matrix4().makeScale(nm, nm, nm).elements;
const molecule = (name, target, error) => moved(reduce(mol.meshes[name].position, mol.meshes[name].index, target, {}, error ?? 0.2), scaled);
const paint = (mesh, ao, [r, g, b] = [1, 1, 1], floor = 0.3) => {
  const colors = new Float32Array(ao.length * 3);
  ao.forEach((v, i) => {
    const k = floor + (1 - floor) * v;
    colors.set([r * k, g * k, b * k], i * 3);
  });
  return { ...mesh, colors };
};
const out = {};

// 細いフィラメントの1反復分（アクチン 14 個・トロポミオシン 2 本・トロポニン 2 組）
const { turn, rise } = mol.header.actin;
const COUNT = 14;
const at = (k) => new Matrix4().makeRotationX((turn * k * Math.PI) / 180).setPosition(rise * nm * k, 0, 0).elements;
const threads = {
  tropomyosin: [0, 1].map((k) => molecule(`tropomyosin-${k}`, 380)),
  troponin: [0, 1].flatMap((k) => [["tnt", [0.86, 0.9, 1]], ["tni", [1, 0.92, 0.8]], ["tnc", [1.0, 1.0, 1.0]]].map(([n, tint]) => ({ ...molecule(`${n}-${k}`, 130), tint }))),
};
for (const [suffix, target] of [["", 260], ["-far", 90]]) {
  const one = molecule("actin", target);
  const units = Array.from({ length: COUNT }, (_, k) => moved(one, at(k)));
  const around = [-2, -1, COUNT, COUNT + 1].map((k) => moved(one, at(k)));
  const ao = bakeAo(units, [...units, ...around, ...(suffix ? [] : threads.tropomyosin)], { distance: 3.2 * nm });
  // 2本のより糸を、少しだけ色を変えて見分けられるように
  out[`actin${suffix}`] = merge(units.map((m, k) => paint(m, ao[k], k % 2 ? [0.84, 0.92, 1.0] : [1, 1, 1], 0.22)));
}
for (const [name, list] of Object.entries(threads)) {
  const ao = bakeAo(list, list, { distance: 2.4 * nm });
  out[name] = merge(list.map((m, k) => paint(m, ao[k], m.tint, 0.4)));
}
// ミオシン頭部
for (const [suffix, motor, lever] of [["", 640, 150], ["-far", 170, 44]]) {
  const m = molecule(suffix ? "motor" : "motor-detail", motor);
  const l = [["lever-heavy", [1, 1, 1]], ["lever-rlc", [0.86, 0.72, 0.62]], ["lever-elc", [1.0, 0.86, 0.66]]].map(([n, tint]) => ({ ...molecule(n, lever), tint }));
  out[`motor${suffix}`] = paint(m, bakeAo([m], [m], { distance: 3 * nm })[0], undefined, 0.25);
  const ao = bakeAo(l, l, { distance: 3 * nm });
  out[`lever${suffix}`] = merge(l.map((x, k) => paint(x, ao[k], x.tint, 0.3)));
}
// 筋小胞体・T管・Z線・M線・太いフィラメントの軸
for (const [name, target, distance] of [["thick", 3900, 0.5], ["sr-a", 15000, 1.6], ["sr-i", 6000, 1.6], ["cistern", 2600, 1.2], ["t-tubule", 3600, 0.8], ["z-disc", 6500, 1.1], ["m-line", 3600, 0.5]]) {
  const m = reduce(cell.meshes[name].position, cell.meshes[name].index, target);
  out[name] = paint(m, bakeAo([m], [m], { distance })[0], undefined, 0.25);
}
const { a, core, R, membrane, thick, thin, feet } = cell.header;
await writeGlb("sarcomere", out, {
  extras: {
    nm, a, core, R, membrane, thick, thin, feet, repeat: { count: COUNT, turn: turn * COUNT, rise: rise * nm * COUNT },
    calcium: mol.header.calcium.map((p) => p.map((v) => +(v * nm).toFixed(4))), tropomyosin: mol.header.tropomyosin,
    pivot: mol.header.pivot.map((v) => v * nm), tail: mol.header.tail.map((v) => v * nm),
  },
  ts: { by: "scripts/sarcomere/glb.mjs", note: "骨格筋の収縮の模型。分子は PDB の実測構造" },
});
