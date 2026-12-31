import englishJson from "../../content/osteology/english.json";
import { termById } from "../content";
import { etymOfTerm } from "../etym";
import { shuffle } from "../study";
import { entryOf } from "./catalog";

/**
 * 日英クイズ（#/osteology/english。docs/骨学の学習.md の「日英クイズ」）の、画面を持たない部分。
 * 骨の名前・名前の部品・骨の部位・関節と靱帯の単語帳（content/osteology/english.json）を、日本語と英語で結ぶ。
 * 覚え方のしくみ: 新しい語は見てから問い、日をあけて、4択 → 聞いて選ぶ → 組み立てる → 3Dを見て選ぶ、と手がかりを減らしていく。
 * 結果はこのクイズの記録（db.settings の osteology.english.v1）だけに残し、学んだ語・復習の予定・解いた記録には触れない
 */

/**
 * 問い方: en2ja＝英語を見て日本語を選ぶ、ja2en＝日本語を見て英語を選ぶ、listen＝英語を聞いて日本語を選ぶ、
 * build＝日本語を見て英語の名前を部品から組み立てる、look＝3Dで光った所の英語を選ぶ
 */
export type EnKind = "en2ja" | "ja2en" | "listen" | "build" | "look";
export const KINDS: EnKind[] = ["en2ja", "ja2en", "listen", "build", "look"];
export type EnMode = EnKind | "mix";
export type EnSize = 10 | "all";

/** 覚える1語（共通の語か、名前の部品） */
export interface EnItem {
  id: string;
  ja: string;
  yomi: string;
  en: string;
  jaAlt: string[];
  enAlt: string[];
  /** 名前の部品（part:）だけ */
  part?: { meaning: string; instances: string[]; note?: string };
}

export interface EnDeck {
  id: string;
  shelf: string;
  title: string;
  lead: string;
  /** 「まず覚える」の単語帳 */
  core?: boolean;
  terms: string[];
}

interface PartJson { en: string; ja: string; yomi: string; meaning: string; instances: string[]; alt?: string[]; note?: string }
const data = englishJson as unknown as {
  shelves: { id: string; title: string; note: string }[];
  decks: EnDeck[];
  lessons: Record<string, string>;
  parts: Record<string, PartJson>;
  words: Record<string, string>;
};

export const shelves = data.shelves;
export const decks: EnDeck[] = data.decks;
/** 目次の目印に無い語の3Dを借りるレッスン */
export const placeLessons = data.lessons;

const items = new Map<string, EnItem>();
export function itemOf(id: string): EnItem | undefined {
  const known = items.get(id);
  if (known) return known;
  const part = data.parts[id];
  const term = termById.get(id);
  const item: EnItem | undefined = part
    ? { id, ja: part.ja, yomi: part.yomi, en: part.en, jaAlt: [], enAlt: part.alt ?? [], part: { meaning: part.meaning, instances: part.instances, note: part.note } }
    : term && { id, ja: term.ja, yomi: term.yomi, en: term.en, jaAlt: term.jaAlt ?? [], enAlt: term.enAlt ?? [] };
  if (item) items.set(id, item);
  return item;
}

const deckOfTerm = new Map(decks.flatMap((deck) => deck.terms.map((id) => [id, deck] as const)));
export const deckOf = (id: string): EnDeck | undefined => deckOfTerm.get(id);
/** 単語帳の全部の語（単語帳の順） */
export const allTerms = (): string[] => decks.flatMap((deck) => deck.terms).filter((id) => itemOf(id));

const LESSON = "lesson-";
/** そのレッスンで教えた語のうち、単語帳にある語 */
export function lessonTerms(lessonId: string): string[] {
  const entry = entryOf(lessonId);
  return entry ? [...new Set([...entry.targetIds, ...(entry.names ?? [])])].filter((id) => deckOfTerm.has(id)) : [];
}
export const lessonDeckId = (lessonId: string): string => LESSON + lessonId;

/** 単語帳（lesson-<授業ID> は、そのレッスンで出た語だけの単語帳）。無ければ undefined */
export function deckById(id: string): EnDeck | undefined {
  if (!id.startsWith(LESSON)) return decks.find((deck) => deck.id === id);
  const lessonId = id.slice(LESSON.length);
  const terms = lessonTerms(lessonId);
  return terms.length ? { id, shelf: "lesson", title: entryOf(lessonId)!.title, lead: "このレッスンで出た語", terms } : undefined;
}

// ───── 記録 ─────

export interface EnResult {
  right: number;
  wrong: number;
  /** 最後の答え */
  last: "correct" | "wrong";
  at: string;
}

