// 神経を切るの歩き方（docs/神経を切る.md）: 実測の歩行（public/motions/joints/gait.json）から、麻痺した側（右）の歩き方を作り、
// ふつうの歩行と違う関節の角度だけを content/nerve-gait.json に書く。使い方: npx tsx scripts/nerve-model/gait.mjs（約10秒）
//   drop    … 総腓骨神経など（下垂足 → 鶏歩）。足が床を離れてから踵が着くまで、足首が垂れたまま。垂れたつま先が、ふつうの歩行と同じだけ
//             床から離れるのに要る「股関節と膝の曲げの足し」を、骨の形の足のいちばん低い点から、コマごとに解く（計算）
//   medius  … 上殿神経（中殿筋歩行）。右脚で立つ間に左の骨盤が下がり、体を右へ倒す（模式。角度は手で決めた）
//   maximus … 下殿神経（大殿筋歩行）。右の踵が着くときに体を後ろへ反らす（模式）
import fs from "node:fs";
import path from "node:path";
import { apply, chains, expand, mul, posed, poseMatrix, rot, trans, ROOT, joints } from "../joint-check/pose.mjs";

const gait = JSON.parse(fs.readFileSync(path.join(ROOT, "public/motions/joints/gait.json"), "utf8"));
const N = gait.frames;
const off = gait.toeOff;

// 足の下の面の点（viewer の buildKinetic と同じ選び方）
const chain = chains([...new Set([...Object.keys(gait.pose), "subtalar"])]);
const feet = [];
for (const [element, ids] of chain) {
  if (!ids.includes("ankle") && !ids.includes("ankle-l")) continue;
  const p = posed(element, [], {}).positions;
  let bottom = Infinity;
  for (let i = 1; i < p.length; i += 3) bottom = Math.min(bottom, p[i]);
  const near = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < bottom + 0.012) near.push([p[i], p[i + 1], p[i + 2]]);
  const step = Math.max(1, Math.floor(near.length / 40));
  feet.push({ ids, left: ids.includes("ankle-l"), points: near.filter((_, i) => i % step === 0) });
}
const hips = [0, 1, 2].map((k) => (joints["hip-flex"].pivot[k] + joints["hip-flex-l"].pivot[k]) / 2);
/** 体全体の回し（Euler YZX = Ry·Rz·Rx） */
const root = (k) => {
  const { roll, yaw, pitch } = gait.body;
  return mul(mul(trans(hips), mul(rot([0, 1, 0], yaw[k]), mul(rot([0, 0, 1], roll[k]), rot([1, 0, 0], pitch[k])))), trans(hips.map((v) => -v)));
};
function lowest(angles, k, left) {
  const turn = root(k);
  const full = expand(angles);
  let y = Infinity;
  for (const foot of feet) {
    if (foot.left !== left) continue;
    const m = mul(turn, poseMatrix(foot.ids, full));
    for (const point of foot.points) y = Math.min(y, apply(m, point)[1]);
  }
  return y;
}
const frame = (k) => Object.fromEntries(Object.entries(gait.pose).map(([id, v]) => [id, v[k]]));
const smooth = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
/** 0〜1 の輪の上の山（a→b で上がり、c→d で下がる。d は 1 を越えてよい） */
const hump = (u, a, b, c, d) => { const v = u < a ? u + 1 : u; return v > d ? 0 : smooth((v - a) / (b - a)) * (1 - smooth((v - c) / (d - c))); };

