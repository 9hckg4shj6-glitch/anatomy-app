// 段階3 その5（scripts/more-shapes/）の形を確かめる絵: node scripts/more-shapes/check.mjs [場面の名前の一部,…] → data-raw/more-shapes/3d-<場面>-v<番号>.png
// 目印の骨・筋・器官と一緒に、作った形を濃い色で描く（xrayOnly の場面は作った形だけ濃く、目印は透かす）。座標は scripts/pins/geometry.mjs と同じ。
import fs from "node:fs";
import path from "node:path";

process.env.HIRES ??= "1";
const { loadDb, db, makeFrame, render } = await import("../pins/geometry.mjs");

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/more-shapes");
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
const near = (c, r) => (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) < r;
const v = (f, u) => ({ f, u });

const SCENES = [
  {
    // 第3大臼歯（黄）と第1・第2大臼歯（白）
    name: "teeth",
    views: [v([1, 0, 0], [0, 1, 0]), v([0, 1, 0], [0, 0, 1]), v([0, -1, 0], [0, 0, -1])],
    frame: [-0.05, 1.42, 0.1, 0.05, 1.5, 0.17],
    context: () => [...term("molars", "#f4f0e6"), ...term("premolars", "#f4f0e6"), ...term("mandible", "#e0d6bc"), ...term("maxilla", "#e0d6bc"), ...term("gingiva", "#e89a9a")],
    made: () => byId(/^XB_.*third_secondary_molar/, "#f0c020"),
    xrayOnly: true,
  },
  {
    // 右手の爪甲（濃い桃）
    name: "nails",
    views: [v([0, 0, 1], [0, 1, 0]), v([0.5, 0.5, 0.7], [0, 1, 0]), v([1, 0, 0], [0, 1, 0])],
    frame: [-0.335, 0.64, 0.14, -0.27, 0.76, 0.2],
    context: () => [...term("phalanges-hand", "#e0d6bc", right)],
    made: () => byId(/^XB_nail_plate/, "#d04a70"),
  },
  {
    // 示指の爪の各部: 爪甲（桃）・爪床（赤）・爪母（紫）・爪半月（白）・爪上皮（黄）・爪郭（肌色）
    name: "nail-index",
    views: [v([0, 0.78, 0.62], [0, 0.62, -0.78]), v([1, 0, 0], [0, 1, 0]), v([0.2, 0.9, 0.3], [0, 0.3, -0.9])],
    frame: [-0.317, 0.655, 0.162, -0.297, 0.69, 0.195],
    context: () => term("phalanges-hand", "#e0d6bc", near([-0.3067, 0.669, 0.1785], 0.03)),
    made: () => [...byId(/^XB_nail_plate_of_right_index/, "#e8a0b0"), ...byId(/^XB_nail_bed/, "#c02030"), ...byId(/^XB_nail_matrix/, "#7030a0"),
      ...byId(/^XB_lunula/, "#ffffff"), ...byId(/^XB_eponychium/, "#f0d020"), ...byId(/^XB_nail_fold/, "#e3a98c")],
  },
  {
    // 烏口肩峰靱帯（緑）と肩峰下包（水色）・棘上筋（橙）
    name: "shoulder",
    views: [v([0, -1, 0], [0, 0, -1]), v([0, 0, -1], [0, 1, 0]), v([1, -0.3, -0.6], [0, 1, 0])],
    frame: [-0.185, 1.29, 0.03, -0.1, 1.37, 0.12],
    context: () => [...term("scapula", "#e0d6bc", right), ...term("humerus", "#e0d6bc", right), ...term("clavicle", "#e0d6bc", right),
      ...term("subacromial-bursa", "#9fc2da", right), ...term("supraspinatus", "#e08a4f", right)],
    made: () => byId(/^XB_right_coracoacromial/, "#30b040"),
  },
  {
    // 肘頭皮下包（水色）と上腕三頭筋（赤）
    name: "elbow",
    views: [v([1, 0, 0], [0, 1, 0]), v([0, 0, 1], [0, 1, 0]), v([0.7, 0, 0.7], [0, 1, 0])],
    frame: [-0.24, 0.99, 0.02, -0.18, 1.08, 0.09],
    context: () => [...term("ulna", "#e0d6bc", right), ...term("humerus", "#e0d6bc", right), ...term("radius", "#e0d6bc", right),
      ...term("triceps-brachii", "#c05050", right), ...term("anconeus", "#c06060", right)],
    made: () => byId(/^XB_right_subcutaneous_olecranon/, "#4fa0e0"),
  },
  {
    // 関節軟骨（青白）と大腿四頭筋腱（黄）・膝蓋靱帯（橙）
    name: "knee",
    views: [v([1, 0, 0], [0, 1, 0]), v([0, 0, -1], [0, 1, 0]), v([0, -0.6, 0.8], [0, 0.8, 0.6])],
    frame: [-0.13, 0.33, 0.04, -0.02, 0.47, 0.15],
    context: () => [...term("femur", "#e0d6bc", right), ...term("tibia", "#e0d6bc", right), ...term("patella", "#e0d6bc", right),
      ...term("fibula", "#e0d6bc", right), ...term("patellar-ligament", "#e08a4f", right)],
    made: () => [...byId(/^XB_articular_cartilage_of_right/, "#8fb6e8"), ...byId(/^XB_right_quadriceps_tendon$/, "#e2b84a")],
  },
  {
    // 大腿骨の関節軟骨を下から（前が画像の上）
    name: "cartilage-femur",
    views: [v([0, 1, 0], [0, 0, 1]), v([0, 0.5, -0.86], [0, 0.86, 0.5])],
    frame: [-0.13, 0.36, 0.04, -0.02, 0.42, 0.13],
    context: () => term("femur", "#e0d6bc", right),
    made: () => byId(/^XB_articular_cartilage_of_right_femur$/, "#4f86d8"),
  },
  {
    // 脛骨の関節軟骨を上から（前が画像の下）
    name: "cartilage-tibia",
    views: [v([0, -1, 0], [0, 0, -1])],
    frame: [-0.12, 0.36, 0.04, -0.02, 0.38, 0.13],
    context: () => [...term("tibia", "#e0d6bc", right), ...term("medial-meniscus", "#62c1c9", right), ...term("lateral-meniscus", "#62c1c9", right)],
    made: () => byId(/^XB_articular_cartilage_of_right_tibia$/, "#4f86d8"),
  },
  {
    // 鼡径部を腹の中（後ろ）から: 鼡径三角（黄）・深鼡径輪（橙）・裂孔靱帯（緑）・大腿輪（紫）、鼡径靱帯（灰）・下腹壁動脈（赤）・腹直筋（茶）
    name: "inguinal",
    views: [v([0.25, -0.1, 1], [0, 1, 0]), v([0, -1, 0.3], [0, 0.3, 1]), v([0, 0, -1], [0, 1, 0])],
    frame: [-0.1, 0.78, 0.09, 0.0, 0.88, 0.16],
    context: () => [...term("hip-bone", "#e0d6bc", right), ...term("inguinal-ligament", "#9a9a8a", right), ...term("inferior-epigastric-artery", "#d04040", right),
      ...term("rectus-abdominis", "#a06050", right), ...term("femoral-vein", "#4060c0", right), ...term("spermatic-cord", "#70c0a0", right),
      ...term("testicular-artery", "#e07070", (x, y, z) => x < 0 && y < 0.9)],
    made: () => [...byId(/^ZX_right_inguinal_triangle$/, "#f0c020"), ...byId(/^ZX_right_deep_inguinal_ring$/, "#f07020"),
      ...byId(/^ZX_right_lacunar_ligament$/, "#20b040"), ...byId(/^ZX_right_femoral_ring$/, "#c020c0")],
  },
  {
    // 腎傍脂肪体（黄）と腎筋膜の袋（灰）を後ろから
    name: "renal",
    views: [v([0, 0, 1], [0, 1, 0]), v([1, 0, 0], [0, 1, 0])],
    frame: [-0.14, 0.9, 0.0, 0.14, 1.13, 0.14],
    context: () => [...term("kidney", "#c08070"), ...term("renal-fascia", "#bdb398"), ...term("quadratus-lumborum", "#b06060"), ...term("psoas-major", "#b06060")],
    made: () => byId(/^ZX_.*pararenal_fat_body$/, "#f0d040"),
    xrayOnly: true,
  },
];

const want = process.argv[2]?.split(",");
for (const scene of SCENES) {
  if (want && !want.some((w) => scene.name.includes(w))) continue;
  const made = scene.made();
  const ctx = scene.context();
  const [x0, y0, z0, x1, y1, z1] = scene.frame;
  const box = { positions: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z0, x1, y0, z1, x0, y0, z1, x1, y1, z0, x0, y1, z1, x1, y0, z0]), indices: new Uint32Array([]) };
  for (const [i, view] of scene.views.entries()) {
    const frame = makeFrame([box], view, 720, 0.02);
    const out = path.join(OUT, `3d-${scene.name}-v${i}.png`);
    if (scene.xrayOnly) await render({ meshes: made, ghost: ctx, frame, out });
    else await render({ meshes: [...ctx, ...made], frame, out });
    console.log(out);
  }
}
