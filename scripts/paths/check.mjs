// 道すじの管（scripts/paths/index.mjs）を確かめる絵: node scripts/paths/check.mjs [名前の一部] → data-raw/paths/<場面>-<向き>.png
// 目印の形（筋・血管・器官）と一緒に、作った管を濃い色で描く。座標は scripts/pins/geometry.mjs と同じ。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";
import { pathNames } from "./index.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/paths");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh } = db();
const ids = new Map();
for (const [id, name] of elementNames) ids.set(name.toLowerCase(), [...(ids.get(name.toLowerCase()) ?? []), id]);
const byName = (name, color) => {
  const list = ids.get(name);
  if (!list) throw new Error(`no ${name}`);
  return list.map((id) => ({ ...mesh(id), color }));
};
const C = { muscle: "#c9a08f", artery: "#d77a7a", vein: "#7d93c9", nerve: "#e6cf8a", organ: "#d8cbb8", bone: "#ece4d2", air: "#b9d2e6", path: "#1a7f37", path2: "#7b2cbf" };
const sides = (fn) => ["right", "left"].flatMap(fn);

const SCENES = [
  {
    name: "phrenic",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.09, 1.0, 0.09, 1.45],
    context: () => [
      ...sides((s) => byName(`${s} scalenus anterior`, C.muscle)),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
      ...byName("superior vena cava", C.vein),
      ...byName("arch of aorta", C.artery),
      ...byName("fibrous pericardium", C.organ),
      ...byName("diaphragm", C.muscle),
      ...byName("inferior vena cava", C.vein),
      ...sides((s) => byName(`${s} internal thoracic artery`, C.artery)),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["phrenic_nerve", C.path], ["pericardiacophrenic_artery", C.path2]],
  },
  {
    name: "recurrent",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.05, 1.25, 0.05, 1.42],
    context: () => [
      ...byName("trachea", C.air),
      ...byName("esophagus", C.organ),
      ...byName("cricoid cartilage", C.bone),
      ...byName("thyroid cartilage", C.bone),
      ...byName("arch of aorta", C.artery),
      ...byName("brachiocephalic artery", C.artery),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...byName("pulmonary trunk", C.artery),
      ...byName("left pulmonary artery", C.artery),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["recurrent_laryngeal_nerve", C.path], ["ligamentum_arteriosum", C.path2]],
  },
  {
    name: "superior-laryngeal",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.04, 1.37, 0.04, 1.5],
    context: () => [
      ...byName("thyroid cartilage", C.bone),
      ...byName("cricoid cartilage", C.bone),
      ...byName("hyoid bone", C.bone),
      ...sides((s) => byName(`${s} thyrohyoid membrane`, C.organ)),
      ...sides((s) => byName(`oblique part of ${s} cricothyroid`, C.muscle)),
      ...sides((s) => byName(`straight part of ${s} cricothyroid`, C.muscle)),
      ...sides((s) => byName(`${s} internal carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["superior_laryngeal_nerve", C.path], ["recurrent_laryngeal_nerve", C.path2]],
  },
  {
    name: "thoracic-duct",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.06, 0.99, 0.06, 1.41],
    context: () => [
      ...["second lumbar vertebra", "first lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra", "tenth thoracic vertebra", "ninth thoracic vertebra",
        "eighth thoracic vertebra", "seventh thoracic vertebra", "sixth thoracic vertebra", "fifth thoracic vertebra", "fourth thoracic vertebra", "third thoracic vertebra",
        "second thoracic vertebra", "first thoracic vertebra", "seventh cervical vertebra"].flatMap((n) => byName(n, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("descending thoracic aorta", C.artery),
      ...byName("arch of aorta", C.artery),
      ...byName("azygos vein", C.vein),
      ...byName("inferior vena cava", C.vein),
      ...byName("thoracic part of esophagus", C.organ),
      ...byName("esophagus", C.organ),
      ...byName("trachea", C.air),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} internal jugular vein`, C.vein)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
    ],
    paths: [["thoracic_duct", C.path], ["cisterna_chyli", C.path2], ["right_lymphatic_duct", C.path2]],
  },
  {
    name: "venous-angle",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.05, 1.32, 0.05, 1.4],
    context: () => [
      ...byName("trachea", C.air),
      ...byName("esophagus", C.organ),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} vertebral artery`, C.artery)),
      ...sides((s) => byName(`${s} internal jugular vein`, C.vein)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
      ...sides((s) => byName(`${s} scalenus anterior`, C.muscle)),
    ],
    paths: [["thoracic_duct", C.path], ["right_lymphatic_duct", C.path2]],
  },
  {
    name: "cisterna",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.04, 0.99, 0.04, 1.13],
    context: () => [
      ...["second lumbar vertebra", "first lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra"].flatMap((n) => byName(n, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("inferior vena cava", C.vein),
      ...byName("azygos vein", C.vein),
      ...byName("diaphragm", C.muscle),
    ],
    paths: [["thoracic_duct", C.path], ["cisterna_chyli", C.path2]],
  },
  {
    // 脊髄神経（第7胸神経）: 上から見ると、前枝（肋間神経）・後枝（背中の深い筋へ）・交通枝（交感神経幹の神経節へ）の分かれ方がわかる
    name: "spinal-nerve",
    views: ["sup", "post", "lat", "postlat", { f: [-1, -0.6, -1], u: [0, 1, 0] }],
    frame: [-0.09, 1.18, -0.01, 0.09, 1.24, 0.06],
    context: () => [
      ...["sixth", "seventh", "eighth"].flatMap((n) => byName(`${n} thoracic vertebra`, C.bone)),
      ...sides((s) => ["seventh", "eighth"].flatMap((n) => byName(`${s} ${n} rib`, C.bone))),
      ...sides((s) => byName(`${s} multifidus thoracis muscle`, C.muscle)),
      ...sides((s) => byName(`${s} longissimus thoracis`, C.muscle)),
      ...sides((s) => byName(`${s} iliocostalis thoracis`, C.muscle)),
      ...sides((s) => byName(`${s} spinal ganglion`, "#d9a400")),
      ...sides((s) => byName(`${s} anterior root of spinal nerve`, C.nerve)),
      ...sides((s) => byName(`${s} posterior root of spinal nerve`, C.nerve)),
      ...sides((s) => byName(`${s} intercostal nerves`, C.nerve)),
      ...sides((s) => byName(`${s} thoracic ganglia`, "#a08bd0")),
      ...sides((s) => byName(`${s} sympathetic trunk`, "#a08bd0")),
    ],
    clip: [1.17, 1.25],
    paths: [["spinal_nerve", "#d62828"], ["anterior_ramus", C.path], ["posterior_ramus", "#1d4ed8"], ["white_ramus_communicans", "#f5f5f5"], ["gray_ramus_communicans", "#555555"]],
  },
];

/** 高さ [y0, y1] にかかる三角形だけを残す（背骨のように上下に長い形の一部を見るため） */
function clipY(m, [y0, y1]) {
  const P = m.positions, T = m.indices, keep = [];
  for (let t = 0; t < T.length; t += 3) {
    if ([T[t], T[t + 1], T[t + 2]].some((i) => P[i * 3 + 1] > y0 && P[i * 3 + 1] < y1)) keep.push(T[t], T[t + 1], T[t + 2]);
  }
  return { ...m, indices: new Uint32Array(keep) };
}

const only = process.argv[2];
const pathIds = [...pathNames().keys()];
for (const scene of SCENES) {
  if (only && !scene.name.includes(only)) continue;
  const context = scene.clip ? scene.context().map((m) => clipY(m, scene.clip)) : scene.context();
  const made = scene.paths.flatMap(([slug, color]) => pathIds.filter((id) => id === `ZP_${slug}` || id.startsWith(`ZP_${slug}_`)).map((id) => ({ ...mesh(id), color })));
  // frame は [x0, y0, x1, y1]（前後は 0.03〜0.2）か [x0, y0, z0, x1, y1, z1]
  const [x0, y0, z0, x1, y1, z1] = scene.frame.length === 6 ? scene.frame : [scene.frame[0], scene.frame[1], 0.03, scene.frame[2], scene.frame[3], 0.2];
  const box = { positions: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z0, x1, y0, z1]) };
  for (const [k, view] of scene.views.entries()) {
    const frame = makeFrame([box], view, 900, 0.02);
    const tag = typeof view === "string" ? view : `v${k}`;
    // 管は奥行きで隠れないよう、目印を半透明（ghost）にして管を上に描いた絵と、ふつうの絵の2枚
    await render({ meshes: [...context, ...made], frame, out: path.join(OUT, `${scene.name}-${tag}.png`), title: `${scene.name} ${tag}` });
    await render({ meshes: made, ghost: context, frame, out: path.join(OUT, `${scene.name}-${tag}-xray.png`), title: `${scene.name} ${tag} xray` });
  }
  console.log(scene.name);
}
