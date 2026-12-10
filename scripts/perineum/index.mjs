// 会陰と骨盤の浅い筋・肛門管・内肛門括約筋・坐骨肛門窩・肛門尾骨靱帯・外尿道括約筋・尿道球腺と、陰嚢・陰茎包皮・精巣挙筋・精巣鞘膜の形を、
// Z-Anatomy の部品として使えるようにする（scripts/za/index.mjs の loadZa から使う。部品ID は ZG_…、名前は "anal canal"・
// "right ischiocavernosus" のように Z-Anatomy に無い名前）。
// 形は scripts/perineum/perineum.py が data-raw/perineum/parts.json と parts.bin に書く（Z-Anatomy の精索と
// BodyParts3D の骨盤の器官の位置をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。作り直し方:
//   node scripts/perineum/export.mjs && python3 scripts/perineum/perineum.py
// 0.5mm のボクセルから作った面は点が多いので、読むときに部品ごとのずれ（parts.json の error、mm）まで減らす。
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const PERINEUM_PARTS = path.join(ROOT, "data-raw/perineum/parts.json");
const BIN = path.join(ROOT, "data-raw/perineum/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadPerineum() {
  return loadBinParts(PERINEUM_PARTS, BIN, "会陰と陰嚢", "node scripts/perineum/export.mjs と python3 scripts/perineum/perineum.py");
}
