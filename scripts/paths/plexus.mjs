// 神経叢の道すじ（docs/模型とピンの欠け.md 段階2 その4）: 頚神経叢とその枝・頚神経ワナ、腕神経叢の外側神経束・内側神経束、
// 腰神経叢・肋下神経・腰仙骨神経幹、仙骨神経叢・下殿神経・内閉鎖筋神経・尾骨神経叢。
// scripts/paths/index.mjs の PATHS から使う（g は index.mjs の geometry）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 点は座標を手で置かず、目印の形（Z-Anatomy の脊髄神経節・神経、BodyParts3D の骨・筋・血管）の断面と端から求める。
// Z-Anatomy の神経の根の部分（腰神経叢・仙骨神経叢の根、腕神経叢の幹と部）はすでにあるので、それとつながるように作る。
import { add, sub, mul } from "./tube.mjs";

const sign = (side) => (side === "right" ? -1 : 1);
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t, d = [0, 0, 0]) => a.map((v, k) => lerp(v, b[k], t) + d[k]);
const mean = (points) => [0, 1, 2].map((k) => points.reduce((s, q) => s + q[k], 0) / points.length);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ORD = ["first", "second", "third", "fourth", "fifth"];

/** 形の点の列（[x, y, z] の配列） */
function points(g, name) {
  const p = g.pts(name);
  const out = [];
  for (let i = 0; i < p.length; i += 3) out.push([p[i], p[i + 1], p[i + 2]]);
  return out;
}

/** 点の列のうち、score がいちばん大きい点の近く（within）の平均（神経の端など） */
function tip(list, score, within = 0.002) {
  let best = list[0];
  for (const q of list) if (score(q) > score(best)) best = q;
  return mean(list.filter((q) => dist(q, best) <= within));
}

/** 形の点のうち p にいちばん近い点（filter で選べる）。無ければ null */
function nearest(list, p, filter = () => true) {
  let best = null, d = Infinity;
  for (const q of list) {
    if (!filter(q)) continue;
    const e = dist(q, p);
    if (e < d) { d = e; best = q; }
  }
  return best;
}

/**
 * 管の形の神経の中心線: 始まり c からの距離 r（±0.5mm）の殻にかかる点の平均を r ごとに（輪の欠けた殻は使わない）。
 * 返り値は [r, 点] の列
 */
function trace(list, c, r0, r1, step = 0.001, min = 8) {
  const out = [];
  for (let r = r0; r <= r1 + 1e-9; r += step) {
    const ring = list.filter((q) => Math.abs(dist(q, c) - r) < 0.0005);
    if (ring.length >= min) out.push([r, mean(ring)]);
  }
  return out;
}

/** 断面の中で、前後の位置 z の近く（±band）の点のうち s の側（右 -1・左 +1）にいちばん出ている x（sideAt と同じ。無ければ null） */
function sideX(g, name, y, z, s, band = 0.004) {
  try { return g.sideAt(name, y, z, s, band); } catch { return null; }
}

/** 断面の中で、左右の位置 x の近く（±band）の点のいちばん前の z（無ければ null） */
function frontZ(g, name, y, x, band = 0.004) {
  let c;
  try { c = g.sec(name, y); } catch { return null; }
  let best = null;
  for (let i = 0; i < c.xs.length; i++) if (Math.abs(c.xs[i] - x) <= band && (best === null || c.zs[i] > best)) best = c.zs[i];
  return best;
}

/** 断面（無ければ null） */
function secOr(g, name, y) {
  try { return g.sec(name, y); } catch { return null; }
}

/** 脊髄神経節（Z-Anatomy。第2頚〜第2腰の21組）を上から順に。[0] が第2頚神経、[19] が第1腰神経 */
function spinalGanglia(g, side) {
  const list = g.components(`${side} spinal ganglion`).map(mean).sort((a, b) => b[1] - a[1]);
  if (list.length !== 21) throw new Error(`神経叢: 脊髄神経節（${side}）が21組でなく ${list.length} 組です`);
  return list;
}

// ───────────────────────── 頚神経叢 ─────────────────────────

/**
 * 頚神経叢（第1〜第4頚神経の前枝）。前枝は椎骨動脈の後ろを外側へ出て、横突起の先の前（肩甲挙筋・中斜角筋の起始の前の面）で
 * 上下にワナ（輪）をつくる。皮枝は第2〜第4頚神経のワナから胸鎖乳突筋の後ろを外側へ進み、後縁のまん中（神経点）に集まる。
 * 頚神経ワナの下根は第2・第3頚神経のワナから出る。
 */
