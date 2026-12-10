// 道すじの管の中心線が、目印の形の中に入っていないかを数える（光線の交わりの数の偶奇）。node scripts/paths/inside.mjs
// 神経・血管が骨・血管・器官を突き抜けていたら、その点の数と高さを出す
import { loadDb, db } from "../pins/geometry.mjs";
import { pathNames } from "./index.mjs";

await loadDb({ za: true });
const { elementNames, mesh } = db();
const ids = new Map();
for (const [id, name] of elementNames) ids.set(name.toLowerCase(), [...(ids.get(name.toLowerCase()) ?? []), id]);
const SOLIDS = [
  "arch of aorta", "trachea", "esophagus", "fibrous pericardium", "superior vena cava", "inferior vena cava", "pulmonary trunk", "left pulmonary artery",
  "brachiocephalic artery", "right subclavian artery", "left subclavian artery", "right subclavian vein", "left subclavian vein",
  "right brachiocephalic vein", "left brachiocephalic vein", "right common carotid artery", "left common carotid artery", "thyroid cartilage", "cricoid cartilage",
  "right scalenus anterior", "left scalenus anterior", "right internal carotid artery", "left internal carotid artery", "diaphragm",
  "abdominal aorta", "descending thoracic aorta", "azygos vein", "thoracic part of esophagus", "left internal jugular vein", "right internal jugular vein", "left vertebral artery",
  "first lumbar vertebra", "second lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra", "tenth thoracic vertebra", "ninth thoracic vertebra", "eighth thoracic vertebra",
  "seventh thoracic vertebra", "sixth thoracic vertebra", "fifth thoracic vertebra", "fourth thoracic vertebra", "third thoracic vertebra", "second thoracic vertebra", "first thoracic vertebra",
  // 脊髄神経（第7胸神経）の後枝・交通枝
  "intervertebral disk of seventh thoracic vertebra", "right seventh rib", "left seventh rib", "right eighth rib", "left eighth rib",
  // 神経叢（頚・腕の神経束・腰・仙骨）
  "atlas", "axis", "third cervical vertebra", "fourth cervical vertebra", "right vertebral artery", "left vertebral artery", "right clavicle", "left clavicle",
  "right axillary artery", "left axillary artery", "right axillary vein", "left axillary vein",
  "third lumbar vertebra", "fourth lumbar vertebra", "fifth lumbar vertebra", "intervertebral disk of second lumbar vertebra", "intervertebral disk of third lumbar vertebra",
  "intervertebral disk of fourth lumbar vertebra", "intervertebral disk of fifth lumbar vertebra", "right twelfth rib", "left twelfth rib", "right kidney", "left kidney",
  "sacrum", "coccyx", "right hip bone", "left hip bone",
  // 自律神経（内臓神経・椎前神経節・骨盤内臓神経・頭の副交感神経節）
  "tenth thoracic vertebra", "eleventh thoracic vertebra", "hemiazygos vein", "celiac trunk", "superior mesenteric artery", "inferior mesenteric artery",
  "right renal artery", "left renal artery", "left renal vein", "rectum", "right piriformis", "left piriformis",
  "right tensor veli palatini", "left tensor veli palatini", "right submandibular gland", "left submandibular gland", "right hyoglossus", "left hyoglossus",
  // 血管（短胃動脈・回腸の動脈弓と直動脈・硬膜静脈洞・直腸静脈叢・精索）
  "stomach", "spleen", "proximal part of ileum", "middle part of ileum", "distal part of ileum", "corpus callosum", "pineal body", "occipital bone",
  "tentorium cerebelli", "cerebellum", "pubic symphysis",
];
/** 光線 p + t·d（t > 0）が三角形を通る数（Möller–Trumbore） */
function crossings(m, p, d) {
  const P = m.positions, T = m.indices;
  let n = 0;
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const q = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * q[0] + e1[1] * q[1] + e1[2] * q[2];
    if (Math.abs(det) < 1e-14) continue;
    const s = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
    const u = (s[0] * q[0] + s[1] * q[1] + s[2] * q[2]) / det;
    if (u < 0 || u > 1) continue;
    const r = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / det;
    if (v < 0 || u + v > 1) continue;
    if ((e2[0] * r[0] + e2[1] * r[1] + e2[2] * r[2]) / det > 0) n++;
  }
  return n;
}
/** 中か外か: 斜めの3つの向きの光線の交わりの数の偶奇の多数決（端の開いた管でも取り違えにくい） */
const RAYS = [[0.57, 0.62, 0.53], [-0.61, 0.5, -0.61], [0.48, -0.66, -0.58]];
function inside(m, p) {
  let votes = 0;
  for (const d of RAYS) if (crossings(m, p, d) % 2 === 1) votes++;
  return votes >= 2;
}
// 同じ名前の BodyParts3D と Z-Anatomy の形は別に数える（アプリで出すのはふつう BodyParts3D の形。Z-Anatomy の形には "（ZA）" を付ける）
const solids = SOLIDS.flatMap((name) => {
  const list = ids.get(name) ?? [];
  const za = list.filter((id) => /^ZA_/.test(id)), bp = list.filter((id) => !/^ZA_/.test(id));
  return [[name, bp.map(mesh)], ...(za.length && bp.length ? [[`${name}（ZA）`, za.map(mesh)]] : [[name, za.map(mesh)]])].filter(([, ms]) => ms.length);
});
let bad = 0;
for (const id of pathNames().keys()) {
  const { lines } = mesh(id);
  for (const [name, ms] of solids) {
    const hits = lines.flatMap((l) => l.points).filter((p, i) => i % 2 === 0 && ms.some((m) => inside(m, p)));
    if (hits.length) {
      bad++;
      console.log(`${id} が ${name} の中: ${hits.length} 点（y ${Math.min(...hits.map((p) => p[1])).toFixed(3)}〜${Math.max(...hits.map((p) => p[1])).toFixed(3)}）`);
    }
  }
}
console.log(bad ? `突き抜け ${bad} 組` : "突き抜けなし");
