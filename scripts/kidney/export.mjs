// 腎臓の中のつくりを作るための元の形を書き出す（scripts/kidney/kidney.py が読む）。
// BodyParts3D の腎臓（3.0 の細かい形を重ねたもの。無ければ 4.0）・副腎（脂肪被膜と腎筋膜が一緒に包む）と、
// HuBMAP の Human Reference Atlas（HRA、CC BY 4.0。Visible Human の男性）の腎盤・腎乳頭から作った腎盤と腎杯の形。
// 2026-12-14 まで Z-Anatomy の腎盤（腎杯をふくむ）を使っていたが、その元（Lissie Cowley の腎臓）は CC BY-NC 4.0 で商用に使えないので HRA に替えた。
//
// 腎盤と腎杯の作り方（左右それぞれ）:
// 1. HRA の腎臓の被膜を BodyParts3D の腎臓に ICP で合わせ（scripts/za/warp.mjs）、同じ変換で HRA の腎盤を動かす。
// 2. HRA の腎盤には腎杯が無いので、模式の管を足す（ここは BodyParts3D の腎臓の形だけから決める）: 腎洞の中心（腎盤の中心と腎臓の中心の間）から
//    TIPS の11の向きに進み、外の面までの長さの REACH の所を小腎杯の先にする。上・中・下の組ごとに、腎盤の中心から大腎杯の管を出し
//    （腎洞の中心から組の先の真ん中への MAJOR の所まで）、そこから先ごとに小腎杯の管（先で広がる）を出す。腎乳頭は kidney.py が小腎杯の先から作る。
//    HRA の腎臓の腎乳頭（10個）は、合わせると向きが偏って錐体が小さくなるので使わない。
// 3. 出口（尿管へ続く所）は、腎臓の中心から腎盤の中心への向きに OUTLET 出て、下へ 12mm 下がった所。腎盤の中心から出口まで漏斗形の管をつなぐ。
// 形は重なる閉じた形の並び（pelvis）で、kidney.py がそれぞれをボクセルにして合わせる。出口の点は outlet、小腎杯の先は tips（m）。
// 座標はモデル座標（m・Y上・前が +z・本人の右が -x）。出力: data-raw/kidney/input.json
// 使い方: node scripts/kidney/export.mjs（HRA の GLB が無ければ node scripts/female/export.mjs --fetch。そのあと python3 scripts/kidney/kidney.py）
import fs from "node:fs";
import path from "node:path";
import { db, loadDb } from "../pins/geometry.mjs";
import { readHra } from "../female/hra.mjs";
import { icp } from "../za/warp.mjs";
import { KdTree } from "../za/kdtree.mjs";
import { smooth, tube } from "../paths/tube.mjs";

process.env.HIRES ??= "1";
const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/kidney");
const MAJOR = 0.45; // 大腎杯の長さ（腎洞の中心から組の小腎杯の先の真ん中までの割合）
const SINUS_IN = 0.5; // 腎洞の中心（腎盤の中心から腎臓の中心への割合）
const REACH = 0.55; // 小腎杯の先の位置（腎洞の中心から外の面までの長さの割合）
const OUTLET = 0.024; // 出口を腎盤の中心から外へ出す長さ（m。腎盤は腎門から外へ出て漏斗形に細くなる）
// 小腎杯の先: [大腎杯の組（0 上・1 中・2 下）, 主軸の上からの角度, 外側から前（+）・後ろ（-）への角度]
const TIPS = [[0, 15, 0], [0, 50, 65], [0, 48, 0], [0, 50, -65], [1, 92, 65], [1, 90, 0], [1, 92, -65], [2, 130, 65], [2, 132, 0], [2, 130, -65], [2, 165, 0]];
const R_PELVIS = 0.0045, R_FUNNEL = 0.0065, R_MAJOR = 0.004, R_MINOR = 0.0024, CUP = 1.6; // 管の太さ（m。腎盤の漏斗は出口で 0.55 倍）と、小腎杯の先の広がり（倍）

