// 脳と脊髄の膜（硬膜・硬膜下腔・くも膜・くも膜下腔・軟膜・くも膜顆粒）と、嗅神経（I）を分けた嗅球・嗅索・嗅糸の形を、
// Z-Anatomy の部品として使えるようにする（scripts/za/index.mjs の loadZa から使う。部品ID は ZM_…、
// 名前は "cranial dura mater"・"right olfactory bulb" のように Z-Anatomy に無い名前）。
// 形は scripts/meninges/meninges.py が data-raw/meninges/parts.json と parts.bin に書く（大脳鎌・小脳テント・静脈洞・脊髄・嗅神経など
// Z-Anatomy の形をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。作り直し方:
//   node scripts/meninges/export.mjs && python3 scripts/meninges/meninges.py
// 0.5mm のボクセルから作った面は点がとても多い（頭の膜は百万点ほど）ので、読むときに部品ごとのずれ（parts.json の error、mm）まで減らす
// （頭の膜は 0.35〜0.45mm、脊髄は 0.2mm、嗅神経は 0.03mm。大後頭孔の高さで頭と脊髄の膜が開いた縁で合わさるので、縁は動かさない）。
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const MENINGES_PARTS = path.join(ROOT, "data-raw/meninges/parts.json");
const BIN = path.join(ROOT, "data-raw/meninges/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadMeninges() {
  return loadBinParts(MENINGES_PARTS, BIN, "脳と脊髄の膜・嗅球・嗅索", "node scripts/meninges/export.mjs と python3 scripts/meninges/meninges.py");
}
