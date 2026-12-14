// HRA の女性の骨盤の器官・靱帯・血管・S状結腸と乳房（data-raw/female/hra.json、scripts/female/export.mjs）を、
// BodyParts3D の体（男性）に合わせて動かし、アプリの部品（FM_…）として data-raw/female/parts.json に書く。
// scripts/made/index.mjs がこれを BodyParts3D の部品として読み、BodyParts3D の GLB に入れる（どちらも CC BY 4.0）。
//
// 合わせ方（scripts/za/warp.mjs と同じ）:
// 1. 骨盤: HRA の仙骨・尾骨・寛骨（腸骨・坐骨・恥骨）・下の腰椎・大腿骨・膀胱・直腸・尿管を、BodyParts3D の同じ形に1組ずつ ICP で合わせる。
//    Visible Human の女性は腰椎が6個あるので、HRA の第6・第5・第4腰椎を BodyParts3D の第5・第4・第3腰椎に合わせる。
// 2. 動かす点は、近くの組の変換を距離で混ぜて動かす（骨と器官の間はなめらかにつながる）。
// 3. 女性の体の S状結腸: 下行結腸の組も足して合わせる（下の「女性の体の S状結腸」）
// 4. 乳房: 胸骨・胸骨柄・胸椎で同じように合わせたあと、乳房の後ろの面が大胸筋の前の面から GAP だけ離れるよう前後にずらす。
// 使い方: node scripts/female/build.mjs [--check]（--check は data-raw/female/check-*.png に確認の絵を描く）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb, makeFrame, render } from "../pins/geometry.mjs";
import { icp, makeWarp } from "../za/warp.mjs";
import { KdTree } from "../za/kdtree.mjs";
import { smooth, tube } from "../paths/tube.mjs";
import { relax, subdivide } from "../surface.mjs";
import { vertexNormals } from "../za/read.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIR = path.join(ROOT, "data-raw/female");
/** 腟の下の端を開く高さ: 内腔の面のいちばん下からこれだけ上（m）。切り口が腟口になる */
const VAGINA_OPEN = 0.0014;
const hra =JSON.parse(fs.readFileSync(path.join(DIR, "hra.json"), "utf8"));
await loadDb();
const { resolved, elementNames, mesh } = db();

