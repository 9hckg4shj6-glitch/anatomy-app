import { db, nowIso } from "./db";
import { LIVE_SPECS, liveSpecById, type LiveSpec } from "./ecg-live";
import type { Rng } from "./motion-quiz";

/**
 * 心電図モニターの「名前を当てる練習」（#/ecg/drill、docs/心電図の追加.md）の計算。画面は src/ui/ecg-monitor.ts の monitorScene（drill）。
 * 市販のアプリ（SkillStat の Six Second ECG の Play・心電図シミュレーターのチャレンジ）と同じく、名前を隠した実際の記録を流して4択で当てる。
 * 研究（Hatala ら 2003 の混ぜた練習・Krasne ら 2020 の PALM・2023 年の間をおいた小テスト）にならい、
 * - いろいろな状態を混ぜて出す（同じまとまりから続けて出さない）
 * - まちがえたものは RETRY_AFTER 問あとにもう一度出す（その回の中で）
 * - まちがえやすいもの・まだ出ていないものほど出やすく、続けて当たっているものは出にくく（回をまたいで、記録から）
 * - まちがいの選択肢には、前に取りちがえた組と同じまとまりのものを入れる（見分ける練習）
 */

/** db.settings のキー（同期する） */
export const DRILL_KEY = "ecgDrill";
/** 1回の問題の数 */
export const DRILL_COUNT = 10;
/** まちがえた見本を、何問あとにもう一度出すか */
export const RETRY_AFTER = 3;

export interface DrillItem {
  seen: number;
  right: number;
  /** 続けて当たった数（まちがえると 0） */
  streak: number;
  last: string | null;
}

export interface DrillRecord {
  items: Record<string, DrillItem>;
  /** 取りちがえ: "正しい ID>選んだ ID" → 回数 */
  confusions: Record<string, number>;
  /** 終えた回（新しいものから 20 回まで） */
  sessions: { at: string; right: number; total: number; detail: boolean }[];
}

export const emptyRecord = (): DrillRecord => ({ items: {}, confusions: {}, sessions: [] });

export async function loadDrill(): Promise<DrillRecord> {
  const value = (await db.settings.get(DRILL_KEY))?.value as Partial<DrillRecord> | undefined;
  return { ...emptyRecord(), ...(value ?? {}) };
}

export async function saveDrill(record: DrillRecord): Promise<void> {
  await db.settings.put({ key: DRILL_KEY, value: record, updatedAt: nowIso() });
}

/** 出す見本: やさしく は大事な 14、くわしく は全部 */
export const drillPool = (detail: boolean): LiveSpec[] => LIVE_SPECS.filter((spec) => detail || spec.easy);

/** 出やすさ: まだ出ていないもの・まちがえやすいものほど大きく、3回続けて当たっているものは小さく */
export function weightOf(item: DrillItem | undefined): number {
  if (!item || item.seen === 0) return 3;
  const miss = 1 - item.right / item.seen;
  return Math.max(0.3, (1 + 3 * miss) * (item.streak >= 3 ? 0.4 : 1));
}

function weighted<T>(rng: Rng, list: T[], weight: (x: T) => number): T {
  const total = list.reduce((sum, x) => sum + weight(x), 0);
  let at = rng() * total;
  for (const x of list) {
    at -= weight(x);
    if (at <= 0) return x;
  }
  return list[list.length - 1];
}

/**
 * 次の見本（asked はその回にもう出した ID。古いものから）。その回にまだ出ていないもの・直前と別のまとまりのものから選ぶ
 * （まちがえたもののもう一度は DrillSession が別に出す）。足りなくなったら決まりを1つずつゆるめる
 */
export function pickSpec(rng: Rng, pool: LiveSpec[], record: DrillRecord, asked: string[]): LiveSpec {
  const last = liveSpecById.get(asked[asked.length - 1] ?? "");
  const tries = [
    (spec: LiveSpec) => !asked.includes(spec.id) && spec.group !== last?.group,
    (spec: LiveSpec) => !asked.includes(spec.id),
    (spec: LiveSpec) => !asked.slice(-2).includes(spec.id) && spec.group !== last?.group,
    (spec: LiveSpec) => spec.id !== last?.id,
  ];
  for (const ok of tries) {
    const list = pool.filter(ok);
    if (list.length) return weighted(rng, list, (spec) => weightOf(record.items[spec.id]));
  }
  return weighted(rng, pool, (spec) => weightOf(record.items[spec.id]));
}

