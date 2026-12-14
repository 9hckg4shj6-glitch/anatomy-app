// 膀胱の中（排尿筋・膀胱三角・尿管口・内尿道口・内尿道括約筋）を作るための元の形を書き出す（scripts/bladder/bladder.py が読む）。
// - BodyParts3D: 膀胱・尿管・尿道（男性）・前立腺・精嚢・精管。膀胱の外の面はそのまま使い、中をくりぬいて壁にする。
// - 女性の尿道（FM_urethra、scripts/female/。膀胱の下の端から始まる模式の管）。
// - HuBMAP の Human Reference Atlas（HRA、CC BY 4.0）の男性の膀胱（v1.2）: 膀胱底・膀胱の上の部分・膀胱三角・左右の尿管口・膀胱頚の平滑筋。
//   膀胱の形を BodyParts3D の膀胱に ICP で合わせ（scripts/za/warp.mjs）、同じ変換で膀胱三角・尿管口・膀胱頚を動かす（bladder.py が置き場の目安にする）。
// - ピン: 膀胱頚・膀胱底・前立腺部（尿道）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/bladder/input.json
// 使い方: node scripts/bladder/export.mjs [--fetch]（--fetch は HRA の男性の膀胱を data-raw/hra-f/ に落とす。そのあと python3 scripts/bladder/bladder.py）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { db, loadDb } from "../pins/geometry.mjs";
import { HRA_DIR, readHra } from "../female/hra.mjs";
import { icp } from "../za/warp.mjs";

process.env.HIRES ??= "1";
// 作った膀胱・尿管（scripts/made/ の XB_…）ではなく、元の BodyParts3D の形を読む
process.env.NO_MADE = "1";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/bladder");
export const HRA_BLADDER = { organ: "urinary-bladder-male", version: "v1.2", file: "3d-vh-m-urinary-bladder.glb" };
const URL = `https://cdn.humanatlas.io/digital-objects/ref-organ/${HRA_BLADDER.organ}/${HRA_BLADDER.version}/assets/${HRA_BLADDER.file}`;
const file = path.join(HRA_DIR, HRA_BLADDER.file);
if (process.argv.includes("--fetch") || !fs.existsSync(file)) {
  fs.mkdirSync(HRA_DIR, { recursive: true });
  console.log(`落とす: ${URL}`);
  execFileSync("curl", ["-fSL", URL, "-o", file], { stdio: "inherit" });
}

const GROUPS = {
  bladder: ["urinary-bladder"],
  ureter: ["ureter"],
  urethra: ["urethra"],
  prostate: ["prostate"],
  vesicle: ["seminal-gland"],
  deferens: ["ductus-deferens"],
};
const PINS = ["neck-of-bladder", "fundus-of-bladder", "prostatic-urethra", "apex-of-bladder"];

await loadDb();
const { elementNames, mesh, resolved } = db();
const plain = (id, positions = mesh(id).positions, indices = mesh(id).indices) =>
  ({ id, name: elementNames.get(id), positions: Array.from(positions, (v) => +v.toFixed(6)), indices: Array.from(indices) });
const out = {};
for (const [group, names] of Object.entries(GROUPS)) {
  out[group] = names.flatMap((t) => {
    const ids = resolved.get(t);
    if (!ids?.length) throw new Error(`語 ${t} がありません`);
    // 女性の体の部品（FM_）は下で別に読む
    return ids.filter((id) => !id.startsWith("FM_")).map((id) => plain(id));
  });
}
// 女性の尿道（女性の体の部品）
const female = JSON.parse(fs.readFileSync(path.join(ROOT, "data-raw/female/parts.json"), "utf8")).parts.find((p) => p.id === "FM_urethra");
out.femaleUrethra = [{ id: female.id, name: female.name, positions: female.positions.map((v) => +v.toFixed(6)), indices: female.indices }];

// HRA の男性の膀胱を BodyParts3D の膀胱に合わせる
const hra = await readHra(file, () => true);
const shell = ["VH_M_fundus_of_urinary_bladder_dome", "VH_M_fundus_of_urinary_bladder_base1"].map((n) => hra.get(n));
const hraShell = Float64Array.from(shell.flatMap((m) => Array.from(m.positions)));
const bpShell = Float64Array.from(out.bladder.flatMap((m) => m.positions));
const { T, rms } = icp(hraShell, bpShell);
const apply = (x, y, z) => [0, 1, 2].map((r) => T[r][0] * x + T[r][1] * y + T[r][2] * z + T[r][3]);
out.hra = {};
for (const [name, m] of hra) {
  const P = [];
  for (let i = 0; i < m.positions.length; i += 3) P.push(...apply(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
  out.hra[name.replace(/^VH_M_/, "")] = { positions: P.map((v) => +v.toFixed(6)), indices: Array.from(m.indices) };
}
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
out.pins = Object.fromEntries(PINS.map((p) => [p, pins[p].at]));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
const box = (P) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); }
  return lo.map((x) => (x * 1000).toFixed(0)).join(",") + " → " + hi.map((x) => (x * 1000).toFixed(0)).join(",");
};
for (const [k, v] of Object.entries(out)) {
  if (k === "pins") continue;
  if (k === "hra") { for (const [n, m] of Object.entries(v)) console.log("hra:" + n.padEnd(40), box(m.positions)); continue; }
  console.log(k.padEnd(14), String(v.length).padStart(3), box(v.flatMap((m) => m.positions)), v.map((m) => `${m.id}:${m.name}(${m.positions.length / 3})`).join(", "));
}
console.log("ICP", (rms * 1000).toFixed(2), "mm", JSON.stringify(T.map((r) => r.map((x) => +x.toFixed(4)))));
