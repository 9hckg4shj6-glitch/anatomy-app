import * as THREE from "three";
import type { P2 } from "./common";

/**
 * 本物の断面（アプリの3Dの形の切り口）から作る模型の共通の部品（嚥下 src/motion-models/swallow.ts・呼吸 src/motion-models/breathing.ts）。
 * 断面の輪郭（scripts/swallow/section.py・scripts/breathing/section.py が書く JSON）を厚い板にし、切り口に組織の手ざわりをつける。
 * docs/動きの図鑑.md「嚥下の模型の作り直し」「呼吸の模型の作り直し」
 */

export interface SectionShape {
  outer: number[][];
  holes: number[][][];
}

/** 輪郭の辺が、a = value（縦の線）または y = value（横の線）と交わる所の、もう一方の座標 */
export function crossings(shapes: SectionShape[], axis: 0 | 1, value: number): number[] {
  const out: number[] = [];
  const other = 1 - axis;
  for (const shape of shapes) {
    for (const loop of [shape.outer, ...shape.holes]) {
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i];
        const q = loop[(i + 1) % loop.length];
        if ((p[axis] - value) * (q[axis] - value) < 0) {
          const t = (value - p[axis]) / (q[axis] - p[axis]);
          out.push(p[other] + (q[other] - p[other]) * t);
        }
      }
    }
  }
  return out.sort((x, y) => x - y);
}

/** 等間隔の表（from から step ごと）を線でつないで読む */
export class Table {
  constructor(readonly from: number, readonly step: number, readonly values: number[]) {}
  static build(from: number, to: number, step: number, f: (x: number) => number): Table {
    const values: number[] = [];
    for (let x = from; x <= to + 1e-9; x += step) values.push(f(x));
    // 求まらなかった所（NaN）は、となりの値で埋める
    for (let i = 1; i < values.length; i++) if (!Number.isFinite(values[i])) values[i] = values[i - 1];
    for (let i = values.length - 2; i >= 0; i--) if (!Number.isFinite(values[i])) values[i] = values[i + 1];
    return new Table(from, step, values);
  }
  at(x: number): number {
    const f = (x - this.from) / this.step;
    const i = Math.max(0, Math.min(this.values.length - 2, Math.floor(f)));
    const t = Math.max(0, Math.min(1, f - i));
    return this.values[i] + (this.values[i + 1] - this.values[i]) * t;
  }
}

export function blur(values: number[], radius: number): number[] {
  return values.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -radius; k <= radius; k++) {
      const v = values[Math.max(0, Math.min(values.length - 1, i + k))];
      const w = radius + 1 - Math.abs(k);
      sum += v * w;
      weight += w;
    }
    return sum / weight;
  });
}

export function fill(values: number[]): number[] {
  for (let i = 1; i < values.length; i++) if (!Number.isFinite(values[i])) values[i] = values[i - 1];
  for (let i = values.length - 2; i >= 0; i--) if (!Number.isFinite(values[i])) values[i] = values[i + 1];
  return values;
}

