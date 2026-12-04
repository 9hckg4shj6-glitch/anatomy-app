import type { Vec3 } from "./landmarks";
import type { CycleSpan } from "./motions";
import type { MotionQuestion, Rng } from "./motion-quiz";

/**
 * 心電図（#/ecg、docs/心電図.md）の計算。画面は src/ui/ecg.ts、心電図の紙は src/ui/ecg-paper.ts、見本の説明は src/ecg-examples.ts。
 * データは scripts/ecg/（PTB-XL・PTB-XL+ の実際の 12誘導と、アプリの骨格から求めた電極の位置）が作る public/ecg/
 */

export const LEADS = ["I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6"] as const;
export type Lead = (typeof LEADS)[number];
export const LIMB_LEADS: Lead[] = ["I", "II", "III", "aVR", "aVL", "aVF"];
export const CHEST_LEADS: Lead[] = ["V1", "V2", "V3", "V4", "V5", "V6"];

/** 器官系（将来アプリの中を循環器・消化器・泌尿器・生殖器・呼吸器などに分けるときの目印） */
export const ECG_SYSTEM = "cardiovascular";

/**
 * モニターに流せる記録（public/ecg/records/<ID>.json）。12誘導の見本（EcgRecord）と、モニターだけの見本
 * （心室頻拍・心室細動・心静止。12誘導の記録が無いので誘導は1つ。docs/心電図の追加.md）がある
 */
export interface LiveRecord {
  id: string;
  /** 1秒の点の数（250） */
  fs: number;
  /** 整数 1 の mV（0.01） */
  unit: number;
  /** 10秒の 12誘導（LEADS の順）。モニターだけの見本は、その1つの誘導だけ */
  leads: number[][];
  /** R 波の時刻（秒）と種類（0 = 代表の拍と同じ形、1 = 形のちがう拍〈心室期外収縮・心室頻拍など〉）。心室細動・心静止は空 */
  beats: [number, 0 | 1][];
  /** R 波からの時刻（秒）。P 波の始まり・終わり、QRS の始まり・終わり、T 波の始まり・終わり。無いものは null */
  fid: Fiducials;
  /**
   * P 波を QRS とは別に探した見本だけ（房室解離・2度房室ブロック）: P 波の時刻（秒）、見えるか（0 = QRS・T 波に重なる）、
   * 心室へ伝わったか（1 = 次の QRS 波を起こした。無ければ伝わらない）
   */
  p: [number, 0 | 1, (0 | 1)?][] | null;
  /** くり返す所（記録の秒）。目で確かめて決めた見本だけ（2度房室ブロックの1周期など）。無ければ拍の並びから決める */
  loop?: [number, number];
  measures: Measures;
  /** モニターだけの見本: どの記録のどこか（誘導の名前は記録に無いので「モニターの誘導」） */
  monitor?: { db: string; record: string; start: number };
}

/** public/ecg/records/<ID>.json（scripts/ecg/build.py）の 12誘導の見本 */
export interface EcgRecord extends LiveRecord {
  /** PTB-XL の番号か、Chapman・紹興・寧波の記録の名前（JS…） */
  source: { ptbxl?: number; ningbo?: string; codes: Record<string, number> };
  /** 代表の1拍（12SL）。1.2 秒。on は窓の初めからの秒、xyz はアプリの向き（x 本人の左・y 上・z 前）の電気の向き */
  median: { fs: number; r: number; on: Fiducials; leads: number[][]; xyz: number[][] };
}

export interface Fiducials {
  pOn: number | null;
  pOff: number | null;
  qrsOn: number | null;
  qrsOff: number | null;
  tOn: number | null;
  tOff: number | null;
}

/** 12SL の計測値（ms・回/分・度）。無いものは null */
export interface Measures {
  hr: number | null;
  atrial: number | null;
  pr: number | null;
  qrs: number | null;
  qt: number | null;
  qtc: number | null;
  axis: number | null;
  pAxis: number | null;
  tAxis: number | null;
  /** 計測したもの: 無ければ PTB-XL+ の 12SL（GE Healthcare の解析）、"app" はこのアプリの scripts/ecg（12SL の解析が無い記録） */
  by?: "app";
  /** 伝わった拍ごとの PQ（ms。2度房室ブロックの見本だけ。くり返す所の順） */
  prs?: number[];
}