await loadDb();
const { mesh, elementNames } = db();
const plain = (id) => {
  const m = mesh(id);
  return { id, positions: Array.from(m.positions, (v) => +v.toFixed(6)), indices: Array.from(m.indices) };
};
const apply = (T, p) => [0, 1, 2].map((r) => T[r][0] * p[0] + T[r][1] * p[1] + T[r][2] * p[2] + T[r][3]);
const centroid = (positions) => {
  const c = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) c[k] += positions[i + k];
  return c.map((v) => v / (positions.length / 3));
};
const sub = (a, b) => a.map((v, k) => v - b[k]);
const add = (a, b) => a.map((v, k) => v + b[k]);
const mul = (a, s) => a.map((v) => v * s);
const unit = (a) => mul(a, 1 / Math.hypot(...a));
const round = (shape) => ({ positions: shape.positions.map((v) => +v.toFixed(6)), indices: shape.indices });
/** 管。つなぎ目が確かに重なるよう、始まりを太さの分だけ後ろへのばす（ボクセルにしたとき枝が離れないように） */
const pipe = (points, radius, options = {}) => {
  const back = sub(points[0], mul(unit(sub(points[1], points[0])), radius));
  return round(tube(smooth([back, ...points], 0.0008), radius, { around: 14, ...options }));
};

/** 閉じた形の中にあるか（x・y・z の3つの向きの光線が面を横切る回数の偶奇の多数決） */
function insideTest(shape) {
  const P = shape.positions, F = shape.indices;
  return (q) => {
    let votes = 0;
    for (let axis = 0; axis < 3; axis++) {
      const u = (axis + 1) % 3, v = (axis + 2) % 3;
      let crossings = 0;
      for (let t = 0; t < F.length; t += 3) {
        const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3;
        const d = (P[b + u] - P[a + u]) * (P[c + v] - P[a + v]) - (P[b + v] - P[a + v]) * (P[c + u] - P[a + u]);
        if (Math.abs(d) < 1e-14) continue;
        const w1 = ((q[u] - P[a + u]) * (P[c + v] - P[a + v]) - (q[v] - P[a + v]) * (P[c + u] - P[a + u])) / d;
        const w2 = ((P[b + u] - P[a + u]) * (q[v] - P[a + v]) - (P[b + v] - P[a + v]) * (q[u] - P[a + u])) / d;
        if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
        if ((1 - w1 - w2) * P[a + axis] + w1 * P[b + axis] + w2 * P[c + axis] > q[axis]) crossings++;
      }
      votes += crossings % 2;
    }
    return votes >= 2;
  };
}

/** 腎臓の主軸（点の散らばりのいちばん大きい向き。べき乗法） */
function mainAxis(positions) {
  const c = centroid(positions);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < positions.length; i += 3) {
    const d = [positions[i] - c[0], positions[i + 1] - c[1], positions[i + 2] - c[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b];
  }
  let v = [0, 1, 0];
  for (let k = 0; k < 50; k++) v = unit([0, 1, 2].map((a) => C[a][0] * v[0] + C[a][1] * v[1] + C[a][2] * v[2]));
  return v[1] < 0 ? mul(v, -1) : v;
}

