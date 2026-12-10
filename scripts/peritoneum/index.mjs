// 腹膜（壁側腹膜・臓側腹膜）・腹膜腔（網嚢・網嚢孔・肝腎陥凹）・肝十二指腸間膜の形を、Z-Anatomy の部品として使えるようにする
// （scripts/za/index.mjs の loadZa から使う。部品ID は ZR_…、名前は "parietal peritoneum" のように Z-Anatomy に無い名前）。
// 形は scripts/peritoneum/peritoneum.py が data-raw/peritoneum/parts.json と parts.bin に書く（Z-Anatomy の腹壁の筋・大網・小網・
// 横行結腸間膜をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。作り直し方:
//   node scripts/peritoneum/export.mjs && python3 scripts/peritoneum/peritoneum.py
// 1.5mm のボクセルから作った面は点が多いので、読むときに部品ごとのずれ（parts.json の error、mm）まで減らす。
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const PERITONEUM_PARTS = path.join(ROOT, "data-raw/peritoneum/parts.json");
const BIN = path.join(ROOT, "data-raw/peritoneum/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadPeritoneum() {
  return loadBinParts(PERITONEUM_PARTS, BIN, "腹膜と腹膜腔", "node scripts/peritoneum/export.mjs と python3 scripts/peritoneum/peritoneum.py");
}
