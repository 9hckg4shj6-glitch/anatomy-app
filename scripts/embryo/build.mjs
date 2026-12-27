// 胚の3D（#/embryo、docs/使えそうな素材とUI.md の⑤）の GLB を作る。
//   node scripts/embryo/build.mjs
// 元: NIH 3D の「Carnegie Human Embryo Stage 12・14・16・18・20・23」（3DPX-016955〜016950、CC-BY。カーネギー発生学コレクションの標本から）。
//   data-raw/embryo/stage<段階>.glb（git の対象外。各ページの Download から落とした GLB）
// 出力: public/models/embryo.<ハッシュ>.glb と src/embryo-file.ts
// 元の形は向きも単位も段階ごとに違うので、そろえる:
//   向き: 上＝頭の側、手前（+z）＝腹の側、左右は体のまま（x の大きい方が本人の左。体の3Dと同じ決まり）。鏡に映す変換はしない
//   大きさ: いちばん長い所（最大長）を、その段階の標準の長さ（O'Rahilly と Müller 1987 の表 0-1 の幅のまん中）に合わせる
//          （臍帯・卵黄嚢の切り残しは長さに入れない）。1mm = UNIT
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { bakeAo } from "../surface.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RAW = path.join(ROOT, "data-raw/embryo");
export const UNIT = 0.02; // 1mm を 3D の 0.02 に（段階23 の 29mm が 0.58。体の3Dと同じカメラで見られる大きさ）
const TRIANGLES = 22000;

// page: 出典のページ。length: 標準の最大長（mm）の幅。axes: 元の座標 → [左, 上, 前]
const early = (x, y, z) => [-y, -z, x]; // 頭が −z・腹が +x
const late = (x, y, z) => [x, -z, y]; // 頭が −z・腹が +y
const STAGES = [
  { stage: 12, length: [3, 5], axes: early },
  { stage: 14, length: [5, 7], axes: early },
  { stage: 16, length: [8, 11], axes: early },
  { stage: 18, length: [13, 17], axes: late, cord: (p) => p[2] > 0.62 },
  { stage: 20, length: [18, 22], axes: late, cord: (p) => p[2] > 0.72 },
  { stage: 23, length: [27, 31], axes: late },
];

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const meshes = [];
for (const spec of STAGES) {
  const doc = await io.read(path.join(RAW, `stage${spec.stage}.glb`));
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const src = prim.getAttribute("POSITION").getArray();
  const srcIndex = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: src.length / 3 }, (_, i) => i);
  // 同じ所の点をまとめる（元は三角形ごとにばらばら）
  const ids = new Map(), pos = [], index = new Uint32Array(srcIndex.length);
  for (let i = 0; i < srcIndex.length; i++) {
    const k = srcIndex[i] * 3;
    const key = `${src[k]},${src[k + 1]},${src[k + 2]}`;
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, (id = pos.length / 3)); pos.push(...spec.axes(src[k], src[k + 1], src[k + 2])); }
    index[i] = id;
  }
  let positions = Float32Array.from(pos);
  const [simple, error] = MeshoptSimplifier.simplify(index, positions, 3, Math.min(index.length, TRIANGLES * 3), 0.01, []);
  const [remap, count] = MeshoptSimplifier.compactMesh(simple);
  const packed = new Float32Array(count * 3);
  for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) packed.set(positions.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  positions = packed;
  // 箱（0〜1）で臍帯の切り残しを除いた点から、最大長（いちばん離れた2点）を測る
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { min[i % 3] = Math.min(min[i % 3], positions[i]); max[i % 3] = Math.max(max[i % 3], positions[i]); }
  const body = [];
  for (let i = 0; i < positions.length; i += 3) {
    const p = [0, 1, 2].map((k) => (positions[i + k] - min[k]) / (max[k] - min[k]));
    if (!spec.cord?.(p)) body.push(i);
  }
  let longest = 0;
  for (let a = 0; a < 200; a++) {
    // 200 の向きで幅を測る（いちばん大きい幅＝最大長）
    const t = Math.acos(1 - (a + 0.5) / 200), f = a * 2.399963;
    const d = [Math.sin(t) * Math.cos(f), Math.cos(t), Math.sin(t) * Math.sin(f)];
    let lo = Infinity, hi = -Infinity;
    for (const i of body) { const v = positions[i] * d[0] + positions[i + 1] * d[1] + positions[i + 2] * d[2]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    longest = Math.max(longest, hi - lo);
  }
  const mm = (spec.length[0] + spec.length[1]) / 2;
  const scale = (mm * UNIT) / longest;
  const center = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  for (let i = 0; i < positions.length; i++) positions[i] = (positions[i] - center[i % 3]) * scale;
  // 法線（面積の重みの平均）
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < simple.length; t += 3) {
    const [a, b, c] = [simple[t] * 3, simple[t + 1] * 3, simple[t + 2] * 3];
    const e = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]), f = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[v + k] += n[k];
  }
  for (let i = 0; i < normals.length; i += 3) { const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1; for (let k = 0; k < 3; k++) normals[i + k] /= l; }
  const mesh = { positions, normals, indices: simple };
  const [ao] = bakeAo([mesh], [mesh], { distance: mm * UNIT * 0.25 });
  meshes.push({ ...spec, mm, mesh, ao });
  console.log(`段階${spec.stage}: ${index.length / 3} → ${simple.length / 3} 三角形（ずれ ${error.toFixed(4)}）、最大長 ${mm}mm`);
}

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("embryo");
const material = doc.createMaterial("skin");
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
for (const { stage, mesh, ao } of meshes) {
  const colors = new Float32Array(ao.length * 3);
  ao.forEach((v, i) => colors.fill(v, i * 3, i * 3 + 3));
  const primitive = doc.createPrimitive().setAttribute("POSITION", accessor("VEC3", mesh.positions)).setAttribute("NORMAL", accessor("VEC3", mesh.normals))
    .setAttribute("COLOR_0", accessor("VEC3", colors)).setIndices(accessor("SCALAR", mesh.indices)).setMaterial(material);
  scene.addChild(doc.createNode(`stage-${stage}`).setMesh(doc.createMesh(`stage-${stage}`).addPrimitive(primitive)));
}
await doc.transform(quantize({ quantizePosition: 14, quantizeColor: 8 }), reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: "high" }));
const bytes = await new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).writeBinary(doc);
const name = `embryo.${createHash("sha1").update(bytes).digest("hex").slice(0, 10)}.glb`;
const OUT = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(OUT)) if (/^embryo\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(OUT, old));
fs.writeFileSync(path.join(OUT, name), bytes);
fs.writeFileSync(path.join(ROOT, "src/embryo-file.ts"), `// scripts/embryo/build.mjs が書く（胚の3D。中身のハッシュつきの名前）\nexport const EMBRYO_GLB = "models/${name}";\n/** 1mm を表す 3D の長さ */\nexport const EMBRYO_UNIT = ${UNIT};\n`);
console.log(name, `${(bytes.byteLength / 1024).toFixed(0)}KB`);
