// BodyParts3D（と NasalSeg）の形だけから作った部品（緻密なモデル その3）を、BodyParts3D の部品として使えるようにする
// （scripts/build-models.mjs の readElements から使う。CC BY 4.0 のまま BodyParts3D の GLB に入る）。
// - 眼球の中（EY_…、scripts/eye/）: 瞳孔・後眼房・黄斑・中心窩・視神経円板
// - 喉頭の中（LX_…、scripts/larynx/）: 声帯ひだ・前庭ひだ・声門裂・喉頭室・声門下腔
// - 鼻中隔と硬口蓋（PL_…、scripts/palate/）: 鼻中隔・硬口蓋の粘膜と、それを除いた上の歯肉
// - 手の種子骨（SH_…、scripts/sesamoid/hand.mjs）: 母指の中手指節関節の手のひら側の2個（模式の楕円体）
// - 第3大臼歯・爪・烏口肩峰靱帯・肘頭皮下包・関節軟骨・大腿四頭筋腱（XB_…、scripts/more-shapes/。模型とピンの欠け 段階3 その5）
// - 膀胱の中と壁を貫く尿管（XB_urinary_bladder など、scripts/bladder/。模型とピンの欠け 段階4 その1）
// - 長骨の中（BI_…、scripts/bone-inside/。骨学の学習「骨の形と内部構造」）: 左右の大腿骨の緻密質・海綿質・骨髄腔・骨端線・骨膜（模式）
// - 女性の骨盤の器官・靱帯・血管・S状結腸と乳房（FM_…、scripts/female/。模型とピンの欠け 段階5）。HuBMAP の Human Reference Atlas（CC BY 4.0）の形を
//   BodyParts3D の体に合わせたもの。アプリでは女性の体のときだけ出す（index.json の sex）
// - 黒質（NG_…、scripts/midbrain/）: BodyParts3D の大脳脚底と被蓋の境から作った板
// BodyParts3D の部品と同じ名前の部品（上の歯肉・眼球の中で切りそろえた視神経）は、その名前の BodyParts3D の部品をすべて置きかえる（readElements）。
// 作り直し方: node scripts/<eye|larynx|palate>/export.mjs && python3 scripts/<eye|larynx|palate>/<eye|larynx|palate>.py、手の種子骨は node scripts/sesamoid/hand.mjs、
// XB_ は node scripts/more-shapes/export.mjs && python3 scripts/more-shapes/more_shapes.py
// ボクセルから作った面は点が多いので、読むときに ERROR（m）のずれまで減らす。
import fs from "node:fs";
import path from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import { vertexNormals } from "../za/read.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SETS = [
  { file: "data-raw/eye/parts.json", error: 0.00002, nerve: 0.00006 },
  { file: "data-raw/larynx/parts.json", error: 0.00004 },
  { file: "data-raw/palate/parts.json", error: 0.00008 },
  { file: "data-raw/sesamoid/parts.json", error: 0.00002 },
  // 部品ごとのずれ（error、m）は parts.json に書く
  { file: "data-raw/more-shapes/made.json", error: 0.00005 },
  // 部品ごとのずれ（error）は parts.json に書く。作り直し方: node scripts/female/export.mjs && node scripts/female/build.mjs
  { file: "data-raw/female/parts.json", error: 0.0001 },
  // 外陰部・子宮腔・子宮内膜・直腸子宮窩・乳房後隙（部品ごとのずれは shapes.json に書く）。作り直し方: node scripts/female/shapes-export.mjs && python3 scripts/female/shapes.py
  { file: "data-raw/female/shapes.json", error: 0.00005 },
  // 膀胱の中（排尿筋＝膀胱の壁・膀胱三角・尿管口・内尿道口・内尿道括約筋）と、壁を貫く尿管の終わり（模型とピンの欠け 段階4 その1）。
  // "Urinary bladder"・"Right ureter"・"Left ureter" は同じ名前の BodyParts3D の部品を置きかえる。作り直し方: node scripts/bladder/export.mjs && python3 scripts/bladder/bladder.py
  { file: "data-raw/bladder/parts.json", error: 0.00003 },
  // 長骨の中（大腿骨の緻密質・海綿質・骨髄腔・骨端線・骨膜。部品ごとのずれは parts.json に書く）。
  // 作り直し方: node scripts/bone-inside/export.mjs && python3 scripts/bone-inside/bone_inside.py
  { file: "data-raw/bone-inside/parts.json", error: 0.0001 },
  // 黒質（NG_…、scripts/midbrain/）。作り直し方: node scripts/areas/export.mjs && python3 scripts/midbrain/nigra.py
  { file: "data-raw/midbrain/parts.json", error: 0.00003 },
  // 口の軟らかい部分（MO_…、scripts/mouth/。docs/口の模型.md）: 歯肉・硬口蓋の粘膜・軟口蓋・口蓋垂・口蓋弓・口蓋扁桃・口唇・舌。
  // BodyParts3D の舌・口唇・下の歯肉と、scripts/palate/ の硬口蓋・上の歯肉を同じ名前で置きかえる。NO_MOUTH=1 で置きかえない（元の形を書き出すとき）。
  // 作り直し方: node scripts/mouth/export.mjs && python3 scripts/mouth/mouth.py
  ...(process.env.NO_MOUTH ? [] : [{ file: "data-raw/mouth/parts.json", error: 0.00003 }]),
];
/** GLB に書くときの形の減らし方（m）。眼の板と喉頭の粘膜は薄いので、系統の決まり（0.1mm）より細かくする。ほかは null */
export function madeDetail(id) {
  if (id.startsWith("EY_optic_nerve")) return null;
  if (id.startsWith("EY_")) return 0.00002;
  if (id.startsWith("LX_")) return 0.00003;
  // 手の種子骨は直径 4mm ほどの楕円体なので、骨格の決まり（0.1mm）で減らすと角張る
  if (id.startsWith("SH_")) return 0.00002;
  // 口: 歯肉の縁・口蓋のひだ・舌乳頭（高さ 0.3〜0.5mm）を残す
  if (id.startsWith("MO_")) return 0.00004;
  if (id.startsWith("NG_")) return 0.00004;
  // 爪の各部は厚さ 0.1〜0.6mm の層なので、系統の決まりで減らすと層が重なる
  if (/^XB_(nail|lunula|eponychium)/.test(id)) return 0.00001;
  return null;
}

