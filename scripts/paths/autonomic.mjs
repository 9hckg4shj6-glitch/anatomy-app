// 自律神経の道すじ（docs/模型とピンの欠け.md 段階2 その5）: 大内臓神経・小内臓神経、椎前神経節（腹腔神経節・大動脈腎動脈神経節・
// 上腸間膜動脈神経節・下腸間膜動脈神経節）、骨盤内臓神経、頭の副交感神経節（翼口蓋神経節・耳神経節・顎下神経節）。
// scripts/paths/index.mjs の PATHS から使う（g は index.mjs の geometry）。座標はモデル座標（m・Y上・前が +z・本人の右が -x）。
// 点は座標を手で置かず、目印の形（Z-Anatomy の交感神経幹の神経節・上顎神経・下顎神経・舌神経、BodyParts3D の椎骨・大動脈とその枝・
// 直腸・顎下腺など）の断面と端から求める。神経節は紡錘形（両端を細くした短い管）で示す。
import { add, sub, mul } from "./tube.mjs";
import { sacralForamina } from "./plexus.mjs";

const sign = (side) => (side === "right" ? -1 : 1);
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t, d = [0, 0, 0]) => a.map((v, k) => lerp(v, b[k], t) + d[k]);
const mean = (points) => [0, 1, 2].map((k) => points.reduce((s, q) => s + q[k], 0) / points.length);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];

/** 形の点の列（[x, y, z] の配列） */
function points(g, name) {
  const p = g.pts(name);
  const out = [];
  for (let i = 0; i < p.length; i += 3) out.push([p[i], p[i + 1], p[i + 2]]);
  return out;
}

/** 点の列のうち、score がいちばん大きい点から within の中の点の平均 */
function tip(list, score, within = 0.003) {
  let best = list[0];
  for (const q of list) if (score(q) > score(best)) best = q;
  return mean(list.filter((q) => score(q) >= score(best) - within));
}

/**
 * 神経節の紡錘形: 中心線（3点以上）をまん中で2つに分け、両端を細く（ends の割合）する。
 * 返り値は PATHS の線の列（[点の列, 太さ, 終わりの割合, 始まりの割合]）
 */
export function spindle(line, radius, ends = 0.4) {
  const m = Math.floor(line.length / 2);
  return [[line.slice(0, m + 1), radius, 1, ends], [line.slice(m), radius, ends, 1]];
}

/** a から b へ、長さ len の5点の中心線（神経節の形の芯） */
function axis(center, dir, len) {
  const d = unit(dir);
  return [-0.5, -0.25, 0, 0.25, 0.5].map((t) => add(center, mul(d, t * len)));
}

// ───────────────────────── 椎前神経節（腹大動脈の枝の根もと） ─────────────────────────

const AORTA = "abdominal aorta";

/** 腹大動脈の高さ y の断面で、向き (dx, dz) の面の点から外へ out の所（断面の中心から面の点への向きに離す） */
function onAorta(g, y, dx, dz, out) {
  const c = g.sec(AORTA, y);
  const p = g.extreme(AORTA, y, dx, dz);
  const n = unit([p[0] - c.cx, 0, p[2] - c.cz]);
  return add(p, mul(n, out));
}

/** 腹腔動脈の根もと（腹大動脈から出る所。腹腔動脈の形のいちばん後ろ 3mm の点の平均） */
function celiacRoot(g) {
  const list = points(g, "celiac trunk");
  return tip(list, (q) => -q[2], 0.003);
}

/** 動脈の根もと（上の端 3mm の点の平均。上腸間膜動脈・下腸間膜動脈は前下へ出る） */
function topRoot(g, name) {
  return tip(points(g, name), (q) => q[1], 0.003);
}

/**
 * 腹腔神経節（右・左）: 腹腔動脈の根もとの左右、腹大動脈の前外側の面（横隔膜の脚の前）に、根もとの 6mm 上から 16mm 下までの長さ約 22mm。
 * 右は下大静脈の後ろ（この模型では大動脈の右の前の縁）、左は大動脈の左の前外側
 */
