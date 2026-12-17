import { termById, type Term } from "../content";
import { shuffle } from "../study";
import { guideGroups } from "./guide";

/**
 * 骨の名前の日英クイズ（#/osteology/english。docs/骨学の学習.md の「骨の名前の日英クイズ」）の、画面を持たない部分。
 * 骨の説明の一覧と同じ骨（content/osteology/bone-guide.json の groups）を、日本語→英語・英語→日本語の4択で問う。
 * 結果はこのクイズの記録（db.settings の osteology.english.v1）だけに残し、学んだ語・復習の予定・解いた記録には触れない
 */

/** 問い方: ja2en＝日本語の名前を見て英語を選ぶ、en2ja＝英語の名前を見て日本語を選ぶ */
export type EnDir = "ja2en" | "en2ja";
/** 出す向き（mix は骨ごとに、まだ弱い向きを選ぶ） */
export type EnMode = EnDir | "mix";
/** 1回に出す数（all は範囲の全部） */
export type EnSize = 10 | "all";

export interface EnResult {
  right: number;
  wrong: number;
  /** 最後の答え */
  last: "correct" | "wrong";
  at: string;
}

export interface EnRecord {
  v: 1;
  terms: Record<string, Partial<Record<EnDir, EnResult>>>;
  /** 前回選んだ範囲・向き・数（次に開いたときの初めの選択） */
  last?: { range: string; mode: EnMode; size: EnSize };
}

export interface EnQuestion {
  id: string;
  dir: EnDir;
}

/** 記録の置き場（db.settings。osteology. で始まるので、この端末だけの設定＝同期・書き出しに入れない。src/db.ts の isDeviceSetting） */
export const ENGLISH_KEY = "osteology.english.v1";

export const DIRS: EnDir[] = ["ja2en", "en2ja"];
export const ALL_RANGE = "all";
export const SIZE_DEFAULT = 10;

/** 範囲の骨（all は一覧の全部。一覧の順。語の無い ID は除く） */
export function quizBones(range: string): string[] {
  const groups = range === ALL_RANGE ? guideGroups : guideGroups.filter((group) => group.id === range);
  return groups.flatMap((group) => group.bones).filter((id) => termById.has(id));
}

export const isRange = (range: unknown): range is string => range === ALL_RANGE || guideGroups.some((group) => group.id === range);
const isMode = (mode: unknown): mode is EnMode => mode === "ja2en" || mode === "en2ja" || mode === "mix";
const isSize = (size: unknown): size is EnSize => size === 10 || size === "all";

export const emptyRecord = (): EnRecord => ({ v: 1, terms: {} });

/** 保存してある記録を読む（形の崩れた所は捨てる。知らない骨の記録も残す＝一覧から外れても消さない） */
export function parseRecord(value: unknown): EnRecord {
  const out = emptyRecord();
  if (!value || typeof value !== "object") return out;
  const raw = value as { terms?: unknown; last?: unknown };
  if (raw.terms && typeof raw.terms === "object") {
    for (const [id, dirs] of Object.entries(raw.terms as Record<string, unknown>)) {
      if (!dirs || typeof dirs !== "object") continue;
      const kept: Partial<Record<EnDir, EnResult>> = {};
      for (const dir of DIRS) {
        const r = (dirs as Record<string, unknown>)[dir] as Partial<EnResult> | undefined;
        if (r && Number.isInteger(r.right) && Number.isInteger(r.wrong) && (r.last === "correct" || r.last === "wrong") && typeof r.at === "string") {
          kept[dir] = { right: r.right!, wrong: r.wrong!, last: r.last, at: r.at };
        }
      }
      if (Object.keys(kept).length) out.terms[id] = kept;
    }
  }
  const last = raw.last as EnRecord["last"] | undefined;
  if (last && isRange(last.range) && isMode(last.mode) && isSize(last.size)) out.last = { range: last.range, mode: last.mode, size: last.size };
  return out;
}

/** 1問の答えを記録に足す（元の記録は変えない） */
export function recordAnswer(record: EnRecord, { id, dir }: EnQuestion, correct: boolean, at: Date): EnRecord {
  const before = record.terms[id]?.[dir];
  const next: EnResult = {
    right: (before?.right ?? 0) + (correct ? 1 : 0),
    wrong: (before?.wrong ?? 0) + (correct ? 0 : 1),
    last: correct ? "correct" : "wrong",
    at: at.toISOString(),
  };
  return { ...record, terms: { ...record.terms, [id]: { ...record.terms[id], [dir]: next } } };
}

/** その向きで、最後の答えが正解の骨の数 */
export const knownCount = (record: EnRecord, ids: string[], dir: EnDir): number => ids.filter((id) => record.terms[id]?.[dir]?.last === "correct").length;

/** 最後の答えがまちがいのままの問題（一覧の順。向きを指定すればその向きだけ） */
export function missedQuestions(record: EnRecord, ids: string[], mode: EnMode = "mix"): EnQuestion[] {
  const dirs = mode === "mix" ? DIRS : [mode];
  return ids.flatMap((id) => dirs.filter((dir) => record.terms[id]?.[dir]?.last === "wrong").map((dir) => ({ id, dir })));
}

