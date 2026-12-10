// 道すじの管（docs/模型とピンの欠け.md 段階2）: BodyParts3D・Z-Anatomy に形の無い神経・血管を、今ある骨・筋・血管・器官の形の位置から
// 道すじを決めて、太さを持つ管として作る（scripts/za/index.mjs の loadZa から使う。部品ID は ZP_<slug>_<r|l>、名前は "right phrenic nerve"）。
// - 道すじの点は座標を手で置かず、目印の形の断面（ある高さの点の範囲）・上下の面から求める（下の PATHS の build）。
// - 迷走神経（Z-Anatomy）から出る枝があるので、まとめて Z-Anatomy の GLB（CC BY-SA 4.0）に入れる。実物の太さ・枝の数を写したものではない
//   （語は schematic。説明に「3Dでは…を示す」）。
// - system: 局所解剖の語（横隔神経・心膜横隔動脈・動脈管索）は局所解剖の GLB が無いので、部品はこの系統の GLB に入れる（scripts/build-models.mjs）。
// 確かめる絵: node scripts/paths/check.mjs → data-raw/paths/*.png
import { smooth, tube, merge, add, sub, mul, dot, cross } from "./tube.mjs";
import {
  cervicalPlexus, lesserOccipital, greatAuricular, transverseCervical, supraclavicular, ansaCervicalis, brachialCords,
  lumbarPlexus, subcostal, lumbosacralTrunk, sacralPlexus, inferiorGluteal, obturatorInternusNerve, coccygealPlexus,
} from "./plexus.mjs";
import {
  spindle, celiacGanglion, aorticorenalGanglion, superiorMesentericGanglion, inferiorMesentericGanglion, splanchnicNerves, pelvicSplanchnic,
  pterygopalatineGanglion, oticGanglion, submandibularGanglion,
} from "./autonomic.mjs";
import {
  shortGastric, ilealVessels, duralSinuses, internalRectalPlexus, externalRectalPlexus, spermaticCord,
} from "./vessels.mjs";

const SIDES = ["right", "left"];
const sign = (side) => (side === "right" ? -1 : 1);
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * 形を名前で引いて、断面などを求める道具。shape(name) は { positions, indices }（モデル座標）を返す。
 * 名前は小文字（BodyParts3D の "right scalenus anterior"、Z-Anatomy の "right vagus nerve (x)" など）
 */
function geometry(shape) {
  const cache = new Map();
  const pts = (name) => {
    if (!cache.has(name)) cache.set(name, shape(name).positions);
    return cache.get(name);
  };
  /** 高さ y の平面と三角形の辺の交わり（形の輪郭の点）。三角形が無い形は ±0.5mm の頂点 */
  const contour = (name, y) => {
    const p = pts(name), t = shape(name).indices;
    const xs = [], zs = [];
    if (!t) {
      for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - y) <= 0.0005) { xs.push(p[i]); zs.push(p[i + 2]); }
      return { xs, zs };
    }
    for (let i = 0; i < t.length; i += 3) {
      for (const [a, b] of [[t[i], t[i + 1]], [t[i + 1], t[i + 2]], [t[i + 2], t[i]]]) {
        const ya = p[a * 3 + 1] - y, yb = p[b * 3 + 1] - y;
        if ((ya < 0) === (yb < 0) || ya === yb) continue;
        const f = ya / (ya - yb);
        xs.push(p[a * 3] + (p[b * 3] - p[a * 3]) * f);
        zs.push(p[a * 3 + 2] + (p[b * 3 + 2] - p[a * 3 + 2]) * f);
      }
    }
    return { xs, zs };
  };
  /** 高さ y の断面（輪郭の点）。点が無ければ ±band の頂点（細い神経の形など）、それも無ければ band を広げる */
  const sec = (name, y, band = 0.0015) => {
    const p = pts(name);
    const exact = contour(name, y);
    for (let b = band; b <= 0.006; b *= 1.5) {
      const xs = [...exact.xs], zs = [...exact.zs];
      if (xs.length < 3) for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - y) <= b) { xs.push(p[i]); zs.push(p[i + 2]); }
      if (xs.length >= 3) {
        const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
        return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), cx: avg(xs), cz: avg(zs), xs, zs };
      }
    }
    throw new Error(`道すじ: ${name} に高さ ${y.toFixed(3)} の断面がありません`);
  };
  /** 左右の面 x = v の近くの点（±band）の範囲（鎖骨下動脈のように横へ走る管の断面） */
  const across = (name, v, band = 0.002) => {
    const p = pts(name);
    let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      if (Math.abs(p[i] - v) > band) continue;
      y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]);
    }
    if (y0 === Infinity) throw new Error(`道すじ: ${name} に x = ${v.toFixed(3)} の断面がありません`);
    return { y0, y1, z0, z1, cy: (y0 + y1) / 2, cz: (z0 + z1) / 2 };
  };
  /** (x, z) の真上・真下の面の高さ（半径 r の中の点の最大・最小の y）。無ければ null */
  const column = (name, x, z, r = 0.003) => {
    const p = pts(name);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      if (Math.hypot(p[i] - x, p[i + 2] - z) > r) continue;
      lo = Math.min(lo, p[i + 1]); hi = Math.max(hi, p[i + 1]);
    }
    return lo === Infinity ? null : { lo, hi };
  };
  /** 形の点の平均（filter で点を選べる） */
  const center = (name, filter = () => true) => {
    const p = pts(name);
    const s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (!filter(p[i], p[i + 1], p[i + 2])) continue;
      s[0] += p[i]; s[1] += p[i + 1]; s[2] += p[i + 2]; n++;
    }
    if (!n) throw new Error(`道すじ: ${name} に条件に合う点がありません`);
    return s.map((v) => v / n);
  };
  const bounds = (name) => {
    const p = pts(name);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]); }
    return { lo, hi };
  };
  /** 断面の中で、向き (dx, dz) にいちばん出ている所（その近く 1.5mm の点の平均） */
  const extreme = (name, y, dx, dz) => {
    const s = sec(name, y);
    let best = -Infinity;
    for (let i = 0; i < s.xs.length; i++) best = Math.max(best, s.xs[i] * dx + s.zs[i] * dz);
    let x = 0, z = 0, n = 0;
    for (let i = 0; i < s.xs.length; i++) if (s.xs[i] * dx + s.zs[i] * dz > best - 0.0015) { x += s.xs[i]; z += s.zs[i]; n++; }
    return [x / n, y, z / n];
  };
  /** 断面の中で、前後の位置 z の近く（±band）の点のうち、s の側（右 -1・左 +1）にいちばん出ている x。無ければ null */
  const sideAt = (name, y, z, s, band = 0.005) => {
    const c = sec(name, y);
    let best = null;
    for (let i = 0; i < c.xs.length; i++) if (Math.abs(c.zs[i] - z) <= band && (best === null || c.xs[i] * s > best * s)) best = c.xs[i];
    return best;
  };
  /** 形を、三角形でつながる組（同じ位置の点もつなぐ）ごとの点の列に分ける（Z-Anatomy の脊髄神経節・肋間神経は高さごとの組の集まり） */
  const components = (name) => {
    const { positions: p, indices: t } = shape(name);
    const n = p.length / 3;
    const parent = Int32Array.from({ length: n }, (_, i) => i);
    const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    const join = (a, b) => { parent[find(a)] = find(b); };
    for (let i = 0; i < t.length; i += 3) { join(t[i], t[i + 1]); join(t[i + 1], t[i + 2]); }
    const same = new Map();
    for (let i = 0; i < n; i++) {
      const key = `${p[i * 3].toFixed(5)},${p[i * 3 + 1].toFixed(5)},${p[i * 3 + 2].toFixed(5)}`;
      if (same.has(key)) join(i, same.get(key));
      else same.set(key, i);
    }
    const groups = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    }
    return [...groups.values()];
  };
  return { shape, pts, sec, across, column, center, bounds, extreme, sideAt, components };
}

