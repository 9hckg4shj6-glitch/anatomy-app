// めり込みを押し出すずらし（scripts/fit/fit.mjs が作る data-raw/fit/fields.json・fields.bin）を部品の形に当てる。
// build-models.mjs（GLB にする形）と scripts/pins/geometry.mjs（ピン・確認の絵）が使う。NO_FIT=1 なら当てない（fit.mjs は元の形から作る）。
import fs from "node:fs";
import path from "node:path";
import { vertexNormals } from "../za/read.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const HEADER = path.join(ROOT, "data-raw/fit/fields.json");
const BIN = path.join(ROOT, "data-raw/fit/fields.bin");

let fields = null;
function load() {
  if (fields) return fields;
  fields = new Map();
  if (process.env.NO_FIT || !fs.existsSync(HEADER)) return fields;
  const header = JSON.parse(fs.readFileSync(HEADER, "utf8"));
  const bin = fs.readFileSync(BIN);
  for (const g of header.groups) {
    const D = new Float32Array(bin.buffer.slice(bin.byteOffset + g.offset, bin.byteOffset + g.offset + g.length * 4));
    for (const id of g.ids) fields.set(id, { ...g, D });
  }
  return fields;
}

/** ずらしのある部品の ID */
export function fittedIds() {
  return [...load().keys()];
}

/** 点の並び（m）にずらしを当てた新しい並び */
export function displace(id, positions) {
  const f = load().get(id);
  return f ? displaceWith(f, positions) : positions;
}

/** 点の並びに、1つの組の場（{ origin, spacing, dims, D }）のずらしを当てる */
export function displaceWith(f, positions) {
  const { origin: lo, spacing: h, dims: [nx, ny, nz], D } = f;
  const out = new Float32Array(positions.length);
  for (let p = 0; p < positions.length; p += 3) {
    let fx = (positions[p] - lo[0]) / h - 0.5, fy = (positions[p + 1] - lo[1]) / h - 0.5, fz = (positions[p + 2] - lo[2]) / h - 0.5;
    fx = Math.min(Math.max(fx, 0), nx - 1.001); fy = Math.min(Math.max(fy, 0), ny - 1.001); fz = Math.min(Math.max(fz, 0), nz - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    const u = fx - i, v = fy - j, w = fz - k;
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        s += (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w) * D[((i + dx) + nx * ((j + dy) + ny * (k + dz))) * 3 + c];
      }
      out[p + c] = positions[p + c] + s;
    }
  }
  return out;
}

const cache = new WeakMap();
/** 形（{ positions, indices, normals, bounds, … }）にずらしを当てた形。ずらしの無い部品はそのまま返す */
export function fitted(id, mesh) {
  if (!mesh || !load().has(id)) return mesh;
  let byId = cache.get(mesh);
  if (!byId) cache.set(mesh, (byId = new Map()));
  if (byId.has(id)) return byId.get(id);
  const positions = displace(id, mesh.positions);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    if (positions[i] < lo[i % 3]) lo[i % 3] = positions[i];
    if (positions[i] > hi[i % 3]) hi[i % 3] = positions[i];
  }
  const result = { ...mesh, positions, normals: vertexNormals(positions, mesh.indices), bounds: [lo, hi] };
  byId.set(id, result);
  return result;
}
