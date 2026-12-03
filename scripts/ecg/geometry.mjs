// 心電図（docs/心電図.md）の3Dの置き場所を、アプリの3Dの形（public/models の GLB）から求める共通部分。
// 体の座標は m・Y上・前が +z・本人の左が +x（scripts/motions/export.mjs と同じ）
import fs from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const index = JSON.parse(fs.readFileSync(path.join(ROOT, "public/models/index.json"), "utf8"));

/** 部品ID → { points: Float64Array（x y z の並び）, triangles: Uint32Array }。systems の GLB から wanted の部品だけ読む */
export async function loadParts(systems, wanted) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const out = new Map();
  for (const name of systems) {
    const system = index.systems[name];
    for (const file of [system.url, system.za?.url].filter(Boolean)) {
      const doc = await io.read(path.join(ROOT, "public", file));
      for (const node of doc.getRoot().listNodes()) {
        const mesh = node.getMesh();
        if (!mesh || !(wanted === "all" || wanted.has(node.getName()))) continue;
        const m = node.getWorldMatrix();
        const points = [];
        const triangles = [];
        const v = [0, 0, 0];
        for (const primitive of mesh.listPrimitives()) {
          const base = points.length / 3;
          const position = primitive.getAttribute("POSITION");
          for (let i = 0; i < position.getCount(); i++) {
            position.getElement(i, v);
            points.push(
              m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
              m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
              m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
            );
          }
          const indices = primitive.getIndices();
          if (indices) for (let i = 0; i < indices.getCount(); i++) triangles.push(base + indices.getScalar(i));
        }
        out.set(node.getName(), { points: Float64Array.from(points), triangles: Uint32Array.from(triangles) });
      }
    }
  }
  return out;
}

export function bbox(points) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], points[i + k]);
    hi[k] = Math.max(hi[k], points[i + k]);
  }
  return { lo, hi };
}

export function centroid(points) {
  const c = [0, 0, 0];
  const n = points.length / 3;
  for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 3; k++) c[k] += points[i + k] / n;
  return c;
}

/** 光線 origin + t·dir（t > 0）と三角形の集まりの一番近い交点の t（無ければ null）。Möller–Trumbore */
export function rayHit(part, origin, dir) {
  const { points: p, triangles: tri } = part;
  let best = null;
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const q = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
    const det = e1[0] * q[0] + e1[1] * q[1] + e1[2] * q[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [origin[0] - p[a], origin[1] - p[a + 1], origin[2] - p[a + 2]];
    const u = (s[0] * q[0] + s[1] * q[1] + s[2] * q[2]) / det;
    if (u < 0 || u > 1) continue;
    const r = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (dir[0] * r[0] + dir[1] * r[1] + dir[2] * r[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (e2[0] * r[0] + e2[1] * r[1] + e2[2] * r[2]) / det;
    if (t > 1e-6 && (best === null || t < best)) best = t;
  }
  return best;
}

/** 語の部品（左右がある語は x の符号で分ける: side 1 = 本人の左、-1 = 右） */
export function termElements(id) {
  const term = index.terms[id];
  if (!term) throw new Error(`index.json に語 ${id} がありません`);
  return term.elements;
}