const mean = (points) => [0, 1, 2].map((k) => points.reduce((s, q) => s + q[k], 0) / points.length);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 点 p にいちばん近い三角形 (a, b, c) の上の点（Ericson『Real-Time Collision Detection』5.1.5） */
function closestOnTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const denom = 1 / (va + vb + vc);
  return add(a, add(mul(ab, vb * denom), mul(ac, vc * denom)));
}

/** 光線 p + t·d（t > 0）が三角形を通る数 */
function crossings(P, T, p, d) {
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
}
const RAYS = [[0.57, 0.62, 0.53], [-0.61, 0.5, -0.61], [0.48, -0.66, -0.58]];

/**
 * よける形: 中心線の点が形の中にあるか、面から clear より近ければ、いちばん近い面の点から外へ clear の所へ押し出す。
 * 中か外かは斜めの3本の光線の交わりの数の偶奇の多数決（端の開いた血管の管でも取り違えにくい）
 */
function avoider(shape) {
  const boxes = new Map();
  const info = (name) => {
    if (!boxes.has(name)) {
      const { positions: P, indices: T } = shape(name);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); }
      boxes.set(name, { P, T, lo, hi });
    }
    return boxes.get(name);
  };
  return (p, names, clear) => {
    let q = p;
    for (const name of names) {
      const { P, T, lo, hi } = info(name);
      if (q.some((v, k) => v < lo[k] - clear || v > hi[k] + clear)) continue;
      let best = null, bestD = Infinity;
      for (let i = 0; i < T.length; i += 3) {
        const a = [P[T[i] * 3], P[T[i] * 3 + 1], P[T[i] * 3 + 2]];
        const b = [P[T[i + 1] * 3], P[T[i + 1] * 3 + 1], P[T[i + 1] * 3 + 2]];
        const c = [P[T[i + 2] * 3], P[T[i + 2] * 3 + 1], P[T[i + 2] * 3 + 2]];
        const x = closestOnTriangle(q, a, b, c);
        const d = Math.hypot(...sub(q, x));
        if (d < bestD) { bestD = d; best = x; }
      }
      if (!best) continue;
      const inside = RAYS.filter((d) => crossings(P, T, q, d) % 2 === 1).length >= 2;
      if (!inside && bestD >= clear) continue;
      const dir = inside ? sub(best, q) : sub(q, best);
      const len = Math.hypot(...dir);
      if (len < 1e-9) continue;
      q = add(best, mul(dir, clear / len));
    }
    return q;
  };
}

/** 点の列を、よける形から押し出してから軽くならす（両端は動かさない。ends なら始まりの端も押し出す） */
function steer(line, push, names, clear, ends = false) {
  let out = line;
  const fixed = (i) => (i === 0 && !ends) || i === out.length - 1;
  for (let round = 0; round < 3; round++) {
    out = out.map((p, i) => (fixed(i) ? p : push(p, names, clear)));
    out = out.map((p, i) => (i < 2 || i > out.length - 3 ? p : mul(add(add(add(out[i - 2], out[i - 1]), add(p, out[i + 1])), out[i + 2]), 1 / 5)));
  }
  return out.map((p, i) => (fixed(i) ? p : push(p, names, clear)));
}

/** 横隔膜の上の面に沿う点（上の面 + lift）。横隔膜の外なら null */
function onDiaphragm(g, x, z, lift = 0.0012) {
  const c = g.column("diaphragm", x, z, 0.004);
  return c ? [x, c.hi + lift, z] : null;
}

/** 横隔膜の上の面を、from から (dx, dz) の向きへ len だけ這う枝（横隔膜の縁や、ドームの横の斜面を 2cm より下る所で止める） */
function diaphragmBranch(g, from, dx, dz, len, steps = 6) {
  const l = Math.hypot(dx, dz);
  const line = [from];
  for (let i = 1; i <= steps; i++) {
    const p = onDiaphragm(g, from[0] + (dx / l) * ((len * i) / steps), from[2] + (dz / l) * ((len * i) / steps));
    if (!p || p[1] < from[1] - 0.02) break;
    line.push(p);
  }
  return line;
}

/**
 * 横隔神経（右・左）。C3〜C5 の前枝が合わさり、前斜角筋の外側縁から筋の前面を内下方へ斜めに下る → 鎖骨下動脈の前・鎖骨下静脈の後ろ →
 * 右は右腕頭静脈・上大静脈の外側、左は大動脈弓の左側（迷走神経の前）→ 肺根の前で線維性心膜の外側の面 → 横隔膜。
 * 横隔膜の上で前・外側・後ろへ枝を広げる（右は下大静脈の外側、左は心尖の外側で横隔膜に入る）
 */
function phrenic(g, side) {
  const s = sign(side);
  const AS = `${side} scalenus anterior`;
  const top = g.bounds(AS).hi[1];
  const at = (y, t, out = 0.0014) => {
    const c = g.sec(AS, y);
    const lateral = s < 0 ? c.x0 : c.x1, medial = s < 0 ? c.x1 : c.x0;
    return [lerp(lateral, medial, t), y, c.z1 + out];
  };
  const neck = [
    at(top - 0.006, -0.1, 0), // 中斜角筋との間（第4頚神経の前枝）から出る
    at(top - 0.016, 0.15),
    at(top - 0.036, 0.55),
    at(top - 0.056, 0.95),
  ];
  // 胸郭上口: 鎖骨下動脈の前（静脈の後ろ）を、前斜角筋の下端の内側で
  const low = neck.at(-1);
  const artery = g.across(`${side} subclavian artery`, low[0] - s * 0.004);
  const inlet = [low[0] - s * 0.004, artery.y1 - 0.004, artery.z1 + 0.0015];
  const chest = [];
  if (side === "right") {
    // 右腕頭静脈と上大静脈の外側
    for (const [name, y] of [["right brachiocephalic vein", 1.318], ["superior vena cava", 1.292]]) {
      const c = g.sec(name, y);
      chest.push([c.x0 - 0.0025, y, lerp(c.z0, c.z1, 0.55)]);
    }
  } else {
    // 大動脈弓の左の面（迷走神経より前）
    const y = g.bounds("arch of aorta").hi[1] - 0.012;
    const p = g.extreme("arch of aorta", y, 1, 0.25);
    chest.push([p[0] + 0.003, y, p[2] + 0.004]);
  }
  // 線維性心膜の外側の面（肺根の前）。前後の位置は入口から終わりまでまっすぐ移し、その位置で心膜のいちばん外側の面に沿わせる
  const P = "fibrous pericardium";
  const pb = g.bounds(P);
  // 横隔膜に入る所: 右は下大静脈の外側、左は心尖の外側（心膜の下の方の前外側の縁より少し内側）
  let end;
  if (side === "right") {
    const v = g.sec("inferior vena cava", g.bounds("inferior vena cava").hi[1] - 0.006);
    end = onDiaphragm(g, v.x0 - 0.006, v.cz);
  } else {
    const apex = g.extreme(P, pb.lo[1] + 0.03, 1, 0.6);
    end = onDiaphragm(g, apex[0] - 0.004, apex[2] - 0.004);
  }
  if (!end) throw new Error(`横隔神経（${side}）: 横隔膜に入る所が横隔膜の上にありません`);
  const from = chest.at(-1);
  const heart = [];
  const yTop = pb.hi[1] - 0.014, yLow = Math.max(end[1] + 0.012, pb.lo[1] + 0.012);
  for (let k = 0; k <= 5; k++) {
    const f = k / 5;
    const y = lerp(yTop, yLow, f);
    const z = lerp(from[2], end[2], 0.15 + 0.85 * f);
    const x = g.sideAt(P, y, z, s);
    if (x !== null) heart.push([x + s * 0.0018, y, z]);
  }
  const trunk = [...neck, inlet, ...chest, ...heart, end];
  const branches = [
    diaphragmBranch(g, end, 0.15 * s, 1, 0.032),
    diaphragmBranch(g, end, s, 0.1, 0.034),
    diaphragmBranch(g, end, 0.3 * s, -1, 0.03),
  ].filter((b) => b.length >= 3);
  return { trunk, branches };
}