export function celiacGanglion(g, side) {
  const s = sign(side);
  const C = celiacRoot(g);
  const R = 0.0026;
  const [dx, dz] = side === "right" ? [-0.65, 0.76] : [0.8, 0.6];
  const line = [0.006, 0.0005, -0.005, -0.0105, -0.016].map((dy) => onAorta(g, C[1] + dy, s * Math.abs(dx), dz, R + 0.0006));
  return { line, R, C };
}

/**
 * 大動脈腎動脈神経節（右・左）: 腎動脈の根もとの上、腹大動脈の外側の面。小内臓神経がここに終わる。
 * 根もとの高さは、腎動脈の形のうち腹大動脈の左右の幅の中にある点の平均（この模型の腎動脈は大動脈の中まで入っている）
 */
export function aorticorenalGanglion(g, side) {
  const s = sign(side);
  const list = points(g, `${side} renal artery`);
  const inside = list.filter((q) => {
    const c = g.sec(AORTA, q[1]);
    return q[0] > c.x0 && q[0] < c.x1;
  });
  if (!inside.length) throw new Error(`大動脈腎動脈神経節（${side}）: 腎動脈の根もとがありません`);
  const y = mean(inside)[1];
  const R = 0.0017;
  const [dx, dz] = side === "right" ? [-0.75, 0.66] : [0.9, 0.45];
  const line = [0.0085, 0.0065, 0.0045, 0.0025, 0.0005].map((dy) => onAorta(g, y + dy, s * Math.abs(dx), dz, R + 0.0006));
  return { line, R, y };
}

/**
 * 上腸間膜動脈神経節・下腸間膜動脈神経節（1つ）: 動脈の根もとを上から包む弓（腹大動脈の前の面の上）。
 * 左右の端は根もとより少し下、まん中は根もとの上
 */
function rootArc(g, root, width, R) {
  // 弓は腹大動脈のまわりの向きで決める（根もとの向きから左右へ width / 大動脈の半径 だけ回す）
  const c = g.sec(AORTA, root[1]);
  const radius = (c.x1 - c.x0) / 2;
  const t0 = Math.atan2(root[0] - c.cx, root[2] - c.cz);
  return [-1, -0.5, 0, 0.5, 1].map((t) => {
    const a = t0 + (t * width) / radius;
    const y = root[1] + 0.0015 + (1 - t * t) * 0.0035;
    return onAorta(g, y, Math.sin(a), Math.cos(a), R + 0.0006);
  });
}

export function superiorMesentericGanglion(g) {
  const R = 0.0019;
  return { line: rootArc(g, topRoot(g, "superior mesenteric artery"), 0.0075, R), R };
}

export function inferiorMesentericGanglion(g) {
  const R = 0.0015;
  return { line: rootArc(g, topRoot(g, "inferior mesenteric artery"), 0.006, R), R };
}

// ───────────────────────── 大内臓神経・小内臓神経 ─────────────────────────

/** 胸椎・第1腰椎と椎間円板（内臓神経が前外側の面を下る） */
const SPINE = [
  ...ORD.slice(3).map((n) => `${n} thoracic vertebra`), "first lumbar vertebra",
  ...ORD.slice(3, 11).map((n) => `intervertebral disk of ${n} thoracic vertebra`),
];

/** 高さ y の椎体の、向き (s·ax, az) にいちばん出ている面の点から外へ out の所（上下 ±3mm の断面の中で） */
function spineSide(g, y, s, ax, az, out) {
  let best = null, score = -Infinity;
  for (const yy of [y - 0.003, y, y + 0.003]) {
    for (const name of SPINE) {
      const b = g.bounds(name);
      if (yy < b.lo[1] || yy > b.hi[1]) continue;
      let c;
      try { c = g.sec(name, yy); } catch { continue; }
      for (let i = 0; i < c.xs.length; i++) {
        const v = s * ax * c.xs[i] + az * c.zs[i];
        if (v > score) { score = v; best = [c.xs[i], y, c.zs[i]]; }
      }
    }
  }
  if (!best) throw new Error(`内臓神経: 高さ ${y.toFixed(3)} に椎体がありません`);
  return add(best, mul(unit([s * ax, 0, az]), out));
}

