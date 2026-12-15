// 臓器・血管の高さを椎体の高さで測る（教科書の目安と比べるため）。
// 椎体の範囲は、各椎骨の前の部分（前から奥行きの 35%・正中から 25mm 以内）の y の範囲。
// 使い方: node scripts/model-audit/levels.mjs   （SEX=female で女性の体）
import { loadModels } from "./load.mjs";

const { index, parts } = await loadModels();
const sex = process.env.SEX ?? "male";
const hidden = new Set(sex === "male" ? index.sex?.female ?? [] : index.sex?.male ?? []);
const els = (tid) => (index.terms[tid]?.elements ?? []).filter((id) => parts.has(id) && !hidden.has(id));
function verts(tid, filter = () => true) {
  const out = [];
  for (const id of els(tid)) {
    const p = parts.get(id).positions;
    for (let i = 0; i < p.length; i += 3) if (filter(p[i], p[i + 1], p[i + 2])) out.push([p[i], p[i + 1], p[i + 2]]);
  }
  return out;
}
const VERT = [
  ["C1", "atlas"], ["C2", "axis"], ["C3", "third-cervical-vertebra"], ["C4", "fourth-cervical-vertebra"], ["C5", "fifth-cervical-vertebra"], ["C6", "sixth-cervical-vertebra"], ["C7", "vertebra-prominens"],
  ...["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"].map((w, i) => [`T${i + 1}`, `${w}-thoracic-vertebra`]),
  ...["first", "second", "third", "fourth", "fifth"].map((w, i) => [`L${i + 1}`, `${w}-lumbar-vertebra`]),
  ["S", "sacrum"],
];
const levels = [];
for (const [name, tid] of VERT) {
  const v = verts(tid);
  if (!v.length) { console.log("無い", tid); continue; }
  const zs = v.map((p) => p[2]);
  const z1 = Math.max(...zs), z0 = Math.min(...zs);
  const body = v.filter((p) => p[2] > z1 - 0.35 * (z1 - z0) && Math.abs(p[0]) < 0.025);
  const ys = body.map((p) => p[1]);
  levels.push({ name, top: Math.max(...ys), bot: Math.min(...ys) });
}
const lvl = (y) => {
  for (let i = 0; i < levels.length; i++) {
    const l = levels[i];
    if (y <= l.top && y >= l.bot) return `${l.name}${((l.top - y) / (l.top - l.bot) < 0.33 ? "上" : (l.top - y) / (l.top - l.bot) > 0.67 ? "下" : "中")}`;
    if (i + 1 < levels.length && y < l.bot && y > levels[i + 1].top) return `${l.name}/${levels[i + 1].name}間`;
  }
  return y > levels[0].top ? "C1より上" : "仙骨より下";
};
if (process.argv[2] === "--verts") for (const l of levels) console.log(l.name, (l.top * 1000).toFixed(0), (l.bot * 1000).toFixed(0));

