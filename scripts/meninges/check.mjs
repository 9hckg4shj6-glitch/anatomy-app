// 脳と脊髄の膜・嗅球・嗅索（scripts/meninges/）を確かめる絵: node scripts/meninges/check.mjs [場面の名前の一部] → data-raw/meninges/3d-<場面>-<向き>.png
// 目印の形（骨・静脈洞）と一緒に、作った形を濃い色で描く。座標は scripts/pins/geometry.mjs と同じ。
// 頭の膜の層は断面で見る（python3 scripts/meninges/meninges.py --check の check-cranial-*.png）。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/meninges");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh, resolved } = db();
const byId = (pattern, color) => [...elementNames].filter(([id]) => pattern.test(id)).map(([id]) => ({ ...mesh(id), color }));
const term = (t, color) => (resolved.get(t) ?? []).map((id) => ({ ...mesh(id), color }));

const SCENES = [
  {
    // くも膜顆粒（緑）と上矢状静脈洞（青）。上と横から
    name: "granulations",
    views: [{ f: [0, -1, 0], u: [0, 0, 1] }, { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, 0, -1], u: [0, 1, 0] }],
    frame: [-0.04, 1.58, -0.02, 0.04, 1.64, 0.16],
    context: () => [...term("superior-sagittal-sinus", "#7d93c9"), ...term("falx-cerebri", "#bbbbbb")],
    made: () => byId(/^ZM_arachnoid_granulations$/, "#1a7f37"),
  },
  {
    // 嗅糸（青）・嗅球（橙）・嗅索（緑）と、篩骨・視交叉
    name: "olfactory",
    views: [{ f: [0, 1, 0], u: [0, 0, 1] }, { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.03, 1.515, 0.1, 0.03, 1.55, 0.165],
    context: () => [...term("ethmoid-bone", "#ece4d2"), ...term("optic-chiasm", "#e6cf8a")],
    made: () => [...byId(/^ZM_olf_nerve_fibers/, "#2b5fd9"), ...byId(/^ZM_olf_bulb/, "#e08a1e"), ...byId(/^ZM_olf_tract/, "#1a7f37")],
  },
  {
    // 脊髄: 硬膜の袋（青）・脊髄の軟膜（紫）。腰椎槽が第2仙椎まで
    name: "spinal",
    views: [{ f: [-1, 0, 0], u: [0, 1, 0] }, "post"],
    frame: [-0.06, 0.86, -0.02, 0.06, 1.5, 0.12],
    context: () => [...term("lumbar-vertebrae", "#ece4d2"), ...term("sacrum", "#ece4d2")],
    made: () => [...byId(/^ZM_spinal_dural_sac$/, "#2b4f9e"), ...byId(/^ZM_spinal_pia/, "#b03a9a")],
  },
];

const only = process.argv[2];
for (const scene of SCENES) {
  if (only && !scene.name.includes(only)) continue;
  const made = scene.made();
  const context = scene.context();
  const [x0, y0, z0, x1, y1, z1] = scene.frame;
  const box = { positions: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z0, x1, y0, z1]) };
  for (const [k, view] of scene.views.entries()) {
    const frame = makeFrame([box], view, 900, 0.02);
    const tag = typeof view === "string" ? view : `v${k}`;
    await render({ meshes: [...context, ...made], frame, out: path.join(OUT, `3d-${scene.name}-${tag}.png`), title: `${scene.name} ${tag}` });
    await render({ meshes: made, ghost: context, frame, out: path.join(OUT, `3d-${scene.name}-${tag}-xray.png`), title: `${scene.name} ${tag} xray` });
  }
  console.log(scene.name);
}