/** 4択: 正しい名前と、前に取りちがえたもの・同じまとまりのもの・ほかのまとまりのもの */
export function drillChoices(rng: Rng, spec: LiveSpec, pool: LiveSpec[], record: DrillRecord): { choices: LiveSpec[]; answer: number } {
  const others = pool.filter((s) => s.id !== spec.id);
  const take = (list: LiveSpec[]) => list.splice(Math.floor(rng() * list.length) % list.length, 1)[0];
  const wrong: LiveSpec[] = [];
  // 前に取りちがえた組（多いものから1つ）
  const confused = others
    .map((s) => ({ s, n: (record.confusions[`${spec.id}>${s.id}`] ?? 0) + (record.confusions[`${s.id}>${spec.id}`] ?? 0) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  if (confused.length) wrong.push(confused[0].s);
  const near = others.filter((s) => s.group === spec.group && !wrong.includes(s));
  while (wrong.length < 2 && near.length) wrong.push(take(near));
  const far = others.filter((s) => !wrong.includes(s));
  while (wrong.length < 3 && far.length) wrong.push(take(far));
  const answer = Math.floor(rng() * (wrong.length + 1)) % (wrong.length + 1);
  const choices = [...wrong];
  choices.splice(answer, 0, spec);
  return { choices, answer };
}

/** 答えを記録に足す（新しい記録を返す） */
export function answerDrill(record: DrillRecord, spec: LiveSpec, chosen: LiveSpec, at = nowIso()): DrillRecord {
  const right = chosen.id === spec.id;
  const before = record.items[spec.id] ?? { seen: 0, right: 0, streak: 0, last: null };
  const items = { ...record.items, [spec.id]: { seen: before.seen + 1, right: before.right + (right ? 1 : 0), streak: right ? before.streak + 1 : 0, last: at } };
  const confusions = { ...record.confusions };
  if (!right) confusions[`${spec.id}>${chosen.id}`] = (confusions[`${spec.id}>${chosen.id}`] ?? 0) + 1;
  return { ...record, items, confusions };
}

/** 1回分（DRILL_COUNT 問）の進み方。まちがえたものは RETRY_AFTER 問あとにもう一度（1回だけ） */
export class DrillSession {
  readonly asked: string[] = [];
  readonly results: { id: string; chosen: string; right: boolean; retry: boolean }[] = [];
  private readonly retries: { id: string; at: number }[] = [];

  constructor(readonly pool: LiveSpec[], readonly count = DRILL_COUNT) {}

  get index(): number {
    return this.asked.length;
  }

  get done(): boolean {
    return this.results.length >= this.count;
  }

  get right(): number {
    return this.results.filter((r) => r.right).length;
  }

  /** 次の問題の見本（もう一度の番が来ていればそれ） */
  next(rng: Rng, record: DrillRecord): { spec: LiveSpec; retry: boolean } {
    const due = this.retries.findIndex((r) => r.at <= this.index && this.asked[this.asked.length - 1] !== r.id);
    if (due >= 0) {
      const [r] = this.retries.splice(due, 1);
      this.asked.push(r.id);
      return { spec: liveSpecById.get(r.id)!, retry: true };
    }
    const spec = pickSpec(rng, this.pool, record, this.asked);
    this.asked.push(spec.id);
    return { spec, retry: false };
  }

  answer(spec: LiveSpec, chosen: LiveSpec, retry: boolean): boolean {
    const right = spec.id === chosen.id;
    this.results.push({ id: spec.id, chosen: chosen.id, right, retry });
    if (!right && !retry && this.index + RETRY_AFTER <= this.count) this.retries.push({ id: spec.id, at: this.index + RETRY_AFTER - 1 });
    return right;
  }
}

/** よく取りちがえる組（多いものから） */
export function topConfusions(record: DrillRecord, limit = 3): { spec: LiveSpec; chosen: LiveSpec; count: number }[] {
  return Object.entries(record.confusions)
    .map(([key, count]) => {
      const [a, b] = key.split(">");
      return { spec: liveSpecById.get(a)!, chosen: liveSpecById.get(b)!, count };
    })
    .filter((x) => x.spec && x.chosen)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
