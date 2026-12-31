// あごと眼の動き（docs/動きの図鑑.md「動きの種類を広げる」）のデータを、アプリの骨・筋の形から計算する。
// 筋骨格モデルに無い（頭と首の模型にはあごの力の釣り合いが無く、眼の模型は使えるものが見つからない）ので、自分で作った簡単な模型:
// - 関節は content/joints.json（あごは回りながら前へ滑る・眼は眼球の中心で回る）、筋の道すじは content/motion-paths.json
// - 筋の出せる力 ＝ 断面積（areas.json。アプリの筋の形の体積 ÷ 道すじの長さ）× 断面積あたりの力
// - てこ（モーメントアーム）は、関節を少し動かしたときの道すじの長さの変わり方（仮想仕事）。眼の筋は眼球に巻きつくので、てこは眼球の半径
// - 筋の活動は、外からの力・組織の戻す力につり合うもののうち、活動の2乗の和がいちばん小さいもの（solve.py と同じ静的最適化）。
//   眼の筋は正面を向くときも少し働いて引き合っている（TONE）ので、その働きからの差の2乗の和で。すると、引く筋の働きが増えた分だけ、反対の筋の働きが減る
// 出力 public/motions/joints/<ID>.json（solve.py と同じ形）。使い方: node scripts/joint-motions/head.mjs [ID …]
import fs from "node:fs";
import path from "node:path";
import { expandRhythm } from "../../src/joint-rhythm.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const joints = read("content/joints.json");
const PATHS = read("content/motion-paths.json");
const AREAS = read("scripts/joint-motions/areas.json");
const FRAMES = 96;
const RAD = Math.PI / 180;
/** 断面積あたりの力（N/mm²）: あごの筋（骨格筋のふつうの値）、眼の筋（外側直筋で約 1 N ＝ 最大の収縮の報告の大きさに合わせる） */
const JAW_STRESS = 0.4, EYE_STRESS = 0.09;
/** 眼を正面へ戻そうとする力: 眼球の縁で 1° あたり 15 mN。眼球のまわりの組織だけなら約 5 mN（Robinson らの測定から作られた値）で、
 * 伸ばされた反対の筋の張力と、短くなった筋の力が落ちる分をまとめて足した仮の値。働きの大きさ（%）は目安で、どの筋が増え・減るかを見る */
const EYE_STIFF = 0.015;
/** 正面を向いているときの眼の筋の活動 */
const TONE = 0.1;
const LEFT = "@l";