/**
 * 交感神経幹の胸神経節（Z-Anatomy の点の組）を、いちばん近い椎骨（中心の高さ）の番号ごとに。返り値は 番号 → 点の列
 */
function thoracicGanglia(g, side) {
  const centers = ORD.map((n, k) => [k + 1, g.center(`${n} thoracic vertebra`)[1]]);
  const out = new Map();
  for (const q of g.components(`${side} ganglia of sympathetic trunk`).map(mean)) {
    const [n] = centers.reduce((a, b) => (Math.abs(b[1] - q[1]) < Math.abs(a[1] - q[1]) ? b : a));
    out.set(n, [...(out.get(n) ?? []), q]);
  }
  return out;
}

/**
 * 大内臓神経（第5〜第9胸神経節）と小内臓神経（第10・第11胸神経節）。根は神経節から椎体の外側の面を前内側へ斜めに下り、
 * 1本にまとまって椎体の前外側の面を下る。大内臓神経は横隔膜の脚を貫いて腹腔神経節の上の端に、
 * 小内臓神経はその外側を下って大動脈腎動脈神経節に終わる
 */
export function splanchnicNerves(g, side, celiac, aorticorenal) {
  const s = sign(side);
  const ganglia = thoracicGanglia(g, side);
  const pick = (from, to) => {
    const list = [];
    for (let n = from; n <= to; n++) list.push(...(ganglia.get(n) ?? []));
    return list.sort((a, b) => b[1] - a[1]);
  };
  const gRoots = pick(5, 9), lRoots = pick(10, 11);
  if (gRoots.length < 4 || lRoots.length < 2) throw new Error(`内臓神経（${side}）: 胸神経節が足りません（第5〜第9 ${gRoots.length}、第10・第11 ${lRoots.length}）`);
  const R = 0.0011;
  const build = (roots, ax, az, end, drop) => {
    const top = roots[0][1] - drop;
    const bottom = end[1] + 0.012;
    const trunk = [];
    for (let y = top; y > bottom; y -= 0.01) trunk.push(spineSide(g, y, s, ax, az, R + 0.0015));
    // 椎体と椎間円板の面の出入りでジグザグになるので、左右・前後を前後2点ずつの平均で3回ならす（高さと両端はそのまま）
    for (let round = 0; round < 3; round++) {
      const prev = trunk.map((q) => [...q]);
      for (let i = 1; i < trunk.length - 1; i++) {
        const w = prev.slice(Math.max(0, i - 2), i + 3);
        trunk[i] = [mean(w)[0], prev[i][1], mean(w)[2]];
      }
    }
    // 終わりへ: 横隔膜の脚の前を前内側へ
    const last = trunk.at(-1);
    trunk.push(lerp3(last, end, 0.55, [0, 0.002, 0]), end);
    const at = (y) => trunk.reduce((a, b) => (Math.abs(b[1] - y) < Math.abs(a[1] - y) ? b : a));
    const rootLines = roots.slice(1).map((q) => {
      const to = at(q[1] - drop);
      return [q, lerp3(q, to, 0.5, [0, 0.002, 0]), to];
    });
    return { trunk: [roots[0], lerp3(roots[0], trunk[0], 0.5, [0, 0.002, 0]), ...trunk], roots: rootLines };
  };
  const greater = build(gRoots, 0.75, 0.66, celiac.line[0], 0.022);
  const lesser = build(lRoots, 0.95, 0.3, aorticorenal.line[0], 0.016);
  return { greater, lesser, R };
}

// ───────────────────────── 骨盤内臓神経 ─────────────────────────

/**
 * 骨盤内臓神経: 第2〜第4仙骨神経の前枝が前仙骨孔を出た所から前内側へ分かれ、直腸の外側（下下腹神経叢＝骨盤神経叢）に加わる。
 * 終わりは第4前仙骨孔の 5mm 下の高さで、直腸の外側の縁の 6mm 外、前後のまん中より少し前
 */
