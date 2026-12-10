// 血管の道すじ（docs/模型とピンの欠け.md 段階2 その6）: 短胃動脈、回腸の動脈弓と直動脈、硬膜静脈洞（静脈洞交会・大大脳静脈と、
// Z-Anatomy の形が大きくずれていた直静脈洞・後頭静脈洞）、内・外直腸静脈叢、精索。
// scripts/paths/index.mjs の PATHS から使う（g は index.mjs の geometry）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 点は座標を手で置かず、目印の形（脾動脈・胃・脾臓・回腸動脈・回腸・上矢状静脈洞・横静脈洞・小脳テント・脳梁・松果体・後頭骨・
// 直腸・精管・精巣動静脈・精巣など）の断面と端から求める。
import { add, sub, mul, dot, cross, unit } from "./tube.mjs";

const sign = (side) => (side === "right" ? -1 : 1);
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t, d = [0, 0, 0]) => a.map((v, k) => lerp(v, b[k], t) + d[k]);
const mean = (points) => [0, 1, 2].map((k) => points.reduce((s, q) => s + q[k], 0) / points.length);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 形の点の列（[x, y, z] の配列） */
function points(g, name) {
  const p = g.pts(name);
  const out = [];
  for (let i = 0; i < p.length; i += 3) out.push([p[i], p[i + 1], p[i + 2]]);
  return out;
}

/** 点の列のうち p にいちばん近い点 */
function nearest(list, p) {
  let best = list[0], d = Infinity;
  for (const q of list) { const e = dist(q, p); if (e < d) { d = e; best = q; } }
  return best;
}

/** 点 p が形 name の中か（斜めの3本の光線が三角形を通る数の偶奇の多数決。index.mjs の avoider と同じ） */
function insideOf(g, name) {
  const { positions: P, indices: T } = g.shape(name);
  const rays = [[0.57, 0.62, 0.53], [-0.61, 0.5, -0.61], [0.48, -0.66, -0.58]];
  const count = (p, d) => {
    let n = 0;
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3;
      const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const q = cross(d, e2);
      const det = dot(e1, q);
      if (Math.abs(det) < 1e-14) continue;
      const w = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
      const u = dot(w, q) / det;
      if (u < 0 || u > 1) continue;
      const r = cross(w, e1);
      const v = dot(d, r) / det;
      if (v < 0 || u + v > 1) continue;
      if (dot(e2, r) / det > 0) n++;
    }
    return n;
  };
  return (p) => rays.filter((d) => count(p, d) % 2 === 1).length >= 2;
}

/** 点の集まりのいちばん長い向き（共分散の第1主成分。べき乗法） */
function principal(list) {
  const c = mean(list);
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const q of list) {
    const d = sub(q, c);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  let v = [1, 0.3, 0.2];
  for (let k = 0; k < 40; k++) v = unit([0, 1, 2].map((i) => dot(m[i], v)));
  return v;
}

// ───────────────────────── 短胃動脈 ─────────────────────────

/**
 * 短胃動脈: 脾動脈の終わりの方（脾門の近くの枝）から出て、胃脾間膜の中を胃底と大弯の上部へ扇のように広がる数本（3Dでは4本）。
 * 終わりは胃底の大弯の、脾臓の方を向いた面（胃の断面の中で、断面の中心から脾臓の中心への向きを ±35° 回した向きにいちばん出ている点）を、
 * 胃のいちばん上の 18mm 下から 54mm 下まで（上の枝ほど後ろ寄り）。始まりは、脾門の近く（脾臓の中心から 3.5cm の中）で脾臓の外にある脾動脈の点のうち、
 * 終わりにいちばん近い点
 */