const concat = (list) => {
  const positions = [], indices = [];
  for (const m of list) {
    const base = positions.length / 3;
    for (const v of m.positions) positions.push(v);
    for (const i of m.indices) indices.push(base + i);
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
};
const H = (...names) => concat(names.map((n) => {
  if (!hra[n]) throw new Error(`HRA に ${n} がありません`);
  return hra[n];
}));
/** BodyParts3D の語の部品（side: "right" / "left" で片側だけ） */
const B = (termId, side) => {
  let ids = resolved.get(termId);
  if (!ids) throw new Error(`語 ${termId} がありません`);
  if (side) ids = ids.filter((id) => new RegExp(`\\b${side}\\b`, "i").test(elementNames.get(id)));
  if (!ids.length) throw new Error(`語 ${termId} の ${side} の部品がありません`);
  return concat(ids.map((id) => mesh(id)));
};

const PELVIS = [
  ["sacrum", H("VH_F_sacrum"), B("sacrum")],
  ["coccyx", H("VH_F_coccyx"), B("coccyx")],
  ["right hip bone", H("VH_F_ilium_compact_bone_R", "VH_F_ischium_compact_bone_R", "VH_F_pubis_compact_bone_R"), B("hip-bone", "right")],
  ["left hip bone", H("VH_F_ilium_compact_bone_L", "VH_F_ischium_compact_bone_L", "VH_F_pubis_compact_bone_L"), B("hip-bone", "left")],
  ["L5", H("VH_F_lumbar_vertebra_6"), B("fifth-lumbar-vertebra")],
  ["L4", H("VH_F_lumbar_vertebra_5"), B("fourth-lumbar-vertebra")],
  ["L3", H("VH_F_lumbar_vertebra_4"), B("third-lumbar-vertebra")],
  ["right femur", H("VH_F_femur_R"), B("femur", "right")],
  ["left femur", H("VH_F_femur_L"), B("femur", "left")],
  ["bladder", H("VH_F_fundus_of_urinary_bladder_base", "VH_F_fundus_of_urinary_bladder_dome"), B("urinary-bladder")],
  ["rectum", H("VH_F_rectum"), B("rectum")],
];

function fit(list) {
  const pairs = [];
  for (const [name, from, to] of list) {
    const { T, rms } = icp(from.positions, to.positions);
    const scale = Math.cbrt(Math.abs(T[0][0] * (T[1][1] * T[2][2] - T[1][2] * T[2][1]) - T[0][1] * (T[1][0] * T[2][2] - T[1][2] * T[2][0]) + T[0][2] * (T[1][0] * T[2][1] - T[1][1] * T[2][0])));
    console.log(`  ${name.padEnd(16)} rms ${(rms * 1000).toFixed(1)}mm  scale ${scale.toFixed(3)}  move ${T.map((r) => (r[3] * 1000).toFixed(0)).join(",")}`);
    pairs.push({ za: { positions: from.positions }, T, name });
  }
  const warp = makeWarp(pairs, { grid: 0.004 });
  warp.pairs = pairs;
  return warp;
}
console.log("骨盤:");
const pelvisWarp = fit(PELVIS);

// アプリの部品: [ID, 名前（"right"/"left" を入れると左右の語でまとめて引ける）, HRA の部品]。
// HRA の子宮円索は名前の左右が逆（"left" が本人の右、-x）なので、ここで入れかえる
const PARTS = [
  ["FM_ovary_R", "right ovary", ["VH_F_right_ovary"]],
  ["FM_ovary_L", "left ovary", ["VH_F_left_ovary"]],
  ["FM_tube_infundibulum_R", "infundibulum of right uterine tube", ["VH_F_uterine_tube_infundibulum_R"]],
  ["FM_tube_infundibulum_L", "infundibulum of left uterine tube", ["VH_F_uterine_tube_infundibulum_L"]],
  ["FM_tube_fimbriae_R", "fimbriae of right uterine tube", ["VH_F_fibria_of_uterine_tube_R"]],
  ["FM_tube_fimbriae_L", "fimbriae of left uterine tube", ["VH_F_fibria_of_uterine_tube_L"]],
  ["FM_tube_ampulla_R", "ampulla of right uterine tube", ["VH_F_ampulla_of_uterine_tube_R"]],
  ["FM_tube_ampulla_L", "ampulla of left uterine tube", ["VH_F_ampulla_of_uterine_tube_L"]],
  ["FM_tube_isthmus_R", "isthmus of right uterine tube", ["VH_F_isthmus_of_fallopian_tube_R"]],
  ["FM_tube_isthmus_L", "isthmus of left uterine tube", ["VH_F_isthmus_of_fallopian_tube_L"]],
  ["FM_uterus_fundus", "fundus of uterus", ["VH_F_fundus_of_uterus"]],
  ["FM_uterus_body", "body of uterus", ["VH_F_body_of_uterus"]],
  ["FM_uterus_isthmus", "isthmus of uterus", ["VH_F_lower_uterine_segment"]],
  ["FM_uterus_cervix", "cervix of uterus", ["VH_F_cervix"]],
  ["FM_uterus_vaginal_part", "vaginal part of cervix", ["VH_F_cervicovaginal_junction"]],
  ["FM_vagina", "vagina", ["VH_F_vagina"]],
  ["FM_ovarian_ligament_R", "right ligament of ovary", ["VH_F_ovarian_ligament_R"]],
  ["FM_ovarian_ligament_L", "left ligament of ovary", ["VH_F_ovarian_ligament_L"]],
  ["FM_suspensory_ovary_R", "right suspensory ligament of ovary", ["VH_F_suspensory_ligament_of_ovary_R"]],
  ["FM_suspensory_ovary_L", "left suspensory ligament of ovary", ["VH_F_suspensory_ligament_of_ovary_L"]],
  ["FM_round_ligament_R", "right round ligament of uterus", ["VH_F_left_round_ligament_of_uterus"]],
  ["FM_round_ligament_L", "left round ligament of uterus", ["VH_F_right_round_ligament_of_uterus"]],
  ["FM_broad_ligament", "broad ligament of uterus", ["VH_F_broad_ligament"]],
  ["FM_mesosalpinx_R", "right mesosalpinx", ["VH_F_mesosalpinx_R"]],
  ["FM_mesosalpinx_L", "left mesosalpinx", ["VH_F_mesosalpinx_L"]],
  ["FM_mesovarium_R", "right mesovarium", ["VH_F_mesovarium_R"]],
  ["FM_mesovarium_L", "left mesovarium", ["VH_F_mesovarium_L"]],
  ["FM_cardinal_ligament_R", "right cardinal ligament", ["VH_F_right_cardinal_ligament_of_uterus"]],
  ["FM_cardinal_ligament_L", "left cardinal ligament", ["VH_F_left_cardinal_ligament_of_uterus"]],
  ["FM_uterosacral_ligament_R", "right uterosacral ligament", ["VH_F_right_uterosacral_ligament"]],
  ["FM_uterosacral_ligament_L", "left uterosacral ligament", ["VH_F_left_uterosacral_ligament"]],
  ["FM_vesicouterine_pouch", "vesicouterine pouch", ["VH_F_uterovesical_pouch"]],
  ["FM_uterine_artery_R", "right uterine artery", ["VH_F_right_uterine_artery"]],
  ["FM_uterine_artery_L", "left uterine artery", ["VH_F_left_uterine_artery"]],
  ["FM_uterine_vein_R", "right uterine vein", ["VH_F_right_uterine_vein"]],
  ["FM_uterine_vein_L", "left uterine vein", ["VH_F_left_uterine_vein"]],
];
// 乳房（左右）: [HRA の名前の中ほど, 名前の型（{side} に right/left）]
const BREAST = [
  ["fat", "fat of {side} breast"],
  ["mammary_lobes", "lobes of {side} mammary gland"],
  ["suspensory_ligaments", "suspensory ligaments of {side} breast"],
  ["main_lactiferous_ducts", "{side} lactiferous ducts"],
  ["main_lactiferous_sinuses", "{side} lactiferous sinus"],
  ["nipple", "{side} nipple"],
  ["areola", "{side} areola"],
  ["areolar_tubercles", "{side} areolar glands"],
];
for (const [key, name] of BREAST) for (const [s, side] of [["R", "right"], ["L", "left"]]) {
  PARTS.push([`FM_breast_${key}_${s}`, name.replace("{side}", side), [`VH_F_${key}_${s}`], "breast"]);
}

const warpAll = (positions, warp) => {
  const out = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) out.set(warp(positions[i], positions[i + 1], positions[i + 2]), i);
  return out;
};

const parts = [];
for (const [id, name, from, kind] of PARTS) {
  const src = H(...from);
  // 乳房は骨格で動かさず、下で肋骨を目安に置く（HRA の座標のまま）
  const positions = kind === "breast" ? Float64Array.from(src.positions) : warpAll(src.positions, pelvisWarp);
  parts.push({ id, name, kind, positions, indices: src.indices });
}