export function cervicalPlexus(g, side) {
  const s = sign(side);
  const G = spinalGanglia(g, side);
  const [G2, G3, G4] = G;
  // 第1頚神経には脊髄神経節の形が無い（後根が無いことも多い）。環椎の高さに、第2頚神経節と同じ深さで置く
  const atlas = g.bounds("atlas");
  const G1 = [G2[0], lerp(atlas.lo[1], atlas.hi[1], 0.45), G2[2] - 0.003];
  // 前枝の外側の端: 肩甲挙筋・中斜角筋の断面（横突起の後結節に付く所）の前の面
  const LS = `${side} levator scapulae`, SM = `${side} scalenus medius`;
  const lsTop = g.bounds(LS).hi[1];
  const rim = (y0) => {
    const y = Math.min(y0, lsTop - 0.006);
    const cs = [secOr(g, LS, y), secOr(g, SM, y)].filter(Boolean);
    if (!cs.length) throw new Error(`頚神経叢（${side}）: 高さ ${y.toFixed(3)} に肩甲挙筋・中斜角筋がありません`);
    const x = cs.reduce((a, c) => a + c.cx, 0) / cs.length;
    const z = Math.max(...cs.map((c) => c.z1));
    return [x, y0, z + 0.0025];
  };
  const R = [G1, G2, G3, G4].map((q) => rim(q[1] - 0.004));
  const rami = [G1, G2, G3, G4].map((q, k) => [q, lerp3(q, R[k], 0.45, [0, -0.001, -0.002]), R[k]]);
  // ワナ: となりの前枝の端どうしを、前外側へふくらむ弧でつなぐ
  const loops = [0, 1, 2].map((k) => [R[k], lerp3(R[k], R[k + 1], 0.5, [s * 0.003, 0, 0.003]), R[k + 1]]);
  const loop = (k) => loops[k][1];
  // 神経点: 胸鎖乳突筋の後縁のまん中（後ろ外側にいちばん出ている所）のすぐ深く
  const SCM = `${side} sternocleidomastoid`;
  const sb = g.bounds(SCM);
  const yN = lerp(sb.lo[1], sb.hi[1], 0.5);
  const edge = g.extreme(SCM, yN, s * 0.5, -1);
  const N = [edge[0] - s * 0.001, yN, edge[2] - 0.003];
  // 皮枝の幹: 第2・第3、第3・第4頚神経のワナから神経点へ（胸鎖乳突筋の後ろ、内頚静脈の外側）
  const trunks = [loop(1), loop(2)].map((q) => [q, lerp3(q, N, 0.5, [s * 0.003, 0.002, -0.002]), N]);
  return { G: [G1, G2, G3, G4], R, rami, loops, N, edge, trunks, yN };
}

/** 胸鎖乳突筋の表面（外側の面）の点: 高さ y・前後の位置 z で、いちばん外側の点の out 外 */
function scmSurface(g, side, y, z, out = 0.0018) {
  const s = sign(side);
  const x = sideX(g, `${side} sternocleidomastoid`, y, z, s, 0.005);
  return x === null ? null : [x + s * out, y, z];
}

/** 胸鎖乳突筋の後縁（高さ y で後ろ外側にいちばん出ている所）の out 外 */
function scmBorder(g, side, y, out = 0.0018) {
  const s = sign(side);
  const e = g.extreme(`${side} sternocleidomastoid`, y, s * 0.5, -1);
  return [e[0] + s * out, y, e[2] - out];
}

/** 外耳（左右で1つの形）のうち side の側の点 */
function earPoints(g, side) {
  const s = sign(side);
  return points(g, "external ear").filter((q) => q[0] * s > 0.03);
}

/** 皮枝の始まり: 神経点から胸鎖乳突筋の後縁を回って表面へ */
function emerge(g, side, cp, dy = 0) {
  const b = scmBorder(g, side, cp.yN + dy);
  return [cp.N, b];
}

/** 小後頭神経（第2頚神経）: 神経点から胸鎖乳突筋の後縁に沿って上り、耳介の後ろ上の後頭部の皮膚へ */
export function lesserOccipital(g, side, cp) {
  const s = sign(side);
  const sb = g.bounds(`${side} sternocleidomastoid`);
  const line = emerge(g, side, cp, 0.004);
  for (let y = cp.yN + 0.016; y < sb.hi[1] - 0.012; y += 0.014) line.push(scmBorder(g, side, y, 0.0022));
  const ear = earPoints(g, side);
  const back = tip(ear, (q) => -q[2], 0.004); // 耳介のいちばん後ろ
  const top = line.at(-1);
  line.push([lerp(top[0], back[0], 0.6) + s * 0.002, back[1] + 0.006, lerp(top[2], back[2], 0.5) - 0.012]);
  line.push([back[0] - s * 0.006, back[1] + 0.014, back[2] - 0.016]);
  return line;
}