/** 2次元の折れ線（長さで点を取る・向き） */
export class Path2 {
  readonly s: number[] = [0];
  constructor(readonly points: P2[]) {
    for (let i = 1; i < points.length; i++) this.s.push(this.s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  get length(): number {
    return this.s[this.s.length - 1];
  }
  index(s: number): number {
    let lo = 0;
    let hi = this.s.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.s[mid] <= s) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  at(s: number): P2 {
    const k = this.index(Math.max(0, Math.min(this.length, s)));
    const t = Math.max(0, Math.min(1, (s - this.s[k]) / (this.s[k + 1] - this.s[k] || 1)));
    const p = this.points[k];
    const q = this.points[k + 1];
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  }
  /** 左の法線（進む向きを 90° 左へ）。点ごとの法線（となりの辺の平均）を線でつなぐので、辺の継ぎ目で向きが跳ばない */
  normal(s: number): P2 {
    const k = this.index(Math.max(0, Math.min(this.length - 1e-6, s)));
    const t = Math.max(0, Math.min(1, (s - this.s[k]) / (this.s[k + 1] - this.s[k] || 1)));
    const n0 = this.vertexNormal(k);
    const n1 = this.vertexNormal(k + 1);
    const x = n0[0] + (n1[0] - n0[0]) * t;
    const y = n0[1] + (n1[1] - n0[1]) * t;
    const L = Math.hypot(x, y) || 1;
    return [x / L, y / L];
  }
  private normals: P2[] | null = null;
  private vertexNormal(i: number): P2 {
    if (!this.normals) {
      const seg = this.points.slice(0, -1).map((p, k): P2 => {
        const q = this.points[k + 1];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
      });
      this.normals = this.points.map((_, k): P2 => {
        const a = seg[Math.max(0, k - 1)];
        const b = seg[Math.min(seg.length - 1, k)];
        const L = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
        return [(a[0] + b[0]) / L, (a[1] + b[1]) / L];
      });
    }
    return this.normals[i];
  }
  /**
   * いちばん近い所の長さ s と、法線の向きの符号つきの距離。やわらかい「いちばん近い所」: 近い順に重みをかけて s を平均する（重み exp(-(d²-d最小²)/2σ²)）。
   * 道すじの曲がりの内側では、ふつうの最も近い所が途中で跳ぶ（場が段になり、面が折れ返る）。平均すると、なめらかに移る
   */
  softNearest(a: number, y: number, sigma = 0.35): [number, number] {
    const d2s: number[] = [];
    let min = Infinity;
    for (const [pa, py] of this.points) {
      const d2 = (a - pa) ** 2 + (y - py) ** 2;
      d2s.push(d2);
      if (d2 < min) min = d2;
    }
    let sum = 0;
    let weight = 0;
    const k2 = 2 * sigma * sigma;
    for (let k = 0; k < d2s.length; k++) {
      const w = Math.exp(-(d2s[k] - min) / k2);
      if (w < 1e-6) continue;
      sum += w * this.s[k];
      weight += w;
    }
    const s = sum / weight;
    const p = this.at(s);
    const n = this.normal(s);
    return [s, (a - p[0]) * n[0] + (y - p[1]) * n[1]];
  }
}

/** 点をなめらかに通る線を、ほぼ等間隔に取りなおす */
export function resample(points: P2[], spacing: number): P2[] {
  const curve = new THREE.CatmullRomCurve3(points.map(([a, y]) => new THREE.Vector3(a, y, 0)), false, "centripetal");
  const n = Math.max(2, Math.round(curve.getLength() / spacing));
  return curve.getSpacedPoints(n).map((p) => [p.x, p.y]);
}

/**
 * 輪郭を奥へ厚みをつけた板（手前の面が z = front、奥へ depth）。材質の 0 は手前と奥の面（切り口）、1 は横の面。
 * 場でずらす所（SUPPORT）では、三角形の辺が maxEdge より長くならないよう細かく分ける（辺ごとに分けるので、となりの三角形と割れ目ができない）。
 * 大きな三角形のままだと、場の細かい動き（食塊の所が開く・壁が絞る）が頂点の間で失われ、形が裂けて見えた
 */
export function slab(list: SectionShape[], depth: number, front = 0, maxEdge = 0.28, sides = true, refine?: (a: number, y: number) => number | false): THREE.BufferGeometry {
  const P: number[] = [];
  let T: number[] = [];
  for (const shape of list) {
    const contour = shape.outer.map(([a, y]) => new THREE.Vector2(a, y));
    const holes = shape.holes.map((h) => h.map(([a, y]) => new THREE.Vector2(a, y)));
    const base = P.length / 2;
    for (const v of [contour, ...holes].flat()) P.push(v.x, v.y);
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holes)) T.push(base + i, base + j, base + k);
  }
  // 三角形を左回りにそろえる
  for (let t = 0; t < T.length; t += 3) {
    const [i, j, k] = [T[t], T[t + 1], T[t + 2]];
    const cross = (P[j * 2] - P[i * 2]) * (P[k * 2 + 1] - P[i * 2 + 1]) - (P[j * 2 + 1] - P[i * 2 + 1]) * (P[k * 2] - P[i * 2]);
    if (cross < 0) [T[t + 1], T[t + 2]] = [k, j];
  }
  // 細かく分ける
  const mids = new Map<number, number>();
  const BIG = 1 << 20;
  const need = (i: number, j: number) => {
    const da = P[j * 2] - P[i * 2];
    const dy = P[j * 2 + 1] - P[i * 2 + 1];
    const ma = (P[i * 2] + P[j * 2]) / 2;
    const my = (P[i * 2 + 1] + P[j * 2 + 1]) / 2;
    const limit = refine ? refine(ma, my) : maxEdge;
    if (limit === false) return false;
    return da * da + dy * dy > limit * limit;
  };
  const mid = (i: number, j: number) => {
    const key = Math.min(i, j) * BIG + Math.max(i, j);
    let m = mids.get(key);
    if (m === undefined) {
      m = P.length / 2;
      P.push((P[i * 2] + P[j * 2]) / 2, (P[i * 2 + 1] + P[j * 2 + 1]) / 2);
      mids.set(key, m);
    }
    return m;
  };
  for (let pass = 0; pass < 12; pass++) {
    const next: number[] = [];
    let changed = false;
    for (let t = 0; t < T.length; t += 3) {
      const i = T[t];
      const j = T[t + 1];
      const k = T[t + 2];
      const sij = need(i, j);
      const sjk = need(j, k);
      const ski = need(k, i);
      const n = +sij + +sjk + +ski;
      if (!n) {
        next.push(i, j, k);
        continue;
      }
      changed = true;
      if (n === 3) {
        const a = mid(i, j);
        const b = mid(j, k);
        const c = mid(k, i);
        next.push(i, a, c, a, j, b, c, b, k, a, b, c);
      } else if (n === 1) {
        if (sij) next.push(i, mid(i, j), k, mid(i, j), j, k);
        else if (sjk) next.push(j, mid(j, k), i, mid(j, k), k, i);
        else next.push(k, mid(k, i), j, mid(k, i), i, j);
      } else {
        // 2つの辺: 分けない辺の向かいの点から
        const [x, y, z] = !sij ? [k, i, j] : !sjk ? [i, j, k] : [j, k, i]; // x→y と z→x を分ける（y→z は分けない）
        const m1 = mid(x, y);
        const m2 = mid(z, x);
        next.push(x, m1, m2, m1, y, z, m1, z, m2);
      }
    }
    T = next;
    if (!changed) break;
  }
  const nv = P.length / 2;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  // 手前の面と奥の面
  for (const [z, nz] of [[front, 1], [front - depth, -1]] as const) {
    for (let v = 0; v < nv; v++) {
      position.push(P[v * 2], P[v * 2 + 1], z);
      normal.push(0, 0, nz);
      uv.push(P[v * 2], P[v * 2 + 1]);
    }
  }
  for (let t = 0; t < T.length; t += 3) index.push(T[t], T[t + 1], T[t + 2], nv + T[t], nv + T[t + 2], nv + T[t + 1]);
  const capCount = index.length;
  if (sides) {
    // 横の面: 1つの三角形にしか使われない辺（輪郭）。左回りの三角形の辺 i→j の外向きは右
    const used = new Map<number, number>();
    for (let t = 0; t < T.length; t += 3) {
      for (const [i, j] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) {
        const key = Math.min(i, j) * BIG + Math.max(i, j);
        used.set(key, (used.get(key) ?? 0) + 1);
      }
    }
    const edges: [number, number][] = [];
    for (let t = 0; t < T.length; t += 3) {
      for (const [i, j] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) if (used.get(Math.min(i, j) * BIG + Math.max(i, j)) === 1) edges.push([i, j]);
    }
    // 点ごとの外向き（となりの辺の平均。なめらかな横の面）
    const vn = new Map<number, [number, number]>();
    for (const [i, j] of edges) {
      const da = P[j * 2] - P[i * 2];
      const dy = P[j * 2 + 1] - P[i * 2 + 1];
      const L = Math.hypot(da, dy) || 1;
      for (const v of [i, j]) {
        const n = vn.get(v) ?? [0, 0];
        n[0] += dy / L;
        n[1] += -da / L;
        vn.set(v, n);
      }
    }
    let along = 0;
    for (const [i, j] of edges) {
      const base = position.length / 3;
      const L = Math.hypot(P[j * 2] - P[i * 2], P[j * 2 + 1] - P[i * 2 + 1]);
      // 横の面は手前の面より少し奥から（となりの区分と少し重ねてあるので、手前の面の高さで横の面がちらつかないように）
      const top = front - Math.min(0.03, depth * 0.1);
      for (const [v, z, s] of [[i, top, along], [j, top, along + L], [i, front - depth, along], [j, front - depth, along + L]] as const) {
        const n = vn.get(v)!;
        const nl = Math.hypot(n[0], n[1]) || 1;
        position.push(P[v * 2], P[v * 2 + 1], z);
        normal.push(n[0] / nl, n[1] / nl, 0);
        uv.push(s, z);
      }
      along += L;
      index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.addGroup(0, capCount, 0);
  if (index.length > capCount) geometry.addGroup(capCount, index.length - capCount, 1);
  return geometry;
}

/**
 * 断面の手ざわり（筋の線維・骨の小さな穴・脳のまだら・やわらかい組織のむら）。色に掛ける白っぽい模様。
 * fat: 脂肪の小葉（丸い粒と細い隔壁）。sponge: 肺の切り口（ふぞろいな小さな空気の穴と細気管支・小さな血管、明るさのむら）
 */
export type Grain = "fiber" | "bone" | "mottle" | "soft" | "alveoli" | "marrow" | "fat" | "sponge";

const grainCache = new Map<Grain, THREE.Texture | null>();

export function grain(kind: Grain): THREE.Texture | null {
  if (grainCache.has(kind)) return grainCache.get(kind)!;
  let texture: THREE.Texture | null = null;
  const canvas = typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent) ? document.createElement("canvas") : null;
  const g = canvas?.getContext("2d");
  if (canvas && g) {
    const N = 256;
    canvas.width = canvas.height = N;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, N, N);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // 端がつながるよう、はみ出した分は反対側にも描く
    const wrap = (draw: (dx: number, dy: number) => void) => {
      for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) draw(dx, dy);
    };
    if (kind === "fiber") {
      for (let i = 0; i < 140; i++) {
        const y = rnd() * N;
        const x = rnd() * N;
        const len = 60 + rnd() * 140;
        const shade = Math.round(200 + rnd() * 45);
        g.strokeStyle = `rgba(${shade},${shade},${shade},0.55)`;
        g.lineWidth = 0.8 + rnd() * 1.6;
        wrap((dx, dy) => {
          g.beginPath();
          g.moveTo(x + dx, y + dy);
          g.bezierCurveTo(x + len / 3 + dx, y + 3 + dy, x + (2 * len) / 3 + dx, y - 3 + dy, x + len + dx, y + dy);
          g.stroke();
        });
      }
    } else if (kind === "alveoli") {
      // 肺の切り口: 細かい肺胞の小さな部屋（明るい縁の丸）と、ところどころの小さな気道・血管の穴
      for (let i = 0; i < 520; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 2 + rnd() * 4.5;
        const shade = Math.round(205 + rnd() * 35);
        const ry = r * (0.7 + rnd() * 0.5);
        const turn = rnd() * Math.PI;
        wrap((dx, dy) => {
          g.fillStyle = `rgba(${shade},${shade - 25},${shade - 25},0.35)`;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, ry, turn, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = "rgba(255,255,255,0.55)";
          g.lineWidth = 0.9;
          g.stroke();
        });
      }
    } else if (kind === "fat") {
      // 脂肪の小葉: 少しずつ色の違う丸い粒が詰まり、そのすき間が細い隔壁（結合組織）になる
      for (let i = 0; i < 150; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 9 + rnd() * 13;
        const ry = r * (0.75 + rnd() * 0.4);
        const turn = rnd() * Math.PI;
        const shade = Math.round(238 + rnd() * 17);
        wrap((dx, dy) => {
          g.fillStyle = `rgb(${shade},${shade - 2},${shade - 10})`;
          g.strokeStyle = "rgba(196,170,140,0.55)";
          g.lineWidth = 1.1;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, ry, turn, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        });
      }
    } else if (kind === "sponge") {
      // 肺の切り口: 明るさのむら（空気の多い所・少ない所）の上に、ふぞろいな小さな空気の穴（肺胞・肺胞管）、
      // ところどころ細気管支（白い壁の小さな輪）と小さな血管（赤い点）
      for (let i = 0; i < 70; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 14 + rnd() * 30;
        const light = rnd() < 0.5;
        wrap((dx, dy) => {
          const gradient = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          gradient.addColorStop(0, light ? "rgba(255,255,255,0.7)" : "rgba(214,196,196,0.45)");
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          g.fillStyle = gradient;
          g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        });
      }
      for (let i = 0; i < 2600; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 0.6 + rnd() * rnd() * 2.6;
        const ry = r * (0.5 + rnd() * 0.7);
        const turn = rnd() * Math.PI;
        const shade = Math.round(150 + rnd() * 60);
        wrap((dx, dy) => {
          g.fillStyle = `rgba(${shade},${shade - 40},${shade - 38},0.42)`;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, ry, turn, 0, Math.PI * 2);
          g.fill();
        });
      }
      for (let i = 0; i < 14; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 2.4 + rnd() * 3;
        const ry = r * (0.6 + rnd() * 0.4);
        const turn = rnd() * Math.PI;
        wrap((dx, dy) => {
          g.fillStyle = "rgba(120,70,70,0.55)";
          g.strokeStyle = "rgba(255,250,245,0.9)";
          g.lineWidth = 1.2;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, ry, turn, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        });
      }
      for (let i = 0; i < 26; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 0.9 + rnd() * 1.6;
        const color = rnd() < 0.6 ? "rgba(176,52,52,0.6)" : "rgba(92,84,150,0.5)";
        wrap((dx, dy) => {
          g.fillStyle = color;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, r * 0.8, 0, 0, Math.PI * 2);
          g.fill();
        });
      }
    } else if (kind === "marrow") {
      // 海綿質: 骨梁の網目（白い細い線）のすき間に赤みのある髄
      for (let i = 0; i < 260; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 3 + rnd() * 6;
        const shade = Math.round(196 + rnd() * 30);
        const ry = r * (0.6 + rnd() * 0.6);
        const turn = rnd() * Math.PI;
        wrap((dx, dy) => {
          g.fillStyle = `rgba(${shade},${shade - 40},${shade - 55},0.5)`;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, ry, turn, 0, Math.PI * 2);
          g.fill();
        });
      }
    } else if (kind === "bone") {
      for (let i = 0; i < 220; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = 0.8 + rnd() * 3;
        const shade = Math.round(222 + rnd() * 26);
        g.fillStyle = `rgba(${shade},${shade - 5},${shade - 14},0.45)`;
        wrap((dx, dy) => {
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, r * (0.6 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
          g.fill();
        });
      }
    } else {
      const count = kind === "mottle" ? 90 : 60;
      for (let i = 0; i < count; i++) {
        const x = rnd() * N;
        const y = rnd() * N;
        const r = (kind === "mottle" ? 8 : 14) + rnd() * 26;
        const shade = Math.round((kind === "mottle" ? 222 : 236) + rnd() * 16);
        wrap((dx, dy) => {
          const gradient = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          gradient.addColorStop(0, `rgba(${shade},${shade},${shade},0.6)`);
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          g.fillStyle = gradient;
          g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        });
      }
    }
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    const scale = kind === "fiber" ? 0.45 : kind === "bone" ? 0.35 : kind === "alveoli" ? 0.5 : kind === "marrow" ? 0.6 : kind === "fat" ? 0.4 : kind === "sponge" ? 0.3 : 0.25;
    t.repeat.set(scale, scale);
    t.anisotropy = 4;
    texture = t;
  }
  grainCache.set(kind, texture);
  return texture;
}

export function physical(color: string, roughness: number, clearcoat = 0, map: THREE.Texture | null = null): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color, roughness, metalness: 0, clearcoat, clearcoatRoughness: 0.28, map });
}