const out = {};
for (const side of ["right", "left"]) {
  const s = side[0].toUpperCase();
  const kidneyId = [...elementNames].find(([id, n]) => id.startsWith("FJ") && n.toLowerCase() === `${side} kidney`)[0];
  const kidney = plain(kidneyId);
  const hraKidney = await readHra(`3d-vh-m-kidney-${s.toLowerCase()}.glb`, (name) => name === `VH_M_kidney_capsule_${s}`);
  const hraPelvis = (await readHra(`3d-vh-m-renal-pelvis-${s.toLowerCase()}.glb`, (name) => name === `VH_M_renal_pelvis_${s}`)).get(`VH_M_renal_pelvis_${s}`);
  const capsule = hraKidney.get(`VH_M_kidney_capsule_${s}`);
  if (!capsule || !hraPelvis) throw new Error(`HRA の ${side} の腎臓の被膜か腎盤がありません`);
  const { T, rms } = icp(capsule.positions, kidney.positions);
  const pelvisPositions = [];
  for (let i = 0; i < hraPelvis.positions.length; i += 3) pelvisPositions.push(...apply(T, [hraPelvis.positions[i], hraPelvis.positions[i + 1], hraPelvis.positions[i + 2]]));
  const pc = centroid(pelvisPositions);
  // 小腎杯の先の向き: 腎臓の主軸（上）・腎門の向き（内側）・前後の向きの座標で、上極1・上3・中3・下3・下極1（TIPS。上・中・下は前・外側・後ろ）。
  // HRA の腎乳頭は合わせると向きが偏り（2つずつ並ぶ所が多い）錐体が小さくなるので、腎乳頭の位置は使わない
  const axis = mainAxis(kidney.positions);
  const kc = centroid(kidney.positions);
  const sc = add(pc, mul(sub(kc, pc), SINUS_IN));
  const toward = sub(pc, kc);
  const medial = unit(sub(toward, mul(axis, toward.reduce((a, v, k) => a + v * axis[k], 0))));
  const front = unit([axis[1] * medial[2] - axis[2] * medial[1], axis[2] * medial[0] - axis[0] * medial[2], axis[0] * medial[1] - axis[1] * medial[0]]);
  const deg = Math.PI / 180;
  // BodyParts3D の腎臓は腎洞が中空（腎門から開いたくぼみ）なので、表面からの距離では深さが決まらない。腎洞の中心から向きの先へ進み、
  // 腎臓の中にある最後の所（外の面）までの長さの REACH の所を先にする（腎錐体が先から外の面の側へ育つ）
  const inside = insideTest(kidney);
  const papillae = [];
  for (const [group, polar, around] of TIPS) {
    const side = add(mul(medial, -Math.cos(around * deg)), mul(front, Math.sin(around * deg)));
    const d = unit(add(mul(axis, Math.cos(polar * deg)), mul(side, Math.sin(polar * deg))));
    let last = 0;
    for (let t = 0; t <= 0.08; t += 0.0005) if (inside(add(sc, mul(d, t)))) last = t;
    if (last > 0.01) papillae.push({ group, at: add(sc, mul(d, last * REACH)) });
  }
  const tips = [];
  const groups = 3;
  const pieces = [{ positions: pelvisPositions.map((v) => +v.toFixed(6)), indices: Array.from(hraPelvis.indices) }];
  // 腎盤の中心が HRA の腎盤の形の外に出ることがあるので、いちばん近い腎盤の点の少し先まで管でつなぐ
  let near = null;
  for (let i = 0; i < pelvisPositions.length; i += 3) {
    const q = pelvisPositions.slice(i, i + 3);
    if (!near || Math.hypot(...sub(q, pc)) < Math.hypot(...sub(near, pc))) near = q;
  }
  if (Math.hypot(...sub(near, pc)) > 0.0005) pieces.push(pipe([pc, add(near, mul(sub(near, pc), 0.5))], R_PELVIS));
  for (let g = 0; g < groups; g++) {
    const members = papillae.filter((p) => p.group === g);
    const middle = mul(members.reduce((a, p) => add(a, p.at), [0, 0, 0]), 1 / members.length);
    const fork = add(sc, mul(sub(middle, sc), MAJOR));
    pieces.push(pipe([pc, add(pc, mul(sub(sc, pc), 0.5)), fork], R_MAJOR));
    for (const p of members) {
      const tip = p.at;
      tips.push(tip.map((v) => +v.toFixed(6)));
      pieces.push(pipe([fork, add(fork, mul(sub(tip, fork), 0.5)), tip], R_MINOR, { taper: CUP }));
    }
  }
  const outward = unit(sub(pc, kc));
  const outlet = add(add(pc, mul(outward, OUTLET)), [0, -0.012, 0]);
  pieces.push(pipe([pc, add(pc, mul(outward, OUTLET * 0.6)), outlet], R_FUNNEL, { around: 18, taper: 0.55 }));
  console.log(`${side}: HRA の腎臓を合わせたずれ ${(rms * 1000).toFixed(1)}mm、小腎杯 ${papillae.length} 本を ${groups} 組の大腎杯に、出口 ${outlet.map((v) => (v * 1000).toFixed(0)).join(",")}mm`);
  out[side] = {
    kidney,
    pelvis: pieces,
    outlet: outlet.map((v) => +v.toFixed(6)),
    tips,
    adrenal: plain([...elementNames].find(([id, n]) => id.startsWith("FJ") && n.toLowerCase() === `${side} adrenal gland`)[0]),
  };
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
console.log(path.join(OUT, "input.json"));
