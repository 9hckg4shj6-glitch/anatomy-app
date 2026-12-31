// scripts/isosurface.py の Writer が書いた raw.json・raw.bin を読み、面を減らし・法線と陰りを付けて GLB に書く共通の道具（scripts/sarcomere/・scripts/fetal/）
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const ROOT = path.resolve(import.meta.dirname, "..");
const TYPES = { float32: Float32Array, uint32: Uint32Array, uint8: Uint8Array };
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);

export function readRaw(dir) {
  const header = JSON.parse(fs.readFileSync(path.join(dir, "raw.json"), "utf8"));
  const blob = fs.readFileSync(path.join(dir, "raw.bin"));
  const read = ({ offset, dtype, shape }) => {
    const Type = TYPES[dtype];
    return new Type(blob.buffer.slice(blob.byteOffset + offset, blob.byteOffset + offset + shape.reduce((a, b) => a * b, 1) * Type.BYTES_PER_ELEMENT));
  };
  return { header, meshes: Object.fromEntries(Object.entries(header.meshes).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).map(([n, e]) => [n, read(e)]))])) };
}

export function normalsOf(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]), v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    for (let k = 0; k < 3; k++) n[i + k] /= l;
  }
  return n;
}

/** 三角形の数を target まで減らす（法線は元の細かい面から）。arrays は点ごとの値 { 名前: [配列, 1点の数] } */
export function reduce(positions, indices, target, arrays = {}, error = 0.05) {
  const normals = normalsOf(positions, indices);
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => indices[t + k] * 3).map((i) => [positions[i], positions[i + 1], positions[i + 2]]);
    volume += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  // 裏返しの面（巻き方向が内向き）は直す
  if (volume < 0) {
    indices = indices.slice();
    for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
    for (let i = 0; i < normals.length; i++) normals[i] *= -1;
  }
  let index = indices;
  if (indices.length / 3 > target) [index] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, normals, 3, [0.4, 0.4, 0.4], null, target * 3, error, []);
  const [remap, count] = MeshoptSimplifier.compactMesh(index);
  const pick = (array, size) => {
    const out = new array.constructor(count * size);
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) for (let k = 0; k < size; k++) out[remap[i] * size + k] = array[i * size + k];
    return out;
  };
  return { positions: pick(positions, 3), normals: pick(normals, 3), indices: index, ...Object.fromEntries(Object.entries(arrays).map(([k, [a, s]]) => [k, pick(a, s)])) };
}

/** 点を動かした写し（matrix は three と同じ列優先の 16 個） */
export function moved(mesh, m) {
  const positions = new Float32Array(mesh.positions.length), normals = new Float32Array(mesh.normals.length);
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      positions[i + k] = m[k] * mesh.positions[i] + m[4 + k] * mesh.positions[i + 1] + m[8 + k] * mesh.positions[i + 2] + m[12 + k];
      normals[i + k] = m[k] * mesh.normals[i] + m[4 + k] * mesh.normals[i + 1] + m[8 + k] * mesh.normals[i + 2];
    }
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= l;
  }
  return { ...mesh, positions, normals };
}

export function merge(list) {
  const total = list.reduce((s, m) => s + m.positions.length, 0);
  const out = { positions: new Float32Array(total), normals: new Float32Array(total), colors: new Float32Array(total), indices: new Uint32Array(list.reduce((s, m) => s + m.indices.length, 0)) };
  let v = 0, i = 0;
  for (const m of list) {
    out.positions.set(m.positions, v);
    out.normals.set(m.normals, v);
    if (m.colors) out.colors.set(m.colors, v);
    for (const k of m.indices) out.indices[i++] = k + v / 3;
    v += m.positions.length;
  }
  return out;
}

/** 部品（{ 名前: { positions, normals, indices, colors?, extra? } }）を1つの GLB に。colors は色 × 陰り、extra は { _名前: [配列, "SCALAR"|"VEC2"…] } */
export async function writeGlb(name, meshes, { extras = {}, ts, quantizePosition = 14 }) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(name).setExtras(extras);
  const material = doc.createMaterial(name);
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  let triangles = 0;
  for (const [id, mesh] of Object.entries(meshes)) {
    const p = doc.createPrimitive().setAttribute("POSITION", accessor("VEC3", mesh.positions)).setAttribute("NORMAL", accessor("VEC3", mesh.normals)).setIndices(accessor("SCALAR", mesh.indices)).setMaterial(material);
    if (mesh.colors) p.setAttribute("COLOR_0", accessor("VEC3", mesh.colors));
    for (const [key, [array, type]] of Object.entries(mesh.extra ?? {})) p.setAttribute(key, accessor(type, array));
    scene.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(p)));
    triangles += mesh.indices.length / 3;
    console.log(id, mesh.indices.length / 3, "三角形");
  }
  await doc.transform(quantize({ quantizePosition, quantizeNormal: 10, quantizeColor: 8, quantizeGeneric: 12 }), reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: "high" }));
  const bytes = await new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).writeBinary(doc);
  const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
  const models = path.join(ROOT, "public/models");
  for (const old of fs.readdirSync(models)) if (new RegExp(`^${name}\\.[0-9a-f]+\\.glb$`).test(old)) fs.rmSync(path.join(models, old));
  fs.writeFileSync(path.join(models, `${name}.${hash}.glb`), bytes);
  fs.writeFileSync(path.join(ROOT, `src/motion-models/${name}-file.ts`), `// ${ts.by} が書く（${ts.note}。中身のハッシュつきの名前）\nexport const ${name.replace(/-/g, "_").toUpperCase()}_GLB = "models/${name}.${hash}.glb";\n`);
  console.log(`${name}.${hash}.glb`, `${(bytes.byteLength / 1e3).toFixed(0)} KB`, triangles, "三角形");
}