/** 出す順の段: 0＝まちがえたまま、1＝まだ答えていない、2＝正解した（前に答えたものから） */
const tier = (result: EnResult | undefined): number => (!result ? 1 : result.last === "wrong" ? 0 : 2);

/**
 * 1回分の問題を選ぶ。まちがえたままの骨 → まだ答えていない骨 → 正解した骨（前に答えた順）。同じ段の中はばらばらに。
 * まぜる（mix）は骨ごとに、上の順で先に来る向き（同じなら、ばらばら）。選んだ問題の並びもばらばらにする
 */
export function pickRound(record: EnRecord, ids: string[], mode: EnMode, size: number | "all", random: () => number = Math.random): EnQuestion[] {
  const candidates = shuffle(ids, random).map((id) => {
    const dirs = mode === "mix" ? shuffle(DIRS, random) : [mode];
    const ranked = dirs.map((dir) => ({ id, dir, result: record.terms[id]?.[dir] }));
    ranked.sort((a, b) => tier(a.result) - tier(b.result) || (a.result?.at ?? "").localeCompare(b.result?.at ?? ""));
    return ranked[0];
  });
  candidates.sort((a, b) => tier(a.result) - tier(b.result) || (tier(a.result) === 2 ? a.result!.at.localeCompare(b.result!.at) : 0));
  const count = size === "all" ? candidates.length : Math.min(size, candidates.length);
  return shuffle(candidates.slice(0, count).map(({ id, dir }) => ({ id, dir })), random);
}

/** 選択肢に出す名前（日→英は英語、英→日は日本語） */
export const shownName = (term: Term, dir: EnDir): string => (dir === "ja2en" ? term.en : term.ja);

/**
 * 名前の似かた（文字の2つ組の重なり。0〜1）。英語は大文字小文字と空白、日本語は「骨」と区別の括弧（「（手）」など）を除いて比べる
 * （括弧を残すと、舟状骨（手）が舟状骨（足）より指骨（手）に似てしまう）
 */
export function likeness(a: string, b: string): number {
  const pairs = (text: string) => {
    const s = text.toLowerCase().replace(/（[^）]*）|\s+|骨/g, "");
    const out: string[] = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  };
  const x = pairs(a), y = pairs(b);
  if (!x.length || !y.length) return 0;
  const rest = [...y];
  let shared = 0;
  for (const pair of x) {
    const at = rest.indexOf(pair);
    if (at >= 0) {
      shared++;
      rest.splice(at, 1);
    }
  }
  return (2 * shared) / (x.length + y.length);
}

/** もう一方の向き（問う側の言葉で名前を出す） */
const otherDir = (dir: EnDir): EnDir => (dir === "ja2en" ? "en2ja" : "ja2en");

/** その骨の地域（一覧の groups の ID） */
const groupOf = new Map(guideGroups.flatMap((group) => group.bones.map((id) => [id, group.id] as const)));

/**
 * 4択の選択肢（正解を含めて4つ、並びはばらばら）。まちがいの3つは一覧の全部の骨から、
 * 名前の似た骨（metacarpals と metatarsals、舟状骨（手）と舟状骨（足）など。選ぶ側と問う側の言葉のうち、より似ているほうで比べる）と
 * 同じ地域の骨を先に、少しずつばらつかせて選ぶ。
 * 正解と同じ名前・正解の別名と同じ名前の骨は選ばない（どちらも正しく読めてしまうので）
 */
export function choicesFor(question: EnQuestion, random: () => number = Math.random): string[] {
  const term = termById.get(question.id)!;
  const own = shownName(term, question.dir);
  const alts = new Set((question.dir === "ja2en" ? term.enAlt ?? [] : term.jaAlt ?? []).map((name) => name.toLowerCase()));
  const pool = quizBones(ALL_RANGE).filter((id) => id !== question.id).flatMap((id) => {
    const other = termById.get(id)!;
    const name = shownName(other, question.dir);
    const otherAlts = (question.dir === "ja2en" ? other.enAlt ?? [] : other.jaAlt ?? []).map((alt) => alt.toLowerCase());
    if (name === own || alts.has(name.toLowerCase()) || otherAlts.includes(own.toLowerCase())) return [];
    const like = Math.max(likeness(own, name), likeness(shownName(term, otherDir(question.dir)), shownName(other, otherDir(question.dir))));
    const score = like + (groupOf.get(id) === groupOf.get(question.id) ? 0.35 : 0) + random() * 0.35;
    return [{ id, name, score }];
  });
  pool.sort((a, b) => b.score - a.score);
  const picked: string[] = [];
  const names = new Set([own]);
  for (const item of pool) {
    if (picked.length >= 3) break;
    if (names.has(item.name)) continue;
    names.add(item.name);
    picked.push(item.id);
  }
  return shuffle([question.id, ...picked], random);
}
