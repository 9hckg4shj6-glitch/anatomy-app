// 会陰と陰嚢（scripts/perineum/）を確かめる絵: node scripts/perineum/check.mjs [場面の名前の一部] → data-raw/perineum/3d-<場面>-v<番号>.png
// 目印の骨・器官と一緒に、作った形を濃い色で描く（-xray は作った形だけ濃く、目印は透かす）。座標は scripts/pins/geometry.mjs と同じ。
// 断面は python3 scripts/perineum/perineum.py --check。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/perineum");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh, resolved } = db();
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
const right = (x) => x < 0.0005;
const pelvis = (keep) => [...term("hip-bone", "#e0d6bc", keep), ...term("sacrum", "#e0d6bc", keep), ...term("coccyx", "#e0d6bc", keep)];
const floor = (keep) => [...term("levator-ani", "#a04848", keep), ...term("coccygeus", "#904040", keep), ...term("external-anal-sphincter", "#e04040", keep)];
const penis = (keep) => [...term("corpus-cavernosum", "#8a5aa0", keep), ...term("corpus-spongiosum", "#c070c0", keep)];
const UP = { f: [0, 1, 0], u: [0, 0, 1] }; // 下から（前が画像の上）
const MED = { f: [-1, 0, 0], u: [0, 1, 0] }; // 右半分を内側から（前が画像の左）
const SIDE = { f: [-1, 0, 0], u: [0, 1, 0] };
const BACK = { f: [0, 0.4, 1], u: [0, 1, 0] }; // 後ろやや下から
const FRONT = { f: [0, 0, -1], u: [0, 1, 0] };
const FRONT_LOW = { f: [0, 0.35, -1], u: [0, 1, 0] };

const SCENES = [
  {
    // 会陰の浅い筋: 坐骨海綿体筋（青）・球海綿体筋（緑）・浅会陰横筋（紺）・肛門尾骨靱帯（白）
    name: "perineal",
    views: [UP, BACK, FRONT_LOW],
    frame: [-0.06, 0.745, 0.0, 0.06, 0.8, 0.12],
    context: () => [...pelvis(), ...floor(), ...penis(), ...term("rectum", "#c8a070")],
    made: () => [...byId(/^ZG_.*ischiocavernosus$/, "#2090e0"), ...byId(/^ZG_bulbospongiosus$/, "#10b070"),
      ...byId(/^ZG_.*superficial_transverse_perineal_muscle$/, "#2030c0"), ...byId(/^ZG_anococcygeal_ligament$/, "#f4f4f4")],
  },
  {
    // 肛門管（茶）・内肛門括約筋（橙）・坐骨肛門窩（黄）
    name: "anal",
    views: [MED, BACK, UP],
    frame: [-0.06, 0.745, -0.01, 0.06, 0.83, 0.08],
    context: () => [...pelvis(right), ...floor(right), ...term("rectum", "#c8a070", right), ...term("obturator-internus", "#a06050", right),
      ...term("gluteus-maximus", "#c89080", right)],
    made: () => [...byId(/^ZG_anal_canal$/, "#7a4a20", right), ...byId(/^ZG_internal_anal_sphincter$/, "#f08020", right),
      ...byId(/^ZG_.*ischioanal_fossa$/, "#f0d060", right)],
    xrayOnly: true,
  },
  {
    // 外尿道括約筋（桃）・尿道球腺（水色）
    name: "urethra",
    views: [MED, FRONT_LOW, UP],
    frame: [-0.025, 0.755, 0.07, 0.025, 0.8, 0.125],
    context: () => [...term("prostate", "#9070c0", right), ...term("urinary-bladder", "#e0d070", right), ...penis(right), ...term("urethra", "#f0e040")],
    made: () => [...byId(/^ZG_external_urethral_sphincter$/, "#e020b0"), ...byId(/^ZG_.*bulbourethral_gland$/, "#00c0d0")],
    xrayOnly: true,
  },
  {
    // 陰嚢（肌色）・精巣挙筋（赤）・精巣鞘膜（黄）・陰茎包皮（水色）
    name: "scrotum",
    views: [FRONT, SIDE, UP],
    frame: [-0.06, 0.68, 0.06, 0.06, 0.83, 0.21],
    context: () => [...penis(), ...term("glans-penis", "#e090c0"), ...term("testis", "#7090d0"), ...term("epididymis", "#3060c0"),
      ...term("spermatic-cord", "#70c0a0"), ...term("ductus-deferens", "#108050"), ...pelvis()],
    made: () => [...byId(/^ZG_scrotum$/, "#d8a088"), ...byId(/^ZG_.*cremaster$/, "#d03030"), ...byId(/^ZG_.*tunica_vaginalis$/, "#e8c020"),
      ...byId(/^ZG_prepuce_of_penis$/, "#40b8d0")],
  },
  {
    // 陰嚢の中: 精巣挙筋（赤）・精巣鞘膜（黄）
    name: "inside",
    views: [FRONT, SIDE],
    frame: [-0.05, 0.68, 0.11, 0.05, 0.83, 0.18],
    context: () => [...term("testis", "#7090d0"), ...term("epididymis", "#3060c0"), ...term("spermatic-cord", "#70c0a0"), ...term("ductus-deferens", "#108050")],
    made: () => [...byId(/^ZG_.*cremaster$/, "#d03030"), ...byId(/^ZG_.*tunica_vaginalis$/, "#e8c020")],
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