const stat = (tid, side = 0) => {
  const v = verts(tid, (x) => side === 0 || Math.sign(x) === side);
  if (!v.length) return null;
  const ys = v.map((p) => p[1]), xs = v.map((p) => p[0]), zs = v.map((p) => p[2]);
  const m = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  return { top: Math.max(...ys), bot: Math.min(...ys), cy: m(ys), cx: m(xs), cz: m(zs), xmin: Math.min(...xs), xmax: Math.max(...xs), v };
};
const R = -1, L = 1;
const ROWS = [
  // [語, 側, 教科書の目安]
  ["hyoid-bone", 0, "C3"],
  ["thyroid-cartilage", 0, "C4〜C5"],
  ["cricoid-cartilage", 0, "C6"],
  ["thyroid-gland", 0, "C5〜T1"],
  ["trachea", 0, "C6〜T4/5"],
  ["tracheal-bifurcation", 0, "T4/T5（胸骨角）"],
  ["arch-of-aorta", 0, "上縁 T3〜T4、終わり T4"],
  ["pulmonary-trunk", 0, "分岐 T5"],
  ["heart", 0, "T5〜T8（心尖は左第5肋間）"],
  ["apex-of-heart", 0, "左第5肋間・正中から 8〜9cm"],
  ["superior-vena-cava", 0, "T2〜T4（右第1〜第3肋軟骨）"],
  ["diaphragm", R, "右円蓋 T8〜T9（第5肋骨の高さ）"],
  ["diaphragm", L, "左円蓋 右より 1〜2cm 低い"],
  ["esophageal-hiatus", 0, "T10"],
  ["aortic-hiatus", 0, "T12"],
  ["cardia", 0, "T11（正中の左）"],
  ["pylorus", 0, "L1（幽門平面）"],
  ["liver", 0, "上縁 右第5肋骨（T8〜T9）、下縁 肋骨弓"],
  ["gallbladder", 0, "底は右第9肋軟骨の先（L1 前後）"],
  ["spleen", L, "左第9〜第11肋骨（T10〜L1）"],
  ["pancreas", 0, "L1〜L2"],
  ["head-of-pancreas", 0, "L2"],
  ["tail-of-pancreas", 0, "T12〜L1（脾門）"],
  ["superior-part-of-duodenum", 0, "L1"],
  ["descending-part-of-duodenum", 0, "L1〜L3"],
  ["horizontal-part-of-duodenum", 0, "L3"],
  ["ascending-part-of-duodenum", 0, "L2〜L3"],
  ["adrenal-gland", R, "T11〜T12"],
  ["adrenal-gland", L, "T11〜L1"],
  ["kidney", R, "T12〜L3（左より半椎体低い）"],
  ["kidney", L, "T11〜L2"],
  ["renal-hilum", 0, "L1〜L2"],
  ["celiac-trunk", 0, "起始 T12/L1"],
  ["superior-mesenteric-artery", 0, "起始 L1"],
  ["renal-artery", 0, "起始 L1/L2"],
  ["inferior-mesenteric-artery", 0, "起始 L3"],
  ["abdominal-aorta", 0, "T12〜L4（分岐 L4）"],
  ["common-iliac-artery", 0, "L4〜L5/S1"],
  ["inferior-vena-cava", 0, "L5 で始まり T8 で横隔膜を通る"],
  ["hepatic-portal-vein", 0, "L1〜L2 で始まる（膵頚の後ろ）"],
  ["cecum", 0, "右腸骨窩（L5〜S1）"],
  ["appendix", 0, "右腸骨窩"],
  ["sigmoid-colon", 0, "S1〜S3"],
  ["rectum", 0, "S3〜尾骨の先"],
  ["urinary-bladder", 0, "恥骨結合の後ろ"],
  ["spinal-cord", 0, "下端 L1/L2"],
  ["cisterna-chyli", 0, "L1〜L2"],
];
const f = (y) => (y * 1000).toFixed(0);
for (const [tid, side, ref] of ROWS) {
  const s = stat(tid, side);
  if (!s) { console.log(`${tid}: 形なし`); continue; }
  const sideName = side === R ? "（右）" : side === L ? "（左）" : "";
  console.log(`${tid}${sideName}: 上 ${lvl(s.top)}・中心 ${lvl(s.cy)}・下 ${lvl(s.bot)}  x ${f(s.cx)} z ${f(s.cz)}  [目安 ${ref}]`);
}
// 個別: 心尖（心臓の左下前の点）・横隔膜の円蓋（左右の最も高い点）・大動脈の分岐
const heart = stat("heart");
if (heart) {
  const apex = heart.v.reduce((a, p) => (p[0] - p[1] + 0.3 * p[2] > a[0] - a[1] + 0.3 * a[2] ? p : a));
  console.log(`心尖（推定）: x ${f(apex[0])}mm（左）・${lvl(apex[1])}・z ${f(apex[2])}`);
}
for (const side of [R, L]) {
  const d = stat("diaphragm", side);
  if (!d) continue;
  const top = d.v.filter((p) => Math.abs(p[0]) > 0.05).reduce((a, p) => (p[1] > a[1] ? p : a));
  console.log(`横隔膜 ${side === R ? "右" : "左"}の円蓋: ${lvl(top[1])}  x ${f(top[0])} z ${f(top[2])}`);
}
const ao = stat("abdominal-aorta");
if (ao) console.log(`腹大動脈の下端: ${lvl(ao.bot)}`);
const ci = stat("common-iliac-artery");
if (ci) console.log(`総腸骨動脈の上端: ${lvl(ci.top)}`);