export function pelvicSplanchnic(g, side) {
  const s = sign(side);
  const S = sacralForamina(g, side);
  const y = S[3][1] - 0.005;
  const r = g.sec("rectum", y);
  const P = [(s < 0 ? r.x0 : r.x1) + s * 0.006, y, lerp(r.z0, r.z1, 0.6)];
  return [1, 2, 3].map((k) => {
    const q = S[k];
    const out = [q[0], q[1], q[2] + 0.004];
    const end = add(P, [0, (2 - k) * 0.0025, -(2 - k) * 0.002]);
    return [out, lerp3(out, end, 0.5, [s * 0.002, 0, 0.002]), end];
  });
}

// ───────────────────────── 頭の副交感神経節 ─────────────────────────

/** Z-Anatomy の上顎神経（いちばん大きい組）の中心線: 前後の位置 z ごとの点の平均（後ろから前へ） */
function maxillaryLine(g, side) {
  const main = g.components(`${side} maxillary nerve`).sort((a, b) => b.length - a.length)[0];
  const z0 = Math.min(...main.map((q) => q[2])), z1 = Math.max(...main.map((q) => q[2]));
  const out = [];
  for (let z = z0 + 0.001; z < z1 - 0.001; z += 0.001) {
    const ring = main.filter((q) => Math.abs(q[2] - z) < 0.0008);
    if (ring.length >= 6) out.push(mean(ring));
  }
  return out;
}

/**
 * 翼口蓋神経節: 翼口蓋窩で上顎神経のすぐ下・内側。窩の後ろの壁（翼突管と正円孔の開く所。Z-Anatomy の翼突管動脈の前後の位置）の
 * 5mm 前で、上顎神経の 5.5mm 下・2mm 内側に置く。上顎神経へ上る2本の短い枝（神経節枝）と、後ろから来る翼突管神経
 * （大錐体神経と深錐体神経が合わさったもの。破裂孔の内頚動脈へ向かって翼突管の長さ 14mm だけ）を付ける
 */
export function pterygopalatineGanglion(g, side) {
  const s = sign(side);
  const line = maxillaryLine(g, side);
  const zF = g.center(`${side} artery of pterygoid canal`)[2] + 0.005;
  const at = (z) => line.reduce((a, b) => (Math.abs(b[2] - z) < Math.abs(a[2] - z) ? b : a));
  const M = at(zF);
  const R = 0.0019;
  const G = [M[0] - s * 0.002, M[1] - 0.0055, zF];
  const body = axis(G, [0, 0.55, -1], 0.0065);
  const roots = [at(zF - 0.002), at(zF + 0.0025)].map((m, k) => {
    const from = k === 0 ? body[1] : body[3];
    const to = add(m, [0, -0.0008, 0]);
    return [from, lerp3(from, to, 0.5, [-s * 0.0004, 0, 0]), to];
  });
  // 翼突管神経: 神経節の後ろの端から、内頚動脈（破裂孔の所）のいちばん近い点へ向かって
  const ica = points(g, `${side} internal carotid artery`).filter((q) => Math.abs(q[1] - G[1]) < 0.006);
  if (!ica.length) throw new Error(`翼口蓋神経節（${side}）: 同じ高さに内頚動脈がありません`);
  let near = ica[0];
  for (const q of ica) if (dist(q, body[0]) < dist(near, body[0])) near = q;
  // 翼突管の長さ（約 14mm）まで
  const back = add(body[0], mul(unit(sub(near, body[0])), Math.min(0.014, dist(near, body[0]) - 0.002)));
  const canal = [body[0], lerp3(body[0], back, 0.5), back];
  return { body, R, roots, canal, M };
}

/**
 * 耳神経節: 卵円孔を出たすぐ下（下顎神経の前・後ろの枝の分かれる上の端の 4mm 下）で、下顎神経の幹の内側の面と
 * 口蓋帆張筋の外側の面のまん中。下顎神経へつなぐ短い枝を付ける
 */