/** 大耳介神経（第2・第3頚神経）: 神経点から胸鎖乳突筋の表面をまっすぐ上り、耳垂の下（耳介の後ろと耳下腺の上）へ */
export function greatAuricular(g, side, cp) {
  const ear = earPoints(g, side);
  const low = Math.min(...ear.map((q) => q[1]));
  const lobe = mean(ear.filter((q) => q[1] < low + 0.005)); // 耳垂
  const line = emerge(g, side, cp, 0.002);
  const z0 = line.at(-1)[2] + 0.004;
  const y1 = lobe[1] - 0.008;
  for (let k = 1; k <= 5; k++) {
    const t = k / 6;
    const p = scmSurface(g, side, lerp(cp.yN + 0.004, y1, t), lerp(z0, lobe[2] - 0.006, t));
    if (p) line.push(p);
  }
  line.push([lobe[0], lobe[1] - 0.004, lobe[2] - 0.002]);
  return line;
}

/** 頚横神経（第2・第3頚神経）: 神経点から胸鎖乳突筋の表面を前へ横切り、前縁を越えて舌骨下筋の前を正中の近くまで */
export function transverseCervical(g, side, cp) {
  const s = sign(side);
  const SCM = `${side} sternocleidomastoid`;
  const y = cp.yN - 0.004;
  const line = emerge(g, side, cp, -0.002);
  const c = g.sec(SCM, y);
  const z0 = line.at(-1)[2] + 0.004;
  for (let k = 1; k <= 4; k++) {
    const p = scmSurface(g, side, y - 0.001 * k, lerp(z0, c.z1 - 0.003, k / 4));
    if (p) line.push(p);
  }
  // 前縁を越えて、胸骨舌骨筋の前（広頚筋の下）を内側へ
  const SH = `${side} sternohyoid`;
  const yE = y - 0.008;
  const sh = g.sec(SH, yE);
  const front = frontZ(g, SH, yE, sh.cx) ?? sh.z1;
  line.push([lerp(line.at(-1)[0], sh.cx, 0.5), yE + 0.003, Math.max(c.z1, front) + 0.003]);
  line.push([sh.cx + s * 0.002, yE, front + 0.0025]);
  line.push([lerp(sh.cx, 0, 0.7), yE - 0.002, front + 0.0025]);
  return line;
}

/**
 * 鎖骨上神経（第3・第4頚神経）: 神経点から後頚三角の下の方を扇のように下り、鎖骨を越えて胸の上部と肩の皮膚へ。
 * 内側・中間・外側の3本（返り値は幹と3本）
 */
export function supraclavicular(g, side, cp) {
  const s = sign(side);
  const CL = `${side} clavicle`;
  const cb = g.bounds(CL);
  const medialEnd = s < 0 ? cb.hi[0] : cb.lo[0], lateralEnd = s < 0 ? cb.lo[0] : cb.hi[0];
  const at = (f) => {
    const x = lerp(medialEnd, lateralEnd, f);
    const a = g.across(CL, x, 0.0025);
    return { x, a };
  };
  const ends = [0.22, 0.5, 0.82].map((f) => {
    const { x, a } = at(f);
    // 鎖骨の上 → 鎖骨の前 → 鎖骨の下（胸の上部の皮膚）
    return [[x, a.y1 + 0.004, lerp(a.z0, a.z1, 0.6)], [x, a.cy, a.z1 + 0.0035], [x - s * 0.002, a.y0 - 0.016, a.z1 + 0.004]];
  });
  const start = emerge(g, side, cp, -0.006);
  const b = start.at(-1);
  const mid = ends[1][0];
  const fork = [lerp(b[0], mid[0], 0.45), lerp(b[1], mid[1], 0.55), lerp(b[2], mid[2], 0.45) + 0.004];
  const trunk = [...start, lerp3(b, fork, 0.5, [0, 0, 0.003]), fork];
  const branches = ends.map((e) => [fork, lerp3(fork, e[0], 0.55, [0, 0, 0.003]), ...e]);
  return { trunk, branches };
}

/**
 * 頚神経ワナ: 上根は舌下神経が内頚動脈・外頚動脈の外側を前へ回る所で離れ、頚動脈鞘の前を下る。
 * 下根は第2・第3頚神経のワナから出て内頚静脈の外側を下り、前へ回る。2つが輪状軟骨の高さで頚動脈鞘の前で合わさって輪になり、
 * 舌骨下筋（胸骨舌骨筋・胸骨甲状筋・肩甲舌骨筋）へ枝を出す
 */