/** 迷走神経（Z-Anatomy）の高さ y の点。断面に内側へ向かう枝も入るので、幹（いちばん外側の点から 2.5mm の中）の中心 */
function vagusAt(g, side, y) {
  const s = sign(side);
  const c = g.sec(`${side} vagus nerve (x)`, y, 0.001);
  let k = 0;
  for (let i = 1; i < c.xs.length; i++) if (c.xs[i] * s > c.xs[k] * s) k = i;
  let x = 0, z = 0, n = 0;
  for (let i = 0; i < c.xs.length; i++) {
    if (Math.hypot(c.xs[i] - c.xs[k], c.zs[i] - c.zs[k]) > 0.0025) continue;
    x += c.xs[i]; z += c.zs[i]; n++;
  }
  return [x / n, y, z / n];
}

/** 気管と食道の間の溝（気管の後ろの外側の縁）の高さ y の点 */
function grooveAt(g, side, y) {
  const s = sign(side);
  const c = g.sec("trachea", y);
  const edge = s < 0 ? c.x0 : c.x1;
  return [edge - s * 0.0025, y, c.z0 + 0.0015];
}

/** 反回神経が喉頭に入る所（輪状甲状関節の後ろ、下咽頭収縮筋の下の縁） */
function laryngealEntry(g, side) {
  const s = sign(side);
  const cb = g.bounds("cricoid cartilage");
  const y = lerp(cb.lo[1], cb.hi[1], 0.55);
  const c = g.sec("cricoid cartilage", y);
  const edge = s < 0 ? c.x0 : c.x1;
  return [edge - s * 0.0005, y, lerp(c.z0, c.z1, 0.3)];
}

/**
 * 反回神経。右は迷走神経が右鎖骨下動脈の前を横切る所で出て、動脈の下を前から後ろへくぐり、
 * 左は迷走神経が大動脈弓の左を下る所で出て、動脈管索のすぐ外側で弓の下を後ろへくぐる。どちらも気管と食道の間の溝を上り、喉頭に入る
 */
function recurrent(g, side, ligament) {
  const s = sign(side);
  const entry = laryngealEntry(g, side);
  const groove = (y0) => {
    const out = [];
    for (let y = y0; y < entry[1] - 0.012; y += 0.012) out.push(grooveAt(g, side, y));
    return out;
  };
  if (side === "right") {
    const art = g.bounds("right subclavian artery");
    const v0 = vagusAt(g, side, art.hi[1] + 0.006);
    const a = g.across("right subclavian artery", v0[0], 0.0025);
    const x = v0[0];
    return [[
      v0,
      [x, a.cy + 0.002, a.z1 + 0.0015], // 動脈の前
      [x + s * 0.001, a.y0 - 0.0025, a.cz], // 下をくぐる
      [x - s * 0.002, a.cy, a.z0 - 0.002], // 後ろへ
      ...groove(a.y1 + 0.004),
      entry,
    ]];
  }
  // 左: 動脈管索の外側で大動脈弓の下をくぐる
  const [, top] = ligament;
  const xh = top[0] + 0.005;
  const under = g.column("arch of aorta", xh, top[2], 0.004);
  const yb = (under?.lo ?? top[1]) - 0.003;
  const v0 = vagusAt(g, side, yb + 0.012);
  const back = g.column("arch of aorta", xh - 0.004, top[2] - 0.016, 0.005);
  return [[
    v0,
    [lerp(v0[0], xh, 0.6), yb + 0.004, lerp(v0[2], top[2], 0.6) + 0.002],
    [xh, yb, top[2]], // 弓の下（動脈管索の外側）
    [xh - 0.002, yb + 0.001, top[2] - 0.009],
    [xh - 0.004, (back?.lo ?? yb) - 0.002, top[2] - 0.016], // 弓の後ろの下
    ...groove((back?.hi ?? yb) + 0.006),
    entry,
  ]];
}

/**
 * 動脈管索: 左肺動脈の根もと（肺動脈幹の分かれ目）の上の面から、真上の大動脈弓の下の面まで
 */
function ligamentum(g) {
  const lpa = g.bounds("left pulmonary artery");
  const base = g.center("left pulmonary artery", (x, y) => y > lpa.hi[1] - 0.004);
  const start = [base[0], lpa.hi[1] - 0.0005, base[2]];
  const above = g.column("arch of aorta", start[0], start[2], 0.004);
  if (!above) throw new Error("動脈管索: 左肺動脈の上に大動脈弓がありません");
  const end = [start[0], above.lo + 0.0005, start[2]];
  return [start, [lerp(start[0], end[0], 0.5) - 0.0005, lerp(start[1], end[1], 0.5), start[2] + 0.0008], end];
}

/**
 * 上喉頭神経。迷走神経の下神経節（第1〜2頚椎の高さ）から出て内頚動脈の後ろを内下方へ下り、
 * 舌骨の大角の高さで内枝（甲状舌骨膜を貫く）と外枝（下咽頭収縮筋の外側を下って輪状甲状筋へ）に分かれる
 */
function superiorLaryngeal(g, side) {
  const s = sign(side);
  const axis = g.center("axis");
  const v0 = vagusAt(g, side, axis[1] + 0.004);
  const mem = g.bounds(`${side} thyrohyoid membrane`);
  const mid = g.sec(`${side} thyrohyoid membrane`, lerp(mem.lo[1], mem.hi[1], 0.7));
  const memLat = s < 0 ? mid.x0 : mid.x1;
  const ica = g.sec(`${side} internal carotid artery`, v0[1] - 0.012);
  const behind = [lerp(v0[0], memLat, 0.4), v0[1] - 0.012, Math.min(ica.z0 - 0.002, lerp(v0[2], mid.cz, 0.4))];
  const fork = [memLat + s * 0.004, lerp(mem.lo[1], mem.hi[1], 0.85), lerp(mid.z0, mid.z1, 0.35)];
  const trunk = [v0, behind, fork];
  // 内枝: 甲状舌骨膜の後ろ寄りを貫く
  const pierce = [memLat + s * 0.0005, lerp(mem.lo[1], mem.hi[1], 0.7), lerp(mid.z0, mid.z1, 0.45)];
  const internal = [fork, pierce, [memLat - s * 0.004, pierce[1] - 0.002, pierce[2] + 0.002]];
  // 外枝: 輪状甲状筋の外側の面へ
  const ct = `oblique part of ${side} cricothyroid`;
  const cb = g.bounds(ct);
  const c = g.sec(ct, lerp(cb.lo[1], cb.hi[1], 0.5));
  const ctLat = s < 0 ? c.x0 : c.x1;
  const thy = g.sec("thyroid cartilage", lerp(cb.hi[1], mem.lo[1], 0.5));
  const thyLat = s < 0 ? thy.x0 : thy.x1;
  const external = [fork, [thyLat + s * 0.002, lerp(cb.hi[1], mem.lo[1], 0.5), lerp(thy.z0, thy.z1, 0.2)], [ctLat + s * 0.0008, lerp(cb.lo[1], cb.hi[1], 0.5), c.cz]];
  return { trunk, internal, external };
}

/** 心膜横隔動脈: 内胸動脈の上の方から出て、横隔神経の前に並んで横隔膜まで */
function pericardiacophrenic(g, side, nerve) {
  const s = sign(side);
  const ita = g.bounds(`${side} internal thoracic artery`);
  const y0 = ita.hi[1] - 0.012;
  const c = g.sec(`${side} internal thoracic artery`, y0);
  const start = [c.cx, y0, c.cz];
  // 横隔神経の胸の部分（入口より下）に、前へ 2mm ずらして沿う
  const along = nerve.trunk.filter((p) => p[1] < y0 - 0.012).map((p) => [p[0] - s * 0.0004, p[1], p[2] + 0.0022]);
  return [start, ...along.slice(0, -1), add(along.at(-1), [0, 0.0005, 0])];
}