// 女性の尿道（HRA に無いので模式の管）。膀胱の下の端（内尿道口）から、恥骨結合の後ろ・腟の前の壁にそって前下へ下り、
// 腟口の約 2cm 前（外尿道口）に開く。長さ約 3.5〜4cm・太さ 6mm。腟の前の壁から 1.5mm 離す
{
  const RADIUS = 0.003;
  const bladder = B("urinary-bladder").positions;
  let neck = null;
  for (let i = 0; i < bladder.length; i += 3) if (Math.abs(bladder[i]) < 0.01 && (!neck || bladder[i + 1] < neck[1])) neck = [0, bladder[i + 1], bladder[i + 2]];
  const vagina = parts.find((p) => p.id === "FM_vagina").positions;
  let yLow = Infinity;
  for (let i = 1; i < vagina.length; i += 3) yLow = Math.min(yLow, vagina[i]);
  /** 腟の正中のあたり（|x| < 6mm）の、高さ y でのいちばん前の z */
  const front = (y) => {
    let z = -Infinity;
    for (let i = 0; i < vagina.length; i += 3) if (Math.abs(vagina[i]) < 0.006 && Math.abs(vagina[i + 1] - y) < 0.002) z = Math.max(z, vagina[i + 2]);
    return z;
  };
  const end = [0, yLow + 0.006, front(yLow + 0.006) + 0.014];
  const line = [];
  for (let k = 0; k <= 7; k++) {
    const f = k / 7, y = neck[1] + (end[1] - neck[1]) * f;
    const z = Math.max(neck[2] + (end[2] - neck[2]) * f, front(y) + RADIUS + 0.0015);
    line.push([0, y, z]);
  }
  const shape = tube(smooth(line, 0.001), RADIUS, { around: 14 });
  parts.push({ id: "FM_urethra", name: "female urethra", kind: "pelvis", positions: Float64Array.from(shape.positions), indices: Uint32Array.from(shape.indices) });
  let length = 0;
  for (let k = 1; k < line.length; k++) length += Math.hypot(...line[k].map((v, j) => v - line[k - 1][j]));
  console.log(`女性の尿道: 内尿道口 y ${(neck[1] * 1000).toFixed(0)} z ${(neck[2] * 1000).toFixed(0)} → 外尿道口 y ${(end[1] * 1000).toFixed(0)} z ${(end[2] * 1000).toFixed(0)}、長さ ${(length * 1000).toFixed(0)}mm`);
}

// 女性の体の S状結腸（docs/模型の点検.md）。BodyParts3D の S状結腸（男性）は膀胱の上へ垂れ下がり、女性の体では子宮体と
// 左の卵巣・卵管をのみこむ。HRA の女性の大腸の、下行結腸の下の部分と S状結腸をこの体に合わせて使う（男性の体では BodyParts3D の形）。
// 1. 骨盤の組に、HRA の下行結腸の上の部分 → BodyParts3D の下行結腸の組を足したずらしで動かす（上は下行結腸に沿い、下は直腸に続く）
// 2. BodyParts3D で下行結腸と S状結腸を分ける面（build-models.mjs の CUTS、y = SIGMOID_CUT）の下だけを残す
// 3. 切り口の輪の中心と太さを、BodyParts3D の下行結腸の切り口の輪にそろえる（切り口から SEAM_FALL の所まで、なめらかに弱める）
const SIGMOID_CUT = 0.886, SEAM_FALL = 0.06, SIGMOID_RELAX = 12;
{
  const desc = H("VH_F_descending_colon");
  const pelvisDesc = warpAll(desc.positions, pelvisWarp);
  const upper = [];
  for (let i = 0; i < desc.positions.length; i += 3) if (pelvisDesc[i + 1] > SIGMOID_CUT + 0.044) upper.push(desc.positions[i], desc.positions[i + 1], desc.positions[i + 2]);
  const bpDesc = B("descending-colon").positions;
  const target = [];
  for (let i = 0; i < bpDesc.length; i += 3) if (bpDesc[i + 1] > SIGMOID_CUT + 0.024) target.push(bpDesc[i], bpDesc[i + 1], bpDesc[i + 2]);
  const { T, rms } = icp(Float64Array.from(upper), Float64Array.from(target));
  console.log(`  ${"descending colon".padEnd(16)} rms ${(rms * 1000).toFixed(1)}mm`);
  const colonWarp = makeWarp([...pelvisWarp.pairs, { za: { positions: Float64Array.from(upper) }, T, name: "descending colon" }], { grid: 0.004 });
  const lower = cutAbove({ positions: warpAll(desc.positions, colonWarp), indices: desc.indices }, SIGMOID_CUT);
  const sig = H("VH_F_sigmoid_colon");
  // HRA の形は粗い（三角形の角が立ち、上の縁が平ら）ので、1回細分してならす（SIGMOID_RELAX 回）
  const rough = concat([lower, { positions: warpAll(sig.positions, colonWarp), indices: sig.indices }]);
  const fine = relax(subdivide({ ...rough, normals: vertexNormals(rough.positions, rough.indices) }, 1), SIGMOID_RELAX);
  // HRA の大腸の壁は外の面と内腔の面の2枚。BodyParts3D の腸と同じく外の面（つながった形のうち、いちばん大きいもの）だけにする
  const shape = largestPiece({ positions: Float64Array.from(fine.positions), indices: Uint32Array.from(fine.indices) });
  // 切り口の輪（y = SIGMOID_CUT の点）と BodyParts3D の下行結腸の切り口の輪
  const P = shape.positions;
  const loops = boundaryLoops(shape.indices).map((l) => ({ l, ...ringOf(P, l) }));
  const cutLoops = loops.filter((r) => Math.abs(r.c[1] - SIGMOID_CUT) < 0.003 && r.c[0] > 0.03);
  const top = { ...ringOf(P, cutLoops.flatMap((r) => r.l)), r: Math.max(...cutLoops.map((r) => r.r)) };
  const bpTop = ringOf(bpDesc, [...bpDesc.keys()].filter((i) => i % 3 === 0 && Math.abs(bpDesc[i + 1] - SIGMOID_CUT) < 0.0004 && bpDesc[i] > 0.03).map((i) => i / 3));
  const m1 = bend(P, top, bpTop.c, bpTop.r, SEAM_FALL);
  console.log(`女性の S状結腸 上の端: 輪 ${top.n}点（下行結腸の切り口 ${bpTop.c.map((v) => (v * 1000).toFixed(0)).join(",")}）中心のずれ ${(Math.hypot(...bpTop.c.map((v, j) => v - top.c[j])) * 1000).toFixed(1)}mm・太さ ${(top.r * 1000).toFixed(0)}→${(bpTop.r * 1000).toFixed(0)}mm（最大 ${(m1 * 1000).toFixed(1)}mm 動かす）`);
  // 下の端: HRA の S状結腸の開いた端の輪を、BodyParts3D の直腸の上の端（いちばん上から RECTUM_TOP までの点の中心）へ入れ、
  // 太さをそこの直腸の太さの 0.8 倍にする（開いた端が直腸の中に隠れる）
  const rectum = B("rectum").positions;
  let rTop = -Infinity;
  for (let i = 1; i < rectum.length; i += 3) rTop = Math.max(rTop, rectum[i]);
  const RECTUM_TOP = 0.014;
  const inTop = [...rectum.keys()].filter((i) => i % 3 === 0 && rectum[i + 1] > rTop - RECTUM_TOP).map((i) => i / 3);
  const rect = ringOf(rectum, inTop);
  const low = loops.filter((l) => l.n >= 8).reduce((a, b) => (Math.hypot(...b.c.map((v, j) => v - rect.c[j])) < Math.hypot(...a.c.map((v, j) => v - rect.c[j])) ? b : a));
  low.r = Math.max(...loops.filter((l) => Math.hypot(...l.c.map((v, j) => v - low.c[j])) < 0.005).map((l) => l.r));
  const m2 = bend(P, low, rect.c, rect.r * 0.8, 0.04);
  console.log(`女性の S状結腸 下の端: 輪 ${low.n}点 直腸の上の端（${rect.c.map((v) => (v * 1000).toFixed(0)).join(",")}）まで ${(Math.hypot(...rect.c.map((v, j) => v - low.c[j])) * 1000).toFixed(1)}mm・太さ ${(low.r * 1000).toFixed(0)}→${(rect.r * 800).toFixed(0)}mm（最大 ${(m2 * 1000).toFixed(1)}mm 動かす）`);
  parts.push({ id: "FM_sigmoid_colon", name: "female sigmoid colon", kind: "pelvis", positions: shape.positions, indices: shape.indices });
}