let ready = false;
MeshoptSimplifier.ready.then(() => { ready = true; });
let parts = null;
function read() {
  if (parts !== null) return parts;
  parts = [];
  for (const set of SETS) {
    const file = path.join(ROOT, set.file);
    if (!fs.existsSync(file)) {
      console.warn(`${set.file} がありません（緻密なモデル その3）。scripts/made/index.mjs の作り直し方で作ります`);
      continue;
    }
    const added = JSON.parse(fs.readFileSync(file, "utf8")).parts;
    // あとの組に同じ名前の部品があれば、前の組の部品を置きかえる
    const names = new Set(added.map((p) => p.name.toLowerCase()));
    parts = parts.filter((p) => !names.has(p.name.toLowerCase()));
    for (const p of added) parts.push({ ...p, error: p.id.startsWith("EY_optic_nerve") ? set.nerve : p.error ?? set.error });
  }
  return parts;
}

/** 部品ID → 名前（parts.json が無ければその分は空） */
export function madeNames() {
  return new Map(read().map((p) => [p.id, p.name]));
}

/** 部品ID → 形（{ name, positions, normals, indices, bounds }。m） */
export function loadMade() {
  const byId = new Map(read().map((p) => [p.id, p]));
  const cache = new Map();
  return (id) => {
    if (cache.has(id)) return cache.get(id);
    const part = byId.get(id);
    if (!part) throw new Error(`部品 ${id} がありません`);
    const full = new Float32Array(part.positions);
    let positions = full;
    let indices = new Uint32Array(part.indices);
    if (ready) {
      const [simple] = MeshoptSimplifier.simplify(indices, full, 3, 0, part.error, ["ErrorAbsolute"]);
      const [remap, count] = MeshoptSimplifier.compactMesh(simple);
      positions = new Float32Array(count * 3);
      for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) positions.set(full.subarray(i * 3, i * 3 + 3), remap[i] * 3);
      indices = new Uint32Array(simple);
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], positions[i]);
    }
    const result = { name: part.name, positions, normals: vertexNormals(positions, indices), indices, bounds: [lo, hi] };
    cache.set(id, result);
    return result;
  };
}
