// 口の軟らかい部分（口唇・歯肉・硬口蓋の粘膜・軟口蓋・口蓋垂・口蓋弓・口蓋扁桃・舌）を作り直すための元の形を書き出す（scripts/mouth/mouth.py が読む）。
// 骨・歯・皮膚・筋は動かさない土台として、BodyParts3D の舌と口唇は大きさと位置の元として使う。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/mouth/input.json
// 使い方: node scripts/mouth/export.mjs（そのあと python3 scripts/mouth/mouth.py）
import fs from "node:fs";
import path from "node:path";

process.env.HIRES ??= "1";
process.env.NO_MOUTH = "1"; // 作り直した形で置きかえる前の形を読む
const { db, loadDb } = await import("../pins/geometry.mjs");
const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/mouth");

const TERMS = {
  mandible: ["mandible"],
  maxilla: ["maxilla", "palatine-bone"],
  orbicularis: ["orbicularis-oris"],
  constrictor: ["superior-pharyngeal-constrictor"],
  epiglottis: ["epiglottis"],
  oro: ["oropharynx"],
  oral: ["oral-cavity"],
};
const NAMES = { gingivaLower: /^Gingiva of lower jaw$/, tongue: /^Tongue$/, lip: /^Lip$/, teeth: /secondary .*tooth$/, skin: /^Skin$/ };

await loadDb({ za: true });
const { resolved, elementNames, mesh } = db();
const plain = (id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const out = {};
for (const [group, terms] of Object.entries(TERMS)) {
  out[group] = [...new Set(terms.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids) throw new Error(`語 ${t} がありません`);
    return ids.filter((id) => !/muscle[oe]\d*$/.test(elementNames.get(id) ?? ""));
  }))].map(plain);
}
for (const [group, re] of Object.entries(NAMES)) {
  out[group] = [...elementNames].filter(([id, name]) => re.test(name ?? "") && !id.startsWith("ZA_")).map(([id]) => plain(id));
  if (!out[group].length) throw new Error(`部品 ${group} がありません`);
}
// 皮膚は口のまわりだけ
for (const m of out.skin) {
  const p = m.positions, keep = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => m.indices[t + k] * 3);
    const y = (p[v[0] + 1] + p[v[1] + 1] + p[v[2] + 1]) / 3, z = (p[v[0] + 2] + p[v[1] + 2] + p[v[2] + 2]) / 3;
    if (y > 1.415 && y < 1.5 && z > 0.13) keep.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
  }
  m.indices = keep;
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(12), String(v.length).padStart(3), v.map((m) => `${m.name}(${m.positions.length / 3})`).slice(0, 4).join(", "));
