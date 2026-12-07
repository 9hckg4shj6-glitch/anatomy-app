import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import type { Dots } from "../viewer";
import { smoothLoop, smoothstep, type P2 } from "./common";
import type { SchematicModel, SchematicTagSpec } from "./schematic";
import SECTION from "./swallow-section.json";

/**
 * 動きの図鑑「ものを飲み込む（嚥下）」の模型（docs/動きの図鑑.md「嚥下の模型の作り直し」）。
 * 頭と首を正中で切った断面（矢状断）を、右から見た厚い板にした。断面の形はアプリの3Dの形（BodyParts3D・Z-Anatomy・自作の喉頭と口蓋）を
 * 正中の近くで切った本物の切り口（scripts/swallow/section.py → swallow-section.json。cm、a＝前・y＝上、原点は舌骨の高さの咽頭の前）。
 *
 * 動かし方: 断面のすべての区分（舌・咽頭の壁・喉頭・気管・食道・まわりの組織）を、1つのなめらかな「ずらしの場」でずらす。
 * 区分どうしは境目を共有しているので、場が連続なら動かしても割れ目やすき間ができない。場は次の重ね合わせ:
 *  - 舌骨・喉頭の挙上（前上へ。下顎・頸椎・胸の方へ向かってなめらかに 0 に）
 *  - 舌の押し上げ（舌の先から後ろへ、口蓋に押しつける所が移る）と、舌根を後ろへ引く動き
 *  - 咽頭収縮筋の絞る波（食塊のすぐ上で、咽頭の後ろの壁が前へ）と、軟口蓋が上がるときの後ろの壁のふくらみ（Passavant 隆起）
 *  - 食塊の通る所が開く（道すじから外へ押し広げる。食道入口部・食道はふだん閉じている）と、食道の蠕動（食塊の後ろが縮む）
 * 軟口蓋・喉頭蓋・声帯・食塊は大きく回る・動くので、場とは別の板にした（付け根は場について行く）。
 * 準備期・口腔期 → 咽頭期（嚥下反射）→ 食道期 → 息を吐いて呼吸に戻る を1周で見せる。「誤嚥」を選ぶと、喉頭が十分に上がらず
 * 喉頭蓋・声門が閉じきらないため、食塊の一部が気管へ入り、むせる。時間は順番が分かるように引き延ばした模式
 */

export const SWALLOW_SPANS = [
  { key: "prep", from: 0, to: 0.12 },
  { key: "oral", from: 0.12, to: 0.27 },
  { key: "trigger", from: 0.27, to: 0.37 },
  { key: "pharyngeal", from: 0.37, to: 0.52 },
  { key: "esophageal", from: 0.52, to: 0.86 },
  { key: "breathe", from: 0.86, to: 1 },
];

/**
 * u の時点の動きの大きさ（0〜1）: 舌の先・舌の山の位置・舌背の挙上・軟口蓋・喉頭の挙上・喉頭蓋・声門・咽頭の収縮・食道入口部・息。
 * 咽頭期は、嚥下の図（咽頭期を中心に）でよく使う番号の順に始まる:
 * ①鼻咽腔閉鎖（velum）→ ②舌背挙上（dorsum）→ ③喉頭挙上（elevate）→ ④声門閉鎖（glottis）→ ⑤咽頭収縮（squeeze）→ ⑥食道入口部開大（ues）
 */
export function swallowState(u: number) {
  const tip = smoothstep(0.12, 0.18, u) * (1 - smoothstep(0.5, 0.6, u));
  const hump = smoothstep(0.14, 0.3, u); // 舌が口蓋に押しつける所が前 → 後ろへ
  // 舌は咽頭期の終わりまで口蓋に押しつけたまま（口へ戻らないように口の側をふさぐ）
  const humpOn = smoothstep(0.13, 0.17, u) * (1 - smoothstep(0.46, 0.52, u));
  const dorsum = smoothstep(0.27, 0.31, u) * (1 - smoothstep(0.46, 0.52, u));
  const velum = smoothstep(0.255, 0.295, u) * (1 - smoothstep(0.5, 0.58, u));
  const elevate = smoothstep(0.29, 0.37, u) * (1 - smoothstep(0.5, 0.6, u));
  const epiglottis = smoothstep(0.35, 0.4, u) * (1 - smoothstep(0.5, 0.57, u));
  const glottis = smoothstep(0.325, 0.355, u) * (1 - smoothstep(0.52, 0.56, u));
  const squeeze = smoothstep(0.355, 0.385, u) * (1 - smoothstep(0.47, 0.52, u));
  const ues = smoothstep(0.375, 0.405, u) * (1 - smoothstep(0.5, 0.53, u));
  // 息: 準備期・口腔期はふつうの呼吸、嚥下反射から食塊が食道へ入るまで止まる（嚥下性無呼吸）、そのあと吐いてから吸う
  // 喉頭蓋が起き上がって空気の道が開いてから、息を再開する
  const apnea = smoothstep(0.26, 0.29, u) * (1 - smoothstep(0.57, 0.6, u));
  // 息の流れ（正＝吸う・負＝吐く）。嚥下が終わった 0.58 から次の周の 0.27 まで（1周をまたいでつながる）を、吐く → 吸う → 吐く の1回半の波にする。
  // 両端で 0 になるので、止まる所・再開する所・1周の境目で流れが跳ばない（嚥下はふつう吐く途中で起こり、終わると吐いて再開する）
  const resume = (((u - 0.58) % 1) + 1) % 1;
  const breath = resume < 0.69 ? -Math.sin(3 * Math.PI * (resume / 0.69)) : 0;
  return { tip, hump, humpOn, dorsum, velum, elevate, epiglottis, glottis, squeeze, ues, apnea, breath };
}

/** 咽頭期の6つの動き（嚥下の図でよく使う番号）。key は swallowState の値、at はその動きが見えるところ（u） */
export const SWALLOW_STEPS = [
  { mark: "①", label: "鼻咽腔閉鎖", key: "velum", at: 0.3, note: "軟口蓋が後ろ上へ上がり、咽頭の後ろの壁と合わさって鼻へ行く道をふさぐ" },
  { mark: "②", label: "舌背挙上", key: "dorsum", at: 0.315, note: "舌の背が口蓋に押しつけられ、食塊を咽頭へ押し出し、口へ戻る道をふさぐ" },
  { mark: "③", label: "喉頭挙上", key: "elevate", at: 0.335, note: "舌骨上筋群が舌骨と喉頭を前上へ引き上げる（喉頭が舌根の下へ入る）" },
  { mark: "④", label: "声門閉鎖", key: "glottis", at: 0.355, note: "声帯ひだ・前庭ひだが真ん中へ寄って声門が閉じる（喉頭蓋も倒れる）" },
  { mark: "⑤", label: "咽頭収縮", key: "squeeze", at: 0.4, note: "舌根が後ろへ、咽頭の後ろの壁が前へ寄り、食塊の上から絞って下へ送る" },
  { mark: "⑥", label: "食道入口部開大", key: "ues", at: 0.42, note: "輪状咽頭筋がゆるみ、喉頭が前へ引かれて食道の入口が開く" },
] as const;

// ---------------------------------------------------------------- 断面のデータ

interface SectionShape {
  outer: number[][];
  holes: number[][][];
}
const REGIONS = SECTION.regions as { cat: string; shapes: SectionShape[] }[];
const shapesOfCat = (cat: string): SectionShape[] => REGIONS.find((r) => r.cat === cat)?.shapes ?? [];

/** 板の厚さ（cm）。切り口（手前の面）が z = 0、組織は奥（本人の左）へ D まで */
const D = 2.6;