/**
 * 1語の記録。問い方ごとの結果と、段（stage）・次に出す日（due）。日はこの端末の日付（YYYY-MM-DD）。
 * 段: 0＝まだ、1＝会った、2・3＝覚えはじめ、4・5＝覚えた（会った日のあと、別の日に3回思い出せた）
 */
export type EnTerm = Partial<Record<EnKind, EnResult>> & {
  stage?: number;
  due?: string;
  /** 段を下げた日（同じ日に何度まちがえても、下げるのは1回だけ） */
  down?: string;
};

export interface EnRecord {
  v: 1;
  terms: Record<string, EnTerm>;
  /** 新しい語を出す単語帳（最後に開いて始めた単語帳） */
  deck?: string;
  /** 自分で選ぶ練習の、前回の選択 */
  last?: { mode: EnMode; size: EnSize };
  /** 選択肢をすぐ出す（true なら待たない） */
  quick?: boolean;
}

export interface EnQuestion {
  id: string;
  kind: EnKind;
  /** まちがえたあとの、もう一度の問い（結果の正解数に数えない） */
  again?: true;
}

/** 記録の置き場（db.settings。osteology. で始まるので、この端末だけの設定＝同期・書き出しに入れない。src/db.ts の isDeviceSetting） */
export const ENGLISH_KEY = "osteology.english.v1";
export const STAGE_MAX = 5;
/** この段から「覚えた」 */
export const STAGE_KNOWN = 4;
/** その段になってから、次に出すまでの日数（6つめは、いちばん上の段でまた正解したとき） */
export const INTERVALS = [0, 1, 3, 7, 14, 30, 60];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** この端末の日付 */
export const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + n, 12));
}

export const isMode = (mode: unknown): mode is EnMode => mode === "mix" || KINDS.includes(mode as EnKind);
const isSize = (size: unknown): size is EnSize => size === 10 || size === "all";
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

export const emptyRecord = (): EnRecord => ({ v: 1, terms: {} });

function parseTerm(raw: Record<string, unknown>): EnTerm | null {
  const out: EnTerm = {};
  for (const kind of KINDS) {
    const r = raw[kind] as Partial<EnResult> | undefined;
    if (r && isCount(r.right) && isCount(r.wrong) && (r.last === "correct" || r.last === "wrong") && typeof r.at === "string") {
      out[kind] = { right: r.right, wrong: r.wrong, last: r.last, at: r.at };
    }
  }
  const results = KINDS.flatMap((kind) => out[kind] ?? []);
  if (!results.length) return null;
  if (isCount(raw.stage) && raw.stage >= 1 && raw.stage <= STAGE_MAX && typeof raw.due === "string" && DAY.test(raw.due)) {
    out.stage = raw.stage;
    out.due = raw.due;
    if (typeof raw.down === "string" && DAY.test(raw.down)) out.down = raw.down;
  } else {
    // 段の無い前の形の記録（2026-12-17〜30 の4択だけのクイズ）は「会った」から始め、答えた次の日に出す
    const at = new Date(results.map((r) => r.at).sort().at(-1)!);
    out.stage = 1;
    out.due = Number.isNaN(at.getTime()) ? "2026-12-31" : addDays(dayKey(at), 1);
  }
  return out;
}

/** 保存してある記録を読む（形の崩れた所は捨てる。知らない語の記録も残す＝単語帳から外れても消さない） */
export function parseRecord(value: unknown): EnRecord {
  const out = emptyRecord();
  if (!value || typeof value !== "object") return out;
  const raw = value as { terms?: unknown; last?: unknown; deck?: unknown; quick?: unknown };
  if (raw.terms && typeof raw.terms === "object") {
    for (const [id, term] of Object.entries(raw.terms as Record<string, unknown>)) {
      const kept = term && typeof term === "object" ? parseTerm(term as Record<string, unknown>) : null;
      if (kept) out.terms[id] = kept;
    }
  }
  const last = raw.last as { mode?: unknown; size?: unknown } | undefined;
  if (last && isMode(last.mode) && isSize(last.size)) out.last = { mode: last.mode, size: last.size };
  if (typeof raw.deck === "string" && decks.some((deck) => deck.id === raw.deck)) out.deck = raw.deck;
  if (raw.quick === true) out.quick = true;
  return out;
}

export const stageOf = (record: EnRecord, id: string): number => record.terms[id]?.stage ?? 0;
export const knownCount = (record: EnRecord, ids: string[]): number => ids.filter((id) => stageOf(record, id) >= STAGE_KNOWN).length;
export const metCount = (record: EnRecord, ids: string[]): number => ids.filter((id) => stageOf(record, id) >= 1).length;