// 乳房の置き方。HRA の Visible Human の女性は 59歳で肥満なので、そのままでは BodyParts3D の体には大きく、垂れている。
// 1. 付け根（脂肪のいちばん後ろの 15% の点）の上下の長さが、鎖骨中線での第2肋骨の下の縁〜第6肋骨の上の縁になるよう、乳頭を中心に縮める（左右で同じ倍率）
// 2. 付け根の中心を、鎖骨中線（鎖骨の中ほどの x）・第4肋骨の高さに動かす（回さない。HRA とアプリは同じ向き）
// 3. 付け根と大胸筋の前の面の距離の中央値が GAP（乳房後隙）になるよう前後にずらす
const GAP = 0.003;
const pec = B("pectoralis-major");
// 胸壁の前の面: 大胸筋・肋骨・肋軟骨・胸骨・前鋸筋の点を 4mm の (x, y) の升に分け、升ごとのいちばん前の z（まわり1升も見る）
const CELL = 0.004;
const wallTop = new Map();
for (const m of [pec, B("ribs"), B("costal-cartilages"), B("sternum"), B("serratus-anterior")]) {
  const p = m.positions;
  for (let i = 0; i < p.length; i += 3) {
    const key = `${Math.floor(p[i] / CELL)},${Math.floor(p[i + 1] / CELL)}`;
    wallTop.set(key, Math.max(wallTop.get(key) ?? -Infinity, p[i + 2]));
  }
}
const wallZ = (x, y) => {
  const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
  let z = -Infinity;
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) z = Math.max(z, wallTop.get(`${i + di},${j + dj}`) ?? -Infinity);
  return z;
};
const sideOf = (s) => (s === "R" ? "right" : "left");
/** 鎖骨中線（鎖骨の左右のはしの中点の x） */
const midclavicular = (s) => {
  const c = B("clavicle", sideOf(s)).positions;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < c.length; i += 3) { lo = Math.min(lo, c[i]); hi = Math.max(hi, c[i]); }
  return (lo + hi) / 2;
};
/** 鎖骨中線での肋骨の前の部分の高さ（x のまわり 8mm・前の半分の点の y の範囲） */
const ribAt = (ord, s, x) => {
  const { resolved: r, elementNames: n } = db();
  const id = r.get("ribs").find((e) => n.get(e).toLowerCase() === `${sideOf(s)} ${ord} rib`);
  const p = mesh(id).positions;
  let zMax = -Infinity;
  for (let i = 2; i < p.length; i += 3) zMax = Math.max(zMax, p[i]);
  const ys = [];
  for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) < 0.008 && p[i + 2] > zMax - 0.06) ys.push(p[i + 1]);
  if (!ys.length) throw new Error(`${sideOf(s)} ${ord} rib が鎖骨中線にありません`);
  return { top: Math.max(...ys), bottom: Math.min(...ys), mid: ys.reduce((a, b) => a + b, 0) / ys.length };
};
const base = (s) => {
  const fat = parts.find((p) => p.id === `FM_breast_fat_${s}`).positions;
  const zs = [];
  for (let i = 2; i < fat.length; i += 3) zs.push(fat[i]);
  const cut = [...zs].sort((a, b) => a - b)[Math.floor(zs.length * 0.15)];
  const pts = [];
  for (let i = 0; i < fat.length; i += 3) if (fat[i + 2] <= cut) pts.push([fat[i], fat[i + 1], fat[i + 2]]);
  const ys = pts.map((p) => p[1]);
  return { pts, height: Math.max(...ys) - Math.min(...ys), center: [0, 1, 2].map((k) => pts.reduce((a, p) => a + p[k], 0) / pts.length) };
};
const target = {};
for (const s of ["R", "L"]) {
  const x = midclavicular(s);
  const second = ribAt("second", s, x), fourth = ribAt("fourth", s, x), fifth = ribAt("fifth", s, x), sixth = ribAt("sixth", s, x);
  target[s] = { x, y: fourth.mid, height: second.bottom - sixth.top, nipple: (fourth.bottom + fifth.top) / 2 };
}
const shrink = ["R", "L"].reduce((a, s) => a + target[s].height / base(s).height, 0) / 2;
console.log(`乳房: 付け根の高さを ${(shrink * 100).toFixed(0)}% に縮める`);
for (const s of ["R", "L"]) {
  const own = parts.filter((p) => p.kind === "breast" && p.id.endsWith(`_${s}`));
  const nipple = parts.find((p) => p.id === `FM_breast_nipple_${s}`).positions;
  const nc = [0, 1, 2].map((k) => { let a = 0; for (let i = k; i < nipple.length; i += 3) a += nipple[i]; return a / (nipple.length / 3); });
  for (const p of own) for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k++) p.positions[i + k] = nc[k] + shrink * (p.positions[i + k] - nc[k]);
  const b0 = base(s);
  // 上下は「付け根の中心を第4肋骨に」と「乳頭を第4肋間に」の真ん中（HRA の乳房は垂れているので、両方は合わない）
  const dx = target[s].x - b0.center[0], dy = ((target[s].y - b0.center[1]) + (target[s].nipple - nc[1])) / 2;
  for (const p of own) for (let i = 0; i < p.positions.length; i += 3) { p.positions[i] += dx; p.positions[i + 1] += dy; }
  // 付け根の点ごとに、その (x, y) での胸壁の前の面との前後の距離。中央値が GAP になるようずらす
  const gaps = base(s).pts.map((q) => q[2] - wallZ(q[0], q[1])).filter(Number.isFinite).sort((a, b) => a - b);
  const dz = GAP - gaps[Math.floor(gaps.length / 2)];
  for (const p of own) for (let i = 2; i < p.positions.length; i += 3) p.positions[i] += dz;
  const bys = base(s).pts.map((q) => q[1]);
  console.log(`乳房 ${s}: 鎖骨中線 x ${(target[s].x * 1000).toFixed(0)}mm、付け根 y ${(Math.min(...bys) * 1000).toFixed(0)}〜${(Math.max(...bys) * 1000).toFixed(0)}（第2肋骨の下〜第6肋骨の上 ${((target[s].y + target[s].height / 2) * 1000).toFixed(0)}〜${((target[s].y - target[s].height / 2) * 1000).toFixed(0)} の目安）、乳頭 y ${((nc[1] + dy) * 1000).toFixed(0)}（第4肋間 ${(target[s].nipple * 1000).toFixed(0)}）、前後に ${(dz * 1000).toFixed(1)}mm`);
}