export function shortGastric(g) {
  const st = g.bounds("stomach");
  const spleen = g.center("spleen");
  const inSpleen = insideOf(g, "spleen");
  const artery = points(g, "splenic artery").filter((q) => dist(q, spleen) < 0.035 && !inSpleen(q));
  if (artery.length < 10) throw new Error("短胃動脈: 脾門の近くに脾動脈がありません");
  return [[0.018, -35], [0.03, -12], [0.042, 12], [0.054, 35]].map(([drop, deg]) => {
    const y = st.hi[1] - drop;
    const c = g.sec("stomach", y);
    const base = unit([spleen[0] - c.cx, 0, spleen[2] - c.cz]);
    const a = (deg * Math.PI) / 180;
    // 上から見て、脾臓の向き（左）を前（+z）の方へ deg だけ回す（負なら後ろへ）
    const toward = unit([base[0] * Math.cos(a) - base[2] * Math.sin(a), 0, base[0] * Math.sin(a) + base[2] * Math.cos(a)]);
    const wall = g.extreme("stomach", y, toward[0], toward[2]);
    const end = add(wall, mul(toward, -0.0004)); // 胃の壁にわずかに入る
    const start = nearest(artery, end);
    // 胃脾間膜の中を、脾臓と胃の間のすき間（まん中を胃の側・上へ少し）を通る
    const mid = lerp3(start, end, 0.5, add(mul(toward, -0.002), [0, 0.002, 0]));
    return [start, mid, end];
  });
}

// ───────────────────────── 回腸の動脈弓と直動脈 ─────────────────────────

/**
 * 回腸動脈（BodyParts3D の1本）の先と、いちばん近い回腸の腸管（形の組）。
 * 返り値: E＝回腸動脈の先（回腸にいちばん近い点の近く 2mm の平均）、N＝E にいちばん近い腸の面の点、axis＝腸の向き（N のまわり 20mm の点の主成分）、
 * loop＝その腸管の点の列
 */
function ilealEnd(g) {
  const artery = points(g, "ileal artery");
  const loops = ["proximal part of ileum", "middle part of ileum", "distal part of ileum"].flatMap((name) => g.components(name));
  let best = null;
  for (const loop of loops) {
    for (const a of artery) {
      const n = nearest(loop, a);
      const d = dist(a, n);
      if (!best || d < best.d) best = { d, a, n, loop };
    }
  }
  const E = mean(artery.filter((q) => dist(q, best.a) < 0.002));
  const near = best.loop.filter((q) => dist(q, best.n) < 0.02);
  return { E, N: best.n, axis: principal(near), loop: best.loop };
}

/**
 * 回腸の動脈弓（3Dでは1つ）: 回腸動脈の先から、腸に沿って両側へ 13mm ずつ、腸の面から回腸動脈の先と同じだけ離れた弧。
 * 直動脈: 弓の 5か所から腸間膜の付く縁（腸の面の、弓の方を向いた所）へまっすぐ入る細い枝。腸の壁に着いたら左右へ短く分かれて壁を包む
 */
export function ilealVessels(g) {
  const { E, N, axis, loop } = ilealEnd(g);
  // 腸の面の、弓の方を向いた点（腸の向きに直交する薄い断面の点のうち、弓の点にいちばん近いもの）
  const border = (p) => {
    const ring = loop.filter((q) => Math.abs(dot(sub(q, p), axis)) < 0.0012);
    return nearest(ring.length ? ring : loop, p);
  };
  const off = sub(E, N);
  const arcade = [-0.013, -0.0065, 0, 0.0065, 0.013].map((t) => {
    const n = border(add(N, mul(axis, t)));
    // 弓は両端で腸へ少し寄る（となりの弓につながる形）
    return add(n, mul(off, 1 - 0.25 * (Math.abs(t) / 0.013) ** 2));
  });
  arcade[2] = E;
  const recta = [];
  for (const t of [-0.01, -0.005, 0, 0.005, 0.01]) {
    const along = add(N, mul(axis, t));
    const wall = border(add(along, off));
    // 弓の上の始まり（弓の点を腸の向きで補間）
    const k = (t + 0.013) / 0.0065;
    const i = Math.min(3, Math.floor(k));
    const start = lerp3(arcade[i], arcade[i + 1], k - i);
    const into = unit(sub(wall, start));
    const end = add(wall, mul(into, 0.0004));
    recta.push([start, lerp3(start, end, 0.5), end]);
    // 壁を左右へ包む短い枝（腸の向きと、入る向きに直交する向きへ）
    const across = unit(cross(axis, into));
    for (const s of [1, -1]) {
      // 腸の面は横へ 3.5mm で 0.6mm ほど離れるので、0.4mm だけ入れて面の上に沿わせる
      const side = add(wall, add(mul(across, s * 0.0035), mul(into, 0.0004)));
      recta.push([wall, lerp3(wall, side, 0.5, mul(across, s * 0.0004)), side]);
    }
  }
  return { arcade, recta, E, N, axis };
}

