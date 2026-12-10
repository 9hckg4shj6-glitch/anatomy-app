// 口腔前庭・固有口腔・口蓋舌弓・口蓋咽頭弓・扁桃窩の口蓋扁桃・咽頭扁桃・舌扁桃の形を、Z-Anatomy の部品として使えるようにする
// （scripts/za/index.mjs の loadZa から使う。部品ID は ZO_…、名前は "oral vestibule"・"right palatoglossal arch" のように Z-Anatomy に無い名前）。
// 形は scripts/oral/oral.py が data-raw/oral/parts.json と parts.bin に書く（Z-Anatomy の軟口蓋・頬筋・咽頭の形をもとにするので
// CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。作り直し方:
//   node scripts/oral/export.mjs && python3 scripts/oral/oral.py
// 0.5mm のボクセルから作った面は点が多いので、読むときに部品ごとのずれ（parts.json の error、mm）まで減らす。
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const ORAL_PARTS = path.join(ROOT, "data-raw/oral/parts.json");
const BIN = path.join(ROOT, "data-raw/oral/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadOral() {
  return loadBinParts(ORAL_PARTS, BIN, "口腔と扁桃", "node scripts/oral/export.mjs と python3 scripts/oral/oral.py");
}