export function ansaCervicalis(g, side, cp) {
  const s = sign(side);
  const IJV = `za:${side} internal jugular vein`;
  const ICA = `${side} internal carotid artery`, CCA = `za:${side} common carotid artery`, ECA = `za:${side} external carotid artery`;
  // 頚動脈鞘の前の面（内頚動脈・総頚動脈・内頚静脈のいちばん前）と、その左右のまん中
  const sheath = (y) => {
    const cs = [ICA, CCA, ECA, IJV].map((n) => secOr(g, n, y)).filter(Boolean);
    const arts = [ICA, CCA].map((n) => secOr(g, n, y)).filter(Boolean);
    if (!cs.length) throw new Error(`頚神経ワナ（${side}）: 高さ ${y.toFixed(3)} に頚動脈鞘の形がありません`);
    return { z: Math.max(...cs.map((c) => c.z1)), x: (arts.length ? arts : cs).reduce((a, c) => a + c.cx, 0) / (arts.length || cs.length) };
  };
  // 上根の始まり: 舌下神経が内頚動脈の外側を前へ横切る所（舌下神経の点のうち、その高さの内頚動脈の中心に水平にいちばん近い点）
  // （動脈の壁から 1.5mm より外の点だけ）
  const ib = g.bounds(ICA);
  let H = null, hd = Infinity;
  for (const q of points(g, `${side} hypoglossal nerve (xii)`)) {
    if (q[1] < ib.lo[1] + 0.012 || q[1] > ib.lo[1] + 0.05) continue; // 内頚動脈の形の下の端（開いた口）の近くは除く
    const c = secOr(g, ICA, q[1]);
    if (!c) continue;
    const r = Math.max(...c.xs.map((x, i) => Math.hypot(x - c.cx, c.zs[i] - c.cz)));
    const d = Math.hypot(q[0] - c.cx, q[2] - c.cz);
    if (d >= r + 0.0015 && d < hd) { hd = d; H = q; }
  }
  if (!H) throw new Error(`頚神経ワナ（${side}）: 舌下神経が内頚動脈を横切る所がありません`);
  // 輪の下端: 輪状軟骨の高さ
  const cr = g.bounds("cricoid cartilage");
  const yL = lerp(cr.lo[1], cr.hi[1], 0.4);
  const ijvL = g.sec(IJV, yL);
  const shL = sheath(yL);
  const L = [lerp(ijvL.cx, shL.x, 0.6), yL, shL.z + 0.0035];
  const superior = [H];
  for (let y = H[1] - 0.012; y > yL + 0.01; y -= 0.012) {
    const sh = sheath(y);
    superior.push([sh.x, y, sh.z + 0.0025]);
  }
  superior.push(L);
  // 下根: 第2・第3頚神経のワナから、内頚静脈の外側を下って前へ回る
  const from = cp.loops[1][1];
  const inferior = [from];
  for (let y = from[1] - 0.01; y > yL + 0.008; y -= 0.012) {
    const v = secOr(g, IJV, y);
    if (!v) continue;
    inferior.push([(s < 0 ? v.x0 : v.x1) + s * 0.003, y, lerp(v.z0, v.z1, 0.55)]);
  }
  inferior.push([(s < 0 ? ijvL.x0 : ijvL.x1) + s * 0.0025, yL + 0.004, ijvL.z1 + 0.0025]);
  inferior.push(L);
  // 舌骨下筋への枝（輪の下端から、筋の外側の縁へ）
  const muscle = (name, dy) => {
    const y = yL - dy;
    const c = g.sec(name, y);
    const xEdge = s < 0 ? c.x0 : c.x1;
    return [L, [lerp(L[0], xEdge, 0.5), lerp(L[1], y, 0.5), Math.max(L[2], c.cz) + 0.001], [xEdge + s * 0.0005, y, c.cz]];
  };
  // 肩甲舌骨筋（上腹）はこの高さで内頚静脈の前を斜めに横切り、模型では静脈と重なるので、筋の断面の前寄りの中心へ
  const om = g.sec(`${side} omohyoid`, yL - 0.002);
  const omo = [L, [lerp(L[0], om.cx, 0.5), yL - 0.001, Math.max(L[2], om.z1) + 0.001], [om.cx, yL - 0.002, lerp(om.cz, om.z1, 0.6)]];
  const branches = [muscle(`${side} sternohyoid`, 0.012), muscle(`${side} sternothyroid`, 0.008), omo];
  return { superior, inferior, branches };
}

// ───────────────────────── 腕神経叢の神経束 ─────────────────────────

