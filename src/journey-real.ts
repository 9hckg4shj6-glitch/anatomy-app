import type { Vec3 } from "./landmarks";
import { cyclic, Polyline, type CardiacCycle, type ValveKey } from "./motions";

/**
 * からだの旅の「実際の形」（docs/普段使い.md「からだの旅の実際の形」）。道（区間）はアプリの3Dの血管・消化管・神経の中心線で、
 * scripts/journey/build.py が public/journeys/<旅>.json に書く。区間の ID は src/journeys.ts の所の at と同じ。
 * 区間の中の速さは場所ごとに決まっている（speed の [初め, 終わり, 指定]。初めと終わりは区間の初めからの長さ m）:
 * - wave: openBF の ADAN56 で計算した、その動脈の1拍の流速（m/s。100 点。逆流は負）。scale はそれに掛ける数
 * - flow / peak: 心周期の弁の流れ（ModularCirc）に合わせる。流れが一番多いとき peak m/s、流れていなければ止まる（弁が閉じている）
 * - v: 一定の速さ（m/s）。by は目当てごとの速さ（触った感じの信号は痛みより速い線維で伝わる、など）
 * - time: その所を通り抜けるのにかかる体の中の時間（秒）。show があれば画面ではその秒数で見せる（食べ物の旅の早送り）
 */

export type RealSpeed =
  | { wave: string; scale?: number }
  | { flow: ValveKey; peak: number }
  | { v: number; by?: Record<string, number> }
  | { time: number; show?: number };

export interface RealSegmentData {
  /** 中心線の点（0.1mm 単位、x y z の並び） */
  p: number[];
  to: string[];
  name: string;
  term?: string;
  kind: string;
  speed: [number, number, RealSpeed][];
  r?: number;
}

export interface RealJourneyData {
  segments: Record<string, RealSegmentData>;
  /** ADAN56 の流速（1拍を 100 点、m/s） */
  waves?: Record<string, number[]>;
  /** ADAN56 の1拍の長さ（秒） */
  period?: number;
  /** 体の中の1秒を画面で何秒で見せるか（痛みの信号はゆっくり見せる）。無ければ 1 */
  slow?: number;
}

const loaded = new Map<string, Promise<RealJourneyData>>();

export function loadRealJourney(id: string): Promise<RealJourneyData> {
  let data = loaded.get(id);
  if (!data) {
    data = fetch(`${import.meta.env.BASE_URL}journeys/${id}.json`).then((response) => {
      if (!response.ok) throw new Error(`journeys/${id}.json を読めませんでした（${response.status}）`);
      return response.json() as Promise<RealJourneyData>;
    });
    data.catch(() => loaded.delete(id));
    loaded.set(id, data);
  }
  return data;
}

export interface RealSegment {
  id: string;
  line: Polyline;
  data: RealSegmentData;
}

/** 区間の線（m） */
export function realSegments(data: RealJourneyData): Map<string, RealSegment> {
  const out = new Map<string, RealSegment>();
  for (const [id, segment] of Object.entries(data.segments)) {
    out.set(id, { id, line: new Polyline(segment.p.map((v) => v / 10000)), data: segment });
  }
  return out;
}

/** 心周期（ModularCirc）で大動脈弁が開く時（u。0〜1）。ADAN56 の入口の流れはこの時に始まる */
export function aorticOpening(cycle: CardiacCycle): number {
  const ao = cycle.flow.ao;
  const n = ao.length;
  for (let i = 0; i < n; i++) if (ao[i] > 1e-3 && ao[(i - 1 + n) % n] <= 1e-3) return i / n;
  return 0;
}

export interface SpeedContext {
  data: RealJourneyData;
  /** 心周期（血液の旅だけ） */
  cycle?: CardiacCycle;
  /** 大動脈弁が開く時 */
  opening?: number;
  /** 弁の流れの一番多い値 */
  peaks?: Partial<Record<ValveKey, number>>;
  /** 目当て（src/journeys.ts の mission の id） */
  mission?: string;
}

export function speedContext(data: RealJourneyData, cycle?: CardiacCycle, mission?: string): SpeedContext {
  const peaks: Partial<Record<ValveKey, number>> = {};
  if (cycle) for (const key of ["ti", "po", "mi", "ao"] as ValveKey[]) peaks[key] = Math.max(...cycle.flow[key]);
  return { data, cycle, opening: cycle ? aorticOpening(cycle) : 0, peaks, mission };
}

/** 区間の長さ s の所の速さの指定と、その指定の区切りの長さ */
export function speedAt(segment: RealSegment, s: number): { spec: RealSpeed; length: number } {
  const list = segment.data.speed;
  for (const [s0, s1, spec] of list) if (s <= s1 + 1e-6) return { spec, length: Math.max(0, s1 - s0) };
  const last = list[list.length - 1];
  return { spec: last[2], length: Math.max(0, last[1] - last[0]) };
}

/**
 * 区間の長さ s の所で、体の中の時刻 bodyTime（秒）のときの動き。
 * velocity は画面の1秒あたりに進む長さ（m）、clock は画面の1秒あたりに進む体の中の時間（秒）
 */