/**
 * 1問の答えを記録に足す（元の記録は変えない）。段の動き:
 * 初めて答えた語は「会った」にして、次の日に出す。予定の日が来た語に正解したら1つ上げ、次の日をのばす（予定の前に正解しても上げない）。
 * まちがえたら2つ下げて（会ったより下にはしない）次の日に出す
 */
export function recordAnswer(record: EnRecord, { id, kind }: EnQuestion, correct: boolean, now: Date): EnRecord {
  const before = record.terms[id];
  const result = before?.[kind];
  const today = dayKey(now);
  const next: EnTerm = {
    ...before,
    [kind]: { right: (result?.right ?? 0) + (correct ? 1 : 0), wrong: (result?.wrong ?? 0) + (correct ? 0 : 1), last: correct ? "correct" : "wrong", at: now.toISOString() },
  };
  const stage = before?.stage ?? 0;
  if (!stage) {
    next.stage = 1;
    next.due = addDays(today, 1);
    if (!correct) next.down = today;
  } else if (!correct) {
    if (before?.down !== today) next.stage = Math.max(1, stage - 2);
    next.due = addDays(today, 1);
    next.down = today;
  } else if ((before?.due ?? today) <= today) {
    next.stage = Math.min(STAGE_MAX, stage + 1);
    next.due = addDays(today, stage >= STAGE_MAX ? INTERVALS[STAGE_MAX + 1] : INTERVALS[stage + 1]);
  }
  return { ...record, terms: { ...record.terms, [id]: next } };
}

/** 復習の日が来た語（予定の古い順） */
export function dueTerms(record: EnRecord, ids: string[], today: string): string[] {
  return ids.filter((id) => stageOf(record, id) >= 1 && (record.terms[id].due ?? today) <= today)
    .sort((a, b) => (record.terms[a].due ?? "").localeCompare(record.terms[b].due ?? ""));
}

/** 最後の答えがまちがいのままの問題 */
export const missedQuestions = (record: EnRecord, ids: string[]): EnQuestion[] =>
  ids.flatMap((id) => KINDS.filter((kind) => record.terms[id]?.[kind]?.last === "wrong").map((kind) => ({ id, kind })));

/** 新しい語（今の単語帳から。終わっていれば次の単語帳へ進み、最後まで行ったら初めの単語帳へ戻る） */
export function freshTerms(record: EnRecord, deckId: string | undefined = record.deck): string[] {
  const at = Math.max(0, decks.findIndex((deck) => deck.id === deckId));
  return [...decks.slice(at), ...decks.slice(0, at)].flatMap((deck) => deck.terms).filter((id) => itemOf(id) && !stageOf(record, id));
}

// ───── 今日の分 ─────

export const SESSION_SIZE = 10;
export const FRESH_SIZE = 5;

/** その端末・その語で、使える問い方か（音が出せるか・3Dで見せられるか） */
export interface Can {
  listen: boolean;
  look: (id: string) => boolean;
}

/**
 * 段に合う問い方（上がるほど手がかりを減らす）。使えない問い方は、日本語を見て英語を選ぶに替える
 */
export function kindFor(item: EnItem, stage: number, can: Can, random: () => number = Math.random): EnKind {
  const wanted: EnKind = stage <= 0 ? "en2ja" : stage === 1 ? "ja2en" : stage === 2 ? "listen" : stage === 3 ? "build" : stage === 4 ? "look"
    : (["build", "look", "listen"] as EnKind[])[Math.floor(random() * 3)];
  return usable(item, wanted, can) ? wanted : "ja2en";
}

export const usable = (item: EnItem, kind: EnKind, can: Can): boolean =>
  kind === "listen" ? can.listen : kind === "build" ? !!pieces(item) : kind === "look" ? can.look(item.id) : true;

export interface Session {
  /** 問う前に見る、新しい語 */
  meet: string[];
  questions: EnQuestion[];
}

/**
 * 今日の分: 復習の日が来た語を先に（古い順に10語まで）、空きに新しい語（5語まで）。
 * 新しい語は 英→日 と 日→英 を1回ずつ、間をあけて問う（やさしい向きを先に）
 */
