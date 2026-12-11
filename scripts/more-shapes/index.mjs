// 段階3 その5 の形のうち、Z-Anatomy の形を使って作った部品（鼡径三角・深鼡径輪・大腿輪・裂孔靱帯・腎傍脂肪体）を、
// Z-Anatomy の部品として使えるようにする（scripts/za/index.mjs の loadZa から使う。部品ID は ZX_…）。
// 形は scripts/more-shapes/more_shapes.py が data-raw/more-shapes/parts.json と parts.bin に書く（Z-Anatomy の鼡径靱帯・横筋筋膜・腹直筋・
// 腎筋膜の位置をもとにするので CC BY-SA 4.0 として Z-Anatomy の GLB に入れる）。BodyParts3D だけから作った部品（XB_…）は scripts/made/index.mjs が読む。
// 作り直し方: node scripts/more-shapes/export.mjs && python3 scripts/more-shapes/more_shapes.py
import path from "node:path";
import { loadBinParts } from "../za/bin-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const MORE_PARTS = path.join(ROOT, "data-raw/more-shapes/parts.json");
const BIN = path.join(ROOT, "data-raw/more-shapes/parts.bin");

/** 返り値: { names: 部品ID → 名前, has(id), mesh(id) } */
export function loadMoreShapes() {
  return loadBinParts(MORE_PARTS, BIN, "鼡径部と腎傍脂肪体", "node scripts/more-shapes/export.mjs と python3 scripts/more-shapes/more_shapes.py");
}

/**
 * 局所解剖の語だけが使う部品（鼡径部の4語）を入れる系統の GLB（scripts/build-models.mjs。局所解剖は GLB を持たない）。
 * 鼡径靱帯・横筋筋膜と同じ筋系の GLB に入れる（局所解剖の場面は筋系を読み込む。src/ui/context.ts の sceneFor）
 */
export function moreShapesSystems() {
  const out = new Map();
  for (const side of ["right", "left"]) {
    for (const name of ["inguinal triangle", "lacunar ligament", "deep inguinal ring", "femoral ring"]) out.set(`ZX_${side}_${name.replace(/ /g, "_")}`, "muscular");
  }
  return out;
}