const round = (a) => Array.from(a, (v) => +v.toFixed(6));
/** 同じ所の点を1つにまとめる（HRA の乳房の中の部品は三角形ごとに別の点なので、このままでは形を減らせない）。つぶれた三角形は捨てる */
function weld(p) {
  const key = new Map(), positions = [], indices = [];
  const map = new Int32Array(p.positions.length / 3);
  for (let i = 0; i < map.length; i++) {
    const k = `${Math.round(p.positions[i * 3] * 1e6)},${Math.round(p.positions[i * 3 + 1] * 1e6)},${Math.round(p.positions[i * 3 + 2] * 1e6)}`;
    if (!key.has(k)) { key.set(k, positions.length / 3); positions.push(p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2]); }
    map[i] = key.get(k);
  }
  for (let t = 0; t < p.indices.length; t += 3) {
    const a = map[p.indices[t]], b = map[p.indices[t + 1]], c = map[p.indices[t + 2]];
    if (a !== b && b !== c && a !== c) indices.push(a, b, c);
  }
  return { ...p, positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}
for (let i = 0; i < parts.length; i++) parts[i] = weld(parts[i]);

/** 辺でつながった形のうち、いちばん広い（点の座標の広がりが大きい）もの */
function largestPiece(m) {
  const n = m.positions.length / 3, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let t = 0; t < m.indices.length; t += 3) for (let k = 0; k < 2; k++) parent[find(m.indices[t + k])] = find(m.indices[t + k + 1]);
  const size = new Map();
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = m.indices[t] * 3, b = m.indices[t + 1] * 3, c = m.indices[t + 2] * 3, P = m.positions;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    const r = find(m.indices[t]);
    size.set(r, (size.get(r) ?? 0) + area);
  }
  const best = [...size].sort((a, b) => b[1] - a[1])[0][0];
  const keep = new Map(), pos = [], idx = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    if (find(m.indices[t]) !== best) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.indices[t + k];
      if (!keep.has(v)) { keep.set(v, pos.length / 3); pos.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]); }
      idx.push(keep.get(v));
    }
  }
  console.log(`  つながった形 ${size.size} のうち面積 ${(size.get(best) * 1e4).toFixed(0)}cm² を残す（ほか ${[...size].filter(([r]) => r !== best).map(([, a]) => (a * 1e4).toFixed(0)).join("・")}cm²）`);
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

/** 点の集まり（輪）の中心・面の向き（ばらつきのいちばん小さい向き）・面の中での平均の半径 */
function ringOf(P, list) {
  const c = [0, 0, 0];
  for (const v of list) for (let j = 0; j < 3; j++) c[j] += P[v * 3 + j] / list.length;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const v of list) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (P[v * 3 + a] - c[a]) * (P[v * 3 + b] - c[b]);
  // いちばん小さい固有値の向き: (C - λmax)… の代わりに、逆べき乗をずらして求める
  let n = [0, 1, 0];
  const tr = C[0][0] + C[1][1] + C[2][2];
  const M = C.map((row, a) => row.map((x, b) => (a === b ? tr : 0) - x)); // tr·I − C は小さい固有値の向きがいちばん大きい
  for (let it = 0; it < 60; it++) {
    const m = [0, 1, 2].map((a) => M[a][0] * n[0] + M[a][1] * n[1] + M[a][2] * n[2]);
    const l = Math.hypot(...m);
    n = m.map((x) => x / l);
  }
  let r = 0;
  for (const v of list) {
    const d = [0, 1, 2].map((j) => P[v * 3 + j] - c[j]);
    const t = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    r += Math.hypot(d[0] - t * n[0], d[1] - t * n[1], d[2] - t * n[2]) / list.length;
  }
  return { c, r, n: list.length, normal: n };
}
/**
 * 輪 ring を中心 to・半径 r へ動かす（輪の面の中で広げる）。輪の軸にそって fall の所まで、なめらかに弱める。
 * 返り値: いちばん大きく動かした量（m）
 */
