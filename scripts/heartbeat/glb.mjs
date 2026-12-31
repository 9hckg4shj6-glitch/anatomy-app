// 拍動する心臓を軽くして GLB にする（docs/拍動する心臓.md）。
// 入力: data-raw/heartbeat/raw.json・raw.bin（scripts/heartbeat/build.py が書く。mm）
// 出力: public/models/heartbeat.<ハッシュ>.glb と src/motion-models/heartbeat-file.ts（cm・心臓の真ん中が原点。体の向きのまま＝x 本人の左・y 上・z 前）
//
// 点ごとの値（src/motion-models/heartbeat.ts が読む）:
//   _MV・_MA・_MT = 心室の収縮・心房の収縮・ねじれで動く量（cm を scene.extras.move で割った値）。4つめは順に くぼみの明るさ・興奮の時刻（0〜1）・切る面からの距離（cm ÷ 10）
//   _NV = 心室が縮みきったときの法線（壁の厚くなりで面の向きが変わる分）
//   _INFO = （部屋の番号・切り口なら 1・種類や脂肪）
//   _OPEN = 弁が開いたときのずれ（弁と腱索だけ。cm を extras.openMove で割った値）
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
const RAW = path.join(ROOT, "data-raw/heartbeat");
const header = JSON.parse(fs.readFileSync(path.join(RAW, "raw.json"), "utf8"));
const blob = fs.readFileSync(path.join(RAW, "raw.bin"));
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
const TYPES = { float32: Float32Array, uint32: Uint32Array, uint8: Uint8Array };
const read = ({ offset, dtype, shape }) => {
  const Type = TYPES[dtype];
  return new Type(blob.buffer.slice(blob.byteOffset + offset, blob.byteOffset + offset + shape.reduce((a, b) => a * b, 1) * Type.BYTES_PER_ELEMENT));
};
/** 三角形の数の目安（減らしたあと） */
const TARGET = { myo: 104000, ghost: 20000, coronary: 13000, "cardiac-veins": 6000, vessels: 14000, conduction: 26000 };

// 原点（cm）: 切った心筋の点の範囲の真ん中
const myoPos = read(header.meshes.myo.position);
const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < myoPos.length; i++) {
  lo[i % 3] = Math.min(lo[i % 3], myoPos[i]);
  hi[i % 3] = Math.max(hi[i % 3], myoPos[i]);
}
const center = lo.map((v, k) => (v + hi[k]) / 2);
const cm = (p) => Array.from(p, (v, k) => +((v - center[k % 3]) / 10).toFixed(3));

function normalsOf(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      n[i] += nx;
      n[i + 1] += ny;
      n[i + 2] += nz;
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

const pick = (array, keep, size) => {
  const out = new array.constructor(keep.length * size);
  for (let i = 0; i < keep.length; i++) for (let k = 0; k < size; k++) out[i * size + k] = array[keep[i] * size + k];
  return out;
};

const FIELDS = { position: 3, V: 3, A: 3, T: 3, open: 3, region: 1, sd: 1, time: 1, k1: 1, k2: 1, branch: 1, ms: 1, along: 1 };
const built = {};
for (const [name, entry] of Object.entries(header.meshes)) {
  let mesh = Object.fromEntries(Object.keys(FIELDS).filter((k) => entry[k]).map((k) => [k, read(entry[k])]));
  mesh.position = mesh.position.map((v, i) => (v - center[i % 3]) / 10);
  for (const k of ["V", "A", "T", "open"]) mesh[k] = mesh[k].map((v) => v / 10);
  let indices = read(entry.index);
  const n = mesh.position.length / 3;
  if (TARGET[name] && indices.length / 3 > TARGET[name]) {
    const normals = normalsOf(mesh.position, indices);
    const stride = 5;
    const attributes = new Float32Array(n * stride);
    for (let i = 0; i < n; i++) attributes.set([normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2], mesh.time[i], mesh.region[i] / 5], i * stride);
    const [simplified] = MeshoptSimplifier.simplifyWithAttributes(indices, mesh.position, 3, attributes, stride, [0.6, 0.6, 0.6, 0.3, 0.3], null, TARGET[name] * 3, 0.02, name === "myo" ? ["LockBorder"] : []);
    const [remap, count] = MeshoptSimplifier.compactMesh(simplified);
    const keep = new Uint32Array(count);
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) keep[remap[i]] = i;
    mesh = Object.fromEntries(Object.entries(mesh).map(([k, v]) => [k, pick(v, keep, FIELDS[k])]));
    indices = simplified;
  }
  mesh.cut = new Uint8Array(mesh.position.length / 3);
  mesh.indices = indices;
  mesh.positions = mesh.position;
  mesh.normals = normalsOf(mesh.position, indices);
  mesh.normalsV = normalsOf(mesh.position.map((v, i) => v + mesh.V[i]), indices);
  built[name] = mesh;
  console.log(name, mesh.position.length / 3, "点", indices.length / 3, "三角形");
}
{
  built.myo.ao = bakeAo([built.myo], [built.myo, built.cut], { distance: 1.4, rays: 40 })[0];
}