// ---- 下垂足: 垂れる角度は 25°（筋骨格モデルで総腓骨神経を切ったときの、力の抜けた足首の範囲。content/nerve-model.json の ankle-df）
const DROOP = -25;
const drop = { ankle: [], "hip-flex": [], knee: [], toes: [], hallux: [] };
const droopAt = (u) => hump(u, off, off + 0.16, 1.0, 1.1);
const need = [];
for (let k = 0; k < N; k++) {
  const u = k / N, w = droopAt(u);
  const base = frame(k);
  if (w <= 0) { need.push(0); continue; }
  const droopy = { ...base, ankle: base.ankle * (1 - w) + DROOP * w, toes: base.toes * (1 - w) + 8 * w, hallux: base.hallux * (1 - w) + 8 * w };
  // 目標: ふつうの歩行のその足の高さ。つま先が離れたあと少しずつ、支えている左足の高さより 1 cm は上に（踵が着いたあとは左足と同じ高さでよい）
  const support = lowest(base, k, true), usual = lowest(base, k, false);
  const goal = u > off ? usual + Math.max(0, support + 0.01 - usual) * smooth((u - off) / 0.15) : support;
  let low = 0, high = 45;
  const y = (a) => lowest({ ...droopy, "hip-flex": base["hip-flex"] + a, knee: base.knee + kneeGain(u) * a }, k, false);
  if (y(0) >= goal) { need.push(0); continue; }
  if (y(high) < goal) throw new Error(`${k}: 足が床から離れない`);
  for (let i = 0; i < 18; i++) { const mid = (low + high) / 2; if (y(mid) >= goal) high = mid; else low = mid; }
  need.push(high);
}
function kneeGain(u) { return u > off ? 0.8 + 0.9 * smooth((u - off) / 0.1) * (1 - smooth((u - 0.85) / 0.15)) : 0.8; }
// なめらかに（まわりの最大をとってからならす。どのコマも要る分より小さくならない）
const RADIUS = 4;
const top = need.map((_, k) => Math.max(...Array.from({ length: 2 * RADIUS + 1 }, (_, i) => need[(k + i - RADIUS + N) % N])));
const lift = top.map((_, k) => { let s = 0, w = 0; for (let i = -RADIUS; i <= RADIUS; i++) { const g = Math.exp(-(i * i) / 12); s += g * top[(k + i + N) % N]; w += g; } return s / w; });
const round = (v) => Math.round(v * 10) / 10;
for (let k = 0; k < N; k++) {
  const u = k / N, w = droopAt(u), base = frame(k);
  // 立って体を支えている間（踵が着いた 0.1 のあと〜つま先が離れる前）はふつうの歩行のまま
  const a = lift[k] * hump(u, off - 0.05, off + 0.02, 1.0, 1.12);
  drop.ankle.push(round(base.ankle * (1 - w) + DROOP * w));
  drop.toes.push(round(base.toes * (1 - w) + 8 * w));
  drop.hallux.push(round(base.hallux * (1 - w) + 8 * w));
  drop["hip-flex"].push(round(base["hip-flex"] + a));
  drop.knee.push(round(base.knee + kneeGain(u) * a));
}

// ---- 中殿筋歩行・大殿筋歩行（模式）
const DROP = 7, LEAN = 9, ARCH = 13;
const medius = { pose: { "hip-abd": [], "hip-abd-l": [], "trunk-side": [] }, body: { roll: [] } };
const maximus = { pose: { "trunk-flex": [] } };
for (let k = 0; k < N; k++) {
  const u = k / N;
  const m = hump(u, 0.02, 0.18, 0.4, 0.56);
  medius.pose["hip-abd"].push(round(gait.pose["hip-abd"][k] - DROP * m));
  medius.pose["hip-abd-l"].push(round(gait.pose["hip-abd-l"][k] + DROP * m));
  medius.pose["trunk-side"].push(round(gait.pose["trunk-side"][k] + (DROP + LEAN) * m));
  medius.body.roll.push(round(gait.body.roll[k] - DROP * m));
  maximus.pose["trunk-flex"].push(round(gait.pose["trunk-flex"][k] - ARCH * hump(u, 0.94, 1.06, 1.22, 1.42)));
}
const out = { frames: N, drop: { pose: drop }, medius, maximus };
fs.writeFileSync(path.join(ROOT, "content/nerve-gait.json"), `${JSON.stringify(out)}\n`);
const jump = (v) => Math.max(...v.map((x, k) => Math.abs(x - v[(k + 1) % N])));
console.log(`鶏歩: 股関節の足し 最大 ${round(Math.max(...lift))}°、1コマの変化 股 ${round(jump(drop["hip-flex"]))}° 膝 ${round(jump(drop.knee))}° 足首 ${round(jump(drop.ankle))}°（ふつう 股 ${round(jump(gait.pose["hip-flex"]))}° 膝 ${round(jump(gait.pose.knee))}° 足首 ${round(jump(gait.pose.ankle))}°）`);
console.log("足し", need.map(round).join(" "));