/** public/ecg/electrodes.json（scripts/ecg/electrodes.mjs）。体の座標 m */
export interface Electrodes {
  center: Vec3;
  apex: Vec3;
  landmarks: { sternalAngle: Vec3; intercostal4: [Vec3, Vec3]; intercostal5: Vec3; sternalEdge: number; midclavicular: number };
  /** 肋骨の番号 → 左右の肋骨と肋軟骨の部品 */
  ribs: Record<string, string[]>;
  /** 肋間の番号 → 胸骨の左縁の皮膚の上の点 */
  ics: Record<string, Vec3>;
  electrodes: Record<"V1" | "V2" | "V3" | "V4" | "V5" | "V6" | "R" | "L" | "F" | "N", Vec3>;
}

const cache = new Map<string, Promise<unknown>>();
function loadJson<T>(path: string): Promise<T> {
  let found = cache.get(path) as Promise<T> | undefined;
  if (!found) {
    found = fetch(`${import.meta.env.BASE_URL}ecg/${path}`).then((res) => {
      if (!res.ok) throw new Error(`${path} を読めませんでした（${res.status}）`);
      return res.json() as Promise<T>;
    });
    // 失敗したら次に開いたときに読み直す
    found.catch(() => cache.delete(path));
    cache.set(path, found);
  }
  return found;
}
export const loadEcgRecord = (id: string): Promise<EcgRecord> => loadJson<EcgRecord>(`records/${id}.json`);
/** モニターに流す記録（12誘導の見本と、モニターだけの見本） */
export const loadLiveRecord = (id: string): Promise<LiveRecord> => loadJson<LiveRecord>(`records/${id}.json`);
export const loadElectrodes = (): Promise<Electrodes> => loadJson<Electrodes>("electrodes.json");

/** 10秒の記録の誘導（mV） */
export function leadSeries(record: EcgRecord, lead: Lead): Float32Array {
  const raw = record.leads[LEADS.indexOf(lead)];
  return Float32Array.from(raw, (v) => v * record.unit);
}

// ---------------------------------------------------------------- 代表の1拍を1周として回す

export type BeatSpanKey = "p" | "pq" | "qrs" | "st" | "t" | "rest" | "f";

/** 1拍の区分の名前と、そのとき心臓で起きていること */
export const BEAT_SPANS: Record<BeatSpanKey, { ja: string; short: string; note: string }> = {
  p: { ja: "P 波（心房の興奮）", short: "P", note: "洞房結節から始まった興奮が、右心房から左心房へ広がる。矢印は小さく、正常では左下を向く。" },
  pq: { ja: "PQ（房室結節で待つ）", short: "PQ", note: "興奮が房室結節でゆっくり通る間。心電図は平ら（電気の矢印がほとんど無い）。心房から心室へ血液を送り切る時間になる。" },
  qrs: { ja: "QRS 波（心室の興奮）", short: "QRS", note: "ヒス束・右脚と左脚・プルキンエ線維を通って、心室の筋が一気に興奮する。正常では中隔（左から右）→ 心尖 → 左心室の壁と進み、矢印は大きく左下へ振れる。" },
  st: { ja: "ST（心室全体が興奮している）", short: "ST", note: "心室の筋がみな興奮し終わり、場所ごとの差が無いので平ら。ここが上がる・下がるのは心筋梗塞などのしるし。" },
  t: { ja: "T 波（心室がもとに戻る）", short: "T", note: "心室の筋が興奮からさめる（再分極）。正常では外側の壁から先にさめるので、矢印は QRS とほぼ同じ向きになり、T 波は多くの誘導で QRS と同じ向き。" },
  rest: { ja: "休み（次の拍を待つ）", short: "休み", note: "心房も心室も休んで、次に洞房結節が興奮するのを待つ。心電図は平ら（基線）。" },
  f: { ja: "QRS の前（心房はばらばら）", short: "心房", note: "心房はあちこちでばらばらに興奮していて、まとまった P 波は無い。" },
};