// 切り口は心筋と同じ部品にまとめる（_INFO の2つめが 1）。縁の点は同じ所にあるが、角が立つように分けておく
{
  const { myo, cut } = built;
  const n = myo.position.length / 3;
  cut.cut.fill(1);
  cut.ao = new Float32Array(cut.position.length / 3).fill(1);
  const join = (a, b) => {
    const out = new a.constructor(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  for (const key of Object.keys(myo)) if (key !== "indices" && cut[key]) myo[key] = join(myo[key], cut[key]);
  myo.indices = join(Uint32Array.from(myo.indices), Uint32Array.from(cut.indices, (i) => i + n));
  delete built.cut;
}

const all = Object.values(built);
const maxOf = (keys) => Math.max(...all.flatMap((m) => keys.map((k) => m[k].reduce((a, v) => Math.max(a, Math.abs(v)), 0))));
const move = maxOf(["V", "A", "T"]);
const openMove = maxOf(["open"]);
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("heartbeat");
const material = doc.createMaterial("heart");
const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
const s16 = (v) => Math.round(Math.min(1, Math.max(-1, v)) * 32767);
for (const [name, m] of Object.entries(built)) {
  const n = m.position.length / 3;
  const pack = (key, scale, fourth) => {
    const out = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) out[i * 4 + k] = s16(m[key][i * 3 + k] / scale);
      out[i * 4 + 3] = fourth ? s16(fourth(i)) : 0;
    }
    return out;
  };
  const nv = new Int8Array(n * 4);
  const info = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) nv[i * 4 + k] = Math.round(m.normalsV[i * 3 + k] * 127);
    info.set([m.region[i], m.cut[i], m.k1[i], m.k2[i]], i * 4);
  }
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", m.position)).setAttribute("NORMAL", accessor("VEC3", m.normals))
    .setAttribute("_MV", accessor("VEC4", pack("V", move, (i) => (m.ao ? m.ao[i] : 1)), true))
    .setAttribute("_MA", accessor("VEC4", pack("A", move, (i) => m.time[i]), true))
    .setAttribute("_MT", accessor("VEC4", pack("T", move, (i) => m.sd[i] / 100), true))
    .setAttribute("_NV", accessor("VEC4", nv, true)).setAttribute("_INFO", accessor("VEC4", info))
    .setIndices(accessor("SCALAR", m.indices)).setMaterial(material);
  if (/leaflets|cusps|chordae/.test(name)) primitive.setAttribute("_OPEN", accessor("VEC4", pack("open", openMove), true));
  if (m.branch) {
    const cond = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) cond.set([m.branch[i], Math.round(m.ms[i] * 10), Math.round(m.along[i] * 1000), 0], i * 4);
    primitive.setAttribute("_COND", accessor("VEC4", cond));
  }
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
}
const round = (list, d = 3) => list.map((v) => +v.toFixed(d));
scene.setExtras({
  move, openMove, plane: { point: cm(header.plane.point), normal: round(header.plane.normal, 4) },
  region: header.region, branch: header.branch, atriaMs: header.atriaMs, ventMs: header.ventMs, hisMs: header.hisMs,
  axis: round(header.axis, 4), report: header.report, volume: header.volume,
  tags: Object.fromEntries(Object.entries(header.tags).map(([k, p]) => [k, cm(p)])),
  valves: Object.fromEntries(Object.entries(header.valves).map(([k, v]) => [k, { c: cm(v.center), n: round(v.axis, 4), r: +(v.radius / 10).toFixed(3) }])),
  // 血液の道と、部屋の中の置き場: 点（cm）と、心室・心房の収縮で動く量（cm）
  flow: Object.fromEntries(Object.entries(header.flow).map(([k, f]) => [k, { p: f.p.flatMap((q) => cm(q)), V: f.V.flatMap((q) => round(q.map((v) => v / 10))), A: f.A.flatMap((q) => round(q.map((v) => v / 10))) }])),
});
await doc.transform(
  quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 14, quantizeNormal: 10 }),
  reorder({ encoder: MeshoptEncoder }),
  meshopt({ encoder: MeshoptEncoder, level: "high" }),
);
const bytes = await new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).writeBinary(doc);
const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
const models = path.join(ROOT, "public/models");
for (const old of fs.readdirSync(models)) if (/^heartbeat\.[0-9a-f]+\.glb$/.test(old)) fs.rmSync(path.join(models, old));
fs.writeFileSync(path.join(models, `heartbeat.${hash}.glb`), bytes);
fs.writeFileSync(path.join(ROOT, "src/motion-models/heartbeat-file.ts"), `// scripts/heartbeat/glb.mjs が書く（拍動する心臓。中身のハッシュつきの名前）\nexport const HEARTBEAT_GLB = "models/heartbeat.${hash}.glb";\n`);
console.log(`heartbeat.${hash}.glb`, `${(bytes.byteLength / 1e6).toFixed(2)} MB`, "動く量の最大", move.toFixed(2), "cm・弁", openMove.toFixed(2), "cm");
