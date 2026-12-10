// 腹膜と腹膜腔（scripts/peritoneum/）を確かめる絵: node scripts/peritoneum/check.mjs [場面の名前の一部] → data-raw/peritoneum/3d-<場面>-<向き>.png
// 目印の器官と一緒に、作った形を濃い色で描く。座標は scripts/pins/geometry.mjs と同じ。断面は python3 scripts/peritoneum/peritoneum.py --check。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/peritoneum");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh, resolved } = db();
const byId = (pattern, color) => [...elementNames].filter(([id]) => pattern.test(id)).map(([id]) => ({ ...mesh(id), color }));
const term = (t, color) => (resolved.get(t) ?? []).map((id) => ({ ...mesh(id), color }));
const organs = () => [...term("liver", "#a0522d"), ...term("stomach", "#e8a87c"), ...term("spleen", "#7a3060"), ...term("pancreas", "#e8d070"),
  ...term("duodenum", "#f0b050"), ...term("kidney", "#b04040"), ...term("inferior-vena-cava", "#4060c0"), ...term("abdominal-aorta", "#c04040")];
const FRONT = { f: [0, 0, -1], u: [0, 1, 0] };
const RIGHT = { f: [1, 0, 0], u: [0, 1, 0] };
const LEFT = { f: [-1, 0, 0], u: [0, 1, 0] };

const SCENES = [
  {
    name: "parietal",
    views: [FRONT, RIGHT, "post"],
    frame: [-0.15, 0.74, -0.01, 0.15, 1.2, 0.23],
    context: organs,
    made: () => byId(/^ZR_parietal_peritoneum$/, "#3f78c9"),
  },
  {
    name: "visceral",
    views: [FRONT, RIGHT],
    frame: [-0.15, 0.74, -0.01, 0.15, 1.2, 0.23],
    context: () => term("kidney", "#b04040"),
    made: () => byId(/^ZR_visceral_peritoneum$/, "#d08a3a"),
  },
  {
    name: "cavity",
    views: [FRONT, RIGHT, LEFT],
    frame: [-0.15, 0.74, -0.01, 0.15, 1.2, 0.23],
    context: organs,
    made: () => byId(/^ZR_peritoneal_cavity$/, "#2f9e7e"),
  },
  {
    // 網嚢（橙）・網嚢孔（赤）・肝十二指腸間膜（紫）・肝腎陥凹（緑）
    name: "bursa",
    views: [FRONT, RIGHT, { f: [0, -1, 0], u: [0, 0, 1] }, { f: [0.7, 0, -0.7], u: [0, 1, 0] }],
    frame: [-0.09, 1.0, 0.04, 0.12, 1.15, 0.2],
    context: () => [...term("liver", "#a0522d"), ...term("stomach", "#e8a87c"), ...term("pancreas", "#e8d070"), ...term("duodenum", "#f0b050"),
      ...term("kidney", "#b04040"), ...term("inferior-vena-cava", "#4060c0"), ...term("spleen", "#7a3060"), ...term("lesser-omentum", "#c080c0")],
    made: () => [...byId(/^ZR_omental_bursa$/, "#e07020"), ...byId(/^ZR_omental_foramen$/, "#e01010"), ...byId(/^ZR_hepatoduodenal_ligament$/, "#8030c0"),
      ...byId(/^ZR_hepatorenal_recess$/, "#10a050")],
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
