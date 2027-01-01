import type { RealSegment } from "../journey-real";
import type { Look } from "./looks";

/**
 * 「中から見る」の道（docs/からだの旅.md）。本物の中心線（public/journeys/<旅>.json）の曲がり方を保ったまま、管の半径を 1 とした長さに縮める。
 * 長い血管・腸をそのままの縮尺で進むと同じ壁が何分も続くので、区間ごとに見せる長さ（look.length）を決めてある。
 * 点は STEP おきに並び、点ごとに中心・向きの枠（N＝はじめは体の上・B）・管の太さなどを持つ
 */

export const STEP = 0.25;

export interface Span {
  /** 区間の ID（src/journeys.ts の at と同じ） */
  id: string;
  /** 区間の中の範囲（0〜1） */
  from: number;
  to: number;
  look: Look;
  /** 道の上の範囲（管の半径を 1 とした長さ） */
  q0: number;
  q1: number;
}

export interface RidePath {
  spans: Span[];
  /** 点の数 */
  count: number;
  length: number;
  /** 中心・N・B・T（x y z の並び） */
  c: Float32Array;
  n: Float32Array;
  b: Float32Array;
  t: Float32Array;
  /** 管の半径 */
  base: Float32Array;
}

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 心臓の弁の輪の半径 */
export const VALVE_RADIUS = 1.3;

/** これより短い区間（m）は、曲がりを使わない */
const SHORT = 0.004;

/** 道の前後に足す長さ（はじめと終わりで管の端が見えないように） */
export const LEAD = 14;
export const TAIL = 36;

/** 区間のつながり（前の所から次の所まで）から、中から見る道を作る。route の区間は順につながっている */
export function buildPath(route: { segment: RealSegment; look: Look; from: number; to: number }[]): RidePath {
  const points: V[] = [];
  const spans: Span[] = [];
  let at: V = [0, 0, 0];
  let q = LEAD;
  const tmp = new Float32Array(3);
  for (const { segment, look, from, to } of route) {
    const length = look.length;
    const n = Math.max(2, Math.round(length / STEP));
    const metric = segment.line.length * (to - from);
    const scale = length / metric;
    const sample = (k: number): V => {
      segment.line.at(segment.line.length * (from + ((to - from) * k) / n), tmp);
      return [tmp[0], tmp[1], tmp[2]];
    };
    const origin = sample(0);
    // ごく短い区間（視交叉の継ぎ目・細胞の中など）は、向きがあてにならないので、前の向きのまま進む
    const m = points.length;
    const on = metric > SHORT ? null : m > 6 ? norm(sub(points[m - 1], points[m - 6])) : ([0, 0, -1] as V);
    for (let k = points.length ? 1 : 0; k <= n; k++) {
      const p = sample(k);
      const ahead = (length * k) / n;
      points.push(on ? [at[0] + on[0] * ahead, at[1] + on[1] * ahead, at[2] + on[2] * ahead] : [at[0] + (p[0] - origin[0]) * scale, at[1] + (p[1] - origin[1]) * scale, at[2] + (p[2] - origin[2]) * scale]);
    }
    spans.push({ id: segment.id, from, to, look, q0: q, q1: q + length });
    q += length;
    at = points[points.length - 1];
  }
  // 前と後ろへ、端の向きのまま少し延ばす
  const extend = (a: V, b: V, count: number): V[] => {
    const d = norm(sub(a, b));
    return Array.from({ length: count }, (_, i): V => [a[0] + d[0] * STEP * (i + 1), a[1] + d[1] * STEP * (i + 1), a[2] + d[2] * STEP * (i + 1)]);
  };
  const last = points.length - 1;
  const back = Math.min(last, 8);
  const line = [...extend(points[0], points[back], LEAD / STEP).reverse(), ...points, ...extend(points[last], points[last - back], TAIL / STEP)];
  const count = line.length;
  const length = (count - 1) * STEP;

  // 管の太さ: 区間ごとの太さを、境目でなめらかにつなぐ
  const base = new Float32Array(count);
  const first = spans[0];
  const final = spans[spans.length - 1];
  for (let i = 0; i < count; i++) {
    const s = i * STEP;
    const span = spans.find((x) => s <= x.q1) ?? final;
    const f = Math.min(1, Math.max(0, (s - span.q0) / (span.q1 - span.q0)));
    const end = span.look.end ?? span.look.radius;
    base[i] = span.look.radius + (end - span.look.radius) * f * f * (3 - 2 * f);
    if (s < first.q0) base[i] = first.look.radius;
  }
  smooth(base, 7);
  // 弁の輪の所は、部屋の中よりせまい
  for (const span of spans) {
    if (!span.look.valve) continue;
    for (let i = 0; i < count; i++) {
      const d = (i * STEP - span.q1) / 1.3;
      const k = Math.exp(-d * d);
      base[i] += (Math.min(base[i], VALVE_RADIUS) - base[i]) * k;
    }
  }

  // 曲がりをなめらかに: 向きの並びをならして、つなぎ直す（点をならすと縮むので、向きのほうをならす）
  const pts = unbend(line, base);

  const c = new Float32Array(count * 3);
  const nn = new Float32Array(count * 3);
  const bb = new Float32Array(count * 3);
  const tt = new Float32Array(count * 3);
  let normal: V = [0, 1, 0];
  for (let i = 0; i < count; i++) {
    const t = norm(sub(pts[Math.min(count - 1, i + 1)], pts[Math.max(0, i - 1)]));
    if (i === 0 && Math.abs(t[1]) > 0.92) normal = [0, 0, 1];
    // 前の点の向きを、ねじらずに運ぶ
    normal = norm(sub(normal, t.map((v) => v * dot(normal, t)) as V));
    const binormal = cross(t, normal);
    c.set(pts[i], i * 3);
    nn.set(normal, i * 3);
    bb.set(binormal, i * 3);
    tt.set(t, i * 3);
  }
  return { spans, count, length, c, n: nn, b: bb, t: tt, base };
}

