// Z-Anatomy の形を骨に合わせて写した位置と、BodyParts3D の同じ名前の器官の位置のずれ（軟部の合わせ込みの点検）。
// 骨から離れた軟部は骨の組の合わせ込みだけで写すので、BodyParts3D の器官とずれることがある（甲状腺が喉頭の上にかぶるなど）。
// 両方にある器官のずれが大きい所は、その近くの Z-Anatomy だけの部品もずれている見込みが高い。
// 使い方: node scripts/model-audit/za-drift.mjs [最小 mm]   出力: 重心のずれ（右=-x・上=+y・前=+z）と、片方向の最近点距離の中央値の小さい方（逆向きの値も）
import { readElements } from "../build-models.mjs";
import { loadZa } from "../za/index.mjs";
import { KdTree } from "../za/kdtree.mjs";

const MIN = Number(process.argv[2] ?? 4);
const { elementNames, readMesh, readWhole } = readElements();
const za = await loadZa(elementNames, readWhole);
const bpByName = new Map();
for (const [id, name] of elementNames) {
  if (/^Z[A-Z]_/.test(id) || /-/.test(id)) continue;
  const key = name.toLowerCase();
  bpByName.set(key, [...(bpByName.get(key) ?? []), id]);
}
const BONE = /bone|vertebra|rib\b|sacrum|coccyx|femur|tibia|fibula|humerus|radius|ulna|scapula|clavicle|patella|carpal|tarsal|phalan|metacarp|metatars|skull|mandible|maxilla|sternum|ilium|ischium|pubis|hip bone|calcaneus|talus|atlas|axis|incus|malleus|stapes|tooth|incisor|canine|premolar|molar|ethmoid|sphenoid|occipital|parietal|temporal|frontal|nasal|lacrimal|zygomatic|palatine|vomer|concha|hyoid|cuboid|navicular|cuneiform|lunate|scaphoid|triquetr|pisiform|trapez|capitate|hamate|sesamoid/i;
const centroid = (p) => { const c = [0, 0, 0]; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) c[k] += p[i + k]; return c.map((v) => v / (p.length / 3)); };
const concat = (list) => { const out = new Float32Array(list.reduce((s, m) => s + m.length, 0)); let o = 0; for (const m of list) { out.set(m, o); o += m.length; } return out; };
// 片方の点からもう片方への最近点距離の中央値（片方がもう片方の一部なら小さい）
function medDist(a, tree, step) {
  const d = [];
  for (let i = 0; i < a.length; i += 3 * step) d.push(Math.sqrt(tree.nearest(a[i], a[i + 1], a[i + 2])[1]));
  d.sort((x, y) => x - y);
  return d[d.length >> 1];
}
const rows = [];
for (const m of za.all) {
  const key = m.name.toLowerCase();
  const bp = bpByName.get(key);
  if (!bp || BONE.test(key)) continue;
  let zp, bpP;
  try { zp = za.mesh(m.id).positions; bpP = concat(bp.map((id) => readMesh(id).positions)); } catch { continue; }
  if (zp.length < 30 || bpP.length < 30) continue;
  const cz = centroid(zp), cb = centroid(bpP);
  const d = cz.map((v, k) => (v - cb[k]) * 1000);
  const step = Math.max(1, Math.floor(zp.length / 3 / 3000)), stepB = Math.max(1, Math.floor(bpP.length / 3 / 3000));
  const a = medDist(zp, new KdTree(bpP), step), b = medDist(bpP, new KdTree(zp), stepB);
  const md = 1000 * Math.min(a, b), mx = 1000 * Math.max(a, b);
  rows.push({ name: m.name, id: m.id, bp: bp.join("+"), d, md, mx, y: cb[1] * 1000 });
}
rows.sort((a, b) => b.md - a.md);
for (const r of rows) {
  if (r.md < MIN) continue;
  console.log(`${r.md.toFixed(1).padStart(5)}mm（逆 ${r.mx.toFixed(0)}）  重心 ${r.d.map((v) => v.toFixed(0).padStart(4)).join(",")}  y${r.y.toFixed(0)}  ${r.name}  (${r.id} ↔ ${r.bp})`);
}
console.log(`対 ${rows.length}、${MIN}mm 以上 ${rows.filter((r) => r.md >= MIN).length}`);
