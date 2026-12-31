// 肺循環と体循環の模型の臓器（脳・肺・肝臓・腸・腎臓・手・足）を、実際の形から軽くして書き出す（docs/拍動する心臓.md「循環」）。
// 使い方: node scripts/circulation/organs.mjs → public/models/circulation-organs.<ハッシュ>.glb と src/motion-models/circulation-organs-file.ts
// 部品の名前は src/motion-models/body.ts の ORGANS の id。1つずつ、真ん中を原点に、高さを 2（-1〜1）にそろえる（置き場と大きさは body.ts が決める）。
// 肺だけは呼吸の模型の形（public/models/breathing-3d。Z-Anatomy の肺区域、CC BY-SA 4.0）から。ほかは BodyParts3D（CC BY 4.0）。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { db, loadDb } from "../pins/geometry.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
await Promise.all([loadDb({ za: false }), MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const { mesh, elementNames } = db();
const parts = [...elementNames].filter(([id]) => id.startsWith("FJ"));
const named = (re) => parts.filter(([, name]) => re.test(name.toLowerCase())).map(([id]) => id);

/** 部品をまとめる（同じ所の点は1つに） */
function merge(ids) {
  const positions = [], indices = [];
  const seen = new Map();
  for (const id of ids) {
    const m = mesh(id);
    const map = [];
    for (let i = 0; i < m.positions.length; i += 3) {
      const p = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      const key = p.map((v) => Math.round(v * 1e5)).join(",");
      if (!seen.has(key)) {
        seen.set(key, positions.length / 3);
        positions.push(...p);
      }
      map.push(seen.get(key));
    }
    for (const i of m.indices) indices.push(map[i]);
  }
  return { positions, indices };
}

/** 皮膚のうち箱の中だけ。高さ top で水平に切る（またぐ三角形の外の点は、切る高さへ下ろす） */
function clipSkin(skin, inside, top) {
  const positions = Array.from(skin.positions);
  const kept = [];
  const raised = new Set();
  for (let t = 0; t < skin.indices.length; t += 3) {
    const tri = [skin.indices[t], skin.indices[t + 1], skin.indices[t + 2]];
    if (!tri.some((i) => positions[i * 3 + 1] <= top) || !tri.every((i) => inside(positions[i * 3], positions[i * 3 + 1]))) continue;
    kept.push(...tri);
    for (const i of tri) if (positions[i * 3 + 1] > top) raised.add(i);
  }
  for (const i of raised) positions[i * 3 + 1] = top;
  return { positions, indices: kept };
}

const skin = merge(named(/^skin$/));
const xs = [];
for (let i = 0; i < skin.positions.length; i += 3) if (skin.positions[i + 1] > 0.75 && skin.positions[i + 1] < 1.0) xs.push(Math.abs(skin.positions[i]));
const reach = Math.max(...xs);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const breathing = await io.read(path.join(ROOT, "public/models", fs.readdirSync(path.join(ROOT, "public/models")).find((f) => /^breathing-3d\./.test(f))));
/** 呼吸の模型の肺（side は r・l） */
function lung(side) {
  const positions = [], indices = [];
  for (const node of breathing.getRoot().listNodes()) {
    if (!new RegExp(`^lung-${side}`).test(node.getName()) || !node.getMesh()) continue;
    const m = node.getWorldMatrix();
    for (const primitive of node.getMesh().listPrimitives()) {
      const base = positions.length / 3;
      const p = primitive.getAttribute("POSITION");
      const v = [0, 0, 0];
      for (let i = 0; i < p.getCount(); i++) {
        p.getElement(i, v);
        for (let k = 0; k < 3; k++) positions.push(m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k]);
      }
      for (const i of primitive.getIndices().getArray()) indices.push(base + i);
    }
  }
  return { positions, indices };
}
const SOURCES = {
  brain: [merge(named(/gyrus$|^(anterior|posterior) part of (left|right) superior temporal gyrus$|^cerebellum$|^(left|right) (superior|inferior) parietal lobule$|occipital|^precuneus|^(left|right) (precuneus|cuneus|insula)|^white matter of (left|right) cerebral hemisphere$|^midbrain$|^pons$|^medulla oblongata$/).filter((id) => !/artery|vein|sulcus/.test(elementNames.get(id).toLowerCase()))), 9000],
  "r-lung": [lung("r"), 5000],
  "l-lung": [lung("l"), 5000],
  liver: [merge(named(/^hepatovenous segment|^caudate lobe of liver$/)), 5000],
  gut: [merge(named(/^(proximal|middle|distal) part of (ileum|jejunum)$|^(ascending|transverse|descending|sigmoid) colon$|^cecum$|^duodenum$/)), 9000],
  "r-kidney": [merge(named(/^right kidney$/)), 2000],
  "l-kidney": [merge(named(/^left kidney$/)), 2000],
  "r-arm": [clipSkin(skin, (x) => x < -reach * 0.55, 1.0), 4000],
  "l-arm": [clipSkin(skin, (x) => x > reach * 0.55, 1.0), 4000],
  "r-leg": [clipSkin(skin, (x) => x < 0, 0.42), 4000],
  "l-leg": [clipSkin(skin, (x) => x > 0, 0.42), 4000],
};

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("circulation-organs");
const material = doc.createMaterial("organ");
for (const [name, [source, target]] of Object.entries(SOURCES)) {
  if (!source.indices.length) throw new Error(`部品が見つからない: ${name}`);
  let position = Float32Array.from(source.positions);
  let [index] = MeshoptSimplifier.simplify(Uint32Array.from(source.indices), position, 3, target * 3, 0.05, []);
  const [remap, count] = MeshoptSimplifier.compactMesh(index);
  const packed = new Float32Array(count * 3);
  for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) packed.set(position.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  position = packed;
  const lo = [0, 1, 2].map((k) => position.filter((_, i) => i % 3 === k).reduce((a, b) => Math.min(a, b)));
  const hi = [0, 1, 2].map((k) => position.filter((_, i) => i % 3 === k).reduce((a, b) => Math.max(a, b)));
  const half = (hi[1] - lo[1]) / 2;
  position = position.map((v, i) => (v - (lo[i % 3] + hi[i % 3]) / 2) / half);
  const normal = new Float32Array(position.length);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]), v = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normal[i + k] += n[k];
  }
  for (let i = 0; i < normal.length; i += 3) {
    const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normal[i + k] /= l;
  }
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(doc.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", position)).setAttribute("NORMAL", accessor("VEC3", normal)).setIndices(accessor("SCALAR", index)).setMaterial(material))));
  console.log(name, index.length / 3, "三角形・幅と厚み（高さ 2 に対して）", ((hi[0] - lo[0]) / half).toFixed(2), ((hi[2] - lo[2]) / half).toFixed(2));
}
await doc.transform(quantize({ quantizePosition: 14, quantizeNormal: 10 }), reorder({ encoder: MeshoptEncoder }), meshopt({ encoder: MeshoptEncoder, level: "high" }));
const bytes = await new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).writeBinary(doc);
const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
const models = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(models)) if (/^circulation-organs\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(models, old));
fs.writeFileSync(path.join(models, `circulation-organs.${hash}.glb`), bytes);
fs.writeFileSync(path.join(ROOT, "src/motion-models/circulation-organs-file.ts"), `// scripts/circulation/organs.mjs が書く（循環の模型の臓器。中身のハッシュつきの名前）\nexport const CIRCULATION_ORGANS_GLB = "models/circulation-organs.${hash}.glb";\n`);
console.log(`circulation-organs.${hash}.glb`, `${(bytes.byteLength / 1e3).toFixed(0)} KB`);