function bend(P, ring, to, r, fall) {
  const k = r / ring.r, n = ring.normal;
  let moved = 0;
  for (let i = 0; i < P.length; i += 3) {
    const d = [P[i] - ring.c[0], P[i + 1] - ring.c[1], P[i + 2] - ring.c[2]];
    const along = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    // 輪の軸にそって fall まで、軸から輪の半径の2倍まで（管の断面ごとに動き、そばを通るほかの所は動かさない）
    const radial = Math.hypot(d[0] - along * n[0], d[1] - along * n[1], d[2] - along * n[2]);
    const ta = Math.max(0, 1 - Math.abs(along) / fall), tr = Math.max(0, Math.min(1, 2 - radial / ring.r));
    const w = ta * ta * (3 - 2 * ta) * tr * tr * (3 - 2 * tr);
    if (!w) continue;
    const m = [0, 1, 2].map((j) => w * (to[j] - ring.c[j] + (k - 1) * (d[j] - along * n[j])));
    for (let j = 0; j < 3; j++) P[i + j] += m[j];
    moved = Math.max(moved, Math.hypot(...m));
  }
  return moved;
}
/** 一度しか使われない辺をつないだ輪（点の番号の並び） */
function boundaryLoops(I) {
  const count = new Map();
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I[t + k], b = I[t + (k + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const adj = new Map();
  for (const [key, c] of count) {
    if (c !== 1) continue;
    const [a, b] = key.split(",").map(Number);
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b); adj.get(b).push(a);
  }
  const seen = new Set(), out = [];
  for (const s of adj.keys()) {
    if (seen.has(s)) continue;
    const stack = [s], loop = [];
    seen.add(s);
    while (stack.length) {
      const v = stack.pop();
      loop.push(v);
      for (const w of adj.get(v)) if (!seen.has(w)) { seen.add(w); stack.push(w); }
    }
    out.push(loop);
  }
  return out;
}

/** 形の y > yCut の所を平面で切り取る（平面にかかる三角形は分ける。切り口は開いたまま） */
function cutAbove(p, yCut) {
  const P = Array.from(p.positions), I = p.indices;
  const below = (v) => P[v * 3 + 1] <= yCut;
  const cut = new Map();
  const cutVertex = (a, b) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!cut.has(key)) {
      const t = (yCut - P[a * 3 + 1]) / (P[b * 3 + 1] - P[a * 3 + 1]);
      cut.set(key, P.length / 3);
      P.push(P[a * 3] + t * (P[b * 3] - P[a * 3]), yCut, P[a * 3 + 2] + t * (P[b * 3 + 2] - P[a * 3 + 2]));
    }
    return cut.get(key);
  };
  const out = [];
  for (let t = 0; t < I.length; t += 3) {
    const tri = [I[t], I[t + 1], I[t + 2]];
    const keep = tri.map(below);
    const n = keep.filter(Boolean).length;
    if (n === 3) { out.push(...tri); continue; }
    if (n === 0) continue;
    const poly = [];
    for (let k = 0; k < 3; k++) {
      if (keep[k]) poly.push(tri[k]);
      if (keep[k] !== keep[(k + 1) % 3]) poly.push(cutVertex(tri[k], tri[(k + 1) % 3]));
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0], poly[k], poly[k + 1]);
  }
  // 使わない点を除く
  const used = new Map(), pos = [];
  const idx = out.map((v) => {
    if (!used.has(v)) { used.set(v, pos.length / 3); pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
    return used.get(v);
  });
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

/**
 * 形の y < yCut の所を平面で切り取り（平面にかかる三角形は分ける）、切り口にできる外の輪と内の輪のあいだを帯でつなぐ。
 * HRA の腟は下の端が閉じた管（外の面と内腔の面の2枚）なので、下の端を開いて腟口にする（段階5 その2）
 */
function openBelow(p, yCut) {
  const P = Array.from(p.positions), I = p.indices;
  const above = (v) => P[v * 3 + 1] >= yCut;
  const cut = new Map();
  const cutVertex = (a, b) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (!cut.has(k)) {
      const t = (yCut - P[a * 3 + 1]) / (P[b * 3 + 1] - P[a * 3 + 1]);
      cut.set(k, P.length / 3);
      P.push(P[a * 3] + t * (P[b * 3] - P[a * 3]), yCut, P[a * 3 + 2] + t * (P[b * 3 + 2] - P[a * 3 + 2]));
    }
    return cut.get(k);
  };
  const out = [];
  for (let t = 0; t < I.length; t += 3) {
    const tri = [I[t], I[t + 1], I[t + 2]];
    const up = tri.map(above);
    const n = up.filter(Boolean).length;
    if (n === 3) { out.push(...tri); continue; }
    if (n === 0) continue;
    const poly = [];
    for (let k = 0; k < 3; k++) {
      if (up[k]) poly.push(tri[k]);
      if (up[k] !== up[(k + 1) % 3]) poly.push(cutVertex(tri[k], tri[(k + 1) % 3]));
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0], poly[k], poly[k + 1]);
  }
  // 切り口の輪: 一度しか使われない辺のうち、両はしが切り口の点のもの（三角形の向きのまま a→b）
  const onCut = new Set(cut.values());
  const count = new Map();
  for (let t = 0; t < out.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = out[t + k], b = out[t + (k + 1) % 3];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const next = new Map();
  for (let t = 0; t < out.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = out[t + k], b = out[t + (k + 1) % 3];
    if (onCut.has(a) && onCut.has(b) && count.get(a < b ? `${a},${b}` : `${b},${a}`) === 1) next.set(a, b);
  }
  const loops = [];
  const seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [];
    for (let v = s; v !== undefined && !seen.has(v); v = next.get(v)) { seen.add(v); loop.push(v); }
    loops.push(loop);
  }
  const area = (loop) => {
    let a = 0;
    for (let k = 0; k < loop.length; k++) {
      const u = loop[k], w = loop[(k + 1) % loop.length];
      a += P[u * 3] * P[w * 3 + 2] - P[w * 3] * P[u * 3 + 2];
    }
    return a / 2;
  };
  loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  if (loops.length < 2) throw new Error(`腟の切り口の輪が ${loops.length} つしかありません`);
  const [outer, inner] = loops;
  // 内の輪の真ん中のまわりの角度の順（反時計回り）に並べ、角度の進み具合の小さい方から帯の三角形を足す
  const c = [0, 2].map((k) => inner.reduce((s, v) => s + P[v * 3 + k], 0) / inner.length);
  const ordered = (loop) => {
    const l = area(loop) < 0 ? [...loop].reverse() : [...loop];
    const ang = l.map((v) => Math.atan2(P[v * 3 + 2] - c[1], P[v * 3] - c[0]));
    const start = ang.indexOf(Math.min(...ang));
    const r = [...l.slice(start), ...l.slice(0, start)];
    const a0 = Math.atan2(P[r[0] * 3 + 2] - c[1], P[r[0] * 3] - c[0]);
    const progress = r.map((v) => { let a = Math.atan2(P[v * 3 + 2] - c[1], P[v * 3] - c[0]) - a0; while (a < 0) a += 2 * Math.PI; return a; });
    return { r, progress: [...progress, 2 * Math.PI] };
  };
  const o = ordered(outer), n = ordered(inner);
  const rim = [];
  let i = 0, j = 0;
  while (i < o.r.length || j < n.r.length) {
    const oi = o.r[i % o.r.length], nj = n.r[j % n.r.length];
    if (j >= n.r.length || (i < o.r.length && o.progress[i + 1] <= n.progress[j + 1])) { rim.push(oi, o.r[(i + 1) % o.r.length], nj); i++; }
    else { rim.push(oi, n.r[(j + 1) % n.r.length], nj); j++; }
  }
  // 帯は下を向く
  const [a, b, d] = [rim[0], rim[1], rim[2]].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
  const ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
  if (ny > 0) for (let t = 0; t < rim.length; t += 3) [rim[t + 1], rim[t + 2]] = [rim[t + 2], rim[t + 1]];
  console.log(`腟口: y ${(yCut * 1000).toFixed(1)}mm で切り、外の輪 ${outer.length} 点・内の輪 ${inner.length} 点を帯でつないだ`);
  return { ...p, positions: Float64Array.from(P), indices: Uint32Array.from([...out, ...rim]) };
}
{
  const k = parts.findIndex((p) => p.id === "FM_vagina");
  const v = parts[k];
  // 内腔の面のいちばん下より少し上で切る（外の面と内腔の面は2つのつながり。点の少ない方が内腔）
  const N = v.positions.length / 3, root = new Int32Array(N).map((_, q) => q);
  const find = (x) => { while (root[x] !== x) { root[x] = root[root[x]]; x = root[x]; } return x; };
  for (let t = 0; t < v.indices.length; t += 3) { root[find(v.indices[t])] = find(v.indices[t + 1]); root[find(v.indices[t + 2])] = find(v.indices[t + 1]); }
  const shells = new Map();
  for (let q = 0; q < N; q++) {
    const r = find(q);
    const s = shells.get(r) ?? { n: 0, low: Infinity };
    s.n++; s.low = Math.min(s.low, v.positions[q * 3 + 1]);
    shells.set(r, s);
  }
  const lumen = [...shells.values()].sort((a, b) => a.n - b.n)[0];
  parts[k] = openBelow(v, lumen.low + VAGINA_OPEN);
}
/** 読むときに形を減らす許し（m、scripts/made/index.mjs）。乳房の脂肪は大きくなめらか、乳腺葉・乳管・血管・卵管采は細かい */
const errorOf = (id) => {
  if (/breast_fat/.test(id)) return 0.0003;
  if (/mammary_lobes|suspensory_ligaments/.test(id)) return 0.00025;
  if (/lactiferous/.test(id)) return 0.00015;
  if (/nipple|areola|fimbriae|artery|vein|ovarian_ligament|suspensory_ovary|ovary/.test(id)) return 0.00005;
  return 0.0001;
};
fs.writeFileSync(path.join(DIR, "parts.json"), JSON.stringify({
  about: "HRA（HuBMAP Human Reference Atlas, CC BY 4.0）の女性の骨盤と乳房を BodyParts3D の体に合わせた形（scripts/female/build.mjs）",
  parts: parts.map((p) => ({ id: p.id, name: p.name, error: errorOf(p.id), positions: round(p.positions), indices: Array.from(p.indices) })),
}));
console.log(`${parts.length} 部品 → data-raw/female/parts.json`);

