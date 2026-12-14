// 女性の体の残りの形（模型とピンの欠け 段階5 その2）を作るための、BodyParts3D の元の形を書き出す（scripts/female/shapes.py が読む）。
// - 外陰部と皮膚の陰部: 寛骨（恥骨弓）・陰茎海綿体（男性の陰茎脚の位置＝女性の陰核脚の位置）・直腸・外肛門括約筋・肛門挙筋・
//   精巣・精巣上体・尿道海綿体・亀頭（男性の皮膚の陰茎と陰嚢の所を見分ける）
// - 直腸子宮窩: 直腸・S状結腸・膀胱
// - 乳房後隙: 胸壁（大胸筋・肋骨・肋軟骨・胸骨・前鋸筋・外肋間筋）
// 女性の器官（data-raw/female/parts.json）と皮膚（data-raw/female/skin-base.json）は scripts/female/build.mjs が書いたものを shapes.py がじかに読む。
// BodyParts3D の形だけを使うので、作った形も CC BY 4.0 のまま BodyParts3D の GLB に入る（scripts/made/index.mjs）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/female/shapes-input.json
// 使い方: node scripts/female/shapes-export.mjs（そのあと python3 scripts/female/shapes.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/female");

export const GROUPS = {
  hip: ["hip-bone"],
  cavernosum: ["corpus-cavernosum"],
  rectum: ["rectum"],
  sigmoid: ["sigmoid-colon"],
  bladder: ["urinary-bladder"],
  eas: ["external-anal-sphincter"],
  levator: ["puborectalis", "pubococcygeus", "iliococcygeus"],
  // 男性の陰茎・陰嚢の中身（皮膚の陰部を作り直すとき、ここから離れた腿の形は残す）
  genital: ["testis", "epididymis", "corpus-spongiosum", "glans-penis"],
  wall: ["pectoralis-major", "ribs", "costal-cartilages", "sternum", "serratus-anterior", "external-intercostal"],
};
export const PINS = ["anus", "perineal-body"];

await loadDb();
const { resolved, elementNames, mesh } = db();
const plain = (id) => {
  const m = mesh(id);
  return { id, name: elementNames.get(id), positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const out = {};
for (const [group, terms] of Object.entries(GROUPS)) {
  out[group] = [...new Set(terms.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids) throw new Error(`語 ${t} がありません`);
    // BodyParts3D の部品だけ（骨の付着面などの子の部品も除く）
    return ids.filter((id) => /^FJ/.test(id) && !/muscle[oe]\d*$/.test(elementNames.get(id) ?? ""));
  }))].map(plain);
  if (!out[group].length) throw new Error(`${group} の BodyParts3D の部品がありません`);
}
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
out.pins = Object.fromEntries(PINS.map((p) => {
  if (!pins[p]) throw new Error(`ピン ${p} がありません`);
  return [p, pins[p].at];
}));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "shapes-input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) {
  if (k === "pins") continue;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of v) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  console.log(k.padEnd(12), String(v.length).padStart(3), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","), v.map((m) => `${m.name}(${m.positions.length / 3})`).slice(0, 3).join(", "));
}
