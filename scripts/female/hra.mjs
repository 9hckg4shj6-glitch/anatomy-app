// HuBMAP の Human Reference Atlas（HRA）の参照臓器（3D Reference Organs, CC BY 4.0）の GLB を読む道具。
// HRA の座標は m・Y上・前が +z・本人の右が -x（アプリのモデル座標と同じ向き）。部品ごとのノードの変換をかけた世界座標で返す。
// 出典: "HuBMAP Human Reference Atlas 3D Reference Organs (Kristen Browne et al., NIAID / Visible Human Project, NLM), CC BY 4.0"
import fs from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const HRA_DIR = path.join(ROOT, "data-raw/hra-f");
const CDN = "https://cdn.humanatlas.io/digital-objects/ref-organ";

/** 落とす参照臓器（名前・版・ファイル）。版を上げたら scripts/female/README と credits を見直す */
export const SOURCES = [
  { organ: "united-female", version: "v1.10", file: "3d-vh-f-united.glb" },
  { organ: "pelvis-female", version: "v1.3", file: "3d-vh-f-pelvis.glb" },
  { organ: "renal-pelvis-male-left", version: "v1.0", file: "3d-vh-m-renal-pelvis-l.glb" },
  { organ: "renal-pelvis-male-right", version: "v1.0", file: "3d-vh-m-renal-pelvis-r.glb" },
  { organ: "kidney-male-left", version: "v1.3", file: "3d-vh-m-kidney-l.glb" },
  { organ: "kidney-male-right", version: "v1.3", file: "3d-vh-m-kidney-r.glb" },
];
export const sourceUrl = (s) => `${CDN}/${s.organ}/${s.version}/assets/${s.file}`;

/**
 * GLB の中の、名前が wanted に当てはまるノードの形を読む。
 * 返り値: Map<ノード名, { name, positions: Float64Array（世界座標・m）, indices: Uint32Array }>
 */
export async function readHra(file, wanted) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const full = path.isAbsolute(file) ? file : path.join(HRA_DIR, file);
  if (!fs.existsSync(full)) throw new Error(`${full} がありません。node scripts/female/export.mjs --fetch で落とす`);
  const doc = await io.read(full);
  const out = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    const name = node.getName();
    if (!mesh || !(typeof wanted === "function" ? wanted(name) : wanted.has(name))) continue;
    const W = node.getWorldMatrix();
    const positions = [], indices = [];
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute("POSITION");
      const base = positions.length / 3;
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        positions.push(
          W[0] * v[0] + W[4] * v[1] + W[8] * v[2] + W[12],
          W[1] * v[0] + W[5] * v[1] + W[9] * v[2] + W[13],
          W[2] * v[0] + W[6] * v[1] + W[10] * v[2] + W[14],
        );
      }
      const idx = prim.getIndices();
      if (idx) for (let i = 0; i < idx.getCount(); i++) indices.push(base + idx.getScalar(i));
      else for (let i = 0; i < pos.getCount(); i++) indices.push(base + i);
    }
    // 同じ名前のノードが2つある（乳腺葉など、別の LOD）ときは点の多い方を使う
    const before = out.get(name);
    if (before && before.positions.length >= positions.length) continue;
    out.set(name, { name, positions: Float64Array.from(positions), indices: Uint32Array.from(indices) });
  }
  return out;
}
