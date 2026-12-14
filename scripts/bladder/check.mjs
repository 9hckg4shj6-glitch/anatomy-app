// 膀胱の中（scripts/bladder/）を確かめる絵: node scripts/bladder/check.mjs [場面の名前の一部] → data-raw/bladder/3d-<場面>-v<番号>.png
// 膀胱を切り開いて、膀胱三角（桃）・尿管口（青）・内尿道口（白）・内尿道括約筋（濃い赤）・排尿筋（赤茶）・尿管（黄土）を描く。
// 断面は python3 scripts/bladder/bladder.py --check。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/bladder");
fs.mkdirSync(OUT, { recursive: true });
await loadDb();
const { elementNames, mesh, resolved } = db();
const cut = (m, keep) => {
  if (!keep) return m;
  const p = m.positions, idx = m.indices, out = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    if (keep((p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3)) out.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  return { ...m, indices: new Uint32Array(out) };
};
const byId = (pattern, color, keep) => [...elementNames].filter(([id]) => pattern.test(id)).map(([id]) => cut({ ...mesh(id), color }, keep));
const term = (t, color, keep) => (resolved.get(t) ?? []).filter((id) => !id.startsWith("FM_")).map((id) => cut({ ...mesh(id), color }, keep));
const bladder = (keep) => [...byId(/^XB_urinary_bladder$/, "#b86a5c", keep), ...byId(/^XB_trigone_of_bladder$/, "#f0a8c0", keep),
  ...byId(/^XB_.*ureteric_orifice$/, "#2090e0", keep), ...byId(/^XB_internal_urethral_orifice$/, "#f8f8f8", keep),
  ...byId(/^XB_internal_urethral_sphincter$/, "#801c28", keep), ...byId(/^XB_(right|left)_ureter$/, "#d8a030", keep)];
const back = (x, y, z) => z < 0.072; // 前頭断で後ろ半分
const rightHalf = (x) => x < -0.0;
const FRONT = { f: [0, 0, -1], u: [0, 1, 0] };
const FRONT_HIGH = { f: [0, -0.6, -1], u: [0, 1, 0] };
const MED = { f: [-1, 0, 0], u: [0, 1, 0] }; // 右半分を内側（左）から
const BACK = { f: [0, 0, 1], u: [0, 1, 0] };
const SCENES = [
  { name: "open", views: [FRONT, FRONT_HIGH], frame: [-0.04, 0.775, 0.05, 0.04, 0.835, 0.09],
    meshes: () => [...bladder(back), ...term("prostate", "#9070c0", back), ...term("urethra", "#f0e040", back)] },
  { name: "base", views: [{ f: [0, -1, -0.5], u: [0, 0, -1] }], frame: [-0.035, 0.79, 0.055, 0.035, 0.82, 0.09],
    meshes: () => [...bladder((x, y, z) => z < 0.083 && y < 0.815), ...term("prostate", "#9070c0"), ...term("urethra", "#f0e040")] },
  { name: "half", views: [MED], frame: [-0.04, 0.77, 0.05, 0.0, 0.835, 0.135],
    meshes: () => [...bladder(rightHalf), ...term("prostate", "#9070c0", rightHalf), ...term("urethra", "#f0e040")] },
  { name: "outside", views: [BACK, FRONT], frame: [-0.05, 0.775, 0.05, 0.05, 0.85, 0.135],
    meshes: () => [...bladder(), ...term("prostate", "#9070c0"), ...term("seminal-gland", "#c0a0d0")] },
];
const only = process.argv[2];
for (const scene of SCENES) {
  if (only && !scene.name.includes(only)) continue;
  const meshes = scene.meshes();
  const [x0, y0, z0, x1, y1, z1] = scene.frame;
  const box = { positions: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z0, x1, y0, z1]) };
  for (const [k, view] of scene.views.entries()) {
    const frame = makeFrame([box], view, 900, 0.02);
    await render({ meshes, frame, out: path.join(OUT, `3d-${scene.name}-v${k}.png`), title: `${scene.name} v${k}` });
  }
  console.log(scene.name);
}