function smooth(values: Float32Array, times: number): void {
  for (let t = 0; t < times; t++) {
    const old = values.slice();
    for (let i = 1; i < values.length - 1; i++) values[i] = (old[i - 1] + old[i] * 2 + old[i + 1]) / 4;
  }
}

/** 道の曲がり（長さ 1 あたりの角度。ラジアン）の上限。これより急だと、カメラの前が壁になり、進む先が見えない */
export const MAX_BEND = 0.16;

/** 急に曲がる所だけ、前後の向きとならしてゆるめ、STEP おきの点につなぎ直す */
function unbend(points: V[], base: Float32Array): V[] {
  const count = points.length;
  let way = points.map((_, i): V => norm(sub(points[Math.min(count - 1, i + 1)], points[Math.max(0, i - 1)])));
  const at = (i: number) => way[Math.min(count - 1, Math.max(0, i))];
  for (let pass = 0; pass < 900; pass++) {
    // ならす相手までの間をかえながら（いつも同じだと、1つ飛ばしのぎざぎざが残る）
    const reach = [1, 5, 2, 8, 3][pass % 5];
    const near = new Uint8Array(count);
    let sharp = false;
    for (let i = 1; i < count; i++) {
      const bend = Math.acos(Math.min(1, Math.max(-1, dot(way[i - 1], way[i])))) / STEP;
      if (bend * Math.max(1, base[i]) <= MAX_BEND) continue;
      sharp = true;
      near.fill(1, Math.max(0, i - reach * 2), i + reach * 2);
    }
    if (!sharp && pass >= 6) break;
    way = way.map((t, i): V => {
      if (!near[i] && pass >= 6) return t;
      const [a, b] = [at(i - reach), at(i + reach)];
      return norm([a[0] + b[0] + t[0] * 2, a[1] + b[1] + t[1] * 2, a[2] + b[2] + t[2] * 2]);
    });
  }
  const out: V[] = [points[0]];
  for (let i = 1; i < count; i++) {
    const t = norm([way[i - 1][0] + way[i][0], way[i - 1][1] + way[i][1], way[i - 1][2] + way[i][2]]);
    const p = out[i - 1];
    out.push([p[0] + t[0] * STEP, p[1] + t[1] * STEP, p[2] + t[2] * STEP]);
  }
  return out;
}

/** 道の上の値（x y z の並び）を、間をならして読む */
export function readPath(path: RidePath, from: Float32Array, q: number, out: { set(x: number, y: number, z: number): unknown }): void {
  const x = Math.min(path.count - 1.001, Math.max(0, q / STEP));
  const i = Math.floor(x);
  const f = x - i;
  const k = i * 3;
  out.set(from[k] + (from[k + 3] - from[k]) * f, from[k + 1] + (from[k + 4] - from[k + 1]) * f, from[k + 2] + (from[k + 5] - from[k + 2]) * f);
}

export function readBase(path: RidePath, q: number): number {
  const x = Math.min(path.count - 1.001, Math.max(0, q / STEP));
  const i = Math.floor(x);
  return path.base[i] + (path.base[i + 1] - path.base[i]) * (x - i);
}

export function spanAt(path: RidePath, q: number): Span {
  return path.spans.find((span) => q <= span.q1) ?? path.spans[path.spans.length - 1];
}

/**
 * 管の壁に開く枝の口。通らない区間のうち、この道の途中から出るものを、本物の枝の向き（枝が約 12mm 進んだ所）で壁に置く。
 * 戻り値の angle は N から B への角度
 */
export function branchHoles(path: RidePath, route: string[], segments: Map<string, RealSegment>, planned: ReadonlySet<string> = new Set()): { q: number; angle: number; id: string }[] {
  const out: { q: number; angle: number; id: string }[] = [];
  const a = new Float32Array(3);
  const b = new Float32Array(3);
  const n: V = [0, 0, 0];
  const put = { set: (x: number, y: number, z: number) => ((n[0] = x), (n[1] = y), (n[2] = z)) };
  for (const span of path.spans) {
    if (!["artery", "gut", "air"].includes(segments.get(span.id)?.data.kind ?? "")) continue;
    const ends = segments.get(span.id)?.data.to ?? [];
    if (ends.length < 2 || span.to < 1) continue;
    // この先が決まっていない所では、いちばんまっすぐ続く道を本流とみなす（大動脈弓 → 胸大動脈、十二指腸の下の方など）
    readPath(path, path.t, span.q1 - 0.5, put);
    const ahead: V = [n[0], n[1], n[2]];
    const way = (id: string): V => {
      const line = segments.get(id)!.line;
      line.at(0, a);
      line.at(Math.min(0.02, line.length / 2), b);
      return norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    };
    const main = ends.find((id) => route.includes(id)) ?? ends.find((id) => planned.has(id)) ?? [...ends].sort((x, y) => dot(way(y), ahead) - dot(way(x), ahead))[0];
    for (const id of ends) {
      if (id === main) continue;
      const branch = segments.get(id);
      if (!branch || branch.line.length < 0.02) continue;
      branch.line.at(0, a);
      branch.line.at(Math.min(0.02, branch.line.length / 2), b);
      const d: V = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const q = span.q1 - 1.5 - out.length * 2.6;
      readPath(path, path.n, q, put);
      const along = dot(d, n);
      readPath(path, path.b, q, put);
      out.push({ q, angle: Math.atan2(dot(d, n), along), id });
    }
  }
  return out;
}