/**
 * 腕神経叢の外側神経束・内側神経束。Z-Anatomy には根・幹・部と後神経束はあるが、外側・内側神経束が無く、
 * 正中神経・尺骨神経は部の端から直に始まり、筋皮神経は上腕で始まる。
 * - 外側神経束: 上神経幹と中神経幹の前部の端から、腋窩動脈の外側（上肢を下ろした姿勢では上）を小胸筋の外側の縁まで。
 *   そこで筋皮神経（Z-Anatomy の始まりまで）と正中神経の外側根に分かれる
 * - 内側神経束: 下神経幹の前部の端から、腋窩動脈の内側（下）を尺骨神経に沿って同じ所まで。正中神経の内側根を出す
 *   （内側根は動脈の前を横切って外側根と合わさる＝正中神経のワナ）
 */
export function brachialCords(g, side) {
  const s = sign(side);
  const end = (part) => tip(points(g, `${side} anterior division of ${part} trunk of brachial plexus`), (q) => q[0] * s, 0.002);
  const sup = end("superior"), mid = end("middle"), inf = end("inferior");
  const A = `${side} axillary artery`;
  const pm = g.bounds(`${side} pectoralis minor`);
  const xF = (s < 0 ? pm.lo[0] : pm.hi[0]) - s * 0.003; // 小胸筋の外側の縁
  // 外側神経束: 動脈の上（外側）
  const L0 = lerp3(sup, mid, 0.5);
  const lateral = [L0];
  const n = Math.max(2, Math.round(Math.abs(xF - L0[0]) / 0.007));
  for (let k = 1; k <= n; k++) {
    const x = lerp(L0[0], xF, k / n);
    const a = g.across(A, x, 0.0015);
    lateral.push([x, a.y1 + 0.0026, lerp(a.z0, a.z1, 0.55)]);
  }
  const FL = lateral.at(-1);
  // 正中神経の外側根と内側根が合わさる所（小胸筋の外側の縁の 13mm 外側の正中神経）
  const MD = `${side} median nerve`;
  const xM = xF + s * 0.013;
  const m = g.across(MD, xM, 0.0015);
  const M = [xM, m.cy, m.cz];
  const lateralRoot = [FL, lerp3(FL, M, 0.5, [0, 0.001, 0.0015]), M];
  // 筋皮神経の始まり（Z-Anatomy の筋皮神経のいちばん内側の端）まで
  const mc = tip(points(g, `${side} musculocutaneous nerve`), (q) => -q[0] * s, 0.002);
  // 外側根より外側（上）を通って離れる
  const toMc = [FL, lerp3(FL, mc, 0.3, [s * 0.004, 0.007, 0.001]), lerp3(FL, mc, 0.65, [s * 0.002, 0.004, 0.0005]), mc];
  // 内側神経束: 尺骨神経の中心に沿う（Z-Anatomy の尺骨神経は下神経幹の前部の端から始まる）
  const UL = `${side} ulnar nerve`;
  const medial = [inf];
  const nM = Math.max(2, Math.round(Math.abs(xF - inf[0]) / 0.007));
  for (let k = 1; k <= nM; k++) {
    const x = lerp(inf[0] + s * 0.003, xF, k / nM);
    const u = g.across(UL, x, 0.0015);
    medial.push([x, u.cy, u.cz]);
  }
  const FM = medial.at(-1);
  // 内側根: 動脈の前を横切って正中神経へ
  const xC = lerp(FM[0], M[0], 0.5);
  const ac = g.across(A, xC, 0.002);
  const medialRoot = [FM, [xC, lerp(FM[1], M[1], 0.5), ac.z1 + 0.002], M];
  return { lateral, lateralRoot, toMc, medial, medialRoot, M };
}

// ───────────────────────── 腰神経叢 ─────────────────────────

/**
 * 腰神経の椎間孔の点（脊髄神経節の位置）。Z-Anatomy の脊髄神経節は第2腰神経まで。第3腰神経から下は、
 * その下の椎間円板（第3腰神経なら第3・第4腰椎の間）の高さのまん中で、円板の後ろの縁の 4.5mm 後ろ・第1・第2腰神経の神経節と同じ左右の位置に置く
 * （第2腰神経で確かめると、神経節の実際の位置と 3mm 以内）
 */
function lumbarForamina(g, side) {
  const G = spinalGanglia(g, side);
  const L1 = G[19], L2 = G[20];
  const x = (L1[0] + L2[0]) / 2;
  const at = (n) => {
    const d = `intervertebral disk of ${ORD[n - 1]} lumbar vertebra`;
    const b = g.bounds(d);
    const y = lerp(b.lo[1], b.hi[1], 0.5);
    return [x, y, g.sec(d, y).z0 - 0.0045];
  };
  return { T12: G[18], L1, L2, L3: at(3), L4: at(4), L5: at(5) };
}