// ───────────────────────── 硬膜静脈洞 ─────────────────────────

/**
 * 静脈洞交会の中心: 上矢状静脈洞のいちばん下の点と、左右の横静脈洞のいちばん内側の端の平均
 */
function confluenceCenter(g) {
  const sss = points(g, "superior sagittal sinus");
  const low = sss.reduce((a, b) => (b[1] < a[1] ? b : a));
  const ends = ["right", "left"].map((side) => {
    const t = points(g, `${side} transverse sinus`);
    return t.reduce((a, b) => (Math.abs(b[0]) < Math.abs(a[0]) ? b : a));
  });
  return mean([low, ...ends]);
}

/** 小脳テントの正中の稜（大脳鎌の付く線）の、前後の位置 z での上の面の高さ（正中から 5mm の中の点のいちばん上） */
function tentoriumTop(g, z) {
  const t = points(g, "tentorium cerebelli").filter((q) => Math.abs(q[0]) < 0.005 && Math.abs(q[2] - z) < 0.0015);
  if (!t.length) throw new Error(`静脈洞: 前後 ${z.toFixed(3)} に小脳テントの稜がありません`);
  return Math.max(...t.map((q) => q[1]));
}

/**
 * 硬膜静脈洞の後ろの部分。Z-Anatomy の直静脈洞・後頭静脈洞は、この模型では視床の下から大後頭孔の前へ（4〜5cm 前に）ずれているので作り直す。
 * - 静脈洞交会: 上矢状静脈洞と左右の横静脈洞が合う所（内後頭隆起の前）の、左右に長いふくらみと上下に短いふくらみ
 * - 直静脈洞: 小脳テントの正中の稜（大脳鎌が付く線）のいちばん高い所（テントの頂）から、稜の上を後ろへ下って静脈洞交会へ
 * - 大大脳静脈: 松果体のすぐ上（松果体の前後のまん中で、上の面の 2.2mm 上）から、膨大の下を後ろへ回って直静脈洞の始まりへ。
 *   この模型ではテントの頂が膨大と松果体より低いので、後ろへ少し下りながら合わさる
 * - 後頭静脈洞: 静脈洞交会から、後頭骨の内面の正中（内後頭稜）に沿って大後頭孔の後ろの縁へ
 */