/** 椎体と椎間円板（胸管の後ろ） */
const SPINE = [
  "second lumbar vertebra", "first lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra", "tenth thoracic vertebra",
  "ninth thoracic vertebra", "eighth thoracic vertebra", "seventh thoracic vertebra", "sixth thoracic vertebra", "fifth thoracic vertebra",
  "fourth thoracic vertebra", "third thoracic vertebra", "second thoracic vertebra", "first thoracic vertebra", "seventh cervical vertebra",
  "intervertebral disk of first lumbar vertebra", "intervertebral disk of eleventh thoracic vertebra", "intervertebral disk of tenth thoracic vertebra",
  "intervertebral disk of ninth thoracic vertebra", "intervertebral disk of eighth thoracic vertebra", "intervertebral disk of seventh thoracic vertebra",
  "intervertebral disk of sixth thoracic vertebra", "intervertebral disk of fifth thoracic vertebra", "intervertebral disk of fourth thoracic vertebra",
  "intervertebral disk of third thoracic vertebra", "intervertebral disk of second thoracic vertebra", "intervertebral disk of first thoracic vertebra",
];

/**
 * 高さ y・左右の位置 x での脊柱の前の面（椎体・椎間円板の断面のうち x の近く ±2mm の点のいちばん前の z）。
 * 椎体の縁と椎間円板の間の切れ目で低く出ないよう、上下 ±4mm の断面のいちばん前をとる
 */
function spineFront(g, y, x) {
  let best = -Infinity;
  for (const yy of [y - 0.004, y - 0.002, y, y + 0.002, y + 0.004]) {
    for (const name of SPINE) {
      const b = g.bounds(name);
      if (yy < b.lo[1] || yy > b.hi[1]) continue;
      let c;
      try { c = g.sec(name, yy); } catch { continue; }
      for (let i = 0; i < c.xs.length; i++) if (Math.abs(c.xs[i] - x) < 0.002) best = Math.max(best, c.zs[i]);
    }
  }
  if (best === -Infinity) throw new Error(`胸管: 高さ ${y.toFixed(3)} に脊柱の前の面がありません`);
  return best;
}

/** 食道の高さ y の断面（BodyParts3D の食道は胸部・頚部などに分かれている） */
function esophagusAt(g, y) {
  for (const name of ["thoracic part of esophagus", "esophagus", "abdominal part of esophagus"]) {
    const b = g.bounds(name);
    if (y >= b.lo[1] + 0.002 && y <= b.hi[1] - 0.002) return g.sec(name, y);
  }
  throw new Error(`胸管: 高さ ${y.toFixed(3)} に食道がありません`);
}

/**
 * 静脈角（内頚静脈と鎖骨下静脈の合う角）の後ろの面。リンパ本幹・胸管が注ぐ所。
 * 高さは鎖骨下静脈の内側の端の上の面のすぐ下、左右の位置は内頚静脈の外側の縁、前後は内頚静脈の後ろの面の少し前
 */
function venousAngle(g, side) {
  const s = sign(side);
  const scv = g.bounds(`${side} subclavian vein`);
  const y = scv.hi[1] - 0.002;
  const ijv = g.sec(`${side} internal jugular vein`, y);
  return [(s < 0 ? ijv.x0 : ijv.x1) + s * 0.0005, y, ijv.z0 + 0.002];
}

/**
 * 乳び槽と胸管。乳び槽は第2腰椎の中ほどから第1腰椎の上までの、腹大動脈の右後ろ（椎体の前）のふくらみ。
 * 胸管はその上の端から大動脈裂孔を大動脈と通り、胸では奇静脈と胸大動脈の間を食道の後ろで上る。
 * 第5胸椎の高さで食道の後ろを左へ移り、食道の左を上って、首の付け根（第7頚椎の高さ）で総頚動脈の後ろへ弓を描き、
 * 鎖骨下動脈の前を下って左の静脈角の後ろに注ぐ
 */
function thoracicDuct(g) {
  const R = 0.0012, RC = 0.0025;
  const L2 = g.bounds("second lumbar vertebra"), L1 = g.bounds("first lumbar vertebra");
  const y0 = lerp(L2.lo[1], L2.hi[1], 0.5), y1 = L1.hi[1] - 0.004;
  // 乳び槽: 腹大動脈の右後ろ。この模型では大動脈と下大静脈が椎体の前にじかに乗っているので、
  // 大動脈の右の縁と下大静脈の左の縁の間、椎体の前の面のすぐ前（3つの形のすき間）に置く（押し出しはしない）
  const cisterna = [];
  for (let k = 0; k <= 4; k++) {
    const y = lerp(y0, y1, k / 4);
    const a = g.sec("abdominal aorta", y), v = g.sec("inferior vena cava", y);
    const x = (a.x0 + v.x1) / 2 - 0.0005;
    cisterna.push([x, y, spineFront(g, y, x) + RC * 0.8]);
  }
  // 胸管の下の部分: 奇静脈と大動脈の間、脊柱の前（大動脈裂孔〜第5胸椎）
  const az = g.bounds("azygos vein");
  const cross = g.center("fifth thoracic vertebra")[1];
  const duct = [cisterna.at(-1)];
  for (let y = Math.max(y1 + 0.012, az.lo[1] + 0.003); y < cross - 0.012; y += 0.02) {
    const v = g.sec("azygos vein", y);
    const a = g.sec(y < 1.13 ? "abdominal aorta" : "descending thoracic aorta", y);
    const x = (v.x1 + a.x0) / 2;
    duct.push([x, y, spineFront(g, y, x) + R + 0.0008]);
  }
  // 第5胸椎の高さで食道の後ろを左へ渡る
  const e5 = esophagusAt(g, cross);
  duct.push([lerp(e5.cx, e5.x1, 0.3), cross, spineFront(g, cross, e5.cx) + R + 0.0008]);
  // 食道の左を上る（第1胸椎の上まで）
  const neck = g.bounds("first thoracic vertebra").hi[1];
  for (let y = cross + 0.016; y < Math.min(neck, g.bounds("seventh cervical vertebra").lo[1] + 0.002); y += 0.016) {
    const e = esophagusAt(g, y);
    duct.push([e.x1 + R + 0.0012, y, lerp(e.z0, e.z1, 0.3)]);
  }
  // 首の付け根の弓: 総頚動脈の後ろ（第7頚椎の高さ）→ 鎖骨下動脈の前 → 静脈角の後ろ
  const end = venousAngle(g, "left");
  const yTop = g.bounds("seventh cervical vertebra").lo[1] + 0.012;
  const cca = g.sec("left common carotid artery", yTop);
  const apex = [cca.cx + 0.002, yTop, cca.z0 - R - 0.002];
  duct.push(apex);
  duct.push([lerp(apex[0], end[0], 0.7) + 0.0015, lerp(apex[1], end[1], 0.55), lerp(apex[2], end[2], 0.6)]);
  duct.push(end);
  return { cisterna, duct, R, RC };
}

/**
 * 右リンパ本幹: 右の静脈角の後ろに注ぐ長さ約1cm の短い管。右頚リンパ本幹（内頚静脈の後ろを下る）・右鎖骨下リンパ本幹（鎖骨下静脈の上を内側へ）・
 * 右気管支縦隔リンパ本幹（下から）が合わさる所から始まる（3本は根もとの短い端だけ）
 */
function rightLymphaticDuct(g) {
  const s = sign("right");
  const end = venousAngle(g, "right");
  const start = [end[0] - s * 0.003, end[1] + 0.004, end[2] - 0.008];
  return {
    duct: [start, lerp3(start, end, 0.5, [0, 0.0005, 0]), end],
    trunks: [
      [[start[0] + s * 0.001, start[1] + 0.011, start[2] + 0.002], [start[0] + s * 0.0005, start[1] + 0.005, start[2] + 0.001], start], // 頚リンパ本幹
      [[start[0] + s * 0.011, start[1] - 0.001, start[2] + 0.002], [start[0] + s * 0.005, start[1], start[2] + 0.001], start], // 鎖骨下リンパ本幹
      [[start[0] - s * 0.004, start[1] - 0.011, start[2] - 0.002], [start[0] - s * 0.002, start[1] - 0.005, start[2] - 0.001], start], // 気管支縦隔リンパ本幹
    ],
  };
}
const lerp3 = (a, b, t, d = [0, 0, 0]) => a.map((v, k) => lerp(v, b[k], t) + d[k]);

