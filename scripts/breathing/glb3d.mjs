// 呼吸の立体の模型（全体像）の GLB を書く（docs/動きの図鑑.md「呼吸の模型を全体像に」）。
//   node scripts/breathing/export3d.mjs && python3 scripts/breathing/field3d.py && node scripts/breathing/glb3d.mjs
// 出力: public/models/breathing-3d.<ハッシュ>.glb と src/motion-models/breathing-3d-file.ts
// 座標は cm。原点は体の (0, 120cm, 8.5cm)（断面の模型 breathing-section.json と同じ。x 本人の左・y 上・z 前）。
// メッシュは区分ごと（肋骨は番号ごと・肺は葉ごと）。形（morph target）は2つ: 0＝安静呼吸の吸い終わりの実測の動き、1＝深呼吸で足す胸郭の広がり。
// extras: 気道の中心線（空気の流れ）と札の置き場所（どちらも2つの形の動きつき）
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { ROOT } from "../ecg/geometry.mjs";

const RAW = path.join(ROOT, "data-raw/breathing");
const parts = JSON.parse(fs.readFileSync(path.join(RAW, "parts3d.json"), "utf8"));
const morph = JSON.parse(fs.readFileSync(path.join(RAW, "morph3d.json"), "utf8"));
const heart = JSON.parse(fs.readFileSync(path.join(ROOT, "public/motions/heart.json"), "utf8"));
const O = [0, 1.2, 0.085];
const cm = (p) => p.map((v, k) => (v - O[k]) * 100);

// ---------------------------------------------------------------- 区分ごとにまとめる
const groups = new Map();
for (const p of parts) {
  const g = groups.get(p.group) ?? { positions: [], indices: [], quiet: [], deep: [], terms: new Set() };
  const base = g.positions.length / 3;
  for (let i = 0; i < p.points.length; i += 3) g.positions.push(...cm(p.points.slice(i, i + 3)));
  for (const t of p.triangles) g.indices.push(base + t);
  const m = morph[p.id];
  for (const v of m.quiet) g.quiet.push(v / 1e3); // 0.01mm → cm
  for (const v of m.deep) g.deep.push(v / 1e3);
  g.terms.add(p.term);
  groups.set(p.group, g);
}