export function duralSinuses(g) {
  const C = confluenceCenter(g);
  // テントの頂（稜の上の面がいちばん高い前後の位置）
  let apex = null;
  for (let z = C[2] + 0.02; z <= C[2] + 0.06; z += 0.001) {
    let y;
    try { y = tentoriumTop(g, z); } catch { continue; }
    if (!apex || y > apex[1]) apex = [0, y, z];
  }
  if (!apex) throw new Error("静脈洞: 小脳テントの頂が求まりません");
  const RS = 0.0018;
  const J = [C[0], apex[1] + RS + 0.0004, apex[2]];
  // 直静脈洞: 頂から稜の上を後ろへ（2mm ごと）。後ろの端は静脈洞交会へ下る
  const straight = [J];
  for (let z = apex[2] - 0.006; z > C[2] + 0.009; z -= 0.006) straight.push([C[0], tentoriumTop(g, z) + RS * 0.6, z]);
  straight.push([C[0], C[1] + 0.002, C[2] + 0.003], C);
  // 大大脳静脈: 松果体の上から、膨大の下を後ろへ回って直静脈洞の始まり（J）へ
  const pin = points(g, "pineal body");
  const pb = g.bounds("pineal body");
  const cc = points(g, "corpus callosum").filter((q) => Math.abs(q[0]) < 0.003);
  const under = (z, above) => {
    const r = cc.filter((q) => Math.abs(q[2] - z) < 0.0015 && q[1] > above);
    return r.length ? Math.min(...r.map((q) => q[1])) : null;
  };
  const zP = (pb.lo[2] + pb.hi[2]) / 2;
  const pTop = Math.max(...pin.filter((q) => Math.abs(q[2] - zP) < 0.002).map((q) => q[1]));
  const ccAbove = under(zP, pTop);
  if (ccAbove === null) throw new Error("静脈洞: 松果体の上に脳梁がありません");
  // 始まりは松果体のすぐ上（脳梁の膨大との間の下寄り）
  const G0 = [C[0], Math.min(pTop + 0.0022, (pTop + ccAbove) / 2), zP];
  // 松果体の後ろの端の後ろ（2mm）で、テントの稜の上と膨大の下のまん中
  const zB = pb.lo[2] - 0.002;
  const tB = tentoriumTop(g, Math.min(zB, apex[2] + 0.008));
  const ccB = under(zB, tB) ?? tB + 0.008;
  const G1 = [C[0], (tB + ccB) / 2, zB];
  const gcv = [G0, lerp3(G0, G1, 0.5, [0, 0.001, 0]), G1, J];
  // 後頭静脈洞: 後頭骨の内面の正中（|x| < 4mm で、大後頭孔より後ろの鱗部の点のいちばん前）の 2mm 前
  const occ = points(g, "occipital bone").filter((q) => Math.abs(q[0]) < 0.004 && q[2] < C[2] + 0.05);
  const ob = g.bounds("occipital bone");
  const occipital = [C];
  for (let y = C[1] - 0.005; y > ob.lo[1] + 0.005; y -= 0.004) {
    const r = occ.filter((q) => Math.abs(q[1] - y) < 0.002);
    if (!r.length) continue;
    occipital.push([C[0], y, Math.max(...r.map((q) => q[2])) + 0.0022]);
  }
  return { C, J, apex, straight, gcv, occipital, RS };
}

// ───────────────────────── 直腸静脈叢 ─────────────────────────

/**
 * 直腸（BodyParts3D の直腸は肛門管まで1つの形）の高さ y の断面の、中心から向き θ の外の面までの距離。
 * 断面の輪郭は三角形と平面の交わりの線分（g.sec の点は2つずつ組）なので、中心からの光線と線分の交わりのいちばん遠いもの
 */