/**
 * 腰神経叢（第1〜第4腰神経の前枝）: 椎間孔から大腰筋の後ろの部分（横突起の前）に入り、筋の中で上下につながる。
 * 枝の根もと（Z-Anatomy の腸骨下腹神経・腸骨鼡径神経・陰部大腿神経・外側大腿皮神経・大腿神経・閉鎖神経）へつなぐ
 */
export function lumbarPlexus(g, side) {
  const s = sign(side);
  const F = lumbarForamina(g, side);
  const PS = `${side} psoas major`;
  const inPsoas = (q) => {
    const y = q[1] - 0.009;
    const c = g.sec(PS, y);
    const medialX = s < 0 ? c.x1 : c.x0, lateralX = s < 0 ? c.x0 : c.x1;
    return [lerp(medialX, lateralX, 0.4), y, lerp(c.z0, c.z1, 0.3)];
  };
  const roots = [F.L1, F.L2, F.L3, F.L4];
  const P = roots.map(inPsoas);
  const rami = roots.map((q, k) => [q, lerp3(q, P[k], 0.5, [s * 0.001, 0.001, -0.002]), P[k]]);
  const loops = [0, 1, 2].map((k) => [P[k], lerp3(P[k], P[k + 1], 0.5, [s * 0.002, 0, 0.002]), P[k + 1]]);
  // 枝の根もとへ: Z-Anatomy の神経の点のうち、出る前枝の点より下（または同じ高さ）でいちばん近い点
  const stem = (from, nerve, below = 0.004, reach = 0.04) => {
    const q = nearest(points(g, `${side} ${nerve}`), from, (p) => p[1] <= from[1] + below && dist(p, from) <= reach);
    return q ? [from, lerp3(from, q, 0.5), q] : null;
  };
  const stems = [
    stem(P[0], "iliohypogastric nerve", 0.01),
    stem(P[0], "ilio-inguinal nerve", 0.01),
    stem(loops[0][1], "genitofemoral nerve"),
    stem(P[1], "lateral femoral cutaneous nerve"),
    stem(P[2], "femoral nerve"),
    stem(P[3], "femoral nerve"),
    stem(P[2], "obturator nerve"),
    stem(P[3], "obturator nerve"),
  ].filter(Boolean);
  return { F, P, rami, loops, stems };
}

/**
 * 肋下神経（第12胸神経の前枝）: 第12胸神経の脊髄神経節から、第12肋骨の下の縁に沿って腰方形筋の前を外側へ →
 * 肋骨の先を過ぎて腹横筋と内腹斜筋の間を前下方へ回り、下腹部の腹壁へ
 */
export function subcostal(g, side) {
  const s = sign(side);
  const { T12 } = lumbarForamina(g, side);
  const RIB = `${side} twelfth rib`, QL = `${side} quadratus lumborum muscle`, TA = `${side} transversus abdominis muscle`;
  const rb = g.bounds(RIB);
  const medialX = s < 0 ? rb.hi[0] : rb.lo[0], lateralX = s < 0 ? rb.lo[0] : rb.hi[0];
  const line = [T12];
  for (let k = 1; k <= 6; k++) {
    const x = lerp(medialX + s * 0.008, lateralX - s * 0.004, k / 6);
    const a = g.across(RIB, x, 0.0025);
    const y = a.y0 - 0.0035;
    const ql = frontZ(g, QL, y, x, 0.005);
    line.push([x, y, Math.max(lerp(a.z0, a.z1, 0.5), ql === null ? -Infinity : ql + 0.002)]);
  }
  // 腹壁: 腹横筋の外の面（内腹斜筋との間）を前下方へ
  const last = line.at(-1);
  const tb = g.sec(TA, last[1] - 0.004);
  const zEnd = tb.z1 - 0.025;
  for (let k = 1; k <= 6; k++) {
    const t = k / 6;
    const y = last[1] - 0.004 - 0.045 * t;
    const z = lerp(last[2] + 0.012, zEnd, t);
    const x = sideX(g, TA, y, z, s, 0.006);
    if (x !== null) line.push([x + s * 0.002, y, z]);
  }
  return line;
}

// ───────────────────────── 腰仙骨神経幹と仙骨神経叢 ─────────────────────────

