// 脳と脊髄の膜（硬膜・硬膜下腔・くも膜・くも膜下腔・軟膜・くも膜顆粒）と、嗅神経（I）を分けた嗅球・嗅索・嗅糸の形を、
// Z-Anatomy の部品として使えるようにする（scripts/za/index.mjs の loadZa から使う。部品ID は ZM_…、
// 名前は "cranial dura mater"・"right olfactory bulb" のように Z-Anatomy に無い名前）。
// 形は scripts/meninges/meninges.py が data-raw/meninges/parts.json と parts.bin に書く（大脳鎌・小脳テント・静脈洞・脊髄・嗅神経など
// Z-Anatomy の形をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。作り直し方:
//   node scripts/meninges/export.mjs && python3 scripts/meninges/meninges.py
// 0.5mm のボクセルから作った面は点がとても多い（頭の膜は百万点ほど）ので、読むときに部品ごとのずれ（parts.json の error、mm）まで減らす
// （頭の膜は 0.35〜0.45mm、脊髄は 0.2mm、嗅神経は 0.03mm。大後頭孔の高さで頭と脊髄の膜が開いた縁で合わさるので、縁は動かさない）。
import fs from "node:fs";
import path from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import { vertexNormals } from "../za/read.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const MENINGES_PARTS = path.join(ROOT, "data-raw/meninges/parts.json");
const BIN = path.join(ROOT, "data-raw/meninges/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) }。parts.json が無ければ空（語がこの部品を使っていれば build-models が止まる） */
export async function loadMeninges() {
  if (!fs.existsSync(MENINGES_PARTS) || !fs.existsSync(BIN)) {
    console.warn(`${path.relative(ROOT, MENINGES_PARTS)} がありません（脳と脊髄の膜・嗅球・嗅索）。node scripts/meninges/export.mjs と python3 scripts/meninges/meninges.py で作ります`);
    return { names: new Map(), has: () => false, mesh: () => null };
  }
  await MeshoptSimplifier.ready;
  const { parts } = JSON.parse(fs.readFileSync(MENINGES_PARTS, "utf8"));
  const byId = new Map(parts.map((p) => [p.id, p]));
  let bin = null;
  const cache = new Map();
  const mesh = (id) => {
    if (cache.has(id)) return cache.get(id);
    const part = byId.get(id);
    bin ??= fs.readFileSync(BIN);
    const [po, pn] = part.positions;
    const [io, ina] = part.indices;
    const full = new Float32Array(bin.buffer.slice(bin.byteOffset + po, bin.byteOffset + po + pn * 4));
    const source = new Uint32Array(bin.buffer.slice(bin.byteOffset + io, bin.byteOffset + io + ina * 4));
    // 腔は外と内の2枚の袋（pieces）。すき間の狭い所で2枚の点が重なり、まとめて減らすとそこが「つなぎ目」として動かなくなるので、
    // 1枚ずつ、その袋の点だけを渡して減らす（袋の点は続いた範囲にある）
    const lists = [];
    let start = 0;
    for (const n of part.pieces) {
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