export function oticGanglion(g, side) {
  const s = sign(side);
  const divs = [...points(g, `${side} anterior division of mandibular nerve`), ...points(g, `${side} posterior division of mandibular nerve`)];
  const T = tip(divs, (q) => q[1], 0.0015);
  const y = T[1] - 0.004;
  const band = divs.filter((q) => Math.abs(q[1] - y) < 0.001);
  if (!band.length) throw new Error(`耳神経節（${side}）: 下顎神経の幹がありません`);
  const nerveMedial = band.reduce((a, b) => (-s * b[0] > -s * a[0] ? b : a));
  const z = mean(band)[2];
  let muscle = null;
  try {
    const c = g.sec(`${side} tensor veli palatini`, y);
    muscle = s < 0 ? c.x0 : c.x1;
  } catch { /* 無ければ幹の 3mm 内側 */ }
  const x = muscle === null ? nerveMedial[0] - s * 0.003 : (nerveMedial[0] + muscle) / 2;
  const G = [x, y, z];
  const R = 0.0013;
  const body = axis(G, [0, -0.3, 1], 0.0045);
  const link = [G, lerp3(G, nerveMedial, 0.5), [nerveMedial[0] - s * 0.0003, nerveMedial[1], nerveMedial[2]]];
  return { body, R, link };
}

/**
 * 顎下神経節: 舌神経が顎下腺（深部）の上を通る所（舌神経の点のうち顎下腺にいちばん近い点）の 3.8mm 下で、顎下腺の内側の縁より内側
 * （舌骨舌筋の外側の面の上）に、舌神経から2本の枝でぶら下がる。下へ顎下腺の上の面への枝、前へ舌下腺への枝を付ける
 */
export function submandibularGanglion(g, side) {
  const s = sign(side);
  const nerve = points(g, `${side} lingual nerve`);
  const gland = points(g, `${side} submandibular gland`);
  let L = null, best = Infinity;
  for (const q of nerve) for (const r of gland) { const d = dist(q, r); if (d < best) { best = d; L = q; } }
  const slice = (y) => {
    const ring = nerve.filter((q) => Math.abs(q[1] - y) < 0.0008 && dist(q, L) < 0.008);
    return ring.length ? mean(ring) : null;
  };
  const up = slice(L[1] + 0.0025), down = slice(L[1] - 0.0025);
  if (!up || !down) throw new Error(`顎下神経節（${side}）: 舌神経の中心線が求まりません`);
  const t = unit(sub(down, up));
  const R = 0.0012;
  const G = add(mean([up, down]), [-s * 0.001, -0.0038, 0]);
  // この模型では舌神経が顎下腺のすぐ上を通るので、神経節は腺の内側の縁より内側（舌骨舌筋の外側の面の上）に置く
  const near = gland.filter((q) => Math.abs(q[1] - G[1]) < 0.003 && Math.abs(q[2] - G[2]) < 0.005);
  if (near.length) {
    const edge = near.reduce((a, b) => (-s * b[0] > -s * a[0] ? b : a))[0];
    if (-s * G[0] < -s * edge + R + 0.0008) G[0] = edge - s * (R + 0.0008);
  }
  const body = axis(G, t, 0.004);
  const hang = [[up, lerp3(up, body[0], 0.5), body[0]], [down, lerp3(down, body[4], 0.5), body[4]]];
  // 顎下腺への枝: 神経節の真下の腺の上の面（無ければいちばん近い腺の点）
  const col = gland.filter((q) => Math.hypot(q[0] - G[0], q[2] - G[2]) < 0.003 && q[1] < G[1]);
  const gTop = col.length ? col.reduce((a, b) => (b[1] > a[1] ? b : a)) : gland.reduce((a, b) => (dist(b, G) < dist(a, G) ? b : a));
  const toGland = [body[2], lerp3(body[2], gTop, 0.5), add(gTop, [0, 0.0006, 0])];
  // 舌下腺への枝: 前へ（舌下腺のいちばん近い点の 1mm 手前まで）
  const sub_ = points(g, `${side} sublingual gland`);
  const sl = sub_.reduce((a, b) => (dist(b, G) < dist(a, G) ? b : a));
  const toSub = [body[3], lerp3(body[3], sl, 0.5, [0, 0.001, 0]), add(sl, mul(unit(sub(G, sl)), 0.001))];
  return { body, R, hang, toGland, toSub, L };
}