/** 代表の1拍の窓の長さ（1.2 秒） */
function windowLength(record: EcgRecord): number {
  return record.median.xyz[0].length / record.median.fs;
}

/**
 * 1周の長さ（秒）= 1拍の RR 間隔（60 ÷ 心拍数）。窓（1.2 秒）より短いときは窓の中に次の拍の P 波が入っているので、
 * 1周を RR で区切る（そうしないと「休み」の間に次の P 波が見えてしまう）。窓より長い（徐脈）ときは窓の長さ
 */
export function beatPeriod(record: EcgRecord): number {
  const hr = record.measures.hr;
  return hr ? Math.min(windowLength(record), 60 / hr) : windowLength(record);
}

/** 1周の初め（窓の中の秒）: P 波の始まり（P 波が無ければ QRS の 0.12 秒前） */
function cycleStart(record: EcgRecord): number {
  const on = record.median.on;
  return on.pOn ?? Math.max(0, (on.qrsOn ?? 0.4) - 0.12);
}

/** 1周の中の u（0〜1）→ 窓の中の秒 */
export function windowTime(record: EcgRecord, u: number): number {
  const length = windowLength(record);
  const t = cycleStart(record) + (((u % 1) + 1) % 1) * beatPeriod(record);
  return t >= length ? t - length : t;
}

/** 窓の中の秒が1周（RR）に入っているか（入っていない所は次の拍の初め） */
export function inCycle(record: EcgRecord, t: number): boolean {
  const length = windowLength(record);
  return ((((t - cycleStart(record)) % length) + length) % length) < beatPeriod(record);
}

/** 窓の中の秒 → 1周の中の u（1周の外は 1 の手前に寄せる） */
export function cycleU(record: EcgRecord, t: number): number {
  const length = windowLength(record);
  const d = (((t - cycleStart(record)) % length) + length) % length;
  return Math.min(0.9999, d / beatPeriod(record));
}

/** 1拍の区分（u で、P 波の始まりから1周）。無い区切りは前後に寄せる */
export function beatSpans(record: EcgRecord): CycleSpan<BeatSpanKey>[] {
  const on = record.median.on;
  const qrsOn = on.qrsOn ?? 0.44;
  const qrsOff = on.qrsOff ?? qrsOn + 0.1;
  const tOff = on.tOff ?? qrsOff + 0.3;
  const tOn = on.tOn ?? Math.min(tOff - 0.08, qrsOff + 0.08);
  const marks: [BeatSpanKey, number][] = on.pOn !== null && on.pOff !== null
    ? [["p", on.pOn], ["pq", on.pOff], ["qrs", qrsOn], ["st", qrsOff], ["t", tOn], ["rest", tOff]]
    : [["f", cycleStart(record)], ["qrs", qrsOn], ["st", qrsOff], ["t", tOn], ["rest", tOff]];
  const us = marks.map(([, t]) => cycleU(record, t));
  return marks.map(([key], i) => ({ key, from: us[i], to: i + 1 < us.length ? us[i + 1] : 1 }));
}

/** 代表の1拍の値（mV。窓の中の秒 t で、点の間はなめらかに） */
function sample(series: number[], fs: number, t: number, unit: number): number {
  const x = Math.min(series.length - 1.001, Math.max(0, t * fs));
  const i = Math.floor(x);
  return (series[i] + (series[i + 1] - series[i]) * (x - i)) * unit;
}

/** u のときの心臓の電気の向き（アプリの向き、mV） */
export function vectorAt(record: EcgRecord, u: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const t = windowTime(record, u);
  for (let k = 0; k < 3; k++) out[k] = sample(record.median.xyz[k], record.median.fs, t, record.unit);
  return out;
}

/** u のときの代表の1拍の誘導の値（mV） */
export function medianLeadAt(record: EcgRecord, lead: Lead, u: number): number {
  return sample(record.median.leads[LEADS.indexOf(lead)], record.median.fs, windowTime(record, u), record.unit);
}