export function motionAt(ctx: SpeedContext, segment: RealSegment, s: number, bodyTime: number): { velocity: number; clock: number; body: number } {
  const slow = ctx.data.slow ?? 1;
  const { spec, length } = speedAt(segment, s);
  if ("time" in spec) {
    if (spec.show) return { velocity: length / spec.show, clock: spec.time / spec.show, body: length / spec.time };
    const body = spec.time > 0 ? length / spec.time : 0;
    return { velocity: body / slow, clock: 1 / slow, body };
  }
  let body = 0;
  if ("v" in spec) body = (ctx.mission ? spec.by?.[ctx.mission] : undefined) ?? spec.v;
  else if ("wave" in spec) {
    const series = ctx.data.waves?.[spec.wave];
    const period = ctx.data.period ?? 1;
    if (series) {
      const u = ((bodyTime / period - (ctx.opening ?? 0)) % 1 + 1) % 1;
      body = cyclic(series, u) * (spec.scale ?? 1);
    }
  } else if ("flow" in spec && ctx.cycle) {
    const u = ((bodyTime / ctx.cycle.period) % 1 + 1) % 1;
    const peak = ctx.peaks?.[spec.flow] ?? 1;
    body = (Math.max(0, cyclic(ctx.cycle.flow[spec.flow], u)) / peak) * spec.peak;
  }
  return { velocity: body / slow, clock: 1 / slow, body };
}

/**
 * スロー再生（からだの旅の血液）: 区間の平均の速さが speed（m/s）に見えるまで、区間ごとに遅くして見せる（slowest 倍まで）。
 * ただし区間を通るのに maxShow 秒より長くはしない（実際より速くはしない）
 */
export interface Pace {
  speed: number;
  slowest: number;
  maxShow: number;
}

/** 血液の1滴のスロー再生（平均 3 cm/秒に見えるまで、1/5 まで遅く。区間を通るのは 10 秒まで） */
export const BLOOD_PACE: Pace = { speed: 0.03, slowest: 0.2, maxShow: 10 };

/** 区間ごとのスロー再生の倍率（1 で実際の速さ。scene.pace） */
export function paceScales(pace: Pace | undefined, speed: SpeedContext, segments: Map<string, RealSegment>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, segment] of segments) {
    const length = segment.line.length;
    if (!pace || length < 1e-4) {
      out.set(id, 1);
      continue;
    }
    let mean = 0;
    for (let k = 0; k < 4; k++) mean += Math.abs(meanBodySpeed(speed, segment, (length * (k + 0.5)) / 4)) / 4;
    if (mean < 1e-4) {
      out.set(id, 1);
      continue;
    }
    const scale = Math.max(pace.speed / mean, length / mean / pace.maxShow);
    out.set(id, Math.min(1, Math.max(pace.slowest, scale)));
  }
  return out;
}

/** 区間の長さ s の所の、1拍（1周期）の速さの平均（体の中、m/s）。飛ばしたときに体の中の時間を見積もる */
export function meanBodySpeed(speed: SpeedContext, segment: RealSegment, s: number): number {
  let sum = 0;
  const n = 24;
  for (let i = 0; i < n; i++) sum += motionAt(speed, segment, s, (i / n) * (speed.cycle?.period ?? speed.data.period ?? 1)).body;
  return sum / n;
}

/** 「中から見る」の進み方。clock は体の中の時間の、move は道を進む長さの倍率。steady は流れの波をならす割合 */
export interface RideRate {
  clock: number;
  move: number;
  steady: number;
}

/** 中から見るときの、心臓の拍動の遅さ（弁の開くのが見えるように） */
const RIDE_BEAT = 1 / 7;

/**
 * 中から見るとき、区間の [from, to] を画面で seconds 秒かけて進むための倍率。血液は拍動が見えるように 1/10 より遅くせず、
 * 足りない分は進む長さの方を縮める。弁を通る区間は、1回の開いている間に通りぬける
 */
export function rideRate(speed: SpeedContext, segment: RealSegment, from: number, to: number, seconds: number, valve: boolean): RideRate {
  const length = segment.line.length * (to - from);
  if (length < 1e-5) return { clock: 1, move: 1, steady: 0 };
  const middle = segment.line.length * ((from + to) / 2);
  const { spec } = speedAt(segment, middle);
  if (valve && "flow" in spec && speed.cycle) {
    const period = speed.cycle.period;
    const stroke = meanBodySpeed(speed, segment, middle) * period;
    return { clock: RIDE_BEAT, move: Math.min(1, length / Math.max(1e-6, stroke * 0.42)), steady: 0 };
  }
  const slow = speed.data.slow ?? 1;
  let natural = 0;
  const n = 12;
  for (let i = 0; i < n; i++) {
    const s = segment.line.length * (from + ((to - from) * (i + 0.5)) / n);
    const at = speedAt(segment, s).spec;
    const v = "time" in at && at.show ? motionAt(speed, segment, s, 0).velocity : Math.abs(meanBodySpeed(speed, segment, s)) / slow;
    natural += length / n / Math.max(1e-6, v);
  }
  const want = natural / seconds;
  const pulsing = "wave" in spec || "flow" in spec;
  const clock = pulsing ? Math.max(0.1, want) : want;
  return { clock, move: want / clock, steady: pulsing ? 0.35 : 0 };
}

/** 区間の線の上の点 */
export function pointOn(segment: RealSegment, s: number, out: Vec3): Vec3 {
  const at = new Float32Array(3);
  segment.line.at(s, at);
  out[0] = at[0];
  out[1] = at[1];
  out[2] = at[2];
  return out;
}

/** 体の中の時間の言い方（秒・分・時間） */
export function bodyClock(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ミリ秒`;
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${Math.round(seconds - minutes * 60)} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 時間 ${minutes - hours * 60} 分`;
}

/** 速さの言い方（m/s → cm/秒・m/秒） */
export function speedText(v: number): string {
  const a = Math.abs(v);
  if (a >= 1) return `${a.toFixed(1)} m/秒`;
  if (a >= 0.01) return `${Math.round(a * 100)} cm/秒`;
  return `${(a * 1000).toFixed(a < 0.001 ? 2 : 1)} mm/秒`;
}
