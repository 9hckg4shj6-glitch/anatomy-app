// 心電図モニターの「本物の形の心臓」を軽くして GLB にする（docs/心電図の見せ方.md「模型」）。
// 入力: data-raw/ecg/heart-raw.json・heart-raw.bin（scripts/ecg/heart.py が書く。mm）
// 出力: public/models/ecg-heart.<ハッシュ>.glb と src/ecg-heart-file.ts（cm・心臓の真ん中が原点。体の向きのまま＝x 本人の左・y 上・z 前）
// 使い方: python3 -E scripts/ecg/heart.py && node scripts/ecg/heart.mjs
//
// 部品（node の名前）: myo（切った心筋の下の半分）・ghost（上の半分。輪郭だけ透かす）・mitral-leaflets など（房室弁）・conduction（刺激伝導系）・
//   vessels（大血管の根もと・冠状静脈洞・心臓の静脈）・coronary（冠状動脈）・rings（線維輪）・trigones（線維三角）。切り口より上は src/ecg-heart.ts が透かす。
// 点ごとの値（src/ecg-heart.ts が読む）:
//   _VA  = 心室の興奮の時刻（0〜1。正常・右脚ブロック・左脚ブロック・WPW）
//   _VB  = （期外収縮・補充調律・心房の興奮の時刻・くぼみの明るさ）
//   _INFO = （部屋の番号・印〈1 前壁中隔・2 下壁・4 切り口〉・心筋は心外膜の脂肪／目印は種類・冠状動脈の入口からの道のり mm）
//   _DV・_DA = 心室・心房が縮みきったときに動く量（cm を scene.extras.move で割った値）
//   _COND = 刺激伝導系の（枝の番号・房室束の初めからの時刻 ms×10・道の上の割合×1000）
// BodyParts3D の形だけから作るので CC BY 4.0。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { meshopt, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { bakeAo } from "../surface.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RAW = path.join(ROOT, "data-raw/ecg");
const header = JSON.parse(fs.readFileSync(path.join(RAW, "heart-raw.json"), "utf8"));
const blob = fs.readFileSync(path.join(RAW, "heart-raw.bin"));
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;

const TYPES = { float32: Float32Array, uint32: Uint32Array, uint8: Uint8Array };
const read = ({ offset, dtype, shape }) => {
  const Type = TYPES[dtype];
  const count = shape.reduce((a, b) => a * b, 1);
  return new Type(blob.buffer.slice(blob.byteOffset + offset, blob.byteOffset + offset + count * Type.BYTES_PER_ELEMENT));
};

/** 三角形の数の目安（減らしたあと） */
const TARGET = {
  myo: 120000, ghost: 30000, "mitral-leaflets": 2400, "tricuspid-leaflets": 5000, "mitral-chordae": 4200, "tricuspid-chordae": 5600, conduction: 40000,
  vessels: 16000, coronary: 20000, rings: 3000, trigones: 1000,
};
/** まわりの目印の部品（点ごとの種類 k1・道のり k2 を持つ。興奮の時刻は使わない） */
const CONTEXT = new Set(["vessels", "coronary", "rings", "trigones"]);
const plane = { point: header.plane.point, normal: header.plane.normal };

// 原点（cm）: 切った心筋の点の範囲の真ん中
const myoPos = read(header.meshes.myo.position);
const lo = [Infinity, Infinity, Infinity];
const hi = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < myoPos.length; i++) {
  lo[i % 3] = Math.min(lo[i % 3], myoPos[i]);
  hi[i % 3] = Math.max(hi[i % 3], myoPos[i]);
}
const center = lo.map((v, k) => (v + hi[k]) / 2);
const toCm = (p) => p.map((v, k) => (v - center[k % 3]) / 10);

/** 頂点の法線（面積の重み） */
function normalsOf(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      n[i * 3] += nx;
      n[i * 3 + 1] += ny;
      n[i * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

/** 形を減らす（点は元の点のうちの一部になるので、点ごとの値はそのまま持っていける）。返り値: 残した元の点の番号と三角形 */
function reduce(positions, indices, target, attrs) {
  if (indices.length / 3 <= target) return { keep: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), indices };
  const normals = normalsOf(positions, indices);
  const stride = 3 + attrs.length;
  const attributes = new Float32Array((positions.length / 3) * stride);
  for (let i = 0; i < positions.length / 3; i++) {
    attributes.set(normals.subarray(i * 3, i * 3 + 3), i * stride);
    attrs.forEach((a, k) => (attributes[i * stride + 3 + k] = a[i]));
  }
  const weights = [0.6, 0.6, 0.6, ...attrs.map(() => 0.4)];
  const [simplified, error] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attributes, stride, weights, null, target * 3, 0.02, []);
  const [remap, count] = MeshoptSimplifier.compactMesh(simplified);
  const keep = new Uint32Array(count);
  for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) keep[remap[i]] = i;
  console.log(`  ${indices.length / 3} → ${simplified.length / 3} 三角形（ずれ ${(error * 100).toFixed(2)}%）`);
  return { keep, indices: simplified };
}