function normalsOf(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const e1 = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const e2 = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("breathing-3d");
const material = doc.createMaterial("tissue");
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
let points = 0;
for (const [name, g] of [...groups].sort()) {
  const positions = Float32Array.from(g.positions);
  const indices = positions.length / 3 > 65535 ? Uint32Array.from(g.indices) : Uint16Array.from(g.indices);
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", positions))
    .setAttribute("NORMAL", accessor("VEC3", normalsOf(positions, indices)))
    .setIndices(accessor("SCALAR", indices))
    .setMaterial(material);
  for (const delta of [g.quiet, g.deep]) primitive.addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", accessor("VEC3", Float32Array.from(delta))));
  const mesh = doc.createMesh(name).addPrimitive(primitive).setWeights([0, 0]);
  scene.addChild(doc.createNode(name).setMesh(mesh).setExtras({ terms: [...g.terms] }));
  points += positions.length / 3;
}

// ---------------------------------------------------------------- 動きつきの点（いちばん近い頂点の動きを借りる）
const all = [];
for (const [name, g] of groups) all.push({ name, g });
function nearest(p, only) {
  let best = null;
  let dist = Infinity;
  for (const { name, g } of all) {
    if (only && !only(name)) continue;
    for (let i = 0; i < g.positions.length; i += 3) {
      const d = (g.positions[i] - p[0]) ** 2 + (g.positions[i + 1] - p[1]) ** 2 + (g.positions[i + 2] - p[2]) ** 2;
      if (d < dist) {
        dist = d;
        best = { g, i };
      }
    }
  }
  return best;
}
const r2 = (v) => Math.round(v * 100) / 100;
/** [x, y, z, 安静の dx dy dz, 深呼吸の dx dy dz]（cm） */
function moving(p, only) {
  const { g, i } = nearest(p, only);
  return [...p, ...g.quiet.slice(i, i + 3), ...g.deep.slice(i, i + 3)].map(r2);
}
const isAirway = (name) => name === "airway";
const airways = heart.airways.map((line) => line.filter((_, k) => k % 2 === 0 || k === line.length - 1).map((q) => moving(cm(q), isAirway)));

// 札の置き場所: 区分の中の目印の点（体の向きで決める）
function extreme(name, score) {
  const g = groups.get(name);
  let best = -Infinity;
  let at = null;
  for (let i = 0; i < g.positions.length; i += 3) {
    const p = g.positions.slice(i, i + 3);
    const s = score(p);
    if (s > best) {
      best = s;
      at = p;
    }
  }
  return at;
}
const only = (name) => (n) => n === name;
const tag = (name, score) => moving(extreme(name, score), only(name));
const tags = {
  trachea: moving(cm(heart.airways[0][Math.floor(heart.airways[0].length * 0.25)]), isAirway),
  carina: moving(cm(heart.airways[0][Math.floor(heart.airways[0].length * 0.5)]), isAirway),
  "lung-ru": tag("lung-ru", ([x, y, z]) => -x + z * 0.5 + y * 0.2),
  "lung-rm": tag("lung-rm", ([x, y, z]) => z * 1.5 - x * 0.3),
  "lung-rl": tag("lung-rl", ([x, y, z]) => -x - y * 0.5),
  "lung-lu": tag("lung-lu", ([x, y, z]) => x + z * 0.5 + y * 0.2),
  "lung-ll": tag("lung-ll", ([x, y, z]) => x - y * 0.5),
  "dome-r": tag("diaphragm", ([x, y]) => y - Math.abs(x + 7) * 0.5),
  "dome-l": tag("diaphragm", ([x, y]) => y - Math.abs(x - 7) * 0.5),
  "dome-back": tag("diaphragm", ([x, y, z]) => -z - Math.abs(x + 7) * 0.5 - Math.abs(y + 6)),
  heart: tag("heart", ([x, y, z]) => z + x * 0.3),
  liver: tag("liver", ([x, y, z]) => z - x * 0.5 - Math.abs(y + 9)),
  stomach: tag("stomach", ([x, y, z]) => z + x * 0.3),
  spleen: tag("spleen", ([x]) => x),
  sternum: tag("sternum", ([x, y, z]) => z - Math.abs(y + 2)),
  // 横の少し後ろ（前の壁を外しても残る所）
  "rib5-r": tag("rib5", ([x, y, z]) => -x - Math.abs(z + 4) * 0.6),
  "rib5-l": tag("rib5", ([x, y, z]) => x - Math.abs(z + 4) * 0.6),
  "rib8-r": tag("rib8", ([x, y, z]) => -x - Math.abs(z + 1)),
  "rib8-l": tag("rib8", ([x, y, z]) => x - Math.abs(z + 1)),
  "rib2-front": tag("rib2", ([x, y, z]) => z - Math.abs(x + 3)),
  cartilage: tag("cartilage", ([x, y, z]) => z - Math.abs(x + 6) - Math.abs(y + 4)),
  vertebra: tag("vertebra", ([x, y, z]) => z - Math.abs(y + 3) - Math.abs(x) * 2),
  intercostal: tag("intercostal", ([x, y, z]) => -x - Math.abs(y - 2) - Math.abs(z + 1)),
  "lung-base-r": tag("lung-rl", ([x, y, z]) => -y - Math.abs(x + 9) * 0.3 + -z * 0.2),
};
scene.setExtras({ origin: O, airways, tags });

await doc.transform(
  quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 14, quantizeNormal: 10 }),
  reorder({ encoder: MeshoptEncoder }),
  meshopt({ encoder: MeshoptEncoder, level: "high" }),
);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const bytes = await io.writeBinary(doc);
const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
const models = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(models)) if (/^breathing-3d\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(models, old));
const name = `breathing-3d.${hash}.glb`;
fs.writeFileSync(path.join(models, name), bytes);
fs.writeFileSync(path.join(ROOT, "src/motion-models/breathing-3d-file.ts"),
  `// scripts/breathing/glb3d.mjs が書く（呼吸の立体の模型。中身のハッシュつきの名前）\nexport const BREATHING_3D_GLB = "models/${name}";\n`);
console.log(name, `${(bytes.byteLength / 1e6).toFixed(2)} MB`, points, "点", groups.size, "区分");