export function planSession(record: EnRecord, due: string[], fresh: string[], can: Can, random: () => number = Math.random): Session {
  const review = due.slice(0, SESSION_SIZE);
  const meet = fresh.slice(0, Math.min(FRESH_SIZE, SESSION_SIZE - review.length));
  const reviews = shuffle(review, random).map((id): EnQuestion => ({ id, kind: kindFor(itemOf(id)!, stageOf(record, id), can, random) }));
  const half = Math.ceil(reviews.length / 2);
  const ask = (kind: EnKind) => meet.map((id): EnQuestion => ({ id, kind }));
  const first = shuffle([...ask("en2ja"), ...reviews.slice(0, half)], random);
  let second = shuffle([...ask("ja2en"), ...reviews.slice(half)], random);
  // 前半の終わりと後半の初めが同じ語なら、後半を1つずらす
  if (second.length > 1 && first.at(-1)?.id === second[0].id) second = [...second.slice(1), second[0]];
  return { meet, questions: [...first, ...second] };
}

/** まちがえた問題を、この回の中でもう一度（3問あと。残りが少なければ最後に）。聞く・組み立てる・3Dは、やさしい形（日→英）に替える */
export function askAgain(rest: EnQuestion[], { id, kind }: EnQuestion): EnQuestion[] {
  const again: EnQuestion = { id, kind: kind === "en2ja" ? "en2ja" : "ja2en", again: true };
  return [...rest.slice(0, 3), again, ...rest.slice(3)];
}

// ───── 自分で選ぶ練習 ─────

/** 出す順の段: 0＝まちがえたまま、1＝まだ答えていない、2＝正解した（前に答えたものから） */
const tier = (result: EnResult | undefined): number => (!result ? 1 : result.last === "wrong" ? 0 : 2);

/**
 * 1回分の問題を選ぶ。まちがえたままの語 → まだ答えていない語 → 正解した語（前に答えた順）。同じ段の中はばらばらに。
 * まぜる（mix）は語ごとに、上の順で先に来る問い方。使えない問い方の語は出さない
 */
export function pickRound(record: EnRecord, ids: string[], mode: EnMode, size: number | "all", can: Can, random: () => number = Math.random): EnQuestion[] {
  const candidates = shuffle(ids, random).flatMap((id) => {
    const item = itemOf(id);
    if (!item) return [];
    const kinds = (mode === "mix" ? shuffle(KINDS, random) : [mode]).filter((kind) => usable(item, kind, can));
    const ranked = kinds.map((kind) => ({ id, kind, result: record.terms[id]?.[kind] }));
    ranked.sort((a, b) => tier(a.result) - tier(b.result) || (a.result?.at ?? "").localeCompare(b.result?.at ?? ""));
    return ranked.slice(0, 1);
  });
  candidates.sort((a, b) => tier(a.result) - tier(b.result) || (tier(a.result) === 2 ? a.result!.at.localeCompare(b.result!.at) : 0));
  const count = size === "all" ? candidates.length : Math.min(size, candidates.length);
  return shuffle(candidates.slice(0, count).map(({ id, kind }) => ({ id, kind })), random);
}

/** ペア合わせの1面（日本語も英語も重ならない語を count 組まで） */
export function pickPairs(ids: string[], count: number, random: () => number = Math.random): string[] {
  const ja = new Set<string>(), en = new Set<string>();
  const out: string[] = [];
  for (const id of shuffle(ids, random)) {
    const item = itemOf(id);
    if (!item || out.length >= count || ja.has(item.ja) || en.has(item.en)) continue;
    ja.add(item.ja);
    en.add(item.en);
    out.push(id);
  }
  return out;
}

// ───── 選択肢 ─────

/** 選択肢が英語か（日本語を選ぶ問い方は false） */
export const choosesEnglish = (kind: EnKind): boolean => kind === "ja2en" || kind === "look" || kind === "build";
export const shownName = (item: EnItem, kind: EnKind): string => (choosesEnglish(kind) ? item.en : item.ja);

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

/** まちがいの選択肢を選ぶ語（骨は骨から、名前の部品は部品から、部位と関節はその2つから） */
const poolOf = (id: string): string[] => {
  const shelf = deckOfTerm.get(id)?.shelf;
  return decks.filter((deck) => (shelf === "marks" || shelf === "joints" ? deck.shelf === "marks" || deck.shelf === "joints" : deck.shelf === shelf)).flatMap((deck) => deck.terms);
};

const lower = (names: string[]) => names.map((name) => name.toLowerCase());

/** まぎらわしい語（名前の似た語と、同じ単語帳の語を先に）。同じ名前・別名が重なる語は、どちらも正しく読めてしまうので除く */
function rivals(item: EnItem, random: () => number): EnItem[] {
  const own = lower([item.ja, item.en, ...item.jaAlt, ...item.enAlt]);
  const scored = poolOf(item.id).flatMap((id) => {
    const other = itemOf(id);
    if (!other || id === item.id || lower([other.ja, other.en, ...other.jaAlt, ...other.enAlt]).some((name) => own.includes(name))) return [];
    const like = Math.max(likeness(item.en, other.en), likeness(item.ja, other.ja));
    return [{ other, score: like + (deckOfTerm.get(id) === deckOfTerm.get(item.id) ? 0.35 : 0) + random() * 0.35 }];
  });
  return scored.sort((a, b) => b.score - a.score).map(({ other }) => other);
}