const pick = (array, keep, size) => {
  const out = new array.constructor(keep.length * size);
  for (let i = 0; i < keep.length; i++) for (let k = 0; k < size; k++) out[i * size + k] = array[keep[i] * size + k];
  return out;
};

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("ecg-heart");
const material = doc.createMaterial("heart");
const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);

const built = {};
let moveScale = 0;
for (const [name, entry] of Object.entries(header.meshes)) {
  console.log(name);
  const positions = toCm(read(entry.position));
  const indices = read(entry.index);
  const region = read(entry.region);
  const flags = read(entry.flags);
  const atria = read(entry.atria);
  const vmaps = read(entry.vmaps);
  const sd = read(entry.sd);
  const n = positions.length / 3;
  const mapCol = (k) => Float32Array.from({ length: n }, (_, i) => vmaps[i * 6 + k]);
  const k1 = read(entry.k1);
  const k2 = read(entry.k2);
  const weights = CONTEXT.has(name) ? [Float32Array.from(k1, (v) => v / 255), Float32Array.from(k2, (v) => v / 255)]
    : name === "conduction" ? [] : [mapCol(0), atria, Float32Array.from(region, (r) => r / 5)];
  const { keep, indices: tri } = reduce(positions, indices, TARGET[name] ?? 50000, weights);
  let mesh = {
    positions: pick(positions, keep, 3), indices: tri, region: pick(region, keep, 1), flags: pick(flags, keep, 1), atria: pick(atria, keep, 1),
    vmaps: pick(vmaps, keep, 6), sd: pick(sd, keep, 1), dv: pick(toMove(read(entry.dv)), keep, 3), da: pick(toMove(read(entry.da)), keep, 3),
    k1: pick(k1, keep, 1), k2: pick(k2, keep, 1),
    cond: name === "conduction" ? { branch: pick(read(entry.branch), keep, 1), ms: pick(read(entry.ms), keep, 1), along: pick(read(entry.along), keep, 1) } : null,
  };
  if (name === "myo") mesh = splitCut(mesh);
  mesh.normals = normalsOf(mesh.positions, mesh.indices);
  if (name === "myo") {
    // 切り口の法線はみな面の向き（上前）。角を立てる
    for (let i = 0; i < mesh.flags.length; i++) if (mesh.flags[i] & 4) mesh.normals.set(plane.normal, i * 3);
  }
  built[name] = mesh;
}

// くぼみの暗さ（心筋と弁。中の肉柱・乳頭筋の奥が暗くなる）
{
  const targets = ["myo", "mitral-leaflets", "tricuspid-leaflets"].map((k) => built[k]);
  const ao = bakeAo(targets, targets, { distance: 1.2, rays: 48 });
  targets.forEach((mesh, i) => (mesh.ao = ao[i]));
}

for (const [name, mesh] of Object.entries(built)) {
  const n = mesh.positions.length / 3;
  const va = new Uint8Array(n * 4);
  const vb = new Uint8Array(n * 4);
  const info = new Uint8Array(n * 4);
  const dv = new Int8Array(n * 4);
  const da = new Int8Array(n * 4);
  const q = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const s = (v) => Math.round(Math.min(1, Math.max(-1, v / moveScale)) * 127);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) va[i * 4 + k] = q(mesh.vmaps[i * 6 + k]);
    vb[i * 4] = q(mesh.vmaps[i * 6 + 4]);
    vb[i * 4 + 1] = q(mesh.vmaps[i * 6 + 5]);
    vb[i * 4 + 2] = q(mesh.atria[i]);
    vb[i * 4 + 3] = q(mesh.ao ? mesh.ao[i] : 1);
    info[i * 4] = mesh.region[i];
    info[i * 4 + 1] = mesh.flags[i];
    // 3つめ: 心筋は心外膜の脂肪（0〜255）、まわりの目印は種類（血管・枝・輪）。4つめ: 冠状動脈の入口からの道のり（mm）
    info[i * 4 + 2] = mesh.k1[i];
    info[i * 4 + 3] = mesh.k2[i];
    for (let k = 0; k < 3; k++) {
      dv[i * 4 + k] = s(mesh.dv[i * 3 + k]);
      da[i * 4 + k] = s(mesh.da[i * 3 + k]);
    }
  }
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", mesh.positions))
    .setAttribute("NORMAL", accessor("VEC3", mesh.normals))
    .setAttribute("_VA", accessor("VEC4", va, true))
    .setAttribute("_VB", accessor("VEC4", vb, true))
    .setAttribute("_INFO", accessor("VEC4", info))
    .setAttribute("_DV", accessor("VEC4", dv, true))
    .setAttribute("_DA", accessor("VEC4", da, true))
    .setIndices(accessor("SCALAR", mesh.indices))
    .setMaterial(material);
  if (mesh.cond) {
    const cond = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) {
      cond[i * 4] = mesh.cond.branch[i];
      cond[i * 4 + 1] = Math.round(mesh.cond.ms[i] * 10);
      cond[i * 4 + 2] = Math.round(mesh.cond.along[i] * 1000);
    }
    primitive.setAttribute("_COND", accessor("VEC4", cond));
  }
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  console.log(`${name}: ${n} 点 ${mesh.indices.length / 3} 三角形`);
}