function rectumRadius(g, y, theta) {
  const c = g.sec("rectum", y);
  const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2;
  const d = [Math.cos(theta), Math.sin(theta)];
  let r = 0;
  for (let i = 0; i + 1 < c.xs.length; i += 2) {
    const px = c.xs[i] - cx, pz = c.zs[i] - cz, qx = c.xs[i + 1] - cx, qz = c.zs[i + 1] - cz;
    const ex = qx - px, ez = qz - pz;
    const den = d[0] * ez - d[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (px * ez - pz * ex) / den;
    const u = (px * d[1] - pz * d[0]) / den;
    if (t > 0 && u >= 0 && u <= 1) r = Math.max(r, t);
  }
  return { center: [cx, y, cz], dir: [d[0], 0, d[1]], r };
}

/**
 * 直腸静脈叢の網: 肛門管の高さの3つの輪と、輪の間をジグザグにつなぐ静脈。輪の点（around 個）は高さと面からの距離を少しずつ揺らし、
 * 曲がりくねった静脈の網に見せる。offset は直腸の外の面からの距離（負なら面の内＝粘膜の下）
 */
function rectalNet(g, heights, offset, around = 12) {
  const rings = heights.map((y, j) => {
    const ring = [];
    for (let k = 0; k < around; k++) {
      const theta = (2 * Math.PI * k) / around + (j % 2) * (Math.PI / around);
      const wobble = Math.sin(3 * theta + j * 1.7);
      const yy = y + 0.0009 * wobble;
      const { center, dir, r } = rectumRadius(g, yy, theta);
      ring.push(add(center, mul(dir, Math.max(0.002, r + offset * (1 + 0.25 * Math.cos(2 * theta + j))))));
    }
    return ring;
  });
  const lines = [];
  for (const ring of rings) lines.push([...ring, ring[0]]);
  for (let j = 0; j < rings.length - 1; j++) {
    for (let k = 0; k < around; k++) {
      // となりの輪の、半分ずれた点へ（網の目）。まん中を面に沿って少しふくらませる
      const a = rings[j][k], b = rings[j + 1][(k + (j % 2 === 0 ? 0 : 1)) % around];
      const c = rings[j + 1][(k + (j % 2 === 0 ? around - 1 : 0)) % around];
      for (const to of k % 2 === 0 ? [b] : [b, c]) lines.push([a, lerp3(a, to, 0.5), to]);
    }
  }
  return lines;
}

/** 肛門管の高さ: 直腸の形の下の端（肛門）と、その上 33mm（肛門直腸の境）。櫛状線はそのまん中 */
function analCanal(g) {
  const lo = g.bounds("rectum").lo[1];
  return { anus: lo, top: lo + 0.033, pectinate: lo + 0.0165 };
}

/** 内直腸静脈叢: 櫛状線より上（肛門柱の高さ）の粘膜の下。直腸の面の 1.8mm 内 */
export function internalRectalPlexus(g) {
  const a = analCanal(g);
  return rectalNet(g, [a.pectinate + 0.002, lerp(a.pectinate, a.top, 0.5), a.top - 0.002], -0.0018);
}

/** 外直腸静脈叢: 櫛状線より下、肛門のまわりの皮膚の下。直腸の面の 1.2mm 外 */
export function externalRectalPlexus(g) {
  const a = analCanal(g);
  return rectalNet(g, [a.anus + 0.0025, lerp(a.anus, a.pectinate, 0.5), a.pectinate - 0.002], 0.0012);
}

// ───────────────────────── 精索 ─────────────────────────

/**
 * 精索（右・左）: 精巣の上の端から深鼡径輪まで、精管・精巣動脈・精巣静脈（蔓状静脈叢）を包むひも。
 * 中心線は高さ 4mm ごとの、精巣動脈と精巣静脈の点の平均と精管の点の平均のまん中（精巣の上の端の 1mm 上から）。
 * 終わり（深鼡径輪）は、精管が動静脈から離れる所（動静脈の中心から精管のいちばん近い点まで 9mm を超える最初の高さ）
 */
export function spermaticCord(g, side) {
  const te = g.bounds(`${side} testis`);
  const vessels = [...points(g, `${side} testicular artery`), ...points(g, `${side} testicular vein`)];
  const duct = points(g, `${side} deferent duct`);
  const line = [];
  let prev = null;
  for (let y = te.hi[1] + 0.001; y < te.hi[1] + 0.2; y += 0.004) {
    // 高さの帯の中で、前の点に近い組（腹の中へ上る部分と分ける）
    let band = vessels.filter((q) => Math.abs(q[1] - y) < 0.002);
    if (prev) band = band.filter((q) => dist(q, prev) < 0.015);
    if (!band.length) break;
    const c = mean(band);
    const d = dist(nearest(duct, c), c);
    if (line.length >= 4 && d > 0.009) break;
    // 中心線は動静脈と精管（同じ高さの帯で動静脈の 12mm の中）のまん中
    const near = duct.filter((q) => Math.abs(q[1] - y) < 0.002 && dist(q, c) < 0.012);
    line.push(near.length ? lerp3(c, mean(near), 0.5) : c);
    prev = c;
  }
  if (line.length < 6) throw new Error(`精索（${side}）: 精巣動静脈の道すじが求まりません（${line.length} 点）`);
  // 帯ごとの平均は左右・前後にゆれるので、前後2点ずつの平均で3回ならす（両端はそのまま）
  for (let round = 0; round < 3; round++) {
    const prev = line.map((q) => [...q]);
    for (let i = 1; i < line.length - 1; i++) line[i] = mean(prev.slice(Math.max(0, i - 2), i + 3));
  }
  return line;
}
