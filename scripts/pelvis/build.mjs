// 男女の骨盤（#/pelvis、docs/使えそうな素材とUI.md の④）の GLB を作る。先に measure.py で向きと目印を決めておく。
//   node scripts/pelvis/build.mjs   # 約20秒
// 元: BoneHub「Visible Human 3D models」（CC BY 4.0）の CT から作った男性・女性の寛骨と仙骨（尾骨つき）。data-raw/bonehub（git の対象外）
// 向きは measure.json の rotate・origin だけで決める。大きさは2人とも本物のまま（男女の大きさの違いを見るので、そろえない）
// 出力: public/models/pelvis.<ハッシュ>.glb と src/pelvis-file.ts（目印の位置と測った値）
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { bakeAo } from "../surface.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const UNIT = 0.002; // 1mm を 3D の 0.002 に（幅 28〜30cm が 0.55〜0.6。体の3Dと同じカメラで見られる大きさ）
const MIDDLE = 105; // 高さのまん中（mm。坐骨結節の下から）
const DEPTH = -65; // 前後のまん中（mm。恥骨の前から）
const PARTS = { "hip-r": 15000, "hip-l": 15000, sacrum: 13000 };
const measure = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "measure.json"), "utf8"));
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;

/** mm（measure.json の座標）→ 3D */
const place = ([x, y, z]) => [x * UNIT, (y - MIDDLE) * UNIT, (z - DEPTH) * UNIT];

function part(sex, name, triangles) {
  const raw = fs.readFileSync(path.join(ROOT, `data-raw/bonehub/${sex}/${name}.stl`));
  const count = raw.readUInt32LE(80);
  const { rotate, origin } = measure[sex];
  const ids = new Map(), pos = [], index = new Uint32Array(count * 3);
  for (let t = 0; t < count; t++) for (let v = 0; v < 3; v++) {
    const at = 84 + t * 50 + 12 + v * 12;
    const key = raw.toString("latin1", at, at + 12);
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, (id = pos.length / 3));
      const [x, y, z] = [raw.readFloatLE(at), raw.readFloatLE(at + 4), raw.readFloatLE(at + 8)];
      const p = [x, z, -y];
      pos.push(...place(rotate.map((row, k) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2] - origin[k])));
    }
    index[t * 3 + v] = id;
  }
  const full = Float32Array.from(pos);
  const [indices, error] = MeshoptSimplifier.simplify(index, full, 3, triangles * 3, 0.01, []);
  const [remap, size] = MeshoptSimplifier.compactMesh(indices);
  const positions = new Float32Array(size * 3);
  for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) positions.set(full.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const e = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]), f = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[v + k] += n[k];
  }
  for (let i = 0; i < normals.length; i += 3) { const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1; for (let k = 0; k < 3; k++) normals[i + k] /= l; }
  console.log(sex, name, `${count} → ${indices.length / 3} 三角形（ずれ ${error.toFixed(4)}）`);
  return { name, positions, normals, indices };
}

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("pelvis");
const material = doc.createMaterial("bone");
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
for (const sex of ["m", "f"]) {
  const meshes = Object.entries(PARTS).map(([name, triangles]) => part(sex, name, triangles));
  const ao = bakeAo(meshes, meshes, { distance: 60 * UNIT });
  const group = doc.createNode(sex);
  scene.addChild(group);
  meshes.forEach((mesh, i) => {
    const colors = new Float32Array(ao[i].length * 3);
    ao[i].forEach((v, k) => colors.fill(v, k * 3, k * 3 + 3));
    const primitive = doc.createPrimitive().setAttribute("POSITION", accessor("VEC3", mesh.positions)).setAttribute("NORMAL", accessor("VEC3", mesh.normals))
      .setAttribute("COLOR_0", accessor("VEC3", colors)).setIndices(accessor("SCALAR", mesh.indices)).setMaterial(material);
    group.addChild(doc.createNode(`${sex}-${mesh.name}`).setMesh(doc.createMesh(`${sex}-${mesh.name}`).addPrimitive(primitive)));
  });
}
await doc.transform(quantize({ quantizePosition: 14, quantizeColor: 8 }), reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: "high" }));
const bytes = await new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).writeBinary(doc);
const name = `pelvis.${createHash("sha1").update(bytes).digest("hex").slice(0, 10)}.glb`;
const OUT = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(OUT)) if (/^pelvis\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(OUT, old));
fs.writeFileSync(path.join(OUT, name), bytes);

const round = (p) => p.map((v) => Number(v.toFixed(4)));
const values = Object.fromEntries(["m", "f"].map((sex) => {
  const { marks, rotate, origin, tilt, ...rest } = measure[sex];
  const at = Object.fromEntries(Object.entries(marks).map(([key, v]) => [key, Array.isArray(v[0]) ? v.map((p) => round(place(p))) : round(place(v))]));
  return [sex, { ...rest, marks: at }];
}));
fs.writeFileSync(path.join(ROOT, "src/pelvis-file.ts"), `// scripts/pelvis/build.mjs が書く（男女の骨盤の3D。中身のハッシュつきの名前と、measure.py で測った値）
import type { Vec3 } from "./landmarks";
export const PELVIS_GLB = "models/${name}";
/** 1mm を表す 3D の長さ */
export const PELVIS_UNIT = ${UNIT};
export interface PelvisMeasure {
  /** 角は度、長さは mm */
  subpubic: number; subpubicFront: number; transverse: number; conjugate: number; spinous: number; sacrum: number; sacrumLength: number; notch: number; width: number;
  marks: { apex: Vec3; rami: Vec3[]; inlet: Vec3[]; top: Vec3; promontory: Vec3; sides: Vec3[]; spines: Vec3[]; /** 坐骨棘の先・いちばん深い所・腸骨の端（左） */ notch: Vec3[]; tail: Vec3 };
}
export const PELVIS_MEASURE: Record<"m" | "f", PelvisMeasure> = ${JSON.stringify(values)};
`);
console.log(name, `${(bytes.byteLength / 1024).toFixed(0)}KB`);