/** 4択の選択肢（正解を含めて4つ、並びはばらばら） */
export function choicesFor(question: EnQuestion, random: () => number = Math.random): string[] {
  const item = itemOf(question.id)!;
  const names = new Set([shownName(item, question.kind)]);
  const picked: string[] = [];
  for (const other of rivals(item, random)) {
    if (picked.length >= 3) break;
    const name = shownName(other, question.kind);
    if (names.has(name)) continue;
    names.add(name);
    picked.push(other.id);
  }
  return shuffle([question.id, ...picked], random);
}

// ───── 組み立てる ─────

/** 対になる言葉（組み立てるときに、必ずまぎれさせる） */
const OPPOSITES: [string, string][] = [
  ["superior", "inferior"], ["anterior", "posterior"], ["medial", "lateral"], ["greater", "lesser"], ["proximal", "distal"], ["internal", "external"],
  ["tubercle", "tuberosity"], ["condyle", "epicondyle"], ["radial", "ulnar"], ["tibial", "fibular"], ["foramen", "fissure"], ["fossa", "notch"], ["groove", "crest"],
  ["process", "spine"], ["head", "neck"], ["base", "apex"], ["ligament", "joint"], ["femur", "humerus"], ["tibia", "fibula"], ["radius", "ulna"],
  ["maxilla", "mandible"], ["acetabular", "glenoid"], ["supraglenoid", "infraglenoid"], ["supraspinous", "infraspinous"], ["median", "transverse"],
];
const opposite = (word: string): string[] => OPPOSITES.flatMap(([a, b]) => (a === word ? [b] : b === word ? [a] : []));
const SMALL = new Set(["of", "for"]);

/**
 * 組み立てる部品。2語以上の名前は単語ごと、1語の名前は「語源で単語」の部品（neuro・cranium）。
 * 分けられない名前（femur）は null
 */
export function pieces(item: EnItem): string[] | null {
  const words = item.en.split(/\s+/);
  if (words.length > 1) return words;
  const etym = item.part ? undefined : etymOfTerm(item.id);
  return etym && etym.parts.length > 1 && etym.word.toLowerCase() === item.en.toLowerCase() && etym.parts.map((part) => part.text).join("").toLowerCase() === item.en.toLowerCase()
    ? etym.parts.map((part) => part.text) : null;
}

/** 組み立てる問題の札（正解の部品と、まぎらわしい部品。全部で9枚まで） */
export function tilesFor(item: EnItem, random: () => number = Math.random): string[] {
  const answer = pieces(item)!;
  const single = !item.en.includes(" ");
  const taken = new Set(lower([...answer, ...item.enAlt.flatMap((alt) => alt.split(/\s+/))]));
  const extra: string[] = [];
  const want = Math.max(2, Math.min(4, 7 - answer.length));
  const others = rivals(item, random).slice(0, 12).flatMap((other) => (single === !other.en.includes(" ") ? pieces(other) ?? [] : []));
  // 1語の名前は、部品に分けられる語が少ないので、部品の辞書からも足す
  const spare = single ? ["osteo", "chondro", "costo", "cranium", "epi", "sub", "inter"] : ["process", "fossa", "tubercle", "notch"];
  for (const word of [...answer.flatMap((word) => opposite(word.toLowerCase())), ...others, ...spare]) {
    if (extra.length >= want) break;
    const key = word.toLowerCase();
    if (taken.has(key) || SMALL.has(key)) continue;
    taken.add(key);
    extra.push(word);
  }
  return shuffle([...answer, ...extra], random);
}

/** 組み立てた名前が正しいか（別名の並びでもよい。大文字・小文字は区別しない） */
export function isBuilt(item: EnItem, picked: string[]): boolean {
  const text = picked.join("").toLowerCase();
  return !!text && [item.en, ...item.enAlt].some((name) => name.replace(/\s+/g, "").toLowerCase() === text);
}

/** 英語の名前を、単語ごとの意味に分ける（mastoid＝乳の形の、process＝突起）。1語の名前と部品には出さない */
export function glossOf(item: EnItem): { word: string; meaning: string }[] {
  const words = item.en.split(/\s+/);
  if (item.part || words.length < 2) return [];
  return words.flatMap((word) => {
    const meaning = data.words[word.toLowerCase()];
    return meaning ? [{ word, meaning }] : [];
  });
}