/** Z-Anatomy の坐骨神経（いちばん大きい組）の中心線（上の端からの距離 r ごと）と上の端 */
function sciaticLine(g, side) {
  const parts = g.components(`${side} sciatic nerve`).sort((a, b) => b.length - a.length);
  const main = parts[0];
  const top = tip(main, (q) => q[1], 0.002);
  const line = trace(main, top, 0.002, 0.12, 0.002);
  if (line.length < 20) throw new Error(`仙骨神経叢: 坐骨神経（${side}）の中心線が求まりません`);
  const at = (y) => line.reduce((a, b) => (Math.abs(b[1][1] - y) < Math.abs(a[1][1] - y) ? b : a))[1];
  return { top, line: line.map(([, q]) => q), at };
}

/**
 * 仙骨の前の面の前仙骨孔（第1〜第4）。岬角（仙骨の前の面のいちばん前の高さ）から仙骨の下の端までを割合で分け、
 * その高さの前の面の点（左右の位置は孔の並び、外へ行くほど孔の間は狭い）から 2mm 中に置く
 * （第3・第4の孔は content/pins.json の前仙骨孔のピンと 2mm 以内）
 */
export function sacralForamina(g, side) {
  const s = sign(side);
  const front = sacrumFront(g);
  const { lo, hi } = sacrumRange(g);
  let yP = hi, zP = -Infinity;
  for (let y = lo + 0.02; y < hi - 0.01; y += 0.002) {
    let z;
    try { z = front(s * 0.012, y); } catch { continue; } // 正中の近くは上の方で前の面の点が無い（椎間円板との間）
    if (z > zP) { zP = z; yP = y; }
  }
  return [0.16, 0.34, 0.51, 0.75].map((f) => {
    const y = yP - f * (yP - lo);
    const x = s * lerp(0.021, 0.0155, f);
    return [x, y, front(x, y) - 0.002];
  });
}

/** 仙骨の上下の範囲（BodyParts3D の仙骨の形は尾骨まで1つなので、下の端は尾骨の上の端） */
function sacrumRange(g) {
  return { lo: g.bounds("coccyx").hi[1], hi: g.bounds("sacrum").hi[1] };
}

/** 仙骨の前の面: (x, y) の近く（±3mm）の点のいちばん前の z。無ければ止める */
function sacrumFront(g) {
  const P = g.pts("sacrum");
  return (x, y) => {
    let z = -Infinity;
    for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i] - x) < 0.003 && Math.abs(P[i + 1] - y) < 0.003) z = Math.max(z, P[i + 2]);
    if (z === -Infinity) throw new Error(`仙骨神経叢: 仙骨の前の面が (${x.toFixed(3)}, ${y.toFixed(3)}) にありません`);
    return z;
  };
}

/**
 * 腰仙骨神経幹: 第4腰神経の前枝の一部（腰神経叢から）と第5腰神経の前枝が大腰筋の内側の縁で合わさり、仙骨の翼（仙腸関節の前）を越えて
 * 骨盤に下り、第1仙骨神経と合わさる。Z-Anatomy の坐骨神経は第5腰椎の高さから始まるので、その上の部分を少し太く包む
 */
export function lumbosacralTrunk(g, side, lp) {
  const s = sign(side);
  const sc = sciaticLine(g, side);
  const S1 = sacralForamina(g, side)[0];
  const J = sc.top;
  const L4 = [lp.P[3], lerp3(lp.P[3], J, 0.5, [-s * 0.002, 0, 0.001]), J];
  const L5 = [lp.F.L5, lerp3(lp.F.L5, J, 0.5, [s * 0.002, 0, 0.002]), J];
  const trunk = [J, ...sc.line.filter((q) => q[1] < J[1] - 0.003 && q[1] > S1[1] - 0.002)];
  return { L4, L5, trunk, sc };
}

/**
 * 仙骨神経叢（第1〜第4仙骨神経の前枝）: 前仙骨孔を出て梨状筋の前を外下方へ集まり、腰仙骨神経幹と合わさって
 * 大坐骨孔（梨状筋の下）へ向かう三角形の板。Z-Anatomy の坐骨神経のその部分を包む
 */
export function sacralPlexus(g, side, lst) {
  const s = sign(side);
  const S = sacralForamina(g, side);
  const sc = lst.sc;
  const yExit = S[3][1] + 0.012; // 大坐骨孔の梨状筋の下（梨状筋下孔）のあたり
  const band = sc.line.filter((q) => q[1] <= S[0][1] + 0.002 && q[1] >= yExit);
  const to = [0.006, 0.012, 0.018].map((d) => sc.at(S[0][1] - d));
  const rami = S.slice(0, 3).map((q, k) => {
    const out = [q[0], q[1], q[2] + 0.004];
    return [q, out, lerp3(out, to[k], 0.5, [0, 0, 0.003]), to[k]];
  });
  // 第4仙骨神経: 陰部神経（Z-Anatomy。第2〜第4仙骨神経）の根もとへ
  const pud = nearest(points(g, `${side} pudendal nerve`), S[3], (p) => p[1] < S[3][1] + 0.01);
  const s4 = pud ? [[S[3], [S[3][0], S[3][1], S[3][2] + 0.004], lerp3(S[3], pud, 0.5, [s * 0.003, 0, 0.004]), pud]] : [];
  return { S, band, rami: [...rami, ...s4], exit: sc.at(yExit), yExit, sc };
}

