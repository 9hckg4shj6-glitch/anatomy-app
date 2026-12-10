// 会陰と骨盤の浅い筋・肛門管・坐骨肛門窩・陰嚢とその中の膜を作るための元の形を書き出す（scripts/perineum/perineum.py が読む）。
// - 骨: 寛骨・仙骨・尾骨（坐骨枝・坐骨結節・恥骨弓・尾骨の先の位置）。
// - 骨盤底: 肛門挙筋（恥骨直腸筋・恥骨尾骨筋・腸骨尾骨筋）・尾骨筋・外肛門括約筋・内閉鎖筋。
// - 器官: 直腸・膀胱・前立腺・尿道・陰茎（海綿体・亀頭）・精巣・精巣上体・精管・精索。
// - 大殿筋（坐骨肛門窩の後ろの壁）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/perineum/input.json
// 使い方: node scripts/perineum/export.mjs（そのあと python3 scripts/perineum/perineum.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/perineum");

export const GROUPS = {
  hip: ["hip-bone"],
  sacrum: ["sacrum"],
  coccyx: ["coccyx"],
  symphysis: ["pubic-symphysis"],
  puborectalis: ["puborectalis"],
  pubococcygeus: ["pubococcygeus"],
  iliococcygeus: ["iliococcygeus"],
  coccygeus: ["coccygeus"],
  eas: ["external-anal-sphincter"],
  obturator: ["obturator-internus"],
  rectum: ["rectum"],
  bladder: ["urinary-bladder"],
  prostate: ["prostate"],
  urethra: ["urethra"],
  cavernosum: ["corpus-cavernosum"],
  spongiosum: ["corpus-spongiosum"],
  glans: ["glans-penis"],
  testis: ["testis"],
  epididymis: ["epididymis"],
  deferens: ["ductus-deferens"],
  cord: ["spermatic-cord"],
  gluteus: ["gluteus-maximus"],
};
export const PINS = ["anus", "perineal-body", "bulb-of-penis", "crus-of-penis", "ischial-tuberosity", "ischial-spine", "inferior-pubic-ramus",
  "apex-of-prostate", "membranous-urethra", "prostatic-urethra", "perineal-flexure-of-rectum", "external-urethral-orifice", "corona-of-glans",
  "head-of-epididymis", "body-of-epididymis"];

await loadDb({ za: true });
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
    // 骨の付着面などの子の部品（名前に o/e と番号が付く）は除く
    return ids.filter((id) => !/muscle[oe]\d*$/.test(elementNames.get(id) ?? ""));
  }))].map(plain);
}
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
out.pins = Object.fromEntries(PINS.map((p) => {
  if (!pins[p]) throw new Error(`ピン ${p} がありません`);
  return [p, pins[p].at];
}));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) {
  if (k === "pins") continue;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of v) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  console.log(k.padEnd(14), String(v.length).padStart(3), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","), v.map((m) => `${m.name}(${m.positions.length / 3})`).slice(0, 4).join(", "));
}