// 女性の体の皮膚の元（data-raw/female/skin-base.json）。BodyParts3D の皮膚（男性）から作る。陰部（陰茎・陰嚢のあった所）は
// scripts/female/shapes.py がボクセルで女性の形に作り直し、data-raw/female/skin.json（アプリの FM_skin）を書く。
// BodyParts3D の皮膚は外と内の2枚の面（厚さ約2mm）からなる。
// 乳房: 乳房の脂肪・乳頭・乳輪の前の面（2mm の (x, y) の升ごとのいちばん前の z）より後ろにある胸の皮膚の点を、その前へ出す
// （外の面は 2.5mm、内の面は 0.5mm 前）。出した点とそのまわりを少しならす
const skinFemale = (() => {
  const skin = mesh("FJ2810");
  const p = Float64Array.from(skin.positions), I = skin.indices, N = p.length / 3;
  const adj = Array.from({ length: N }, () => []);
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3]; adj[a].push(b); adj[b].push(a); }
  const relaxAll = (free, rounds) => {
    for (let r = 0; r < rounds; r++) for (const v of free) {
      let x = 0, y = 0, z = 0;
      for (const w of adj[v]) { x += p[w * 3]; y += p[w * 3 + 1]; z += p[w * 3 + 2]; }
      const n = adj[v].length;
      p[v * 3] = x / n; p[v * 3 + 1] = y / n; p[v * 3 + 2] = z / n;
    }
  };
  // 2枚の面を分ける（点の多い方が外の面）
  const shell = new Int32Array(N).fill(-1);
  const sizes = [];
  for (let s = 0; s < N; s++) {
    if (shell[s] >= 0) continue;
    const id = sizes.length, queue = [s];
    shell[s] = id;
    let n = 1;
    while (queue.length) for (const w of adj[queue.pop()]) if (shell[w] < 0) { shell[w] = id; n++; queue.push(w); }
    sizes.push(n);
  }
  const outer = sizes.indexOf(Math.max(...sizes));
  const GRID = 0.002, front = new Map();
  for (const part of parts.filter((q) => /breast_(fat|nipple|areola)/.test(q.id))) {
    const q = part.positions;
    for (let i = 0; i < q.length; i += 3) {
      const key = `${Math.round(q[i] / GRID)},${Math.round(q[i + 1] / GRID)}`;
      front.set(key, Math.max(front.get(key) ?? -Infinity, q[i + 2]));
    }
  }
  // 外の面を前へ出す量。ふちが段にならないよう、出す量を隣りの点へ SPREAD 回広げ（出す所の中は減らさない）、出した所を少しならす。
  // 内の面の点は、いちばん近い外の面の点と同じだけ動かす（2枚の面が交わらないように）
  const SPREAD = 8;
  const need = new Float64Array(N);
  let moved = 0;
  const chest = [], inner = [];
  for (let i = 0; i < N; i++) if (p[i * 3 + 2] > 0.05 && p[i * 3 + 1] > 1.05 && p[i * 3 + 1] < 1.4 && Math.abs(p[i * 3]) < 0.2) (shell[i] === outer ? chest : inner).push(i);
  for (const i of chest) {
    const z = front.get(`${Math.round(p[i * 3] / GRID)},${Math.round(p[i * 3 + 1] / GRID)}`);
    if (z === undefined) continue;
    need[i] = Math.max(0, z + 0.0025 - p[i * 3 + 2]);
    if (need[i] > 0) moved++;
  }
  let push = Float64Array.from(need);
  for (let r = 0; r < SPREAD; r++) {
    const next = Float64Array.from(push);
    for (const v of chest) {
      let sum = 0;
      for (const w of adj[v]) sum += push[w];
      next[v] = Math.max(need[v], sum / adj[v].length);
    }
    push = next;
  }
  const before = Float64Array.from(p);
  for (const v of chest) p[v * 3 + 2] += push[v];
  relaxAll(chest.filter((v) => push[v] > 0.001), 2);
  const outerPoints = Float64Array.from(chest.flatMap((v) => [before[v * 3], before[v * 3 + 1], before[v * 3 + 2]]));
  const outerTree = new KdTree(outerPoints);
  for (const v of inner) {
    const w = chest[outerTree.nearest(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])[0]];
    for (let k = 0; k < 3; k++) p[v * 3 + k] += p[w * 3 + k] - before[w * 3 + k];
  }
  console.log(`女性の皮膚: 乳房の前の ${moved} 点を前へ出した`);
  return { positions: p, indices: I };
})();
fs.writeFileSync(path.join(DIR, "skin-base.json"), JSON.stringify({
  about: "女性の体の皮膚の元（BodyParts3D の皮膚の胸を乳房の前へ出したもの。陰部は scripts/female/shapes.py が作り直して skin.json を書く。scripts/female/build.mjs）",
  id: "FM_skin", name: "female skin", positions: round(skinFemale.positions), indices: Array.from(skinFemale.indices),
}));

