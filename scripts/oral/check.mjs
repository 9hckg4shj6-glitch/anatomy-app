// 口腔と扁桃（scripts/oral/）を確かめる絵: node scripts/oral/check.mjs [場面の名前の一部] → data-raw/oral/3d-<場面>-<向き>.png
// 目印の器官と一緒に、作った形を濃い色で描く。座標は scripts/pins/geometry.mjs と同じ。断面は python3 scripts/oral/oral.py --check。
// 正中より左（+x）を切り落として、右半分を内側から見る絵（med）もある。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/oral");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh, resolved } = db();
const MID = -0.001;
// keep(x, y, z) が真の三角形だけを残す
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
const term = (t, color, keep) => (resolved.get(t) ?? []).map((id) => cut({ ...mesh(id), color }, keep));
const right = (x) => x < MID;
const mouth = (keep) => [...term("tongue", "#d27f78", keep), ...term("soft-palate", "#c06070", keep), ...term("uvula", "#a04060", keep),
  ...term("hard-palate", "#e0a0a0", keep), ...term("lip", "#c9706c", keep), ...term("gingiva", "#f0b0b0", keep),
  ...["incisors", "canines", "premolars", "molars"].flatMap((t) => term(t, "#f1ead9", keep)), ...term("epiglottis", "#d0d040", keep)];
const FRONT = { f: [0, 0, -1], u: [0, 1, 0] };
const MED = { f: [-1, 0, 0], u: [0, 1, 0] }; // 右半分を内側から（前が画像の左）
const UP = { f: [0, 1, 0], u: [0, 0, 1] }; // 下から（前が画像の上）
const POST = { f: [0, 0.35, 1], u: [0, 1, 0] }; // 後ろやや下から（咽頭の中をのぞく）
const OPEN = { f: [0.2, -0.25, -1], u: [0, 1, 0] }; // 前やや上から（口の中をのぞく）

const SCENES = [
  {
    // 口腔前庭（橙）・固有口腔（緑）
    name: "cavity",
    views: [FRONT, MED, UP],
    frame: [-0.045, 1.425, 0.09, 0.045, 1.5, 0.2],
    context: () => [...mouth(), ...term("buccinator", "#b06060"), ...term("orbicularis-oris", "#b06060")],
    made: () => [...byId(/^ZO_oral_vestibule$/, "#e07020"), ...byId(/^ZO_oral_cavity_proper$/, "#30a060")],
    xrayOnly: true,
  },
  {
    // 口蓋舌弓（赤）・口蓋咽頭弓（紫）・扁桃窩の口蓋扁桃（黄）・舌扁桃（青緑）
    name: "arches",
    views: [MED, POST, OPEN],
    frame: [-0.035, 1.43, 0.085, 0.035, 1.49, 0.14],
    context: () => [...mouth(right), ...term("palatopharyngeus", "#7a3d9a", right), ...term("superior-pharyngeal-constrictor", "#905050", right)],
    made: () => [...byId(/^ZO_.*palatoglossal_arch$/, "#e01030", right), ...byId(/^ZO_.*palatopharyngeal_arch$/, "#8030d0", right),
      ...byId(/^ZO_.*palatine_tonsil_in_fossa$/, "#f0b000", right), ...byId(/^ZO_lingual_tonsil$/, "#10b0b0", right)],
  },
  {
    // 咽頭扁桃（桃色）と耳管・軟口蓋
    name: "pharyngeal",
    views: [MED, { f: [0, -0.3, -1], u: [0, 1, 0] }, POST],
    frame: [-0.03, 1.47, 0.08, 0.03, 1.53, 0.14],
    context: () => [...term("soft-palate", "#c06070", right), ...term("uvula", "#a04060", right), ...term("auditory-tube", "#30a030"),
      ...term("nasopharynx", "#6090d0", right), ...term("longus-capitis", "#a06050", right), ...term("vomer", "#e0d0b0", right)],
    made: () => byId(/^ZO_pharyngeal_tonsil$/, "#e020a0"),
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
    if (!scene.xrayOnly) await render({ meshes: [...context, ...made], frame, out: path.join(OUT, `3d-${scene.name}-v${k}.png`), title: `${scene.name} v${k}` });
    await render({ meshes: made, ghost: context, frame, out: path.join(OUT, `3d-${scene.name}-v${k}-xray.png`), title: `${scene.name} v${k} xray` });
  }
  console.log(scene.name);
}
