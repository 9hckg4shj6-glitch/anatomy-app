// HRA の女性の体（united-female）から、女性の骨盤の器官・靱帯・血管と乳房、それを BodyParts3D の体に合わせる手がかり
// （骨盤の骨・腰椎・大腿骨・膀胱・直腸・尿管・胸骨・胸椎）と、女性の体の S状結腸の元（S状結腸・下行結腸）を取り出して
// data-raw/female/hra.json に書く（scripts/female/build.mjs が読む）。
// united-female の GLB は約370MB あるので、1回だけ読んで要る部品を小さく保存する。
// 使い方: node scripts/female/export.mjs [--fetch]（--fetch は HRA の CDN から data-raw/hra-f/ に GLB を落とす）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { HRA_DIR, ROOT, SOURCES, readHra, sourceUrl } from "./hra.mjs";

const OUT = path.join(ROOT, "data-raw/female");

if (process.argv.includes("--fetch")) {
  fs.mkdirSync(HRA_DIR, { recursive: true });
  for (const s of SOURCES) {
    const file = path.join(HRA_DIR, s.file);
    if (fs.existsSync(file) && fs.statSync(file).size > 0) continue;
    console.log(`落とす: ${sourceUrl(s)}`);
    execFileSync("curl", ["-fSL", sourceUrl(s), "-o", file], { stdio: "inherit" });
  }
}

// 女性の骨盤の器官と靱帯・血管
const FEMALE = /^VH_F_(left_ovary|right_ovary|uterine_tube_infundibulum_[LR]|fibria_of_uterine_tube_[LR]|ampulla_of_uterine_tube_[LR]|isthmus_of_fallopian_tube_[LR]|abdominal_ostium_of_uterine_tube(_[LR])?|fundus_of_uterus|body_of_uterus|anterior_wall_of_uterus|posterior_wall_of_uterus|lower_uterine_segment|cornua|cervix|internal_cervical_os|external_cervical_os|cervicovaginal_junction|vagina|broad_ligament|mesosalpinx(_[LR])?|mesovarium_[LR]|ovarian_ligament_[LR]|suspensory_ligament_of_ovary(_[LR])?|(left|right)_round_ligament_of_uterus|(left|right)_cardinal_ligament_of_uterus|(left|right)_uterosacral_ligament|uterovesical_pouch|(left|right)_uterine_artery|(left|right)_uterine_vein)$/;
// 乳房（左右）
const BREAST = /^VH_F_(fat|mammary_lobes|suspensory_ligaments|main_lactiferous_ducts|areola|main_lactiferous_sinuses|nipple|areolar_tubercles)_[LR]$/;
// 合わせる手がかり
const ANCHOR = /^VH_F_(sacrum|coccyx|(ilium|ischium|pubis)_compact_bone_[LR]|lumbar_vertebra_[3-6]|femur_[LR]|fundus_of_urinary_bladder_(base|dome)|rectum|sigmoid_colon|descending_colon|(left|right)_ureter|sternum|manubrium|thoracic_vertebra_([1-9]|1[0-2]))$/;

const nodes = await readHra("3d-vh-f-united.glb", (name) => FEMALE.test(name) || BREAST.test(name) || ANCHOR.test(name));
// 坐骨と恥骨は united-female に無いので、同じ座標の骨盤（pelvis-female）から足す
for (const [name, m] of await readHra("3d-vh-f-pelvis.glb", (name) => ANCHOR.test(name))) if (!nodes.has(name)) nodes.set(name, m);
const round = (a) => Array.from(a, (v) => +v.toFixed(6));
const out = {};
for (const [name, m] of [...nodes].sort(([a], [b]) => a.localeCompare(b))) {
  out[name] = { positions: round(m.positions), indices: Array.from(m.indices) };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  console.log(name.padEnd(48), String(m.indices.length / 3).padStart(7), lo.map((x) => (x * 1000).toFixed(0)).join(","), "→", hi.map((x) => (x * 1000).toFixed(0)).join(","));
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "hra.json"), JSON.stringify(out));
console.log(`${Object.keys(out).length} 部品 → data-raw/female/hra.json`);
