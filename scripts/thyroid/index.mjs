// 甲状腺（左右の葉・峡部・錐体葉）の形を、Z-Anatomy の部品として使えるようにする（scripts/za/index.mjs の loadZa から使う。部品ID は ZT_thyroid_gland）。
// 形は scripts/thyroid/thyroid.py が data-raw/thyroid/parts.json と parts.bin に書く。元は TotalSegmentator dataset v3（CC BY 4.0）の CT の甲状腺だが、
// Z-Anatomy の頚動脈・内頚静脈・上皮小体に合わせて形を決めているので、CC BY-SA 4.0 として Z-Anatomy の GLB に入れる。
// Z-Anatomy の甲状腺（ZA_Thyroid_gland。厚さ 3mm ほどの殻の形）は、これで置きかえる。作り直し方:
//   node scripts/thyroid/export.mjs && python3 scripts/thyroid/thyroid.py
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIR = path.join(ROOT, "data-raw/thyroid");
/** 置きかえる Z-Anatomy の部品 */
export const REPLACES = "ZA_Thyroid_gland";

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadThyroid() {
  return loadBinParts(path.join(DIR, "parts.json"), path.join(DIR, "parts.bin"), "甲状腺", "node scripts/thyroid/export.mjs と python3 scripts/thyroid/thyroid.py");
}