const cm = (p) => p.map((v, k) => +((v - center[k]) / 10).toFixed(3));
scene.setExtras({
  move: moveScale,
  plane: { point: cm(plane.point), normal: plane.normal.map((v) => +v.toFixed(4)) },
  maps: header.maps, region: header.region, branch: header.branch,
  spans: header.spans, atriaMs: header.atria_ms, hisMs: header.his_ms, norm: header.norm, wpwLead: header.wpw_lead,
  flutter: { center: cm(header.flutter.center), axis: header.flutter.axis.map((v) => +v.toFixed(4)) },
  tags: Object.fromEntries(Object.entries(header.tags).map(([k, p]) => [k, cm(p)])),
  vessel: header.vessel, ring: header.ring, artery: header.artery, occlusion: header.occlusion,
});
await doc.transform(
  quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 14, quantizeNormal: 10 }),
  reorder({ encoder: MeshoptEncoder }),
  meshopt({ encoder: MeshoptEncoder, level: "high" }),
);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const bytes = await io.writeBinary(doc);
// ファイル名に中身のハッシュを入れる（public/models の GLB と同じく、sw.ts が CacheFirst で保存する）
const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
const models = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(models)) if (/^ecg-heart\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(models, old));
const name = `ecg-heart.${hash}.glb`;
fs.writeFileSync(path.join(models, name), bytes);
fs.writeFileSync(path.join(ROOT, "src/ecg-heart-file.ts"), `// scripts/ecg/heart.mjs が書く（心電図モニターの本物の形の心臓。中身のハッシュつきの名前）\nexport const ECG_HEART_GLB = "models/${name}";\n`);
console.log(name, `${(bytes.byteLength / 1e6).toFixed(2)} MB`);

/** 動く量（mm）を cm にし、いちばん大きい値を覚える（Int8 に詰めるときの割る数） */
function toMove(mm) {
  const out = Float32Array.from(mm, (v) => v / 10);
  for (const v of out) moveScale = Math.max(moveScale, Math.abs(v));
  return out;
}

/** 切り口の三角形（3つの点がみな面の上）の点を別にする（切り口の角を立てる。印 4） */
function splitCut(mesh) {
  const onPlane = (i) => Math.abs(mesh.sd[i]) < 0.05;
  const n = mesh.positions.length / 3;
  const copy = new Map();
  const extra = [];
  const indices = Uint32Array.from(mesh.indices);
  for (let t = 0; t < indices.length; t += 3) {
    if (!(onPlane(indices[t]) && onPlane(indices[t + 1]) && onPlane(indices[t + 2]))) continue;
    for (let k = 0; k < 3; k++) {
      const i = indices[t + k];
      if (!copy.has(i)) {
        copy.set(i, n + extra.length);
        extra.push(i);
      }
      indices[t + k] = copy.get(i);
    }
  }
  const grow = (array, size) => {
    const out = new array.constructor((n + extra.length) * size);
    out.set(array);
    extra.forEach((i, j) => {
      for (let k = 0; k < size; k++) out[(n + j) * size + k] = array[i * size + k];
    });
    return out;
  };
  const out = {
    ...mesh, indices, positions: grow(mesh.positions, 3), region: grow(mesh.region, 1), flags: grow(mesh.flags, 1), atria: grow(mesh.atria, 1),
    vmaps: grow(mesh.vmaps, 6), sd: grow(mesh.sd, 1), dv: grow(mesh.dv, 3), da: grow(mesh.da, 3), k1: grow(mesh.k1, 1), k2: grow(mesh.k2, 1),
  };
  for (let j = 0; j < extra.length; j++) out.flags[n + j] |= 4;
  console.log(`  切り口 ${extra.length} 点`);
  return out;
}