if (process.argv.includes("--check")) {
  {
    const box = (q, idx, keep) => {
      const remap = new Map(), pos = [], out = [];
      for (let t = 0; t < idx.length; t += 3) {
        const tri = [idx[t], idx[t + 1], idx[t + 2]];
        if (!tri.every((v) => keep(q[v * 3], q[v * 3 + 1], q[v * 3 + 2]))) continue;
        for (const v of tri) { if (!remap.has(v)) { remap.set(v, pos.length / 3); pos.push(q[v * 3], q[v * 3 + 1], q[v * 3 + 2]); } out.push(remap.get(v)); }
      }
      return { positions: Float64Array.from(pos), indices: Uint32Array.from(out), color: "#e8c9a8" };
    };
    const torso = box(skinFemale.positions, skinFemale.indices, (x, y) => y > 0.6 && y < 1.45);
    for (const view of ["ant", "lat"]) await render({ meshes: [torso], ghost: [], frame: makeFrame([torso], view, 720), out: path.join(DIR, `check-skin-${view}.png`), title: `女性の皮膚（${view}）` });
  }
  const ghost = (termId, color) => ({ ...B(termId), color });
  const female = (re, color) => parts.filter((p) => re.test(p.id)).map((p) => ({ positions: p.positions, indices: p.indices, color }));
  const scene = [
    ...female(/uterus|vagina/, "#d65a9c"), ...female(/urethra/, "#20b8c8"), ...female(/ovary_[RL]$/, "#8e5fb0"), ...female(/tube/, "#e08a3a"),
    ...female(/round|ovarian_lig|suspensory_ovary/, "#e0d070"), ...female(/artery/, "#d83a3a"), ...female(/vein/, "#3a6ad9"), ...female(/sigmoid/, "#5aa070"),
    { ...B("urinary-bladder"), color: "#e0d070" }, { ...B("rectum"), color: "#a0704a" }, { ...B("ureter"), color: "#e8c040" },
  ];
  const bones = [ghost("hip-bone", "#e9dfc9"), ghost("sacrum", "#e9dfc9"), ghost("coccyx", "#e9dfc9")];
  for (const view of ["med", "ant", "sup", "lat"]) {
    const frame = makeFrame([...bones], view, 720);
    await render({ meshes: [...scene, ...(view === "med" ? [] : [])], ghost: [...bones, { ...B("descending-colon"), color: "#a0704a" }, { ...B("ileum"), color: "#d9965b" }], frame, out: path.join(DIR, `check-pelvis-${view}.png`), title: `女性の骨盤（${view}）` });
  }
  const chest = [...female(/breast_fat/, "#f0d0b0"), ...female(/nipple|areola/, "#a05040")];
  const gland = [...female(/mammary_lobes|lactiferous/, "#d65a9c"), ...female(/nipple|areola/, "#a05040")];
  for (const view of ["ant", "lat"]) {
    const frame = makeFrame([B("sternum"), ...chest], view, 720);
    const around = [{ ...pec, color: "#c75b4f" }, { ...B("ribs"), color: "#e9dfc9" }, { ...B("costal-cartilages"), color: "#cfe0e6" }, { ...B("sternum"), color: "#e9dfc9" }];
    await render({ meshes: chest, ghost: around, frame, out: path.join(DIR, `check-breast-${view}.png`), title: `乳房（${view}）` });
    await render({ meshes: [...gland, ...around.slice(1)], ghost: [around[0]], frame, out: path.join(DIR, `check-gland-${view}.png`), title: `乳腺（${view}）` });
  }
  console.log("確認の絵: data-raw/female/check-*.png");
}
