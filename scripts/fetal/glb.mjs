// 胎児循環の模型の形（体・血管・臍帯・胎盤）を軽くして GLB にする（docs/骨格筋と胎児循環.md）。
// 使い方: python3 -E scripts/fetal/body.py && python3 -E scripts/fetal/vessels.py && node scripts/fetal/glb.mjs
// 出力: public/models/fetal.<ハッシュ>.glb と src/motion-models/fetal-file.ts（cm）
// 点ごとの値: skin の COLOR_0 = （くぼみの陰り・中を見せる窓の度合い・手足の度合い）。
//   vessels-* の _INFO = （流れの番号 ÷ 32・流れの上の割合・管の太さ ÷ 2）、_CORE = 管の中心への向き ÷ 1.5（閉じるときに細くする）
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { Matrix4, Vector3 } from "three";
import { bakeAo } from "../surface.mjs";
import { merge, moved, normalsOf, readRaw, reduce, writeGlb } from "../raw-mesh.mjs";

const RAW = path.resolve(import.meta.dirname, "../../data-raw/fetal");
const body = readRaw(path.join(RAW, "body")), tree = readRaw(path.join(RAW, "vessels"));
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const grey = (mesh, ao, floor = 0.3) => ({ ...mesh, colors: Float32Array.from({ length: ao.length * 3 }, (_, i) => floor + (1 - floor) * ao[Math.floor(i / 3)]) });
const out = {};

const skin = reduce(body.meshes.skin.position, body.meshes.skin.index, 34000, { limb: [body.meshes.skin.limb, 1], head: [body.meshes.skin.head, 1] }, 0.02);
const [ao] = bakeAo([skin], [skin], { distance: 4 });
const colors = new Float32Array(skin.positions.length);
for (let i = 0; i < ao.length; i++) {
  const [x, y] = [skin.positions[i * 3], skin.positions[i * 3 + 1]];
  const trunk = (1 - smoothstep(0.1, 0.75, skin.limb[i])) * (1 - smoothstep(7.5, 12.5, y + Math.abs(x) * 0.15)) * (1 - skin.head[i]);
  const crown = skin.head[i] * smoothstep(24.5, 28.5, y);
  colors.set([ao[i], Math.min(1, trunk + crown), skin.limb[i]], i * 3);
}
out.skin = { ...skin, colors };

const TARGET = { "tree-a": 17000, "tree-p": 9000, "tree-v2": 6000, "tree-v": 17000, "limb-a": 2600, "limb-v": 2600 };
const vessels = {};
for (const [name, target] of Object.entries(TARGET)) {
  const m = tree.meshes[name];
  vessels[name] = reduce(m.position, m.index, target, { info: [m.info, 3], core: [m.core, 3] }, 0.03);
}
for (const [id, names] of Object.entries({ "vessels-a": ["tree-a", "limb-a"], "vessels-p": ["tree-p"], "vessels-pv": ["tree-v2"], "vessels-v": ["tree-v", "limb-v"] })) {
  const list = names.map((n) => vessels[n]);
  const { positions, normals, indices } = merge(list);
  const info = Float32Array.from(list.flatMap((m) => Array.from(m.info, (v, i) => (i % 3 === 0 ? v / 32 : i % 3 === 1 ? v : v / 2))));
  const core = Float32Array.from(list.flatMap((m) => Array.from(m.core, (v) => Math.max(-1, Math.min(1, v / 1.5)))));
  out[id] = { positions, normals, indices, extra: { _INFO: [info, "VEC3"], _CORE: [core, "VEC3"] } };
}
for (const [name, target] of [["cord", 12000], ["cord-uv", 3600], ["cord-ua-r", 3600], ["cord-ua-l", 3600]]) out[name] = reduce(tree.meshes[name].position, tree.meshes[name].index, target);
for (const m of Object.values(out)) { delete m.limb; delete m.head; }

// 胎盤: HuBMAP Human Reference Atlas の参照臓器（正期産の胎盤、CC BY 4.0）。臍帯の付く所を臍帯の端に合わせ、胎児の側の面を斜め前へ向ける
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const source = await io.read(path.join(RAW, "src/VH_F_Placenta.glb"));
const insertion = new Vector3(-0.0165, 0.177, 0.1705);
const n = new Vector3(-0.62, 0.14, 0.77).normalize(), u = new Vector3(0.1, 1, 0).addScaledVector(n, -new Vector3(0.1, 1, 0).dot(n)).normalize();
const place = new Matrix4().makeBasis(new Vector3().crossVectors(u, n), u, n).scale(new Vector3(100, 100, 100));
const end = new Vector3(...tree.header.cordEnd).sub(insertion.clone().applyMatrix4(place));
place.setPosition(end);
for (const [name, node, target] of [["placenta-basal", "VH_F_basal_plate", 9000], ["placenta-plate", "VH_F_chorionic_plate", 5000], ["placenta-vessels", "VH_F_placenta_vessels", 15000], ["placenta-amnion", "VH_F_amnion", 4000]]) {
  const list = source.getRoot().listNodes().find((x) => x.getName() === node).getMesh().listPrimitives().map((p) => ({ positions: Float32Array.from(p.getAttribute("POSITION").getArray()), indices: Uint32Array.from(p.getIndices().getArray()) }));
  const all = merge(list.map((m) => ({ ...m, normals: normalsOf(m.positions, m.indices) })));
  // 同じ所の点をまとめてから減らす
  const ids = new Map(), pos = [], index = new Uint32Array(all.indices.length);
  all.indices.forEach((v, i) => {
    const p = [0, 1, 2].map((k) => all.positions[v * 3 + k]);
    const key = p.map((q) => Math.round(q * 1e5)).join();
    if (!ids.has(key)) { ids.set(key, pos.length / 3); pos.push(...p); }
    index[i] = ids.get(key);
  });
  const mesh = moved(reduce(Float32Array.from(pos), index, target, {}, 0.05), place.elements);
  out[name] = grey(mesh, bakeAo([mesh], [mesh], { distance: 1.6 })[0]);
}
const surface = out["placenta-plate"].positions;
await writeGlb("fetal", out, {
  extras: {
    joint: body.header.joint, streams: tree.header.streams, lines: tree.header.lines,
    placenta: { at: tree.header.cordEnd, normal: n.toArray().map((v) => +v.toFixed(4)), up: u.toArray().map((v) => +v.toFixed(4)),
      center: [0, 1, 2].map((k) => { let s = 0; for (let i = k; i < surface.length; i += 3) s += surface[i]; return +(s / (surface.length / 3)).toFixed(2); }) },
  },
  ts: { by: "scripts/fetal/glb.mjs", note: "胎児循環の模型の体・血管・臍帯・胎盤" },
});