/** 手足の誘導の向き（前額面の六軸。0° = 本人の左、時計回り＝下へ +） */
export const LIMB_ANGLES: Record<string, number> = { I: 0, II: 60, III: 120, aVR: -150, aVL: -30, aVF: 90 };

/** 誘導の＋の向き（体の座標の単位ベクトル）。手足の誘導は六軸、胸の誘導は心臓の電気の中心から電極へ */
export function leadAxis(lead: Lead, electrodes: Electrodes): Vec3 {
  const angle = LIMB_ANGLES[lead];
  if (angle !== undefined) {
    const r = (angle * Math.PI) / 180;
    return [Math.cos(r), -Math.sin(r), 0];
  }
  const e = electrodes.electrodes[lead as "V1"];
  const c = electrodes.center;
  const d: Vec3 = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
  const n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
}

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 前額面の電気軸（度。I と aVF から）。正常はおよそ −30°〜＋90° */
export function frontalAxis(i: number, avf: number): number {
  return Math.round((Math.atan2(avf, i) * 180) / Math.PI);
}

/** 電気軸の呼び名 */
export function axisName(deg: number): string {
  if (deg < -90 || deg > 180) return "高度の軸偏位（北西軸）";
  if (deg < -30) return "左軸偏位";
  if (deg > 90) return "右軸偏位";
  return "正常軸";
}

// ---------------------------------------------------------------- 心電図の紙の上の印

/** 印を付ける所: P 波・PQ・QRS・デルタ波・Q 波・ST・T 波・QT・拍ぜんたい・RR（R から次の R）・TP（T 波の終わりから次の P 波）・P 波の列（房室解離）・伝わらない P 波（2度房室ブロック）・その列ぜんたい */
export type MarkPart = "p" | "pq" | "qrs" | "delta" | "q" | "st" | "t" | "qt" | "beat" | "rr" | "tp" | "pfree" | "pdrop" | "span";

export interface EcgMark {
  /** 誘導。"rhythm" は下の長い記録（ふつう II） */
  lead: Lead | "rhythm";
  part: MarkPart;
  label: string;
  /** 形のちがう拍（1）だけ／代表と同じ形の拍（0）だけ */
  kind?: 0 | 1;
  /** その列（窓）の中の何番目の拍か（0 から） */
  nth?: number;
}

/** 印の時刻の範囲（秒）。窓 [from, to) の中の拍から選ぶ。見つからなければ null */
export function markRange(record: EcgRecord, mark: EcgMark, from: number, to: number): [number, number][] | null {
  const f = record.fid;
  if (mark.part === "span") return [[from + 0.05, to - 0.05]];
  if (mark.part === "pfree" || mark.part === "pdrop") {
    const list = (record.p ?? []).filter(([t, , c]) => t - 0.06 >= from && t + 0.06 < to && (mark.part === "pfree" || c !== 1));
    return list.length ? list.map(([t]) => [t - 0.05, t + 0.05]) : null;
  }
  // 2度房室ブロック: P 波は拍ごとに、その拍を起こした（伝わった）P 波
  const conducted = record.p?.some(([, , c]) => c === 1);
  const pBefore = (r: number) => record.p?.filter(([t, , c]) => c === 1 && r - t >= 0.1 && r - t <= 0.6).pop()?.[0] ?? null;
  const range = (r: number, next: number | undefined): [number, number] | null => {
    const at = (v: number | null) => (v === null ? null : r + v);
    const qrsOn = at(f.qrsOn) ?? r - 0.05;
    const qrsOff = at(f.qrsOff) ?? r + 0.05;
    switch (mark.part) {
      case "p": {
        if (conducted) {
          const t = pBefore(r);
          return t === null ? null : [t - 0.05, t + 0.05];
        }
        return f.pOn !== null && f.pOff !== null ? [r + f.pOn, r + f.pOff] : null;
      }
      case "pq": {
        if (conducted) {
          const t = pBefore(r);
          return t === null ? null : [t - 0.05, qrsOn];
        }
        return f.pOn !== null ? [r + f.pOn, qrsOn] : null;
      }
      case "qrs": return [qrsOn, qrsOff];
      case "delta": return [qrsOn, qrsOn + 0.05];
      case "q": return [qrsOn, qrsOn + 0.045];
      case "st": return [qrsOff, Math.min(qrsOff + 0.16, at(f.tOff) ?? qrsOff + 0.16)];
      case "t": return f.tOff !== null ? [at(f.tOn) ?? qrsOff + 0.08, r + f.tOff] : null;
      case "qt": return f.tOff !== null ? [qrsOn, r + f.tOff] : null;
      case "beat": return [r - 0.1, r + (f.tOff ?? 0.4)];
      case "rr": return next === undefined ? null : [r, next];
      case "tp": return next === undefined || f.tOff === null || f.pOn === null ? null : [r + f.tOff, next + f.pOn];
      default: return null;
    }
  };
  const candidates = record.beats
    .map(([r, kind], i) => ({ r, kind, next: record.beats[i + 1]?.[0] }))
    .filter(({ kind }) => mark.kind === undefined || kind === mark.kind)
    .map(({ r, next }) => range(r, next))
    .filter((x): x is [number, number] => !!x && x[0] >= from && x[1] < to);
  const chosen = candidates[mark.nth ?? 0] ?? candidates[0];
  return chosen ? [chosen] : null;
}

