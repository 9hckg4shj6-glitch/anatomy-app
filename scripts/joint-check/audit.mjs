// 関節ごとに、向かい合う骨の面のすき間を角度ごとに測る: node scripts/joint-check/audit.mjs [名前の一部]
// 角度は関節と筋の動き・運動の用語で使う範囲。良い関節は、動かしてもすき間（contact）がほぼ変わらず、めり込み（inside）が無い
import { chains, posed, elementsOf, expand, poseMatrix, apply } from "./pose.mjs";

function posedPoints(p, ids, angles) {
  const m = poseMatrix(ids, angles), out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const q = apply(m, [p[i], p[i + 1], p[i + 2]]);
    out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2];
  }
  return out;
}
import { gap } from "./gap.mjs";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./pose.mjs";

const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
/** 部品の点のうち、ピンから r の中だけを残す（関節の面だけを測る） */
function nearPin(meshes, pinId, r) {
  if (!pinId) return meshes;
  const c = pins[pinId].at[0];
  return meshes.map((m) => {
    const keep = [];
    for (let i = 0; i < m.positions.length; i += 3) if (Math.hypot(m.positions[i] - c[0], m.positions[i + 1] - c[1], m.positions[i + 2] - c[2]) < r) keep.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    return { ...m, positions: new Float32Array(keep) };
  });
}

const filter = process.argv[2] ?? "";
const mm = (v) => (v * 1000).toFixed(1).padStart(6);

/** [名前, A の語, B の語, 姿勢の列（ラベル→角度）] */
export const CHECKS = [
  ["肩甲上腕（腕の外転）", "humerus", "scapula", [0, 30, 60, 90, 120, 150].map((a) => [`外転${a}`, { "shoulder-abd": a }])],
  ["肩甲上腕（腕の屈曲）", "humerus", "scapula", [0, 45, 90, 120, 160].map((a) => [`屈曲${a}`, { "shoulder-flex": a }])],
  ["肩鎖（腕の外転）", "clavicle", "scapula", [0, 60, 120, 150].map((a) => [`外転${a}`, { "shoulder-abd": a }])],
  ["肩鎖（肩をすくめる）", "clavicle", "scapula", [0, 15, 25].map((a) => [`挙上${a}`, { girdle: a }])],
  ["肩甲胸郭（腕の外転）", "scapula", "ribs", [0, 60, 120, 150].map((a) => [`外転${a}`, { "shoulder-abd": a }])],
  ["肩甲胸郭（腕の屈曲）", "scapula", "ribs", [0, 60, 120, 160].map((a) => [`屈曲${a}`, { "shoulder-flex": a }])],
  ["肩鎖（腕の屈曲）", "clavicle", "scapula", [0, 60, 120, 160].map((a) => [`屈曲${a}`, { "shoulder-flex": a }])],
  ["肩甲上腕（腕の外転・挙上の面 45°）", "humerus", "scapula", [0, 60, 120].map((a) => [`挙上${a}`, { "shoulder-flex": a * 0.7, "shoulder-abd": a * 0.7 }])],
  ["胸鎖（腕の外転）", "clavicle", "sternum", [0, 60, 120, 150].map((a) => [`外転${a}`, { "shoulder-abd": a }])],
  ["腕尺（肘）", "ulna", "humerus", [0, 45, 90, 130].map((a) => [`屈曲${a}`, { elbow: a }])],
  ["腕橈（肘）", "radius", "humerus", [0, 45, 90, 130].map((a) => [`屈曲${a}`, { elbow: a }])],
  ["上橈尺（回内）", "radius", "ulna", [0, 40, 80, 120, 160].map((a) => [`回内${a}`, { forearm: a }]), "head-of-radius", 0.015],
  ["下橈尺（回内）", "ulna", "radius", [0, 40, 80, 120, 160].map((a) => [`回内${a}`, { forearm: a }]), "head-of-ulna", 0.015],
  ["橈骨手根（掌屈・背屈）", "carpal-bones", "radius", [-60, -30, 0, 30, 60].map((a) => [`屈曲${a}`, { "wrist-flex": a }])],
  ["橈骨手根（橈屈・尺屈）", "carpal-bones", "radius", [-30, 0, 20].map((a) => [`橈屈${a}`, { "wrist-dev": a }])],
  ["尺骨と手根（回内）", "carpal-bones", "ulna", [0, 80, 160].map((a) => [`回内${a}`, { forearm: a }])],
  ["股関節（屈曲）", "femur", "hip-bone", [0, 45, 90, 120].map((a) => [`屈曲${a}`, { "hip-flex": a }])],
  ["股関節（外転）", "femur", "hip-bone", [-10, 0, 20, 40].map((a) => [`外転${a}`, { "hip-abd": a }])],
  ["脛骨大腿（膝）", "tibia", "femur", [0, 30, 60, 90, 120].map((a) => [`屈曲${a}`, { knee: a }])],
  ["膝蓋大腿（膝）", "patella", "femur", [0, 30, 60, 90, 120].map((a) => [`屈曲${a}`, { knee: a }])],
  ["距腿（足関節）", "tarsal-bones", "tibia", [-40, -20, 0, 20].map((a) => [`背屈${a}`, { ankle: a }])],
  ["距骨下（内反・外反）", "calcaneus", "talus", [-15, 0, 15, 30].map((a) => [`内反${a}`, { subtalar: a }])],
  ["距舟（内反・外反）", "navicular", "talus", [-15, 0, 15, 30].map((a) => [`内反${a}`, { subtalar: a }])],
];

for (const [name, a, b, poses, near, r] of CHECKS) {
  if (filter && !name.includes(filter)) continue;
  const rows = [];
  for (const [label, raw] of poses) {
    const angles = expand(raw);
    const ch = chains(Object.keys(angles));
    const A = nearPin(elementsOf(a).map((e) => posed(e, [], angles)), near, r).map((m) => ({ ...m, positions: posedPoints(m.positions, ch.get(m.id) ?? [], angles) }));
    const B = elementsOf(b).map((e) => posed(e, ch.get(e) ?? [], angles));
    const g = gap(A, B, 0.03);
    rows.push(`${label.padEnd(8)} 最短${mm(g.min)}mm 接する所${mm(g.contact)}mm めり込み${String(g.inside).padStart(5)}点`);
  }
  console.log(`■ ${name}（${a} → ${b}）\n  ${rows.join("\n  ")}`);
}
