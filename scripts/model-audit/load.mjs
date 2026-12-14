// アプリが実際に読む GLB（public/models/）の形を読む。座標はモデル座標（m・Y上・前が +z、本人の右が -x）。
// 量子化と meshopt 圧縮をほどき、ノードの変換を当てた世界座標の頂点を返す。
import fs from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const MODELS = path.join(ROOT, "public/models");

function mul(m, x, y, z) {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

/** 部品 ID → { system, za, positions(Float32Array world), indices(Uint32Array), bounds } */
export async function loadModels({ systems = null } = {}) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const index = JSON.parse(fs.readFileSync(path.join(MODELS, "index.json"), "utf8"));
  const parts = new Map();
  for (const [system, entry] of Object.entries(index.systems)) {
    if (systems && !systems.includes(system)) continue;
    for (const [url, za] of [[entry.url, false], ...(entry.za ? [[entry.za.url, true]] : [])]) {
      const doc = await io.read(path.join(ROOT, "public", url));
      for (const node of doc.getRoot().listNodes()) {
        const mesh = node.getMesh();
        if (!mesh) continue;
        const m = node.getWorldMatrix();
        const prim = mesh.listPrimitives()[0];
        const pos = prim.getAttribute("POSITION");
        const n = pos.getCount();
        const positions = new Float32Array(n * 3);
        const v = [0, 0, 0];
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < n; i++) {
          pos.getElement(i, v);
          const w = mul(m, v[0], v[1], v[2]);
          for (let k = 0; k < 3; k++) {
            positions[i * 3 + k] = w[k];
            if (w[k] < lo[k]) lo[k] = w[k];
            if (w[k] > hi[k]) hi[k] = w[k];
          }
        }
        const idx = prim.getIndices();
        const indices = new Uint32Array(idx.getCount());
        for (let i = 0; i < indices.length; i++) indices[i] = idx.getScalar(i);
        parts.set(node.getName(), { id: node.getName(), system, za, positions, indices, bounds: [lo, hi], extras: node.getExtras() });
      }
    }
  }
  return { index, parts };
}