const add = (a, b) => a.map((v, k) => v + b[k]);
const sub = (a, b) => a.map((v, k) => v - b[k]);
const mul = (a, s) => a.map((v) => v * s);
const dot = (a, b) => a.reduce((s, v, k) => s + v * b[k], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(...a);
const unit = (a) => mul(a, 1 / len(a));
const rotate = (v, axis, deg) => {
  const k = unit(axis), c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};
const flip = ([x, y, z]) => [-x, y, z];

/** 体の点を、並び（根元から先）の関節で動かす */
function place(point, chain, angles) {
  let p = point;
  for (const id of [...chain].reverse()) {
    const { pivot, axis, slide } = joints[id];
    const a = angles[id] ?? 0;
    p = slide ? add(p, mul(unit(axis), a / 1000)) : add(pivot, rotate(sub(p, pivot), axis, a));
  }
  return p;
}
const JAW = Object.keys(joints).filter((id) => id.startsWith("jaw-"));

const seg = (seconds, to, key, load = {}) => ({ seconds, to, key, load });
const MOTIONS = [
  {
    // 手であごの先を軽く押し上げられながら（4 N）、口を開ける・止める。硬い物を奥歯ではさんで閉じ（30 N）、かみしめる（奥歯で 120 N）
    id: "jaw-open", kind: "jaw", both: true,
    start: { "jaw-open": 3 },
    segments: [seg(1.4, { "jaw-open": 17 }, "open", { chin: 4 }), seg(0.7, {}, "hold", { chin: 4 }), seg(1.4, { "jaw-open": 3 }, "close", { molar: -30 }),
      seg(1.0, {}, "clench", { molar: -120 }), seg(0.8, {}, "rest")],
  },
  {
    // 口を少し開けたまま、手で横から軽く押さえられながら（3 N）、あごを左へ・戻す、右へ・戻す
    id: "jaw-side", kind: "jaw",
    start: { "jaw-open": 5, "jaw-left": 0, "jaw-right": 0 },
    segments: [seg(1.1, { "jaw-left": 5.5 }, "left", { side: -3 }), seg(0.6, {}, "left-hold", { side: -3 }), seg(1.2, { "jaw-left": 0 }, "left-back", { side: -3 }), seg(0.5, {}, "middle"),
      seg(1.1, { "jaw-right": 5.5 }, "right", { side: 3 }), seg(0.6, {}, "right-hold", { side: 3 }), seg(1.2, { "jaw-right": 0 }, "right-back", { side: 3 }), seg(0.5, {}, "rest")],
  },
  {
    // 頭を動かさずに、両目で右を見る・止める・左を見る・止める・正面へ
    id: "gaze-side", kind: "eye",
    start: { yaw: 0, pitch: 0 },
    segments: [seg(0.8, { yaw: 28 }, "right"), seg(0.9, {}, "right-hold"), seg(1.4, { yaw: -28 }, "left"), seg(0.9, {}, "left-hold"), seg(0.8, { yaw: 0 }, "back"), seg(0.7, {}, "rest")],
  },
  {
    // 頭を動かさずに、両目で上を見る・止める・下を見る・止める・正面へ（右を向いたまま上下を見る動きは、横へ引く力も一緒に要るので、
    // 「どの筋の作用がはっきり出るか」という診察の考え方と働きの大きさが合わず、まぎらわしいので入れない）
    id: "gaze-updown", kind: "eye", both: true,
    start: { yaw: 0, pitch: 0 },
    segments: [seg(0.8, { pitch: 24 }, "up"), seg(0.9, {}, "up-hold"), seg(1.4, { pitch: -28 }, "down"), seg(0.9, {}, "down-hold"), seg(0.8, { pitch: 0 }, "back"), seg(0.7, {}, "rest")],
  },
  {
    // 歯を少し離したまま、オトガイを前から押さえる手（10 N）に逆らって、あごを前へ突き出す・止める・押されながらゆっくり戻す
    id: "jaw-forward", kind: "jaw", both: true, still: 0.001,
    start: { "jaw-open": 4, "jaw-forward": 0 },
    segments: [seg(1.2, { "jaw-forward": 6 }, "forward", { fore: -10 }), seg(0.8, {}, "hold", { fore: -10 }), seg(1.4, { "jaw-forward": 0 }, "back", { fore: -10 }), seg(0.8, {}, "rest")],
  },
  {
    // 遠くを見ている両目で、正面から近づいてくる物（約 12 cm まで）を見つめ続ける（輻輳。寄り目）・離れていくのを見送る
    id: "gaze-near", kind: "eye", both: true, still: 0.0006,
    start: { yaw: 0, pitch: 0, near: 0 },
    segments: [seg(1.6, { near: 14 }, "in"), seg(1.0, {}, "near"), seg(1.6, { near: 0 }, "out"), seg(1.0, {}, "far")],
  },
];

/** 5次のなめらかな動き（始めと終わりで速さ・加速度が 0） */
const smooth = (t) => t * t * t * (t * (6 * t - 15) + 10);

function timeline({ start, segments }) {
  const total = segments.reduce((s, x) => s + x.seconds, 0);
  const spans = [];
  let at = 0, pose = { ...start };
  const parts = segments.map((part) => {
    const from = pose;
    pose = { ...pose, ...part.to };
    spans.push({ key: part.key, from: +(at / total).toFixed(4), to: +((at + part.seconds) / total).toFixed(4) });
    const out = { ...part, from, pose, at };
    at += part.seconds;
    return out;
  });
  spans.at(-1).to = 1;
  const frames = Array.from({ length: FRAMES }, (_, k) => {
    const t = (k / FRAMES) * total;
    const i = parts.findIndex((p) => t < p.at + p.seconds);
    const part = parts[i], before = parts[(i - 1 + parts.length) % parts.length];
    const s = smooth((t - part.at) / part.seconds);
    // 外からの力は、区分の初めの 0.25 秒で前の区分から移る
    const w = smooth(Math.min(1, (t - part.at) / 0.25));
    const load = Object.fromEntries(["chin", "molar", "side", "fore"].map((key) => [key, (before.load[key] ?? 0) * (1 - w) + (part.load[key] ?? 0) * w]));
    return { pose: Object.fromEntries(Object.keys(part.pose).map((key) => [key, part.from[key] + (part.pose[key] - part.from[key]) * s])), load };
  });
  return { total, spans, frames };
}

/** ‖a − a0‖² が最小で R·a = T（重みをつけて）、0 ≤ a ≤ 1 になる活動（座標ごとの繰り返し） */
function activate(R, T, a0) {
  const n = a0.length, w = 1e4;
  const scale = R.map((row) => 1 / Math.max(1e-9, len(row)));
  const M = R.map((row, j) => mul(row, scale[j])), b = T.map((v, j) => v * scale[j]);
  const a = [...a0];
  const rest = b.map((v, j) => v - dot(M[j], a));
  for (let round = 0; round < 60000; round++) {
    let move = 0;
    for (let i = 0; i < n; i++) {
      let g = a0[i] - a[i], h = 1;
      for (let j = 0; j < M.length; j++) {
        g += w * M[j][i] * rest[j];
        h += w * M[j][i] ** 2;
      }
      const next = Math.min(1, Math.max(0, a[i] + g / h)), d = next - a[i];
      if (!d) continue;
      for (let j = 0; j < M.length; j++) rest[j] -= M[j][i] * d;
      a[i] = next;
      move = Math.max(move, Math.abs(d));
    }
    if (move < 1e-7) break;
  }
  return { a, resid: Math.max(...rest.map((v, j) => Math.abs(v / scale[j]))) };
}

/** 力‐長さ・力‐速さ（v は 最適な長さ/秒。負＝縮む。最大の速さ 10） */
const byLength = (x) => Math.exp(-(((x - 1) / 0.45) ** 2));
const bySpeed = (v) => (v < 0 ? Math.max(0.05, (1 + v / 10) / (1 - v / 2.5)) : Math.min(1.4, 1 + 0.4 * (v / (v + 0.8))));

/** 筋の語 → 道すじ（骨と点）の並び。右と左 */
function strandsOf(terms) {
  return terms.flatMap((term) => [term, `${term}${LEFT}`].flatMap((id) => PATHS[term].map((points, i) => ({
    id, area: AREAS[term][i], points: points.map(([bone, ...p]) => ({ bone, p: id.endsWith(LEFT) ? flip(p) : p })),
  }))));
}

/** 動かしたときの長さが、姿勢ごとの length(strand, pose) の筋を解く */
function solve(motion, strands, length, arms, load, tone) {
  const { total, spans, frames } = timeline(motion);
  const dt = total / FRAMES;
  const L = frames.map(({ pose }) => strands.map((s) => length(s, pose)));
  // 最適な長さ: この動きの間の真ん中の長さ
  const L0 = strands.map((_, i) => (Math.max(...L.map((l) => l[i])) + Math.min(...L.map((l) => l[i]))) / 2);
  const act = [], speed = [];
  let resid = 0;
  frames.forEach((frame, k) => {
    const v = strands.map((_, i) => (L[(k + 1) % FRAMES][i] - L[(k - 1 + FRAMES) % FRAMES][i]) / (2 * dt));
    const force = strands.map((s, i) => s.force * byLength(L[k][i] / L0[i]) * bySpeed(v[i] / L0[i]));
    const R = arms(frame.pose, strands).map((row) => row.map((r, i) => r * force[i]));
    const out = activate(R, load(frame), strands.map(() => tone));
    resid = Math.max(resid, out.resid);
    if (process.env.DEBUG && k % 6 === 0) console.log(k, JSON.stringify(frame.pose), "残", (out.resid * 1000).toFixed(1), "要る力", load(frame).map((v) => +(v * 1000).toFixed(0)).join(","), "\n    てこ", R.map((row) => row.map((v, i) => `${strands[i].id.slice(0, 5)}${strands[i].id.endsWith(LEFT) ? "L" : ""}:${(v * 1000).toFixed(0)}`).join(" ")).join("\n         "));
    act.push(out.a);
    speed.push(v);
  });
  const muscles = [];
  for (const id of new Set(strands.map((s) => s.id))) {
    if (motion.both && id.endsWith(LEFT)) continue;
    const mine = strands.map((s, i) => [s, i]).filter(([s]) => s.id === id);
    const w = mine.reduce((sum, [s]) => sum + s.area, 0);
    const mix = (rows) => rows.map((row) => mine.reduce((sum, [s, i]) => sum + (s.area / w) * row[i], 0));
    const a = mix(act);
    if (Math.max(...a) < 0.04) continue;
    // 長さの変わる速さは、働いている束の重みで平均する（外側翼突筋の下頭は口を開けるときに縮み、休んでいる上頭は伸ばされる）
    const pull = speed.map((row, k) => {
      const share = mine.map(([s, i]) => s.area * (act[k][i] + 0.005));
      return mine.reduce((sum, [, i], j) => sum + share[j] * row[i], 0) / share.reduce((p, q) => p + q, 0);
    });
    muscles.push({ term: id, act: a.map((x) => +x.toFixed(3)), speed: pull.map((x) => +x.toFixed(4)) });
  }
  muscles.sort((a, b) => Math.max(...b.act) - Math.max(...a.act));
  return { total, spans, frames, muscles, resid };
}

// ---------------------------------------------------------------- あご

/** あごの点（右）: 下の前歯の先の下（オトガイ）と、第1大臼歯のかむ面 */
const CHIN = [0, 1.4235, 0.168], MOLAR = [-0.0235, 1.4645, 0.1395];

function jaw(motion) {
  // 横へ動かすときは、舌骨に付く筋を入れない（舌骨は横から支えられていないので、あごを横へ引く力を受け止められない）
  const strands = strandsOf(["masseter", "temporalis", "medial-pterygoid", "lateral-pterygoid", ...(motion.both ? ["anterior-belly-of-digastric", "mylohyoid", "geniohyoid"] : [])]).map((s) => ({ ...s, force: s.area * JAW_STRESS }));
  const move = (p, pose) => place(p, JAW, expandRhythm(joints, { ...Object.fromEntries(JAW.map((id) => [id, 0])), ...pose }));
  // 舌骨は、舌骨の下の筋に支えられて、口の開き（open）に合わせて下がる。てこを求めるときは今の高さに止めておく
  const hyoid = (open) => mul(joints["hyoid-drop"].axis, expandRhythm(joints, { "hyoid-drop": 0, "jaw-open": open })["hyoid-drop"] / 1000);
  const length = (s, pose, open = pose["jaw-open"]) => {
    const pts = s.points.map(({ bone, p }) => (bone === "mandible" ? move(p, pose) : bone === "hyoid-bone" ? add(p, hyoid(open)) : p));
    return pts.slice(1).reduce((sum, p, i) => sum + len(sub(p, pts[i])), 0);
  };
  // 動かせる向き: 口の開け閉めと、横（左右どちらへ動かしているか）か前後
  const freedoms = (pose) => "jaw-forward" in pose ? ["jaw-open", "jaw-forward"] : ["jaw-open", (pose["jaw-right"] ?? 0) > 0 ? "jaw-right" : "jaw-left"];
  const slope = (f, pose, id) => (f({ ...pose, [id]: (pose[id] ?? 0) + 0.2 }) - f({ ...pose, [id]: (pose[id] ?? 0) - 0.2 })) / (0.4 * RAD);
  // 筋が縮む向きを正に
  const arms = (pose, list) => freedoms(pose).map((id) => list.map((s) => -slope((q) => length(s, q, pose["jaw-open"]), pose, id)));
  // 外からの力につり合う筋の仕事: 力の向きの変位 × 力 ＝ − 筋の分
  const load = ({ pose, load: { chin, molar, side, fore } }) => freedoms(pose).map((id) => {
    const up = (point) => slope((q) => move(point, q)[1], pose, id);
    const across = slope((q) => move(CHIN, q)[0], pose, id);
    const ahead = fore ? slope((q) => move(CHIN, q)[2], pose, id) : 0;
    return -(up(CHIN) * chin + ((up(MOLAR) + up(flip(MOLAR))) / 2) * molar + across * side + ahead * fore);
  });
  const r = solve(motion, strands, (s, pose) => length(s, pose), arms, load, 0);
  const pose = Object.fromEntries(Object.keys(motion.start).map((id) => [id, r.frames.map((f) => +f.pose[id].toFixed(1))]));
  return { ...r, pose };
}

// ---------------------------------------------------------------- 眼

const EYE = joints["eye-yaw"].pivot;
const EYE_R = 0.0124;
const RECTI = ["superior-rectus", "inferior-rectus", "medial-rectus", "lateral-rectus", "superior-oblique", "inferior-oblique"];

/** 眼の筋の道すじの長さと、眼球を回す向き（眼球の中心から）。from から眼球に巻きついて、強膜の点 to まで */
function wrap(from, to) {
  const D = len(from), r = EYE_R;
  const gap = Math.acos(Math.max(-1, Math.min(1, dot(unit(from), unit(to)))));
  const free = Math.acos(r / D);
  if (gap <= free) return { length: len(sub(from, to)), arm: mul(cross(to, unit(sub(from, to))), 1) };
  return { length: Math.sqrt(D * D - r * r) + r * (gap - free), arm: mul(unit(cross(to, from)), r) };
}

/** 停止 to から起始 from の向きへ眼球の上をたどり、中心の後ろへ同じだけ下がった所（どれも中心からの向き） */
function pulley(to, from) {
  const side = unit(sub(from, mul(to, dot(from, to))));
  let at = to;
  for (let a = 1; a < 180 && at[2] > -to[2]; a++) at = add(mul(to, Math.cos(a * RAD)), mul(side, Math.sin(a * RAD)));
  return at;
}

function eyes(motion) {
  const strands = strandsOf(RECTI).map((s) => ({ ...s, force: s.area * EYE_STRESS }));
  const side = (s) => (s.id.endsWith(LEFT) ? "-l" : "");
  // 両目とも同じ向きへ: 右を見る（yaw が正）＝右眼の外転・左眼の内転。near は寄り目（両眼の内転）
  const angles = (pose) => ({ "eye-yaw": pose.yaw - (pose.near ?? 0), "eye-pitch": pose.pitch, "eye-yaw-l": -pose.yaw - (pose.near ?? 0), "eye-pitch-l": pose.pitch });
  const geometry = (s, pose) => {
    const k = side(s);
    const center = k ? flip(EYE) : EYE;
    const chain = [`eye-yaw${k}`, `eye-pitch${k}`];
    const pts = s.points.map(({ bone, p }) => sub(bone === "sclera" ? place(p, chain, angles(pose)) : p, center));
    const last = pts.at(-1);
    // 直筋は、眼球の赤道の少し後ろで結合組織の滑車（プーリー）を通る。滑車は眼窩に止まっているので、眼が向きを変えても筋は横へずれない。
    // 滑車の位置: 停止から起始へ向かう筋の道すじの上で、眼球の中心をはさんで停止と前後に同じだけ離れた所（回す軸が眼の向きの半分だけ傾く、ふつうに考えられている位置）
    const rest = unit(sub(s.points.at(-1).p, center));
    const via = pts.length > 2 ? pts[1] : /rectus/.test(s.id) ? mul(pulley(rest, unit(pts[0])), EYE_R * 1.001) : null;
    const w = wrap(via ?? pts[0], mul(unit(last), EYE_R));
    return { length: w.length + (via ? len(sub(via, pts[0])) : 0), arm: w.arm };
  };
  // 眼球を回す軸: 正面を向いたときの軸を、眼の向きの半分だけ傾ける（滑車のはたらき。直筋では MRI で確かめられている「半分の角度」のきまりを、斜筋にも使う）
  const axis0 = new Map(strands.map((s) => [s, geometry(s, { yaw: 0, pitch: 0 }).arm]));
  const armOf = (s, pose) => {
    const k = side(s), center = k ? flip(EYE) : EYE;
    return sub(place(add(center, axis0.get(s)), [`eye-yaw${k}`, `eye-pitch${k}`], angles({ yaw: pose.yaw / 2, pitch: pose.pitch / 2, near: (pose.near ?? 0) / 2 })), center);
  };
  // 右眼・左眼それぞれの3つの向き（上下・左右・ひねり）
  const arms = (pose, list) => ["", "-l"].flatMap((k) => [0, 1, 2].map((axis) => list.map((s) => (side(s) === k ? armOf(s, pose)[axis] : 0))));
  const load = ({ pose }) => ["", "-l"].flatMap((k) => {
    // 組織が正面へ戻そうとする力（正面からの角度に比例。眼は、正面から今の向きへ1本の軸で回ると見る）
    const center = k ? flip(EYE) : EYE;
    const gaze = unit(sub(place(add(center, [0, 0, 1]), [`eye-yaw${k}`, `eye-pitch${k}`], angles(pose)), center));
    const axis = cross([0, 0, 1], gaze), s = len(axis);
    return s < 1e-6 ? [0, 0, 0] : mul(axis, (Math.asin(Math.min(1, s)) / RAD / s) * EYE_STIFF * EYE_R);
  });
  const r = solve(motion, strands, (s, pose) => geometry(s, pose).length, arms, load, TONE);
  const list = r.frames.map((f) => angles(f.pose));
  const pose = Object.fromEntries(Object.keys(list[0]).filter((id) => !motion.both || !id.endsWith("-l")).map((id) => [id, list.map((a) => +(a[id] + 0).toFixed(1))]));
  return { ...r, pose };
}

// ----------------------------------------------------------------

const only = new Set(process.argv.slice(2));
for (const motion of MOTIONS) {
  if (only.size && !only.has(motion.id)) continue;
  const r = motion.kind === "eye" ? eyes(motion) : jaw(motion);
  const moving = Object.keys(r.pose).filter((id) => Math.max(...r.pose[id]) - Math.min(...r.pose[id]) > 0.5).sort();
  const out = {
    id: motion.id, source: "からだ見聞録（アプリの骨と筋の形から計算）", limb: "head", period: +r.total.toFixed(2), frames: FRAMES,
    spans: r.spans, pose: r.pose, moving, lean: null, muscles: r.muscles, still: motion.still ?? 0.0015,
  };
  fs.writeFileSync(path.join(ROOT, `public/motions/joints/${motion.id}.json`), `${JSON.stringify(out)}\n`);
  console.log(`${motion.id} 残差 ${(r.resid * 1000).toFixed(3)} mN·m  ${r.total.toFixed(1)} 秒`);
  for (const m of r.muscles) {
    const row = r.spans.map(({ key, from, to }) => {
      const ks = m.act.map((_, k) => k).filter((k) => k / FRAMES >= from && k / FRAMES < to);
      const [a, v] = [m.act, m.speed].map((list) => ks.reduce((s, k) => s + list[k], 0) / ks.length);
      return `${key} ${a.toFixed(2)}${Math.abs(v) < out.still ? "=" : v < 0 ? "-" : "+"}`;
    });
    console.log(`   ${m.term.padEnd(32)} ${row.join("  ")}`);
  }
}
