// ボクセルから作った、点の多い形（parts.json＝名前と parts.bin の中の位置、parts.bin＝Float32 の点 m・Uint32 の三角形）を読む
// （scripts/meninges/・scripts/peritoneum/ の index.mjs から使う）。読むときに部品ごとのずれ（parts.json の error、mm）まで減らす。
// 腔は外と内の2枚の袋（pieces: 袋ごとの三角形の数）。すき間の狭い所で2枚の点が重なり、まとめて減らすとそこが「つなぎ目」として
// 動かなくなるので、1枚ずつ、その袋の点だけを渡して減らす（袋の点は続いた範囲にある）。開いた縁は動かさない。
import fs from "node:fs";
import path from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import { vertexNormals } from "./read.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) }。parts.json が無ければ空（語がこの部品を使っていれば build-models が止まる） */
export async function loadBinParts(json, bin, what, howTo) {
  if (!fs.existsSync(json) || !fs.existsSync(bin)) {
    console.warn(`${path.relative(ROOT, json)} がありません（${what}）。${howTo} で作ります`);
    return { names: new Map(), has: () => false, mesh: () => null };
  }
  await MeshoptSimplifier.ready;
  const { parts } = JSON.parse(fs.readFileSync(json, "utf8"));
  const byId = new Map(parts.map((p) => [p.id, p]));
  let data = null;
  const cache = new Map();
  const mesh = (id) => {
    if (cache.has(id)) return cache.get(id);
    const part = byId.get(id);
    data ??= fs.readFileSync(bin);
    const [po, pn] = part.positions;
    const [io, ina] = part.indices;
    const full = new Float32Array(data.buffer.slice(data.byteOffset + po, data.byteOffset + po + pn * 4));
    const source = new Uint32Array(data.buffer.slice(data.byteOffset + io, data.byteOffset + io + ina * 4));
    const lists = [];
    let start = 0;
    for (const n of part.pieces ?? [ina / 3]) {
      const piece = source.subarray(start * 3, (start + n) * 3);
      let v0 = Infinity, v1 = -1;
      for (const i of piece) { v0 = Math.min(v0, i); v1 = Math.max(v1, i); }
      const local = piece.map((i) => i - v0);
      const [s] = MeshoptSimplifier.simplify(local, full.subarray(v0 * 3, (v1 + 1) * 3), 3, 0, part.error / 1000, ["ErrorAbsolute", "LockBorder"]);
      lists.push(s.map((i) => i + v0));
      start += n;
    }
    const simple = new Uint32Array(lists.reduce((sum, l) => sum + l.length, 0));
    lists.reduce((at, l) => (simple.set(l, at), at + l.length), 0);
    const [remap, count] = MeshoptSimplifier.compactMesh(simple);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) positions.set(full.subarray(i * 3, i * 3 + 3), remap[i] * 3);
    const indices = new Uint32Array(simple);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], positions[i]);
    }
    const result = { name: part.name, positions, normals: vertexNormals(positions, indices), indices, bounds: [lo, hi] };
    cache.set(id, result);
    return result;
  };
  return { names: new Map(parts.map((p) => [p.id, p.name])), has: (id) => byId.has(id), mesh };
}