/** 代表に作る胸神経の高さ（第7胸神経。第7胸椎と第8胸椎の間の椎間孔から出て、第7肋骨の下を肋間神経として走る） */
export const SPINAL_LEVEL = 7;
const ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];

/**
 * 脊髄神経（第7胸神経）の1対と、その枝・交通枝。Z-Anatomy には前根・後根・脊髄神経節・肋間神経（＝胸神経の前枝）・交感神経幹の神経節はあるが、
 * 脊髄神経の幹・後枝が無く、肋間神経は脊髄神経節から直に始まる。
 * - 脊髄神経: 脊髄神経節の中心から肋間神経の中心線（神経節の中心からの距離 r の殻の点の平均）に沿って r = 10mm まで（分かれ目）
 * - 前枝: 分かれ目から肋間神経に沿って r = 60mm まで（肋間神経の初めの部分。肋間神経の管よりわずかに太く、外から包む）
 * - 後枝: 分かれ目から後ろへ、関節突起の外側・横突起の間を通って背中の深い筋の前の面まで（6mm 下がる）→
 *         内側枝（多裂筋）と外側枝（最長筋を通って腸肋筋）。肋骨・椎骨はよける
 * - 交通枝: 交感神経幹の神経節（Z-Anatomy の点）から、灰白交通枝は脊髄神経（分かれ目の手前 r = 6mm）へ、
 *           白交通枝はその外側の前枝（r = 14mm）へ。教科書の図と同じく灰白交通枝を内側に
 */
function spinalNerve(g, side) {
  const s = sign(side);
  const topY = (points) => Math.max(...points.map((q) => q[1]));
  const intercostals = g.components(`${side} intercostal nerves`).sort((a, b) => topY(b) - topY(a));
  if (intercostals.length !== 11) throw new Error(`脊髄神経: 肋間神経（${side}）が第1〜第11の11本でなく ${intercostals.length} 本です`);
  const nerve = intercostals[SPINAL_LEVEL - 1];
  // 肋間神経の始まりにいちばん近い脊髄神経節（肋間神経は神経節から直に始まる）
  const ganglia = g.components(`${side} spinal ganglion`).map(mean);
  let G = null, best = Infinity;
  for (const q of nerve) for (const c of ganglia) if (dist(q, c) < best) { best = dist(q, c); G = c; }
  if (best > 0.003) throw new Error(`脊髄神経: 第${SPINAL_LEVEL}肋間神経（${side}）の始まりに脊髄神経節がありません（${(best * 1000).toFixed(1)}mm）`);
  // 肋間神経の中心線: 神経節の中心からの距離 r（±0.5mm）の殻にかかる輪（12点）の平均。輪の欠けた殻は使わない
  const along = [];
  for (let r = 0.002; r <= 0.0605; r += 0.001) {
    const ring = nerve.filter((q) => Math.abs(dist(q, G) - r) < 0.0005);
    if (ring.length >= 10) along.push([r, mean(ring)]);
  }
  const near = (r) => along.reduce((a, b) => (Math.abs(b[0] - r) < Math.abs(a[0] - r) ? b : a))[1];
  const SPLIT = 0.010;
  const trunk = along.filter(([r]) => r <= SPLIT + 1e-6).map(([, q]) => q);
  const D = trunk.at(-1);
  const anterior = along.filter(([r]) => r >= SPLIT - 1e-6).map(([, q]) => q);
  if (trunk.length < 3 || anterior.length < 8) throw new Error(`脊髄神経: 肋間神経（${side}）の中心線が求まりません`);
  // 後枝: 背中の深い筋（多裂筋・最長筋・腸肋筋）の断面から
  const yF = D[1] - 0.006;
  const mf = `${side} multifidus thoracis muscle`;
  const front = g.sec(mf, yF);
  const F = [D[0] + s * 0.004, yF, front.z1 + 0.001]; // 横突起の後ろ、深い筋の前の面（後枝の分かれ目）
  const posterior = [D, [D[0] + s * 0.0035, lerp(D[1], yF, 0.5), lerp(D[2], F[2], 0.5)], F];
  const m = g.sec(mf, yF - 0.006);
  const medial = [F, [lerp(F[0], m.cx, 0.5), yF - 0.003, lerp(F[2], m.cz, 0.5) - 0.001], [m.cx, yF - 0.006, m.cz]];
  const lo = g.sec(`${side} longissimus thoracis`, yF - 0.006), il = g.sec(`${side} iliocostalis thoracis`, yF - 0.012);
  const lateral = [F, [lo.cx, yF - 0.006, lo.cz], [il.cx, yF - 0.012, il.cz]];
  // 交通枝: 交感神経幹の神経節（Z-Anatomy の点の組）のうち、脊髄神経節にいちばん近いもの
  const sym = g.components(`${side} ganglia of sympathetic trunk`).map(mean).sort((a, b) => dist(a, G) - dist(b, G))[0];
  if (dist(sym, G) > 0.02) throw new Error(`脊髄神経: 第${SPINAL_LEVEL}胸神経（${side}）の近くに交感神経幹の神経節がありません`);
  const grayTo = near(0.006), whiteTo = near(0.014);
  const gray = [sym, add(lerp3(sym, grayTo, 0.5), [-s * 0.0015, 0, 0]), grayTo];
  const white = [add(sym, [s * 0.001, -0.001, 0]), add(lerp3(sym, whiteTo, 0.5), [s * 0.0015, 0, 0]), whiteTo];
  return { G, D, trunk, anterior, posterior, medial, lateral, gray, white };
}

/** 後枝・交通枝がよける骨（代表の高さの上下の椎骨・椎間円板・肋骨） */
const spinalBones = (side) => [
  ...[SPINAL_LEVEL - 1, SPINAL_LEVEL, SPINAL_LEVEL + 1].map((n) => `${ORD[n - 1]} thoracic vertebra`),
  `intervertebral disk of ${ORD[SPINAL_LEVEL - 1]} thoracic vertebra`,
  ...[SPINAL_LEVEL, SPINAL_LEVEL + 1].map((n) => `${side} ${ORD[n - 1]} rib`),
];

/** 腰神経叢がよける骨（腰椎と椎間円板） */
const LUMBAR_BONES = [
  "first lumbar vertebra", "second lumbar vertebra", "third lumbar vertebra", "fourth lumbar vertebra", "fifth lumbar vertebra",
  "intervertebral disk of first lumbar vertebra", "intervertebral disk of second lumbar vertebra", "intervertebral disk of third lumbar vertebra",
  "intervertebral disk of fourth lumbar vertebra", "intervertebral disk of fifth lumbar vertebra",
];

/** 内臓神経・椎前神経節がよける形（[0] は腹大動脈） */
const ABD_AVOID = [
  "abdominal aorta", "descending thoracic aorta", "azygos vein", "hemiazygos vein", "inferior vena cava", "celiac trunk",
  "tenth thoracic vertebra", "eleventh thoracic vertebra", "twelfth thoracic vertebra", "first lumbar vertebra", "ninth thoracic vertebra", "eighth thoracic vertebra",
  "seventh thoracic vertebra", "sixth thoracic vertebra", "fifth thoracic vertebra",
  ...["fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh"].map((n) => `intervertebral disk of ${n} thoracic vertebra`),
];

const DUCT_AVOID = [
  ...SPINE, "abdominal aorta", "descending thoracic aorta", "arch of aorta", "azygos vein", "hemiazygos vein",
  "thoracic part of esophagus", "esophagus", "trachea", "fibrous pericardium", "diaphragm", "left subclavian artery", "left common carotid artery",
  "left vertebral artery", "left internal jugular vein", "left subclavian vein",
];