/** 下殿神経: 梨状筋の下で仙骨神経叢の後ろから出て、大殿筋の深い面に入り、上・外側・下へ枝を広げる */
export function inferiorGluteal(g, side, sp) {
  const s = sign(side);
  const GM = `${side} gluteus maximus`;
  const p0 = sp.sc.at(sp.yExit + 0.004);
  const start = [p0[0], p0[1], p0[2] - 0.003];
  const xD = start[0] + s * 0.012, yD = start[1] - 0.006;
  const deep = (x, y, depth = 0.002) => {
    const z = frontZ(g, GM, y, x, 0.006);
    return z === null ? null : [x, y, z - depth];
  };
  const D = deep(xD, yD);
  if (!D) throw new Error(`下殿神経（${side}）: 大殿筋の深い面がありません`);
  const trunk = [start, lerp3(start, D, 0.5, [0, 0, -0.002]), D];
  const fan = [[0.022, 0.026], [0.036, 0.002], [0.02, -0.03]].map(([dx, dy]) => {
    const e = deep(D[0] + s * dx, D[1] + dy, 0.005);
    const m = deep(D[0] + s * dx * 0.5, D[1] + dy * 0.5, 0.0035);
    return [D, ...(m ? [m] : []), ...(e ? [e] : [])];
  }).filter((l) => l.length >= 3);
  return { trunk, fan };
}

/**
 * 内閉鎖筋神経: 仙骨神経叢から梨状筋の下（梨状筋下孔）で殿部に出て、坐骨棘の後ろを回り、小坐骨孔から入って
 * 内閉鎖筋の骨盤の面（内側の面）へ。坐骨棘は尾骨筋（坐骨棘から起こる）のいちばん外側の端
 */
export function obturatorInternusNerve(g, side, sp) {
  const s = sign(side);
  const spine = tip(points(g, `${side} coccygeus`), (q) => q[0] * s, 0.003);
  const p0 = sp.sc.at(sp.yExit + 0.002);
  const start = [p0[0] - s * 0.002, p0[1], p0[2] + 0.002];
  const behind = [spine[0] + s * 0.004, spine[1] + 0.002, spine[2] - 0.007];
  const below = [spine[0] + s * 0.003, spine[1] - 0.01, spine[2] - 0.001];
  const OI = `${side} obturator internus`;
  const y = spine[1] - 0.016;
  const c = g.sec(OI, y);
  const z = lerp(c.z0, c.z1, 0.45);
  const medialX = sideX(g, OI, y, z, -s, 0.006) ?? (s < 0 ? c.x1 : c.x0);
  const end = [medialX - s * 0.0025, y, z];
  return [start, lerp3(start, behind, 0.5, [s * 0.002, 0, -0.003]), behind, below, lerp3(below, end, 0.5, [-s * 0.002, 0, 0]), end];
}

/**
 * 尾骨神経叢: 第4・第5仙骨神経と尾骨神経の前枝が、尾骨筋の骨盤の面（尾骨の前）でつくる小さな輪。
 * 肛門尾骨神経が尾骨の先のわきから下へ（皮膚へ）
 */
export function coccygealPlexus(g, side) {
  const s = sign(side);
  const S4 = sacralForamina(g, side)[3];
  const apexY = sacrumRange(g).lo + 0.006;
  const S5 = [s * 0.011, apexY, sacrumFront(g)(s * 0.011, apexY) + 0.002];
  const cb = g.bounds("coccyx");
  const yC = cb.hi[1] - 0.009;
  const c = g.sec("coccyx", yC);
  const Co = [(s < 0 ? c.x0 : c.x1) + s * 0.003, yC, c.z1 + 0.0015];
  const low = tip(points(g, "coccyx"), (q) => -q[1], 0.003);
  const loop = [[S4[0], S4[1], S4[2] + 0.003], lerp3(S4, S5, 0.5, [s * 0.003, 0, 0.004]), S5, lerp3(S5, Co, 0.5, [s * 0.002, 0, 0.002]), Co];
  const anococcygeal = [Co, [Co[0], lerp(Co[1], low[1], 0.6), Co[2] - 0.002], [low[0] + s * 0.006, low[1] - 0.006, low[2] - 0.004]];
  return { loop, anococcygeal };
}