/** RR 間隔（秒） */
export function rrIntervals(record: EcgRecord): number[] {
  return record.beats.slice(1).map(([t], i) => t - record.beats[i][0]);
}

// ---------------------------------------------------------------- 確かめる（電気の向き）

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length) % list.length];

export function shuffleIn(rng: Rng, correct: string, others: string[], count = 4): { choices: string[]; answer: number } {
  const pool = [...new Set(others.filter((o) => o !== correct))];
  const wrong: string[] = [];
  while (wrong.length < count - 1 && pool.length) wrong.push(pool.splice(Math.floor(rng() * pool.length) % pool.length, 1)[0]);
  const answer = Math.floor(rng() * (wrong.length + 1)) % (wrong.length + 1);
  wrong.splice(answer, 0, correct);
  return { choices: wrong, answer };
}

const WAVE_CHOICES = ["上向き（＋）", "下向き（－）", "ほとんど平ら"];

/**
 * 心臓の電気の向きの問題: 模型を止めて「この誘導の波は上向き？下向き？」「今の区分は？」。
 * 答えは代表の1拍の実際の値で決める（矢印の向きと誘導の＋の向きから考えれば当たる）
 */
export function vectorQuestion(rng: Rng, record: EcgRecord, spans: CycleSpan<BeatSpanKey>[]): MotionQuestion {
  if (rng() < 0.4) {
    const span = pick(rng, spans.filter((s) => s.key !== "rest" && s.to - s.from > 0.02));
    const u = span.from + (span.to - span.from) * (0.35 + rng() * 0.3);
    const { choices, answer } = shuffleIn(rng, BEAT_SPANS[span.key].ja, spans.map((s) => BEAT_SPANS[s.key].ja));
    return { u, prompt: "模型を止めました。今、心電図のどの区分にいますか？", choices, answer, explain: BEAT_SPANS[span.key].note };
  }
  // QRS・T 波の中で、はっきり上か下か（または平ら）の時点を選ぶ
  const usable = spans.filter((s) => s.key === "qrs" || s.key === "t");
  for (let tries = 0; tries < 40; tries++) {
    const span = pick(rng, usable);
    const u = span.from + (span.to - span.from) * (0.15 + rng() * 0.7);
    const lead = pick(rng, LEADS);
    const v = medianLeadAt(record, lead, u);
    const peak = Math.max(...LEADS.map((l) => Math.abs(medianLeadAt(record, l, u))));
    const answerText = v > Math.max(0.12, peak * 0.25) ? WAVE_CHOICES[0] : v < -Math.max(0.12, peak * 0.25) ? WAVE_CHOICES[1] : Math.abs(v) < 0.04 ? WAVE_CHOICES[2] : null;
    if (!answerText) continue;
    const answer = WAVE_CHOICES.indexOf(answerText);
    const why = answer === 0 ? `矢印が ${lead} の＋の向き（電極の方）を向いているので、上向きの波になる。`
      : answer === 1 ? `矢印が ${lead} の＋の向きと反対（電極から遠ざかる向き）なので、下向きの波になる。`
      : `矢印が ${lead} の向きとほぼ直角（または小さい）なので、波はほとんど出ない。`;
    return { u, prompt: `模型を止めました。矢印の向きを見て答えてください。今、${lead} 誘導の波は？`, choices: [...WAVE_CHOICES], answer, explain: `${why}（このときの ${lead} は ${v >= 0 ? "＋" : "－"}${Math.abs(v).toFixed(2)} mV）` };
  }
  const span = spans.find((s) => s.key === "qrs") ?? spans[0];
  const { choices, answer } = shuffleIn(rng, BEAT_SPANS[span.key].ja, spans.map((s) => BEAT_SPANS[s.key].ja));
  return { u: span.from + (span.to - span.from) / 2, prompt: "模型を止めました。今、心電図のどの区分にいますか？", choices, answer, explain: BEAT_SPANS[span.key].note };
}