/**
 * 道すじの一覧。slug →{ name（英語、左右の前）, system（部品を入れる系統の GLB）, build(g, side) → 線の列 [[点の列, 太さ, 先の太さの割合, 始まりの太さの割合, { free }]] }
 * 太さは Z-Anatomy の神経（迷走神経の頚部 約1mm）とそろえる
 */
export const PATHS = [
  {
    slug: "phrenic_nerve", name: "phrenic nerve", system: "nervous",
    avoid: (side) => [`${side} common carotid artery`, `${side} scalenus anterior`, `${side} subclavian artery`, `${side} subclavian vein`, ...(side === "right" ? ["right brachiocephalic vein", "superior vena cava", "inferior vena cava"] : ["arch of aorta", "left brachiocephalic vein"]), "fibrous pericardium", "diaphragm"],
    build: (g, side, cache) => {
      const n = cache.phrenic[side];
      return [[n.trunk, 0.0007, 0.9], ...n.branches.map((b) => [b, 0.0005, 0.4])];
    },
  },
  {
    slug: "pericardiacophrenic_artery", name: "pericardiacophrenic artery", system: "cardiovascular",
    avoid: (side) => [`${side} subclavian vein`, ...(side === "right" ? ["right brachiocephalic vein", "superior vena cava", "inferior vena cava"] : ["arch of aorta", "left brachiocephalic vein"]), "fibrous pericardium", "diaphragm"],
    build: (g, side, cache) => [[pericardiacophrenic(g, side, cache.phrenic[side]), 0.0005, 0.8]],
  },
  {
    slug: "recurrent_laryngeal_nerve", name: "recurrent laryngeal nerve", system: "nervous",
    avoid: (side) => ["trachea", "esophagus", "arch of aorta", "brachiocephalic artery", `${side} subclavian artery`, `${side} common carotid artery`, "left pulmonary artery", "thyroid cartilage", "cricoid cartilage"],
    build: (g, side, cache) => recurrent(g, side, cache.ligament).map((line) => [line, 0.0006, 0.8]),
  },
  {
    slug: "superior_laryngeal_nerve", name: "superior laryngeal nerve", system: "nervous",
    avoid: (side) => ["thyroid cartilage", `${side} internal carotid artery`, "hyoid bone"],
    build: (g, side) => {
      const n = superiorLaryngeal(g, side);
      return [[n.trunk, 0.0006, 1], [n.internal, 0.0005, 0.6], [n.external, 0.0003, 0.6]];
    },
  },
  {
    // 動脈管索は左だけ（左右の無い1本）
    slug: "ligamentum_arteriosum", name: "ligamentum arteriosum", system: "cardiovascular", single: true,
    build: (g, side, cache) => [[cache.ligament, 0.0016, 1]],
  },
  {
    // 乳び槽（紡錘形: 下半分は細い所から太く、上半分は太い所から胸管の太さへ）
    slug: "cisterna_chyli", name: "cisterna chyli", system: "lymphatic", single: true,
    build: (g, side, cache) => {
      const { cisterna: c, RC, R } = cache.duct;
      return [[c.slice(0, 3), RC, 1, 0.55], [c.slice(2), RC, R / RC, 1]];
    },
  },
  {
    slug: "thoracic_duct", name: "thoracic duct", system: "lymphatic", single: true,
    avoid: () => DUCT_AVOID,
    build: (g, side, cache) => [[cache.duct.duct, cache.duct.R, 1.1]],
  },
  {
    slug: "right_lymphatic_duct", name: "right lymphatic duct", system: "lymphatic", single: true,
    avoid: () => ["right internal jugular vein", "right subclavian vein", "right brachiocephalic vein", "right subclavian artery", "right common carotid artery", "right scalenus anterior"],
    build: (g) => {
      const d = rightLymphaticDuct(g);
      return [[d.duct, 0.0013, 1], ...d.trunks.map((t) => [t, 0.0007, 1.6])];
    },
  },
  // 脊髄神経（第7胸神経の1対）。脊髄神経・前枝は Z-Anatomy の肋間神経に沿うのでよけない（脊髄神経節の太さ約5mm に合わせ、幹を太く）
  {
    slug: "spinal_nerve", name: "spinal nerve", system: "nervous",
    build: (g, side, cache) => [[cache.spinal[side].trunk, 0.0011, 1]],
  },
  {
    slug: "anterior_ramus", name: "anterior ramus of spinal nerve", system: "nervous",
    build: (g, side, cache) => [[cache.spinal[side].anterior, 0.0008, 0.85, 1.2]],
  },
  {
    slug: "posterior_ramus", name: "posterior ramus of spinal nerve", system: "nervous",
    avoid: spinalBones,
    build: (g, side, cache) => {
      const n = cache.spinal[side];
      return [[n.posterior, 0.0006, 1, 1.4], [n.medial, 0.0004, 0.6], [n.lateral, 0.0004, 0.5]];
    },
  },
  {
    slug: "white_ramus_communicans", name: "white ramus communicans", system: "nervous",
    avoid: spinalBones,
    build: (g, side, cache) => [[cache.spinal[side].white, 0.0004, 1]],
  },
  {
    slug: "gray_ramus_communicans", name: "gray ramus communicans", system: "nervous",
    avoid: spinalBones,
    build: (g, side, cache) => [[cache.spinal[side].gray, 0.0004, 1]],
  },
  // 頚神経叢（第1〜第4頚神経の前枝のワナと、神経点までの幹）とその枝（scripts/paths/plexus.mjs）
  {
    slug: "cervical_plexus", name: "cervical plexus", system: "nervous",
    avoid: (side) => [`${side} vertebral artery`, "atlas", "axis", "third cervical vertebra", "fourth cervical vertebra", `za:${side} internal jugular vein`, `${side} internal carotid artery`],
    build: (g, side, cache) => {
      const c = cache.cervical[side];
      // 第1頚神経の始まりは環椎の高さに置くので、骨に入れば押し出す
      return [...c.rami.map((l, k) => [l, 0.0011, 0.9, 1, { ends: k === 0 }]), ...c.loops.map((l) => [l, 0.0009, 1]), ...c.trunks.map((l) => [l, 0.0009, 0.85])];
    },
  },
  {
    slug: "lesser_occipital_nerve", name: "lesser occipital nerve", system: "nervous",
    avoid: (side) => [`${side} sternocleidomastoid`, "occipital bone", `${side} temporal bone`],
    build: (g, side, cache) => [[lesserOccipital(g, side, cache.cervical[side]), 0.0006, 0.5]],
  },
  {
    slug: "great_auricular_nerve", name: "great auricular nerve", system: "nervous",
    avoid: (side) => [`${side} sternocleidomastoid`],
    build: (g, side, cache) => [[greatAuricular(g, side, cache.cervical[side]), 0.0007, 0.5]],
  },
  {
    slug: "transverse_cervical_nerve", name: "transverse cervical nerve", system: "nervous",
    avoid: (side) => [`${side} sternocleidomastoid`, `${side} sternohyoid`],
    build: (g, side, cache) => [[transverseCervical(g, side, cache.cervical[side]), 0.0006, 0.5]],
  },
  {
    slug: "supraclavicular_nerves", name: "supraclavicular nerves", system: "nervous",
    avoid: (side) => [`${side} sternocleidomastoid`, `${side} clavicle`, `${side} levator scapulae`, `${side} scalenus medius`, `${side} scalenus anterior`, `${side} scalenus posterior`, `${side} omohyoid`],
    build: (g, side, cache) => {
      const n = supraclavicular(g, side, cache.cervical[side]);
      return [[n.trunk, 0.0007, 1], ...n.branches.map((b) => [b, 0.0005, 0.5])];
    },
  },
  {
    slug: "ansa_cervicalis", name: "ansa cervicalis", system: "nervous",
    avoid: (side) => [`za:${side} internal jugular vein`, `za:${side} common carotid artery`, `${side} internal carotid artery`, `za:${side} external carotid artery`],
    build: (g, side, cache) => {
      const n = ansaCervicalis(g, side, cache.cervical[side]);
      return [[n.superior, 0.0005, 1], [n.inferior, 0.0005, 1], ...n.branches.map((b) => [b, 0.0004, 0.6])];
    },
  },
  // 腕神経叢の外側神経束・内側神経束（Z-Anatomy の部の端から）
  {
    slug: "lateral_cord_of_brachial_plexus", name: "lateral cord of brachial plexus", system: "nervous",
    avoid: (side) => [`${side} axillary artery`, `${side} axillary vein`],
    build: (g, side, cache) => {
      const c = cache.cords[side];
      return [[c.lateral, 0.0019, 1], [c.lateralRoot, 0.0014, 1], [c.toMc, 0.0013, 1]];
    },
  },
  {
    slug: "medial_cord_of_brachial_plexus", name: "medial cord of brachial plexus", system: "nervous",
    avoid: (side) => [`${side} axillary artery`, `${side} axillary vein`],
    build: (g, side, cache) => {
      const c = cache.cords[side];
      return [[c.medial, 0.0019, 1], [c.medialRoot, 0.0013, 1]];
    },
  },
  // 腰神経叢・肋下神経・腰仙骨神経幹
  {
    slug: "lumbar_plexus", name: "lumbar plexus", system: "nervous",
    avoid: (side) => [...LUMBAR_BONES, `${side} kidney`],
    build: (g, side, cache) => {
      const c = cache.lumbar[side];
      // 第3・第4腰神経の椎間孔の点は円板の位置から求めたもので、椎骨に入れば押し出す
      return [...c.rami.map((l, k) => [l, 0.0014, 0.9, 1, { ends: k >= 2 }]), ...c.loops.map((l) => [l, 0.0011, 1]), ...c.stems.map((l) => [l, 0.0011, 0.9])];
    },
  },
  {
    slug: "subcostal_nerve", name: "subcostal nerve", system: "nervous",
    avoid: (side) => [`${side} twelfth rib`, `${side} eleventh rib`, `${side} quadratus lumborum muscle`, `${side} kidney`, "diaphragm", "twelfth thoracic vertebra", "first lumbar vertebra"],
    build: (g, side) => [[subcostal(g, side), 0.0011, 0.5]],
  },
  {
    slug: "lumbosacral_trunk", name: "lumbosacral trunk", system: "nervous",
    avoid: () => [...LUMBAR_BONES, "sacrum"],
    build: (g, side, cache) => {
      const c = cache.lumbosacral[side];
      // 坐骨神経を包む線は仙骨だけをよける（大腰筋の内側の縁の筋はよけない）
      return [[c.L4, 0.0014, 1.2], [c.L5, 0.0017, 1.2, 1, { ends: true }], [c.trunk, 0.0026, 1, 1, { avoid: ["sacrum"] }]];
    },
  },
  // 仙骨神経叢とその枝・尾骨神経叢
  {
    slug: "sacral_plexus", name: "sacral plexus", system: "nervous",
    avoid: (side) => ["sacrum", `${side} piriformis`],
    build: (g, side, cache) => {
      const c = cache.sacral[side];
      const r = [0.0018, 0.0016, 0.0013, 0.001];
      // 前仙骨孔の中の始まりは骨に入れば押し出す。坐骨神経を包む線は仙骨だけをよける
      return [...c.rami.map((l, k) => [l, r[k], 1.2, 1, { ends: true }]), [c.band, 0.0032, 1.1, 1, { avoid: ["sacrum"] }]];
    },
  },
  {
    slug: "inferior_gluteal_nerve", name: "inferior gluteal nerve", system: "nervous",
    build: (g, side, cache) => {
      const n = inferiorGluteal(g, side, cache.sacral[side]);
      return [[n.trunk, 0.0011, 1], ...n.fan.map((l) => [l, 0.0007, 0.5])];
    },
  },
  {
    slug: "nerve_to_obturator_internus", name: "nerve to obturator internus", system: "nervous",
    avoid: (side) => [`${side} hip bone`, `${side} coccygeus`],
    build: (g, side, cache) => [[obturatorInternusNerve(g, side, cache.sacral[side]), 0.0008, 0.6]],
  },
  {
    slug: "coccygeal_plexus", name: "coccygeal plexus", system: "nervous",
    avoid: () => ["sacrum", "coccyx"],
    build: (g, side) => {
      const n = coccygealPlexus(g, side);
      return [[n.loop, 0.0007, 0.8], [n.anococcygeal, 0.0005, 0.5]];
    },
  },
  // 自律神経（scripts/paths/autonomic.mjs）: 椎前神経節（腹大動脈の枝の根もと）、内臓神経、骨盤内臓神経、頭の副交感神経節
  {
    slug: "celiac_ganglion", name: "celiac ganglion", system: "nervous",
    avoid: () => [ABD_AVOID[0], "inferior vena cava"],
    build: (g, side, cache) => spindle(cache.celiac[side].line, cache.celiac[side].R, 0.35),
  },
  {
    slug: "aorticorenal_ganglion", name: "aorticorenal ganglion", system: "nervous",
    avoid: (side) => [ABD_AVOID[0], `${side} renal artery`, "inferior vena cava", "left renal vein"],
    build: (g, side, cache) => spindle(cache.aorticorenal[side].line, cache.aorticorenal[side].R, 0.4),
  },
  {
    slug: "superior_mesenteric_ganglion", name: "superior mesenteric ganglion", system: "nervous", single: true,
    avoid: () => [ABD_AVOID[0], "superior mesenteric artery", "left renal vein"],
    build: (g, side, cache) => spindle(cache.sma.line, cache.sma.R, 0.45),
  },
  {
    slug: "inferior_mesenteric_ganglion", name: "inferior mesenteric ganglion", system: "nervous", single: true,
    avoid: () => [ABD_AVOID[0], "inferior mesenteric artery"],
    build: (g, side, cache) => spindle(cache.ima.line, cache.ima.R, 0.45),
  },
  {
    slug: "greater_splanchnic_nerve", name: "greater splanchnic nerve", system: "nervous",
    avoid: () => ABD_AVOID,
    build: (g, side, cache) => {
      const n = cache.splanchnic[side];
      return [[n.greater.trunk, n.R, 1], ...n.greater.roots.map((l) => [l, n.R * 0.7, 1])];
    },
  },
  {
    slug: "lesser_splanchnic_nerve", name: "lesser splanchnic nerve", system: "nervous",
    avoid: () => ABD_AVOID,
    build: (g, side, cache) => {
      const n = cache.splanchnic[side];
      return [[n.lesser.trunk, n.R * 0.85, 1], ...n.lesser.roots.map((l) => [l, n.R * 0.6, 1])];
    },
  },
  {
    slug: "pelvic_splanchnic_nerves", name: "pelvic splanchnic nerves", system: "nervous",
    avoid: (side) => ["rectum", "sacrum", `${side} piriformis`, `${side} coccygeus`],
    build: (g, side) => pelvicSplanchnic(g, side).map((l) => [l, 0.0007, 0.8, 1, { ends: true }]),
  },
  {
    slug: "pterygopalatine_ganglion", name: "pterygopalatine ganglion", system: "nervous",
    build: (g, side) => {
      const n = pterygopalatineGanglion(g, side);
      return [...spindle(n.body, n.R, 0.45), ...n.roots.map((l) => [l, 0.0005, 1]), [n.canal, 0.0006, 0.8]];
    },
  },
  {
    slug: "otic_ganglion", name: "otic ganglion", system: "nervous",
    build: (g, side) => {
      const n = oticGanglion(g, side);
      return [...spindle(n.body, n.R, 0.45), [n.link, 0.0005, 1]];
    },
  },
  {
    slug: "submandibular_ganglion", name: "submandibular ganglion", system: "nervous",
    avoid: (side) => [`${side} submandibular gland`],
    build: (g, side) => {
      const n = submandibularGanglion(g, side);
      return [...spindle(n.body, n.R, 0.45), ...n.hang.map((l) => [l, 0.0004, 1]), [n.toGland, 0.0004, 0.6], [n.toSub, 0.0004, 0.6]];
    },
  },
  // 血管（scripts/paths/vessels.mjs）: 短胃動脈・回腸の動脈弓と直動脈・硬膜静脈洞の後ろの部分・直腸静脈叢・精索
  {
    slug: "short_gastric_arteries", name: "short gastric arteries", system: "cardiovascular", single: true,
    avoid: () => ["spleen", "stomach"],
    build: (g) => shortGastric(g).map((l) => [l, 0.0006, 0.75]),
  },
  {
    // 回腸の動脈弓（回腸動脈の語の部品。直動脈の始まり）
    slug: "ileal_arcade", name: "ileal arterial arcade", system: "cardiovascular", single: true,
    avoid: () => ILEUM,
    build: (g, side, cache) => [[cache.ileal.arcade, 0.0007, 0.8, 0.8]],
  },
  {
    slug: "vasa_recta", name: "vasa recta", system: "cardiovascular", single: true,
    build: (g, side, cache) => cache.ileal.recta.map((l, k) => (k % 3 === 0 ? [l, 0.00045, 0.9] : [l, 0.0003, 0.6])),
  },
  {
    // 静脈洞交会: 左右に長いふくらみ（横静脈洞へ）と上下に短いふくらみ（上矢状静脈洞・後頭静脈洞へ）。
    // 静脈洞交会・大大脳静脈の語は神経系（脳の髄膜の単元）なので、部品は神経系の GLB に入る（脳の場面・臓器の図に出る）
    slug: "confluence_of_sinuses", name: "confluence of sinuses", system: "nervous", single: true,
    build: (g, side, cache) => {
      const { C } = cache.sinuses;
      const along = (d, len) => [-0.5, -0.25, 0, 0.25, 0.5].map((t) => add(C, mul(d, t * len)));
      return [...spindle(along([1, 0, 0], 0.016), 0.0031, 0.55), ...spindle(along([0, 1, -0.25], 0.012), 0.0029, 0.6)];
    },
  },
  {
    // Z-Anatomy の直静脈洞・後頭静脈洞（ZA_Straight_sinus・ZA_Occipital_sinus）は位置がずれているので、語の部品はこちら
    slug: "straight_sinus", name: "straight sinus", system: "cardiovascular", single: true,
    build: (g, side, cache) => [[cache.sinuses.straight, cache.sinuses.RS, 1.15]],
  },
  {
    slug: "great_cerebral_vein", name: "great cerebral vein", system: "nervous", single: true,
    avoid: () => ["corpus callosum", "pineal body"],
    build: (g, side, cache) => [[cache.sinuses.gcv, 0.0015, 1.1, 0.9]],
  },
  {
    slug: "occipital_sinus", name: "occipital sinus", system: "cardiovascular", single: true,
    avoid: () => ["occipital bone"],
    build: (g, side, cache) => [[cache.sinuses.occipital, 0.0011, 0.7, 1.3]],
  },
  {
    slug: "internal_rectal_venous_plexus", name: "internal rectal venous plexus", system: "cardiovascular", single: true,
    build: (g) => internalRectalPlexus(g).map((l) => [l, 0.00045, 1]),
  },
  {
    slug: "external_rectal_venous_plexus", name: "external rectal venous plexus", system: "cardiovascular", single: true,
    build: (g) => externalRectalPlexus(g).map((l) => [l, 0.00045, 1]),
  },
  {
    // 精索（精管・精巣動静脈を包むひも。語は veil で、ふだんは透かして中の精管・血管を見せる）
    slug: "spermatic_cord", name: "spermatic cord", system: "urogenital",
    avoid: (side) => [`${side} hip bone`, "pubic symphysis"],
    build: (g, side) => [[spermaticCord(g, side), 0.005, 0.95, 0.85]],
  },
];