/** 輪郭の辺が、a = value（縦の線）または y = value（横の線）と交わる所の、もう一方の座標 */
function crossings(shapes: SectionShape[], axis: 0 | 1, value: number): number[] {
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
class Table {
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

const TONGUE = shapesOfCat("tongue");
const AIR = shapesOfCat("air");
/** 舌背の高さ（a ごとの、舌のいちばん上） */
const DORSUM = Table.build(0.6, 7.6, 0.1, (a) => {
  const c = crossings(TONGUE, 0, a);
  return c.length ? c[c.length - 1] : NaN;
});
/** 口蓋の下の面（硬口蓋の骨の下。口の中のすき間の天井） */
const ROOF = 4.45;
/** 咽頭の空気の道の、後ろの壁と前の端（y ごと。後ろから数えて最初の空気の所） */
const LUMEN = (() => {
  const wall: number[] = [];
  const front: number[] = [];
  const ys: number[] = [];
  for (let y = -3.4; y <= 5.2 + 1e-9; y += 0.1) {
    const c = crossings(AIR, 1, y);
    let w = NaN;
    let f = NaN;
    for (let i = 0; i + 1 < c.length; i += 2) {
      if (c[i + 1] > -1.2 && c[i] > -2.6) {
        w = c[i];
        f = Math.min(c[i + 1], 1.9);
        break;
      }
    }
    ys.push(y);
    wall.push(w);
    front.push(f);
  }
  // 喉頭の入口の上下などで空気の幅が段になるので、上下 0.4cm でならす（場の段＝折れ返りを防ぐ）
  fill(wall);
  fill(front);
  return {
    wall: new Table(-3.4, 0.1, blur(wall, 4)), front: new Table(-3.4, 0.1, blur(front, 4)),
    // 絞る波の押す範囲に使う、さらにならした前の端（喉頭の入口で前の端が 1.5cm 跳ぶ。波がそこで上下に急に変わらないように）
    frontSoft: new Table(-3.4, 0.1, blur(front, 10)),
  };
})();
function blur(values: number[], radius: number): number[] {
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
function fill(values: number[]): number[] {
  for (let i = 1; i < values.length; i++) if (!Number.isFinite(values[i])) values[i] = values[i - 1];
  for (let i = values.length - 2; i >= 0; i--) if (!Number.isFinite(values[i])) values[i] = values[i + 1];
  return values;
}

// ---------------------------------------------------------------- 食塊の道すじ

/** 2次元の折れ線（長さで点を取る・向き） */
class Path2 {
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
function resample(points: P2[], spacing: number): P2[] {
  const curve = new THREE.CatmullRomCurve3(points.map(([a, y]) => new THREE.Vector3(a, y, 0)), false, "centripetal");
  const n = Math.max(2, Math.round(curve.getLength() / spacing));
  return curve.getSpacedPoints(n).map((p) => [p.x, p.y]);
}

// 口の中（舌背の上）→ 舌根の後ろ → 咽頭（真ん中）→ 喉頭の後ろ（下咽頭）→ 食道入口部 → 食道（切り口の食道の真ん中）
const ORAL: P2[] = [5.0, 4.4, 3.8, 3.2, 2.6, 2.1].map((a) => [a, DORSUM.at(a) + 0.38]);
// 咽頭: 舌根の後ろ → 喉頭蓋の後ろ → 披裂部の後ろ（正中では、食塊は喉頭の入口の後ろを通って食道入口部へ）。
// 下の4点は scripts/swallow/section.py の UES_SLIT（ふだん閉じている所に切ったすき間）と同じ
const PHARYNX: P2[] = [[0.75, 2.2], [0.45, 1.2], [0.35, 0.4], [0.15, -0.4], [-0.2, -1.2], [-0.49, -1.7], [-0.54, -2.1], [-0.66, -2.6], [-0.8, -3.0], [-0.85, -3.5]];
const ESOPHAGUS: P2[] = (SECTION.esophagus as number[][]).map(([a, y]) => [a, y]);
const PATH = new Path2(resample([...ORAL, ...PHARYNX, ...ESOPHAGUS.filter(([, y]) => y < -4.2), [-2.45, -14.6]], 0.15));
const sAtY = (y: number): number => {
  for (let k = 1; k < PATH.points.length; k++) if (PATH.points[k][1] < y && PATH.points[k - 1][1] >= y && PATH.s[k] > 3) return PATH.s[k];
  return PATH.length;
};
const S_PHARYNX = sAtY(2.4);
const S_UES = sAtY(-3.5);
/**
 * 道すじの所ごとの、ふだんの空気の道の半分の幅。咽頭は前後の壁の間の半分、下咽頭から下（食道入口部・食道）はふだん閉じているので細く。
 * 場が割れないよう、長さに沿ってなめらかに変える（途中で跳ぶと、そこで横に割れ目ができた）
 */
const HALF_WIDTH = (() => {
  const raw = (y: number) => Math.max(0.06, (LUMEN.front.at(y) - LUMEN.wall.at(y)) / 2);
  const table = Table.build(0, PATH.length, 0.1, (s) => {
    const y = PATH.at(Math.max(s, S_PHARYNX))[1];
    return raw(y) + (0.06 - raw(y)) * smoothstep(-2.0, -3.0, y);
  });
  // ならす（幅の変わり目で、開く大きさが急に変わらないように）
  const v = table.values;
  for (let pass = 0; pass < 4; pass++) for (let i = 1; i + 1 < v.length; i++) v[i] = (v[i - 1] + 2 * v[i] + v[i + 1]) / 4;
  return (s: number) => table.at(s);
})();

/** 食塊の真ん中の、道すじの上の位置（u ごとの点）。単調な3次の曲線（Fritsch–Carlson）でつなぐ（点ごとに止まりかけない） */
const BOLUS_KEYS: [number, number][] = [
  [0, 0.7], [0.12, 0.7], [0.27, S_PHARYNX - 0.4], [0.33, sAtY(0.6)], [0.38, sAtY(-1.4)], [0.43, S_UES + 0.9], [0.48, sAtY(-6.0)],
  [0.53, sAtY(-7.4)], [0.84, sAtY(-12.6)], [0.86, PATH.length - 0.6], [1, PATH.length - 0.6],
];
const BOLUS_SLOPES = (() => {
  const P = BOLUS_KEYS;
  const n = P.length;
  const d = P.slice(0, -1).map((p, k) => (P[k + 1][1] - p[1]) / (P[k + 1][0] - p[0]));
  const m = P.map((_, k) => (k === 0 || k === n - 1 ? 0 : d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2));
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) continue;
    const a = m[k] / d[k];
    const b = m[k + 1] / d[k];
    const r = a * a + b * b;
    if (r > 9) {
      const t = 3 / Math.sqrt(r);
      m[k] = t * a * d[k];
      m[k + 1] = t * b * d[k];
    }
  }
  return m;
})();
function bolusS(u: number): number {
  const P = BOLUS_KEYS;
  let k = 0;
  while (k < P.length - 2 && u > P[k + 1][0]) k++;
  const h = P[k + 1][0] - P[k][0];
  const t = h > 0 ? Math.min(1, Math.max(0, (u - P[k][0]) / h)) : 0;
  const t2 = t * t;
  const t3 = t2 * t;
  const m = BOLUS_SLOPES;
  return (2 * t3 - 3 * t2 + 1) * P[k][1] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * P[k + 1][1] + (t3 - t2) * h * m[k + 1];
}

/** 食塊の形: 長さ・道すじに直角の半径・左右の半径。口の中では平たく、咽頭・食道では細長く（体積はほぼ同じ） */
function bolusShape(s: number): { length: number; r: number; rx: number } {
  const k = smoothstep(S_PHARYNX - 1.2, S_PHARYNX + 0.6, s);
  const e = smoothstep(S_UES - 0.4, S_UES + 1.0, s);
  return {
    length: 2.3 + 0.6 * k + 0.5 * e,
    r: 0.42 + 0.18 * k - 0.1 * e,
    rx: 1.05 - 0.35 * k - 0.15 * e,
  };
}

// ---------------------------------------------------------------- ずらしの場

/** ある時点の場の強さ */
interface Field {
  /** 舌骨・喉頭の挙上（cm）。前・上 */
  ta: number;
  ty: number;
  /** 舌が口蓋に押しつける所（a）と強さ、舌の先 */
  contact: number;
  press: number;
  tip: number;
  /** 咽頭の収縮（⑤。食塊の後ろの端の高さ tailY より上を、前〈舌根〉と後ろ〈咽頭の後ろの壁〉から絞る）・Passavant 隆起 */
  tailY: number;
  sq: number;
  ridge: number;
  /** 食塊の通る所を開く（道すじの長さの範囲と強さ）・食道入口部・蠕動 */
  tail: number;
  head: number;
  open: number;
  ues: number;
  peri: number;
  /** 食塊の半径（道すじに直角） */
  r: number;
}

/** 下顎（正中ではオトガイ）の中心の線分までの距離。舌骨・喉頭の挙上はここへ向かって 0 にする（下顎は動かない） */
function mandibleDistance(a: number, y: number): number {
  const [x0, y0, x1, y1] = [6.4, -1.4, 7.0, 3.2];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const t = Math.max(0, Math.min(1, ((a - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
  return Math.max(0, Math.hypot(a - x0 - dx * t, y - y0 - dy * t) - 0.7);
}

/** 舌骨・喉頭の挙上の効き（頭の上と胸の下では 0、下顎の骨の近くでは弱める） */
function elevationWeight(a: number, y: number): number {
  const wy = y > 0.3 ? 1 - smoothstep(0.3, 4.2, y) : y < -4.5 ? smoothstep(-12.5, -4.5, y) : 1;
  if (wy <= 0) return 0;
  return wy * smoothstep(-1.9, -0.2, a) * (1 - 0.65 * smoothstep(3.2, 8.5, a)) * smoothstep(0, 3.6, mandibleDistance(a, y));
}
/** 食塊の所を開く以外のずれ（挙上・舌・舌根・咽頭の壁）。どれも場所だけで決まる */
function moveRest(f: Field, a: number, y: number, out: P2): P2 {
  let dx = 0;
  let dy = 0;
  // 舌骨・喉頭の挙上
  if (f.ty !== 0) {
    const w = elevationWeight(a, y);
    dx += w * f.ta * smoothstep(-0.3, 1.5, a);
    dy += w * f.ty;
  }
  // 舌を口蓋へ押し上げる（口腔期）。押しつける所より前が上がり、舌背と口蓋の間のすき間がつぶれる
  if ((f.press > 0 || f.tip > 0) && a > 0.6 && a < 7.8 && y < ROOF) {
    const dor = DORSUM.at(a);
    // 舌の後ろの下り坂では口蓋まで遠いので、押し上げる量に上限（前後で急に変わると、舌根を後ろへ引く動きと合わさって面が折れ返る）
    const gap = Math.min(1.0, Math.max(0, ROOF - dor));
    let lift = 0.8 * gap * Math.max(f.press * smoothstep(f.contact - 0.9, f.contact + 1.1, a), f.tip * smoothstep(5.3, 6.2, a)) *
      smoothstep(1.4, 3.0, a) * (1 - smoothstep(7.0, 7.8, a));
    // 挙上も上ほど弱いので舌背と口蓋の間を縮める（傾き 最大 1.5/3.9）。合わせて縮む割合を 0.62 までにする（越えると面が折れ返る）
    if (lift > 0 && f.ty !== 0) lift = Math.min(lift, Math.max(0, 0.62 - (1.5 / 3.9) * f.ty * elevationWeight(a, 0.3)) * gap);
    if (lift > 0) dy += lift * (y <= dor ? smoothstep(dor - 2.8, dor, y) : (ROOF - y) / (ROOF - dor));
  }
  // 軟口蓋が上がるときの、咽頭の後ろの壁のふくらみ（Passavant 隆起）
  if (f.ridge > 0 && y > 3 && y < 5.6) {
    const wall = LUMEN.wall.at(y);
    const amount = 0.32 * f.ridge * Math.exp(-(((y - 4.35) / 0.5) ** 2));
    if (a <= wall) dx += amount * smoothstep(wall - 1.4, wall, a);
    else if (a < wall + 1.2) dx += (amount * (wall + 1.2 - a)) / 1.2;
  }
  out[0] = dx;
  out[1] = dy;
  return out;
}

/**
 * ⑤咽頭収縮: 食塊の後ろの端より上で、咽頭の後ろの壁を前へ、舌根を後ろへ寄せて、空気の道（咽頭腔）を絞る（前後ろのずれ dx だけ）。
 * y ごとに a の向きの単調な写像（後ろの壁の後ろ → 壁と前の端の間 → 前の端の前）なので、どれだけ寄せても折れ返らない
 * （壁と前の端の間は 1 −（寄せる量）/（幅）≧ 0.1 に縮む）。舌根を後ろへ引くのは咽頭口部（喉頭蓋より上）だけ
 */
function squeezeShift(f: Field, a: number, y: number): number {
  if (f.sq <= 0 || y < -4.4 || y > 4.0) return 0;
  const band = f.sq * smoothstep(f.tailY - 0.2, f.tailY + 0.6, y) * (1 - smoothstep(2.8, 4.0, y)) * smoothstep(-4.4, -3.3, y);
  if (band <= 0) return 0;
  const wall = LUMEN.wall.at(y);
  // 前の端: 咽頭口部は舌根の後ろの面。喉頭の入口から下は喉頭の中の空気まで入って跳ぶので、ならした前の端
  const oro = smoothstep(-0.8, 0.4, y);
  const soft = LUMEN.frontSoft.at(y);
  const front = Math.max(wall + 0.3, soft + (LUMEN.front.at(y) - soft) * oro);
  const width = front - wall;
  // 寄せる量の元にする幅（1.8cm まで）
  const base = Math.min(width, 1.8);
  const back = 0.45 * band * base;
  // 前からは、舌根と、倒れた喉頭蓋の上（喉頭の入口）まで。喉頭が舌根の下へ入って、喉頭の入口の上のすき間もつぶれる
  const fwd = 0.45 * band * smoothstep(-2.0, -1.0, y) * base;
  if (a <= wall) return back * smoothstep(wall - 1.4, wall, a);
  if (a < front) return back - ((back + fwd) * (a - wall)) / width;
  return -fwd * (1 - smoothstep(front, front + 2.2, a));
}

/** 食塊の所を開く・蠕動のずれ（道すじからの s0・d0 で決まる） */
function moveOpen(f: Field, s0: number, d0: number, out: P2): P2 {
  let dx = 0;
  let dy = 0;
  // 食塊の通る所を開く・食道の蠕動。道すじの両側を外へ押し広げる（道すじの上は 0、空気の道の壁で最大。壁より外は 1.1cm で 0 に）
  if (Number.isFinite(s0) && s0 > S_PHARYNX - 0.5) {
    const hw = HALF_WIDTH(s0);
    const along = s0 < f.tail ? smoothstep(f.tail - 1.4, f.tail, s0) : s0 > f.head ? 1 - smoothstep(f.head, f.head + 1.0, s0) : 1;
    let amount = f.open * along * (Math.max(0, f.r - hw) + 0.12);
    amount += f.ues * 0.22 * Math.exp(-(((s0 - S_UES) / 0.7) ** 2));
    amount *= smoothstep(S_PHARYNX - 0.5, S_PHARYNX + 0.4, s0);
    const ad = Math.abs(d0);
    // 開く量は、空気の壁より少し内側（幅の 6 割）で全部にする。壁の上で伸ばすと、輪郭の 0.2mm ほどのゆれが何倍にも伸びて、とげになった
    const edge = Math.max(0.6 * hw, 0.03);
    // 外へ減る幅は押す量の 1.8 倍以上（傾きが 1 を越えると、外の面が押されて折れ返る）
    const fall = Math.max(1.1, 1.8 * amount);
    let move = amount * (ad <= edge ? ad / edge : 1 - smoothstep(edge, edge + fall, ad));
    // 蠕動: 食塊のすぐ上（後ろ）の食道が縮む。内へ寄せる量は道すじからの距離に比べて小さく（壁が真ん中を越えて折れ返らない）
    if (f.peri > 0 && s0 > S_UES + 0.1) {
      const g = f.peri * 0.2 * Math.exp(-(((s0 - (f.tail - 0.9)) / 0.6) ** 2)) * smoothstep(S_UES + 0.1, S_UES + 0.8, s0);
      move -= g * Math.min(1, ad / 0.45) * (1 - smoothstep(0.9, 1.5, ad));
    }
    if (move !== 0) {
      const n = PATH.normal(s0);
      const sign = d0 < 0 ? -1 : 1;
      dx += n[0] * sign * move;
      dy += n[1] * sign * move;
    }
  }
  out[0] = dx;
  out[1] = dy;
  return out;
}

const restTmp: P2 = [0, 0];
/**
 * 点（安静の位置 a, y）のずれ。s0・d0 は道すじのいちばん近い所の長さと符号つきの距離（遠い点は NaN）。
 * withOpen が false なら、食塊の所を開く・蠕動の項を入れない（道すじそのもの・粒・札の置き場）。
 * 足し合わせると、それぞれは折れ返らなくても、向きの違うずれ（挙上の上下のずれと、開く前後のずれ）が重なって折れ返る。
 * そこで「開く → ほかのずれ」の順に重ねる（重ねた写像のヤコビアンは、それぞれの積なので正のまま）。
 * 道すじの上では開くずれが 0 なので、食塊・粒（withOpen なし）とずれない
 */
function displace(f: Field, a: number, y: number, s0: number, d0: number, out: P2, withOpen = true): P2 {
  let ox = 0;
  let oy = 0;
  if (withOpen) {
    moveOpen(f, s0, d0, out);
    ox = out[0];
    oy = out[1];
  }
  // 開く → 咽頭を絞る → ほかのずれ の順に重ねる
  const sx = squeezeShift(f, a + ox, y + oy);
  moveRest(f, a + ox + sx, y + oy, restTmp);
  out[0] = ox + sx + restTmp[0];
  out[1] = oy + restTmp[1];
  return out;
}

/** 場が働く所（ここの外の点は動かさない） */
const SUPPORT = { a0: -2.6, a1: 10.5, y0: -14, y1: 5.8 };
/** 三角形をとくに細かくする所（食塊の道すじのまわりの、下咽頭から食道の上まで） */
const FINE = { a0: -1.9, a1: 0.8, y0: -5.2, y1: -0.8 };
const inSupport = (a: number, y: number) => a > SUPPORT.a0 && a < SUPPORT.a1 && y > SUPPORT.y0 && y < SUPPORT.y1;

/** u の時点の場と、食塊の位置・形 */
function fieldAt(u: number, option: string) {
  const asp = option === "aspiration";
  const s = swallowState(u);
  const elev = s.elevate * (asp ? 0.45 : 1);
  const show = smoothstep(0, 0.012, u) * (1 - smoothstep(0.85, 0.87, u));
  const sc = bolusS(u);
  const shape = bolusShape(sc);
  const tail = Math.max(0.05, sc - shape.length / 2);
  const head = Math.min(PATH.length - 0.05, sc + shape.length / 2);
  const tailY = PATH.at(tail)[1];
  const field: Field = {
    ta: 0.8 * elev, ty: 1.5 * elev, contact: 6.6 - 5.0 * s.hump, press: s.humpOn, tip: s.tip,
    sq: s.squeeze, tailY, ridge: s.velum,
    tail, head, open: show * smoothstep(S_PHARYNX - 0.6, S_PHARYNX + 0.3, head), ues: s.ues * (asp ? 0.6 : 1),
    peri: smoothstep(0.42, 0.46, u) * (1 - smoothstep(0.82, 0.86, u)), r: shape.r,
  };
  return { s, field, show, sc, shape, tail, head, tailY, elev, epi: s.epiglottis * (asp ? 0.35 : 1), glot: s.glottis * (asp ? 0.2 : 1) };
}

/** 道すじからの s0・d0。開く場の届かない点（遠い・口の前の方）は NaN */
function pathNear(a: number, y: number): [number, number] {
  const [s, d] = PATH.softNearest(a, y);
  return Math.abs(d) > 3.4 || s < S_PHARYNX - 0.6 ? [NaN, NaN] : [s, d];
}

/** 場でずらす部品（頂点の安静の位置と、道すじに近い点の s0・d0 を覚えておく） */
class Warped {
  /** 動かす頂点と、その頂点の (a, y) の番号（手前・奥・横の面の頂点は同じ (a, y) を持つので、ずれは1度だけ求める） */
  private readonly index: Uint32Array;
  private readonly point: Uint32Array;
  private readonly rest: Float32Array;
  private readonly near: Float32Array;
  private readonly moved: Float32Array;
  constructor(readonly mesh: THREE.Mesh) {
    const attribute = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    attribute.setUsage(THREE.DynamicDrawUsage);
    const array = attribute.array as Float32Array;
    const index: number[] = [];
    const point: number[] = [];
    const rest: number[] = [];
    const ids = new Map<string, number>();
    for (let i = 0; i < attribute.count; i++) {
      const a = array[i * 3];
      const y = array[i * 3 + 1];
      if (!inSupport(a, y)) continue;
      const key = `${a},${y}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = rest.length / 2;
        ids.set(key, id);
        rest.push(a, y);
      }
      index.push(i);
      point.push(id);
    }
    this.index = Uint32Array.from(index);
    this.point = Uint32Array.from(point);
    this.rest = Float32Array.from(rest);
    this.near = new Float32Array(rest.length);
    this.moved = new Float32Array(rest.length);
    for (let k = 0; k < rest.length / 2; k++) {
      const [s, d] = pathNear(rest[k * 2], rest[k * 2 + 1]);
      this.near[k * 2] = s;
      this.near[k * 2 + 1] = d;
    }
    mesh.frustumCulled = false;
  }
  get moving(): boolean {
    return this.index.length > 0;
  }
  apply(f: Field): void {
    if (!this.index.length) return;
    const out: P2 = [0, 0];
    const { rest, near, moved } = this;
    for (let k = 0; k < rest.length / 2; k++) {
      displace(f, rest[k * 2], rest[k * 2 + 1], near[k * 2], near[k * 2 + 1], out);
      moved[k * 2] = rest[k * 2] + out[0];
      moved[k * 2 + 1] = rest[k * 2 + 1] + out[1];
    }
    const attribute = this.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const array = attribute.array as Float32Array;
    for (let k = 0; k < this.index.length; k++) {
      const i = this.index[k] * 3;
      const p = this.point[k] * 2;
      array[i] = moved[p];
      array[i + 1] = moved[p + 1];
    }
    attribute.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- 形と材質

/**
 * 輪郭を奥へ厚みをつけた板（手前の面が z = front、奥へ depth）。材質の 0 は手前と奥の面（切り口）、1 は横の面。
 * 場でずらす所（SUPPORT）では、三角形の辺が maxEdge より長くならないよう細かく分ける（辺ごとに分けるので、となりの三角形と割れ目ができない）。
 * 大きな三角形のままだと、場の細かい動き（食塊の所が開く・壁が絞る）が頂点の間で失われ、形が裂けて見えた
 */
function slab(list: SectionShape[], depth: number, front = 0, maxEdge = 0.28, sides = true): THREE.BufferGeometry {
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
    if (!inSupport(ma, my)) return false;
    // 下咽頭・食道入口部・食道の上は、開く・絞る場が細かいので、さらに細かく（粗いと輪郭が歯のようにとがった）
    const limit = ma > FINE.a0 && ma < FINE.a1 && my > FINE.y0 && my < FINE.y1 ? Math.min(maxEdge, 0.13) : maxEdge;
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

const outlineShape = (outline: P2[]): SectionShape[] => [{ outer: outline, holes: [] }];

/** 断面の手ざわり（筋の線維・骨の小さな穴・脳のまだら・やわらかい組織のむら）。色に掛ける白っぽい模様 */
type Grain = "fiber" | "bone" | "mottle" | "soft";
const grainCache = new Map<Grain, THREE.Texture | null>();
function grain(kind: Grain): THREE.Texture | null {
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
    const scale = kind === "fiber" ? 0.45 : kind === "bone" ? 0.35 : 0.25;
    t.repeat.set(scale, scale);
    t.anisotropy = 4;
    texture = t;
  }
  grainCache.set(kind, texture);
  return texture;
}

/** 区分ごとの切り口の色と手ざわり。動きの主役（舌・咽頭・喉頭・食道）ははっきり、まわり（脳・首の筋）は落ち着いた色に */
const LOOK: Record<string, { color: string; grain?: Grain; roughness?: number; clearcoat?: number }> = {
  soft: { color: "#eec7ae", grain: "soft", roughness: 0.75 },
  skin: { color: "#e2a98f", roughness: 0.6 },
  "muscle-neck": { color: "#ad6a60", grain: "fiber", roughness: 0.65 },
  "muscle-prevertebral": { color: "#ac5c55", grain: "fiber", roughness: 0.65 },
  brain: { color: "#cfb0aa", grain: "mottle", roughness: 0.7 },
  cerebellum: { color: "#c3a09a", grain: "mottle", roughness: 0.7 },
  brainstem: { color: "#e5d3c7", grain: "mottle", roughness: 0.7 },
  white: { color: "#f2ebe1", grain: "soft", roughness: 0.7 },
  csf: { color: "#b6d0de", roughness: 0.25, clearcoat: 0.6 },
  dura: { color: "#d1c6b3", roughness: 0.6 },
  cord: { color: "#ecdfd0", grain: "soft", roughness: 0.7 },
  ligament: { color: "#e8e0cc", grain: "fiber", roughness: 0.55 },
  bone: { color: "#f5edda", grain: "bone", roughness: 0.7 },
  mandible: { color: "#f5edda", grain: "bone", roughness: 0.7 },
  hyoid: { color: "#f3e7cc", grain: "bone", roughness: 0.6 },
  disc: { color: "#c5d6dd", grain: "fiber", roughness: 0.45 },
  tooth: { color: "#fbf7ec", roughness: 0.28, clearcoat: 0.5 },
  gingiva: { color: "#dd8f8f", roughness: 0.4, clearcoat: 0.4 },
  "muscle-hyoid": { color: "#b9443f", grain: "fiber", roughness: 0.55 },
  tongue: { color: "#cc4f4a", grain: "fiber", roughness: 0.5 },
  pharynx: { color: "#c0433f", grain: "fiber", roughness: 0.5 },
  esophagus: { color: "#c8665a", grain: "fiber", roughness: 0.5 },
  gland: { color: "#9d4740", grain: "mottle", roughness: 0.55 },
  cartilage: { color: "#cfe0e2", roughness: 0.32, clearcoat: 0.45 },
  trachea: { color: "#d2e2e4", roughness: 0.32, clearcoat: 0.45 },
  "larynx-muscle": { color: "#b04b45", grain: "fiber", roughness: 0.55 },
  fold: { color: "#f1c4b4", roughness: 0.35, clearcoat: 0.5 },
};

/** 区分 → タップしたときの名前（と図鑑の語） */
const CAT_PICK: Record<string, string> = {
  soft: "soft", skin: "skin", "muscle-neck": "neck-muscles", "muscle-prevertebral": "prevertebral", brain: "brain", cerebellum: "cerebellum",
  brainstem: "brainstem", white: "brain", csf: "ventricles", dura: "dura", cord: "spinal-cord", ligament: "ligament", bone: "bone", mandible: "mandible",
  hyoid: "hyoid-bone", disc: "disc", tooth: "teeth", gingiva: "gingiva", "muscle-hyoid": "suprahyoid", tongue: "tongue", pharynx: "pharynx",
  esophagus: "esophagus", gland: "thyroid-gland", cartilage: "larynx-cartilage", trachea: "trachea", "larynx-muscle": "larynx", fold: "vocal-fold",
};

function physical(color: string, roughness: number, clearcoat = 0, map: THREE.Texture | null = null): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color, roughness, metalness: 0, clearcoat, clearcoatRoughness: 0.28, map });
}

/** 中心線と太さから板の輪郭（両側へ太さの半分ずつ。先は丸く） */
function ribbon(center: P2[], width: number[], samples = 28): P2[] {
  const curve = new THREE.CatmullRomCurve3(center.map(([a, y]) => new THREE.Vector3(a, y, 0)), false, "centripetal");
  const left: P2[] = [];
  const right: P2[] = [];
  const widthAt = (t: number) => {
    const f = t * (width.length - 1);
    const i = Math.min(width.length - 2, Math.floor(f));
    const k = f - i;
    return width[i] + (width[i + 1] - width[i]) * (k * k * (3 - 2 * k));
  };
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    const d = curve.getTangentAt(t);
    const w = widthAt(t) / 2;
    left.push([p.x - d.y * w, p.y + d.x * w]);
    right.push([p.x + d.y * w, p.y - d.x * w]);
  }
  const end = curve.getPointAt(1);
  const d = curve.getTangentAt(1);
  const tipR = widthAt(1) / 2;
  const cap: P2[] = [];
  for (let k = 1; k < 6; k++) {
    const ang = Math.PI / 2 - (Math.PI * k) / 6;
    // 先の丸み: 左から右へ前を回る
    const cx = Math.cos(ang);
    const sx = Math.sin(ang);
    cap.push([end.x + d.x * tipR * cx - d.y * tipR * sx, end.y + d.y * tipR * cx + d.x * tipR * sx]);
  }
  return [...left, ...cap, ...right.reverse()];
}

/** 平らな形（位置と番号だけ）をまとめて1つにする */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  for (const g of parts) {
    const base = position.length / 3;
    position.push(...(g.getAttribute("position").array as Float32Array));
    const idx = g.getIndex();
    if (idx) for (let k = 0; k < idx.count; k++) index.push(base + idx.getX(k));
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  out.setIndex(index);
  return out;
}

// ---------------------------------------------------------------- 模型

export function buildSwallow(): SchematicModel {
  // 板は a（前）・y（上）の平面に作り、y 軸のまわりに -90° 回して a を体の前（+z）、奥行き（本人の左）を +x にする
  const root = new THREE.Group();
  const plane = new THREE.Group();
  plane.rotation.y = -Math.PI / 2;
  root.add(plane);
  /** 板の (a, y, 手前からの高さ z) → 体の座標（plane の回転: 板の z → 体の -x） */
  const toWorld = (a: number, y: number, z = 0.4): Vec3 => [-z, y, a];
  const tags: SchematicTagSpec[] = [];
  const tag = (key: string, text: string, kind: string, at: P2, note?: string, only?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at: toWorld(at[0], at[1]), note, only, minor: ["hard-palate", "nasal", "spine", "trachea"].includes(key) };
    tags.push(t);
    return t;
  };

  // ---------------------------------------------------------------- 断面の板
  const wall = physical("#b9625c", 0.36, 0.55);
  const skinSide = physical("#e2a98f", 0.55, 0.1);
  const warped: Warped[] = [];
  for (const [order, region] of REGIONS.entries()) {
    if (region.cat === "air" || region.cat === "sinus") continue;
    const look = LOOK[region.cat] ?? { color: "#ff00ff" };
    const cap = physical(look.color, look.roughness ?? 0.6, look.clearcoat ?? 0, look.grain ? grain(look.grain) : null);
    const mesh = new THREE.Mesh(slab(region.shapes, D), [cap, region.cat === "skin" ? skinSide : wall]);
    mesh.userData.pick = CAT_PICK[region.cat] ?? region.cat;
    // 区分は 0.25mm ずつ重ねてあるので、塗る順の後の区分を少し手前に（重なった所がちらつかない）。皮膚は外の縁なので手前に
    mesh.position.z = (region.cat === "skin" ? REGIONS.length : order) * 0.001;
    plane.add(mesh);
    const w = new Warped(mesh);
    if (w.moving) warped.push(w);
  }
  // 空気の道と副鼻腔の奥の壁（本人の左の、咽頭・鼻腔の外側の壁の粘膜）。ぬれた粘膜のつや
  const farWall = new THREE.Mesh(slab([...shapesOfCat("air"), ...shapesOfCat("sinus")], 0.01, -D + 0.005, 0.28, false), physical("#8f3b3a", 0.5, 0.35));
  farWall.userData.pick = "lumen";
  plane.add(farWall);
  warped.push(new Warped(farWall));
  // 鼻腔の外側の壁の鼻甲介（正中から 1.1cm 外の切り口の形を、奥の壁に浮き出させる）
  const conchae = new THREE.Mesh(slab(SECTION.conchae as SectionShape[], 1.0, -D + 1.0, 99), [physical("#c0625e", 0.32, 0.8), physical("#b2544f", 0.34, 0.7)]);
  conchae.userData.pick = "nasal-concha";
  plane.add(conchae);

  // ---------------------------------------------------------------- 別の板（軟口蓋・喉頭蓋・声帯・前庭ひだ・食塊）
  const mucosa = physical("#df9188", 0.3, 0.8);
  const velum = new THREE.Mesh(new THREE.BufferGeometry(), [physical("#d9776f", 0.42, 0.3, grain("fiber")), mucosa]);
  velum.userData.pick = "soft-palate";
  velum.frustumCulled = false;
  plane.add(velum);
  // 喉頭蓋: 切り口の形（軟骨）を、粘膜の厚みの分だけ太らせる（付け根から先への線に直角に 1.8 倍。細いままだと見えにくかった）
  const epiCut = (SECTION.epiglottis as SectionShape[])[0].outer.map(([a, y]): P2 => [a, y]);
  const epiPivot = epiCut.reduce((p, q) => (q[1] < p[1] ? q : p));
  const epiTip = epiCut.reduce((p, q) => (q[1] > p[1] ? q : p));
  const epiLen = Math.hypot(epiTip[0] - epiPivot[0], epiTip[1] - epiPivot[1]);
  const epiAxis: P2 = [(epiTip[0] - epiPivot[0]) / epiLen, (epiTip[1] - epiPivot[1]) / epiLen];
  const epiMidOff = epiCut.reduce((m, [a, y]) => m + ((a - epiPivot[0]) * -epiAxis[1] + (y - epiPivot[1]) * epiAxis[0]) / epiCut.length, 0);
  const epiRest = epiCut.map(([a, y]): P2 => {
    const along = (a - epiPivot[0]) * epiAxis[0] + (y - epiPivot[1]) * epiAxis[1];
    const across = (a - epiPivot[0]) * -epiAxis[1] + (y - epiPivot[1]) * epiAxis[0];
    const wide = epiMidOff + (across - epiMidOff) * 1.8;
    return [epiPivot[0] + epiAxis[0] * along - epiAxis[1] * wide, epiPivot[1] + epiAxis[1] * along + epiAxis[0] * wide];
  });
  const epiglottis = new THREE.Mesh(new THREE.BufferGeometry(), [physical("#f0cf9e", 0.34, 0.6), mucosa]);
  epiglottis.userData.pick = "epiglottis";
  epiglottis.frustumCulled = false;
  plane.add(epiglottis);
  // 声帯・前庭ひだ: 喉頭の外側の壁から真ん中へ寄る（声門が閉じると、切り口の声門裂を埋める）
  const vocal = new THREE.Mesh(slab(outlineShape(smoothLoop([[-0.05, -2.42], [0.5, -2.36], [1.05, -2.4], [1.0, -2.6], [0.45, -2.62], [-0.05, -2.56]], 24)), 0.9, 0, 99),
    [physical("#f4d7c8", 0.3, 0.7), mucosa]);
  vocal.userData.pick = "vocal-fold";
  const vestibular = new THREE.Mesh(slab(outlineShape(smoothLoop([[-0.05, -2.08], [0.55, -2.04], [1.1, -2.1], [1.05, -2.24], [0.5, -2.25], [-0.05, -2.2]], 24)), 0.9, 0, 99),
    [physical("#e3a596", 0.32, 0.7), mucosa]);
  vestibular.userData.pick = "vestibular-fold";
  plane.add(vocal, vestibular);

  const BOLUS_RINGS = 30;
  const BOLUS_SEG = 18;
  const bolusGeometry = new THREE.BufferGeometry();
  const bolusPos = new Float32Array((BOLUS_RINGS + 1) * BOLUS_SEG * 3);
  bolusGeometry.setAttribute("position", new THREE.BufferAttribute(bolusPos, 3).setUsage(THREE.DynamicDrawUsage));
  const bolusIndex: number[] = [];
  for (let i = 0; i < BOLUS_RINGS; i++) {
    for (let j = 0; j < BOLUS_SEG; j++) {
      const a = i * BOLUS_SEG + j;
      const b = i * BOLUS_SEG + ((j + 1) % BOLUS_SEG);
      const c = a + BOLUS_SEG;
      const d = b + BOLUS_SEG;
      bolusIndex.push(a, c, b, b, c, d);
    }
  }
  bolusGeometry.setIndex(bolusIndex);
  const bolusMesh = new THREE.Mesh(bolusGeometry, new THREE.MeshPhysicalMaterial({
    color: "#e9ad3e", roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, sheen: 0.4, sheenColor: new THREE.Color("#fff1c8"), emissive: "#3a2200",
  }));
  bolusMesh.userData.pick = "bolus";
  bolusMesh.frustumCulled = false;
  plane.add(bolusMesh);
  const cough = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshStandardMaterial({
    color: "#ff8a7a", transparent: true, opacity: 0.32, depthWrite: false, emissive: "#5a0a0a", roughness: 0.3,
  }));
  cough.visible = false;
  plane.add(cough);

  // ---------------------------------------------------------------- 咽頭期の6つの動きの印（嚥下の図でよく使う赤い矢印と点線の丸）
  // 切り口の少し手前に、平らな赤い矢印・点線の丸を置く（白い縁取りで、赤い筋の上でも見える）。位置は場について行く
  const STEP_Z = 0.12;
  const stepMaterial = (color: string) =>
    new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  /** 白い縁取りと赤の2枚を重ねた印（縁取りを先に描く） */
  const stepMark = (make: (pad: number) => THREE.BufferGeometry) => {
    const group = new THREE.Group();
    const edge = new THREE.Mesh(make(0.055), stepMaterial("#ffffff"));
    const red = new THREE.Mesh(make(0), stepMaterial("#e0261c"));
    edge.renderOrder = 30;
    red.renderOrder = 31;
    for (const m of [edge, red]) m.userData.pick = false;
    group.add(edge, red);
    group.position.z = STEP_Z;
    group.visible = false;
    plane.add(group);
    return group;
  };
  /** 長さ 1 の矢印（+a の向き。根もと 0・先 1）。pad だけ太らせると縁取りになる */
  const arrowShape = (pad: number) => {
    const w = 0.09 + pad;
    const hw = 0.26 + pad * 1.6;
    const hl = 0.42;
    const shape = new THREE.Shape();
    shape.moveTo(-pad, -w);
    shape.lineTo(1 - hl, -w);
    shape.lineTo(1 - hl, -hw);
    shape.lineTo(1 + pad * 1.8, 0);
    shape.lineTo(1 - hl, hw);
    shape.lineTo(1 - hl, w);
    shape.lineTo(-pad, w);
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  };
  /** 半径 1 の点線の丸（線の太さは半径に対する割合なので、置くときに大きさで割る） */
  const ringShape = (radius: number) => (pad: number) => {
    const parts: THREE.BufferGeometry[] = [];
    const n = 14;
    const t = (0.055 + pad) / radius;
    for (let k = 0; k < n; k++) {
      const start = (k / n) * Math.PI * 2;
      parts.push(new THREE.RingGeometry(1 - t, 1 + t, 6, 1, start - pad * 0.4, (Math.PI * 2) / n * 0.58 + pad * 0.8));
    }
    return mergeParts(parts);
  };
  const arrowMark = () => stepMark(arrowShape);
  /** 矢印を from から to へ（長さに合わせて伸ばす。太さは変えない） */
  const pointMark = (mark: THREE.Group, from: P2, to: P2, grow: number) => {
    const L = Math.hypot(to[0] - from[0], to[1] - from[1]) * grow;
    mark.position.set(from[0], from[1], STEP_Z);
    mark.rotation.z = Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (const child of mark.children) child.scale.set(Math.max(L, 1e-3), 1, 1);
  };
  const STEP_R = { nasal: 0.9, glottis: 0.85, ues: 0.75 };
  const ringNasal = stepMark(ringShape(STEP_R.nasal));
  const ringGlottis = stepMark(ringShape(STEP_R.glottis));
  const ringUes = stepMark(ringShape(STEP_R.ues));
  const arrowDorsum = arrowMark();
  const arrowLarynx = arrowMark();
  const arrowBack = arrowMark();
  const arrowFront = arrowMark();
  const placeRing = (mark: THREE.Group, at: P2, radius: number, show: number) => {
    mark.visible = show > 0.02;
    mark.position.set(at[0], at[1], STEP_Z);
    // 出るときは少し大きい所から縮んでくる
    mark.scale.setScalar(radius * (1 + 0.35 * (1 - show)));
    for (const child of mark.children) ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = show;
  };
  const fadeMark = (mark: THREE.Group, show: number) => {
    mark.visible = show > 0.02;
    for (const child of mark.children) ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = Math.min(1, show * 1.5);
  };
  // 見る所の枠（見えない箱。frameSchematic はこれを囲むように映す）
  const frameBox = (a0: number, a1: number, y0: number, y1: number) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(a1 - a0, y1 - y0, D), new THREE.MeshBasicMaterial());
    box.position.set((a0 + a1) / 2, (y0 + y1) / 2, -D / 2);
    box.visible = false;
    box.userData.pick = false;
    plane.add(box);
    return box;
  };
  const frameMain = frameBox(-4.5, 10, -11, 8.8);
  const frameThroat = frameBox(-2.6, 4.6, -5.2, 5.8);
  // 札を置かない所（食塊が通り、壁が動く所）: 口の中・咽頭と喉頭・食道。札はこの外へ出して引き出し線で結ぶ
  const clearBox = (a0: number, a1: number, y0: number, y1: number) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(a1 - a0, y1 - y0, 0.2), new THREE.MeshBasicMaterial());
    box.position.set((a0 + a1) / 2, (y0 + y1) / 2, 0);
    box.visible = false;
    box.userData.pick = false;
    plane.add(box);
    return box;
  };
  const clear = [clearBox(-2.0, 3.2, -4.6, 5.4), clearBox(3.2, 6.0, 1.6, 4.9), clearBox(-3.0, 0.9, -12.5, -4.6)];

  // ---------------------------------------------------------------- 札
  tag("tongue", "舌", "organ", [4.8, 2.3]);
  tag("hard-palate", "硬口蓋", "note", [4.6, 4.85]);
  const velumTag = tag("soft-palate", "軟口蓋", "valve", [1.8, 3.6]);
  tag("nasal", "鼻腔", "note", [5.4, 6.9]);
  const pharynxTag = tag("pharynx", "咽頭", "vessel", [-0.2, 2.6]);
  const epiTag = tag("epiglottis", "喉頭蓋", "valve", [1.1, 0.4]);
  const hyoidTag = tag("hyoid", "舌骨", "chamber", [2.5, -0.2]);
  const larynxTag = tag("larynx", "喉頭（声門）", "chamber", [0.6, -2.45]);
  tag("trachea", "気管", "vessel", [0.25, -7.5]);
  const uesTag = tag("ues", "食道入口部（輪状咽頭筋）", "valve", [-0.8, -3.7]);
  tag("esophagus", "食道", "vessel", [-1.7, -9.5]);
  const bolusTag = tag("bolus", "食塊", "tracer", [4.4, 4.1]);
  tag("spine", "頸椎", "note", [-3.2, -1.0]);
  const aspTag = tag("aspiration", "気管へ入る（誤嚥）", "tracer", [0.4, -3.8], undefined, "aspiration");
  const coughTag = tag("cough", "むせる（咳で出す）", "tracer", [0.6, -1.5], undefined, "aspiration");
  // 空気の流れ（筋と矢印）が何かを、どの時期でも出しておく（keep: 名前の札を「大事な所だけ」にしても隠さない）
  const breathTag = tag("breath", "空気の流れ", "note keep", [0.45, 2.6]);
  // 咽頭期の6つの動きの番号（①〜⑥）。動きが見えている間だけ出す
  const stepTags = SWALLOW_STEPS.map((step, i) => tag(`step${i + 1}`, "", "step", [0, 0], step.label));
  // 咽頭の3つの部分（飲み込んでいない間だけ。「咽頭」の札の代わりに出す）
  const PARTS: [string, string, P2][] = [["naso", "咽頭鼻部", [0.75, 5.35]], ["oro", "咽頭口部", [0.45, 1.5]], ["laryngo", "咽頭喉頭部", [0.05, -1.25]]];
  const partTags = PARTS.map(([key, text, at]) => tag(`pharynx-${key}`, text, "note", at));

  // 誤嚥の粒の道（喉頭の入口 → 声門 → 気管）
  const aspRest = new Path2(resample([[0.3, -0.6], [0.35, -1.8], [0.5, -2.45], [0.3, -3.4], [0.2, -5.0], [0.2, -8.0]], 0.2));
  const ASP_DOTS = 12;

  // ---------------------------------------------------------------- 空気の流れ（docs/動きの図鑑.md「嚥下の空気の流れ」）
  // 鼻の穴の外 → 鼻腔 → 鼻咽頭 → 中咽頭 → 喉頭 → 気管。1列の点ではなく、空気の道の幅いっぱいに広がって尾を引く「流れの筋」と、
  // 流れる向きの矢印で見せる。狭い所ほど速く流れる。吸う＝水色（鼻から下へ）・吐く＝灰色（気管から上へ）、飲み込む間は止まって消える
  const AIR_PATH = new Path2(resample([[11.0, 4.15], [10.2, 4.42], [9.5, 4.72], [8.6, 5.5], [6.6, 6.2], [4.2, 6.4], [2.2, 6.2], [0.9, 5.5], [0.4, 4.2],
    [0.45, 2.6], [0.5, 1.0], [0.45, -0.8], [0.5, -2.0], [0.5, -2.45], [0.3, -3.4], [0.2, -5.0], [0.2, -6.0]], 0.1));
  const AIR_LOOPS = AIR.flatMap((shape) => [shape.outer, ...shape.holes]);
  const inAir = (a: number, y: number) => {
    let inside = false;
    for (const loop of AIR_LOOPS) {
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [xi, yi] = loop[i];
        const [xj, yj] = loop[j];
        if (yi > y !== yj > y && a < xi + ((y - yi) / (yj - yi)) * (xj - xi)) inside = !inside;
      }
    }
    return inside;
  };
  // 道すじの左右（法線の +・-）に、空気の所がどこまで続くか（安静の形で 0.2cm ごと。広すぎる所は 0.55cm で切る）
  const WIDTH_STEP = 0.2;
  const widthAt = (() => {
    const n = Math.ceil(AIR_PATH.length / WIDTH_STEP) + 1;
    const raw = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const p = AIR_PATH.at(i * WIDTH_STEP);
      const nrm = AIR_PATH.normal(i * WIDTH_STEP);
      for (const [side, sign] of [[0, 1], [1, -1]] as const) {
        if (!inAir(p[0], p[1])) {
          raw[side][i] = 0.22; // 鼻の穴の外・気管（空気の所として切っていない）
          continue;
        }
        let k = 1;
        while (k < 24 && inAir(p[0] + sign * nrm[0] * k * 0.025, p[1] + sign * nrm[1] * k * 0.025)) k++;
        raw[side][i] = Math.min(0.55, Math.max(0.12, (k - 1) * 0.025));
      }
    }
    // となりとならして、筋が横へ跳ばないように
    const smooth = raw.map((w) => w.map((_, i) => (w[Math.max(0, i - 1)] + 2 * w[i] + w[Math.min(w.length - 1, i + 1)]) / 4));
    return (side: 0 | 1, s: number) => {
      const f = Math.max(0, Math.min(smooth[side].length - 1.001, s / WIDTH_STEP));
      const i = Math.floor(f);
      return smooth[side][i] + (smooth[side][i + 1] - smooth[side][i]) * (f - i);
    };
  })();
  /** 狭い所ほど速い（流れる量は同じなので）。ふつうの幅（左右で 0.7cm）で 1 */
  const speedAt = (s: number) => Math.max(0.6, Math.min(1.8, 0.7 / (widthAt(0, s) + widthAt(1, s))));

  const STREAKS = 84;
  const SEG = 7;
  const rand = (k: number) => {
    const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const streaks = Array.from({ length: STREAKS }, (_, i) => ({
    s: (i / STREAKS) * AIR_PATH.length,
    lane: (rand(i) * 2 - 1) * 0.85,
    z: -0.15 - 1.5 * rand(i + 500),
    pace: 0.8 + 0.4 * rand(i + 900),
    long: 0.75 + 0.5 * rand(i + 1300),
  }));
  const flowGeometry = new THREE.BufferGeometry();
  const flowPos = new Float32Array(STREAKS * (SEG + 1) * 2 * 3);
  const flowCol = new Float32Array(STREAKS * (SEG + 1) * 2 * 4);
  flowGeometry.setAttribute("position", new THREE.BufferAttribute(flowPos, 3).setUsage(THREE.DynamicDrawUsage));
  flowGeometry.setAttribute("color", new THREE.BufferAttribute(flowCol, 4).setUsage(THREE.DynamicDrawUsage));
  const flowIndex: number[] = [];
  for (let i = 0; i < STREAKS; i++) {
    for (let j = 0; j < SEG; j++) {
      const v = (i * (SEG + 1) + j) * 2;
      flowIndex.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  flowGeometry.setIndex(flowIndex);
  const flow = new THREE.Mesh(flowGeometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  }));
  flow.frustumCulled = false;
  flow.renderOrder = 20;
  flow.userData.pick = false;
  flow.name = "air-flow";
  plane.add(flow);

  // 流れる向きの矢印（鼻の穴の外・鼻腔・咽頭・声門の下）。順に明るくなる波で、どちらへ流れているかを見せる
  const nearestS = (a: number, y: number) => {
    let best = 0;
    let dist = Infinity;
    for (let s = 0; s <= AIR_PATH.length; s += 0.05) {
      const p = AIR_PATH.at(s);
      const d = Math.hypot(p[0] - a, p[1] - y);
      if (d < dist) {
        dist = d;
        best = s;
      }
    }
    return best;
  };
  const ARROW_AT = ([[10.5, 4.3], [5.6, 6.3], [0.5, 0.4], [0.3, -3.9]] as P2[]).map(([a, y]) => nearestS(a, y));
  /** 太い矢印（長さ 1・+x の向き・根もと 0）。pad だけ太らせると縁取り */
  const airArrowShape = (pad: number) => {
    const w = 0.13 + pad;
    const hw = 0.32 + pad * 1.5;
    const hl = 0.45;
    const shape = new THREE.Shape();
    shape.moveTo(-pad, -w);
    shape.lineTo(1 - hl, -w);
    shape.lineTo(1 - hl, -hw);
    shape.lineTo(1 + pad * 1.8, 0);
    shape.lineTo(1 - hl, hw);
    shape.lineTo(1 - hl, w);
    shape.lineTo(-pad, w);
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  };
  const airArrows = ARROW_AT.map(() => {
    const group = new THREE.Group();
    const edgeMaterial = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const fillMaterial = new THREE.MeshBasicMaterial({ color: "#3cb7ef", transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const edge = new THREE.Mesh(airArrowShape(0.05), edgeMaterial);
    const fill = new THREE.Mesh(airArrowShape(0), fillMaterial);
    edge.renderOrder = 26;
    fill.renderOrder = 27;
    for (const m of [edge, fill]) m.userData.pick = false;
    group.add(edge, fill);
    group.scale.setScalar(1.05);
    group.visible = false;
    plane.add(group);
    return { group, edgeMaterial, fillMaterial };
  });
  let airPhase = 0;
  const INHALE_RGB = [0.42, 0.84, 1.0];
  const EXHALE_RGB = [0.88, 0.9, 0.93];
  const flowTmp: P2[] = Array.from({ length: SEG + 1 }, (): P2 => [0, 0]);

  const tmp: P2 = [0, 0];

  const field: Field = { ta: 0, ty: 0, contact: 7, press: 0, tip: 0, tailY: 0, sq: 0, ridge: 0, tail: 0, head: 0, open: 0, ues: 0, peri: 0, r: 0.5 };
  /** 安静の点（a, y）を、場でずらした所（食塊の所を開く項は入れない） */
  const moved = (a: number, y: number): P2 => {
    displace(field, a, y, NaN, NaN, tmp, false);
    return [a + tmp[0], y + tmp[1]];
  };
  const setPlate = (mesh: THREE.Mesh, outline: P2[], depth: number, front = 0) => {
    mesh.geometry.dispose();
    mesh.geometry = slab(outlineShape(outline), depth, front, 99);
  };

  return {
    root,
    tags,
    views: [["右から", [-1, 0.06, 0.05], frameMain], ["のど", [-1, 0.06, 0.05], frameThroat], ["頭全体", [-1, 0.06, 0.05]], ["斜め", [-0.8, 0.28, 0.55], frameMain]],
    zoom: 1,
    clear,
    dots: { capacity: ASP_DOTS, radius: 0.0022, style: "plain" },
    options: { label: "飲み込み方", values: [{ value: "normal", label: "ふつう" }, { value: "aspiration", label: "誤嚥（喉頭が閉じきらない）" }], initial: "normal" },
    picks: {
      tongue: ["舌", "tongue"], "soft-palate": ["軟口蓋", "soft-palate"], bone: ["骨（頭蓋骨・頸椎・胸骨）"], pharynx: ["咽頭収縮筋（咽頭の後ろの壁）", "pharynx"],
      esophagus: ["食道", "esophagus"], epiglottis: ["喉頭蓋", "epiglottis"], "hyoid-bone": ["舌骨", "hyoid-bone"], "larynx-cartilage": ["喉頭の軟骨（甲状軟骨・輪状軟骨・披裂軟骨）", "larynx"],
      larynx: ["喉頭の筋", "larynx"], "vocal-fold": ["声帯", "vocal-fold"], "vestibular-fold": ["前庭ひだ（仮声帯）", "vestibular-fold"], trachea: ["気管（気管軟骨）", "trachea"],
      bolus: ["食塊（飲み込む食べ物）"], mandible: ["下顎骨（オトガイ）", "mandible"], teeth: ["歯（切歯）"], gingiva: ["歯肉"], "nasal-concha": ["鼻甲介（鼻腔の外側の壁）", "nasal-cavity"],
      skin: ["皮膚"], soft: ["皮下組織・結合組織"], "neck-muscles": ["首・背中・顔の筋"], prevertebral: ["椎前筋（頸長筋・頭長筋）"], brain: ["大脳"],
      cerebellum: ["小脳", "cerebellum"], brainstem: ["脳幹・間脳"], ventricles: ["脳室（脳脊髄液）"], dura: ["硬膜・大脳鎌"], "spinal-cord": ["脊髄", "spinal-cord"],
      ligament: ["靱帯"], disc: ["椎間板", "intervertebral-disc"], suprahyoid: ["舌骨上筋（オトガイ舌骨筋・顎舌骨筋）", "geniohyoid"], "thyroid-gland": ["甲状腺", "thyroid-gland"],
      lumen: ["空気の道の外側の壁（粘膜）"],
    },
    update(u: number, dt: number, ctx: { dots: Dots | null; option: string }) {
      const asp = ctx.option === "aspiration";
      const now = fieldAt(u, ctx.option);
      const { s, show, sc, shape, tail, head, tailY, elev, epi, glot } = now;
      // 咽頭期の6つの動きの印の濃さ。図のとおり、①〜④（前半）と ⑤⑥（後半）を分けて出す
      const early = 1 - smoothstep(0.365, 0.385, u);
      const mark = [s.velum * early, s.dorsum * early, s.elevate * early, s.glottis * early, s.squeeze, s.ues];
      Object.assign(field, now.field);
      for (const w of warped) w.apply(field);

      // 軟口蓋: 硬口蓋の後ろの端から垂れた所 → 後ろ上へ上がって、Passavant 隆起と合わさり鼻咽頭をふさぐ
      const v = s.velum;
      const rest: P2[] = [[2.95, 4.62], [2.15, 4.18], [1.55, 3.45], [1.15, 2.7]];
      const up: P2[] = [[2.95, 4.62], [1.95, 4.62], [0.95, 4.5], [0.28, 4.3]];
      const knee = Math.sin(Math.PI * v) * 0.18;
      const center = rest.map((p, i): P2 => [p[0] + (up[i][0] - p[0]) * v, p[1] + (up[i][1] - p[1]) * v + (i === 2 ? knee : 0)]);
      setPlate(velum, ribbon(center, [0.62, 0.95, 0.82, 0.5 + 0.1 * (1 - v)]), D);
      velumTag.at = toWorld(center[2][0], center[2][1]);
      // 番号の札（① 鼻咽腔閉鎖）が出ている間は、言葉を重ねない
      velumTag.note = v > 0.5 && mark[0] < 0.3 ? "鼻へ行く道をふさぐ" : undefined;

      // 喉頭蓋: 付け根（場について行く）を中心に、後ろ下へ倒れて喉頭の入口をふさぐ。先ほど多く曲がる
      const pivot = moved(epiPivot[0], epiPivot[1]);
      const theta = THREE.MathUtils.degToRad(102) * epi;
      const epiOutline = epiRest.map(([a, y]): P2 => {
        const ra = a - epiPivot[0];
        const ry = y - epiPivot[1];
        const along = Math.max(0, Math.min(1, (ra * (epiTip[0] - epiPivot[0]) + ry * (epiTip[1] - epiPivot[1])) / (epiLen * epiLen)));
        const t = theta * (0.82 + 0.3 * along);
        return [pivot[0] + ra * Math.cos(t) - ry * Math.sin(t), pivot[1] + ra * Math.sin(t) + ry * Math.cos(t)];
      });
      setPlate(epiglottis, epiOutline, 1.5);
      const epiMid = epiOutline.reduce((acc, p) => [acc[0] + p[0] / epiOutline.length, acc[1] + p[1] / epiOutline.length], [0, 0]);
      epiTag.at = toWorld(epiMid[0], epiMid[1]);
      epiTag.note = epi > 0.5 ? "倒れて喉頭の入口をふさぐ" : undefined;

      // 声帯・前庭ひだ: 喉頭と一緒に上がり、声門が閉じると真ん中（切り口）へ寄る
      const glottisAt = moved(0.5, -2.45);
      vocal.position.set(glottisAt[0] - 0.5, glottisAt[1] + 2.45, -0.04 - 1.25 * (1 - glot));
      vestibular.position.set(glottisAt[0] - 0.5, glottisAt[1] + 2.45, -0.2 - 1.05 * (1 - glot * 0.85));

      // 食塊: 道すじに沿った管（真ん中が太く、両端は丸い）。左右へは切り口から奥へ
      bolusMesh.visible = show > 0.02;
      // 胃へ入って消えたら札も消す
      bolusTag.text = show > 0.3 ? "食塊" : "";
      if (bolusMesh.visible) {
        const c = moved(...PATH.at(sc));
        bolusMesh.position.set(c[0], c[1], -shape.rx * show - 0.06);
        for (let i = 0; i <= BOLUS_RINGS; i++) {
          const t = i / BOLUS_RINGS;
          const si = tail + (head - tail) * t;
          const p = moved(...PATH.at(si));
          const q = moved(...PATH.at(si + 0.05));
          const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          const n: P2 = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
          // 輪の大きさ: 両端で 0 になる丸み（頭の方が少し太い）
          const x = 2 * t - 1;
          const prof = Math.pow(Math.max(0, 1 - x * x), 0.55) * (1 + 0.12 * x);
          const r = shape.r * prof * show;
          const rx = shape.rx * prof * show;
          for (let j = 0; j < BOLUS_SEG; j++) {
            const ang = (j / BOLUS_SEG) * Math.PI * 2;
            const k = (i * BOLUS_SEG + j) * 3;
            bolusPos[k] = p[0] + n[0] * r * Math.cos(ang) - c[0];
            bolusPos[k + 1] = p[1] + n[1] * r * Math.cos(ang) - c[1];
            bolusPos[k + 2] = rx * Math.sin(ang);
          }
        }
        bolusGeometry.attributes.position.needsUpdate = true;
        bolusGeometry.computeVertexNormals();
        bolusTag.at = toWorld(c[0], c[1]);
      }

      // 札
      const hy = moved(2.5, -0.2);
      hyoidTag.at = toWorld(hy[0], hy[1]);
      hyoidTag.note = elev > 0.3 && mark[2] < 0.3 ? "前上へ" : undefined;
      larynxTag.at = toWorld(glottisAt[0] + 0.5, glottisAt[1] - 0.3);
      larynxTag.note = glot > 0.5 && mark[3] < 0.3 ? "声門が閉じる" : undefined;
      const ues = moved(-0.85, -4.75);
      uesTag.at = toWorld(ues[0], ues[1]);
      uesTag.note = s.ues > 0.3 ? "開く" : "閉じている";
      // ⑤ の番号が出ている間は、言葉を重ねない
      pharynxTag.note = field.sq > 0.3 && tailY > -3.4 && mark[4] < 0.3 ? "前後から絞る" : undefined;
      const pharynxAt = moved(-0.2, 2.6);
      pharynxTag.at = toWorld(pharynxAt[0], pharynxAt[1]);
      const resting = u < 0.24 || u > 0.62;
      pharynxTag.text = resting ? "" : "咽頭";
      for (const [i, t] of partTags.entries()) {
        const p = moved(...PARTS[i][2]);
        t.at = toWorld(p[0], p[1]);
        t.text = resting ? PARTS[i][1] : "";
      }

      // 咽頭期の6つの動きの印
      // ① 鼻咽腔閉鎖: 上がった軟口蓋と咽頭の後ろの壁が合わさる所
      const nasalAt = moved(0.3, 4.38);
      placeRing(ringNasal, nasalAt, STEP_R.nasal, mark[0]);
      // ② 舌背挙上: 舌の真ん中から口蓋へ
      const dorsumFrom = moved(3.4, 1.9);
      fadeMark(arrowDorsum, mark[1]);
      pointMark(arrowDorsum, dorsumFrom, moved(3.4, 3.3), 0.4 + 0.6 * mark[1]);
      // ③ 喉頭挙上: 喉頭の前から前上へ（舌骨・喉頭が引かれる向き）
      const larynxFrom = moved(2.0, -2.3);
      fadeMark(arrowLarynx, mark[2]);
      pointMark(arrowLarynx, larynxFrom, [larynxFrom[0] + 0.75, larynxFrom[1] + 1.15], 0.4 + 0.6 * mark[2]);
      // ④ 声門閉鎖
      placeRing(ringGlottis, [glottisAt[0], glottisAt[1] + 0.05], STEP_R.glottis, mark[3]);
      // ⑤ 咽頭収縮: 食塊のすぐ上で、後ろの壁から前へ・舌根から後ろへ
      const yv = Math.max(-0.2, Math.min(2.0, tailY + 1.2));
      const wallAt = LUMEN.wall.at(yv);
      const frontAt = LUMEN.front.at(yv);
      // 矢印の先を壁の所に置き、向きは決めておく（根もとまで場でずらすと、挙上の強さの違いで矢印が傾いた）
      const backTo = moved(wallAt - 0.15, yv);
      const backFrom: P2 = [backTo[0] - 1.3, backTo[1] + 0.4];
      const frontTo = moved(frontAt + 0.2, yv);
      const frontFrom: P2 = [frontTo[0] + 1.3, frontTo[1] + 0.4];
      fadeMark(arrowBack, mark[4]);
      fadeMark(arrowFront, mark[4]);
      const pulse = 0.85 + 0.15 * Math.sin(u * 220);
      pointMark(arrowBack, backFrom, backTo, (0.4 + 0.6 * mark[4]) * pulse);
      pointMark(arrowFront, frontFrom, frontTo, (0.4 + 0.6 * mark[4]) * pulse);
      // ⑥ 食道入口部開大
      const uesAt = moved(-0.85, -3.55);
      placeRing(ringUes, uesAt, STEP_R.ues, mark[5]);
      // 番号の札は印そのものを指す（札は動く所の外へ出て、引き出し線で結ぶ）。丸は縁、矢印は根もと
      const stepAt: P2[] = [
        [nasalAt[0] - STEP_R.nasal * 0.7, nasalAt[1] + STEP_R.nasal * 0.7], dorsumFrom, larynxFrom,
        [glottisAt[0] + STEP_R.glottis, glottisAt[1] + 0.05], backFrom, [uesAt[0] - STEP_R.ues, uesAt[1]],
      ];
      for (const [i, t] of stepTags.entries()) {
        t.text = mark[i] > 0.3 ? SWALLOW_STEPS[i].mark : "";
        // 誤嚥では、喉頭が上がりきらず声門も閉じきらない
        t.note = asp && (i === 2 || i === 3) ? `${SWALLOW_STEPS[i].label}（不十分）` : SWALLOW_STEPS[i].label;
        t.at = toWorld(stepAt[i][0], stepAt[i][1], STEP_Z);
      }

      // 誤嚥: 食塊の一部が喉頭から気管へ入り、咳で押し戻される
      const aspIn = asp ? smoothstep(0.39, 0.47, u) * (1 - smoothstep(0.56, 0.64, u)) : 0;
      const coughing = asp && u > 0.55 && u < 0.68;
      cough.visible = coughing;
      if (coughing) {
        const t = (u - 0.55) / 0.13;
        const at = moved(0.45, -3.4 + 5 * t);
        cough.position.set(at[0], at[1], -0.6);
        cough.scale.setScalar(1.6 * Math.sin(Math.PI * t));
      }

      // 空気の流れ（鼻 → 気管。吸うと下へ・吐くと上へ。嚥下の間は止まる）
      const flowing = (1 - s.apnea) * Math.abs(s.breath);
      const inhale = smoothstep(-0.15, 0.15, s.breath);
      const dir = s.breath >= 0 ? 1 : -1;
      const seen = smoothstep(0.03, 0.2, flowing);
      const rgb = [0, 1, 2].map((c) => EXHALE_RGB[c] + (INHALE_RGB[c] - EXHALE_RGB[c]) * inhale);
      const L = AIR_PATH.length;
      const step = Math.min(dt, 0.1);
      const lateral = (lane: number, at: number) => lane >= 0 ? lane * widthAt(0, at) : lane * widthAt(1, at);
      for (let i = 0; i < STREAKS; i++) {
        const st = streaks[i];
        st.s += dir * flowing * 13 * speedAt(st.s) * st.pace * step;
        if (st.s > L) st.s -= L;
        if (st.s < 0) st.s += L;
        const len = (0.35 + 1.1 * flowing) * st.long * speedAt(st.s);
        for (let j = 0; j <= SEG; j++) {
          const at = Math.max(0, Math.min(L, st.s - dir * len * (j / SEG)));
          const p = AIR_PATH.at(at);
          const nrm = AIR_PATH.normal(at);
          const off = lateral(st.lane, at);
          const m = moved(p[0] + nrm[0] * off, p[1] + nrm[1] * off);
          flowTmp[j][0] = m[0];
          flowTmp[j][1] = m[1];
        }
        // 鼻の穴の外と気管の奥では薄くして消す（流れが途切れて見えないように、入ってくる・出ていく所をぼかす）
        const fade = smoothstep(0, 1.4, st.s) * (1 - smoothstep(L - 1.6, L, st.s)) * seen;
        for (let j = 0; j <= SEG; j++) {
          const q0 = flowTmp[Math.max(0, j - 1)];
          const q1 = flowTmp[Math.min(SEG, j + 1)];
          let tx = q1[0] - q0[0];
          let ty = q1[1] - q0[1];
          const tl = Math.hypot(tx, ty) || 1;
          tx /= tl;
          ty /= tl;
          const t = j / SEG;
          const half = 0.062 * Math.pow(1 - t, 0.6) + 0.008;
          const v = (i * (SEG + 1) + j) * 2;
          for (const [k, sign] of [[0, 1], [1, -1]] as const) {
            flowPos[(v + k) * 3] = flowTmp[j][0] - ty * half * sign;
            flowPos[(v + k) * 3 + 1] = flowTmp[j][1] + tx * half * sign;
            flowPos[(v + k) * 3 + 2] = st.z;
            // 頭は明るく、尾は消える
            flowCol[(v + k) * 4] = rgb[0] + (1 - rgb[0]) * (1 - t) * 0.35;
            flowCol[(v + k) * 4 + 1] = rgb[1] + (1 - rgb[1]) * (1 - t) * 0.35;
            flowCol[(v + k) * 4 + 2] = rgb[2] + (1 - rgb[2]) * (1 - t) * 0.35;
            flowCol[(v + k) * 4 + 3] = fade * 0.9 * Math.pow(1 - t, 1.4);
          }
        }
      }
      flowGeometry.getAttribute("position").needsUpdate = true;
      flowGeometry.getAttribute("color").needsUpdate = true;
      flow.visible = seen > 0.001;

      // 向きの矢印: 流れの向きへ、順に明るくなる波（吸うときは鼻から、吐くときは気管から）
      airPhase = (airPhase + flowing * step * 0.9) % 1;
      airArrows.forEach((arrow, k) => {
        arrow.group.visible = seen > 0.001;
        if (!arrow.group.visible) return;
        const at = ARROW_AT[k];
        const back = moved(...AIR_PATH.at(Math.max(0, at - 0.45)));
        const front = moved(...AIR_PATH.at(Math.min(L, at + 0.45)));
        const angle = Math.atan2(front[1] - back[1], front[0] - back[0]) + (dir > 0 ? 0 : Math.PI);
        const center = moved(...AIR_PATH.at(at));
        const order = dir > 0 ? k : ARROW_AT.length - 1 - k;
        const wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * (airPhase - order * 0.22));
        // 矢印の真ん中を道すじの点に合わせる（長さ 1.05 の半分だけ戻す）
        arrow.group.position.set(center[0] - Math.cos(angle) * 0.52, center[1] - Math.sin(angle) * 0.52, STEP_Z);
        arrow.group.rotation.z = angle;
        arrow.fillMaterial.color.setRGB(0.24 + (0.62 - 0.24) * (1 - inhale), 0.72 + (0.66 - 0.72) * (1 - inhale), 0.94 + (0.72 - 0.94) * (1 - inhale));
        arrow.edgeMaterial.color.set(inhale > 0.5 ? "#ffffff" : "#2c333d");
        const alpha = seen * (0.55 + 0.45 * wave);
        arrow.fillMaterial.opacity = alpha;
        arrow.edgeMaterial.opacity = alpha;
      });

      // 誤嚥した食べ物の粒
      const dots = ctx.dots;
      if (dots) {
        for (let j = 0; j < ASP_DOTS; j++) {
          const k = j;
          const f = Math.min(1, aspIn * (0.4 + (0.6 * ((j * 37) % 10)) / 10)) * (coughing ? 1 - (u - 0.55) / 0.13 : 1);
          const p = moved(...aspRest.at(f * aspRest.length));
          const w = toWorld(p[0], p[1], -0.3 - 0.4 * (j % 3));
          dots.position.set([w[0] * 0.01, w[1] * 0.01, w[2] * 0.01], k * 3);
          dots.color.set([0.95, 0.66, 0.2], k * 3);
          dots.size[k] = asp ? 1.3 * smoothstep(0, 0.08, aspIn) : 0;
          dots.glow[k] = 0;
        }
      }
      const aspAt = moved(0.4, -3.8);
      aspTag.at = toWorld(aspAt[0], aspAt[1]);
      aspTag.text = aspIn > 0.1 ? "気管へ入る（誤嚥）" : "";
      coughTag.text = coughing ? "むせる（咳で出す）" : "";
      // 札は咽頭の中（鼻咽頭と口部の境、粒の通り道）につけ、壁といっしょに動かす（気管の下の方はスマホでは字幕に隠れる）
      const breathAt = moved(0.45, 2.6);
      breathTag.at = toWorld(breathAt[0], breathAt[1]);
      breathTag.note = s.apnea > 0.5 ? "止まる（嚥下性無呼吸）" : s.breath > 0.05 ? "吸う（鼻 → 気管）" : s.breath < -0.05 ? "吐く（気管 → 鼻）" : undefined;
      return { count: ASP_DOTS };
    },
  };
}

/**
 * テスト用: 点（安静の位置）の並びを、u の時点の場でずらした位置を返す関数。
 * 道すじからの距離は1度だけ求める（模型の頂点と同じ求め方）
 */
export function swallowWarp(points: P2[], option = "normal"): (u: number) => P2[] {
  const near = points.map(([a, y]) => pathNear(a, y));
  return (u) => {
    const { field } = fieldAt(u, option);
    return points.map(([a, y], k): P2 => {
      const [dx, dy] = displace(field, a, y, near[k][0], near[k][1], [0, 0]);
      return [a + dx, y + dy];
    });
  };
}