// ---------------------------------------------------------------- 電極の位置

export type ElectrodeKey = keyof Electrodes["electrodes"];

/** 電極の名前・色（IEC 方式。日本で使う色）・貼る所 */
export const ELECTRODES: Record<ElectrodeKey, { ja: string; color: string; colorJa: string; place: string }> = {
  V1: { ja: "V1", color: "#d32f2f", colorJa: "赤", place: "第4肋間の胸骨右縁" },
  V2: { ja: "V2", color: "#f2c200", colorJa: "黄", place: "第4肋間の胸骨左縁" },
  V3: { ja: "V3", color: "#2e9d4f", colorJa: "緑", place: "V2 と V4 を結ぶ線の真ん中" },
  V4: { ja: "V4", color: "#8d5a2b", colorJa: "茶", place: "第5肋間と左の鎖骨中線の交わる所" },
  V5: { ja: "V5", color: "#2b2a27", colorJa: "黒", place: "V4 と同じ高さの左の前腋窩線" },
  V6: { ja: "V6", color: "#7b3fb0", colorJa: "紫", place: "V4 と同じ高さの左の中腋窩線" },
  R: { ja: "右手", color: "#d32f2f", colorJa: "赤", place: "右の手首" },
  L: { ja: "左手", color: "#f2c200", colorJa: "黄", place: "左の手首" },
  F: { ja: "左足", color: "#2e9d4f", colorJa: "緑", place: "左の足首" },
  N: { ja: "右足（アース）", color: "#2b2a27", colorJa: "黒", place: "右の足首" },
};

/** 電極の位置の問題 */
export function electrodeQuestion(rng: Rng): MotionQuestion {
  const chest: ElectrodeKey[] = ["V1", "V2", "V3", "V4", "V5", "V6"];
  if (rng() < 0.75) {
    const key = pick(rng, chest);
    const { choices, answer } = shuffleIn(rng, ELECTRODES[key].place, chest.map((k) => ELECTRODES[k].place));
    return { prompt: `${key} の電極を貼る所は？`, choices, answer, explain: `${key}（${ELECTRODES[key].colorJa}）は${ELECTRODES[key].place}。${key === "V5" || key === "V6" ? "V5・V6 は肋間をたどらず、V4 の高さのまま横へ。" : key === "V1" || key === "V2" ? "胸骨角（第2肋骨がつく所）から下へ肋間を数えて第4肋間。" : ""}` };
  }
  const key = pick(rng, ["R", "L", "F", "N"] as ElectrodeKey[]);
  const { choices, answer } = shuffleIn(rng, ELECTRODES[key].colorJa, ["赤", "黄", "緑", "黒", "茶", "紫"]);
  return { prompt: `手足の電極で、${ELECTRODES[key].place}につけるのは何色？`, choices, answer, explain: "右手 赤・左手 黄・左足 緑・右足 黒（右足はアース）。" };
}