/** 回腸（BodyParts3D の回腸は近位・中間・遠位の部分の形） */
const ILEUM = ["proximal part of ileum", "middle part of ileum", "distal part of ileum"];

/** 部品ID → 名前（形はまだ作らない） */
export function pathNames() {
  const names = new Map();
  for (const p of PATHS) {
    if (p.single) names.set(`ZP_${p.slug}`, p.name);
    else for (const side of SIDES) names.set(`ZP_${p.slug}_${side[0]}`, `${side} ${p.name}`);
  }
  return names;
}

/** 部品ID → 系統（局所解剖の語だけが使う部品の置き場。scripts/build-models.mjs） */
export function pathSystems() {
  const systems = new Map();
  for (const p of PATHS) {
    if (p.single) systems.set(`ZP_${p.slug}`, p.system);
    else for (const side of SIDES) systems.set(`ZP_${p.slug}_${side[0]}`, p.system);
  }
  return systems;
}

/**
 * すべての道すじの形を作る。shape(name) は目印の形（{ positions }）を名前で返す。
 * 返り値: 部品ID → { positions, indices, lines（確かめる絵用の中心線） }
 */
export function makePaths(shape) {
  const shapes = new Map();
  const g = geometry((name) => {
    if (!shapes.has(name)) shapes.set(name, shape(name));
    return shapes.get(name);
  });
  const cache = { phrenic: {}, spinal: {}, cervical: {}, cords: {}, lumbar: {}, lumbosacral: {}, sacral: {}, celiac: {}, aorticorenal: {}, splanchnic: {},
    ligament: ligamentum(g), duct: thoracicDuct(g), sma: superiorMesentericGanglion(g), ima: inferiorMesentericGanglion(g),
    ileal: ilealVessels(g), sinuses: duralSinuses(g) };
  for (const side of SIDES) {
    cache.phrenic[side] = phrenic(g, side);
    cache.spinal[side] = spinalNerve(g, side);
    cache.cervical[side] = cervicalPlexus(g, side);
    cache.cords[side] = brachialCords(g, side);
    cache.lumbar[side] = lumbarPlexus(g, side);
    cache.lumbosacral[side] = lumbosacralTrunk(g, side, cache.lumbar[side]);
    cache.sacral[side] = sacralPlexus(g, side, cache.lumbosacral[side]);
    cache.celiac[side] = celiacGanglion(g, side);
    cache.aorticorenal[side] = aorticorenalGanglion(g, side);
    cache.splanchnic[side] = splanchnicNerves(g, side, cache.celiac[side], cache.aorticorenal[side]);
  }
  const push = avoider((name) => g.shape(name));
  const out = new Map();
  for (const p of PATHS) {
    for (const side of p.single ? ["left"] : SIDES) {
      const avoid = p.avoid?.(side) ?? [];
      // 線の5番目の値: { free: true } はよけない線、{ avoid: [...] } はこの線だけのよける形、
      // { ends: true } は始まりの端も押し出す（骨の孔の中から始まる神経の、骨に入ってしまう始まり）
      const lines = p.build(g, side, cache).map(([points, radius, taper, start = 1, opts = {}]) => {
        if (points.length < 2 || points.some((q) => q.length !== 3 || q.some((v) => !Number.isFinite(v)))) {
          throw new Error(`道すじ: ${p.slug}（${side}）の点が求まりません: ${JSON.stringify(points.map((q) => q.map((v) => Math.round(v * 10000) / 10000)))}`);
        }
        const line = smooth(points);
        const names = opts.avoid ?? avoid;
        const clear = radius * Math.max(start, taper, 1) + 0.0004;
        return { points: names.length && !opts.free ? steer(line, push, names, clear, opts.ends) : line, radius, taper, start };
      });
      const shapeOut = merge(lines.map((l) => tube(l.points, l.radius, { taper: l.taper, start: l.start })));
      out.set(p.single ? `ZP_${p.slug}` : `ZP_${p.slug}_${side[0]}`, { ...shapeOut, lines });
    }
  }
  return out;
}

export { sub, mul, geometry };
