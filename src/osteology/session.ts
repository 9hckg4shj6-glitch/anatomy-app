import { checksOf, stepTargets } from "./catalog";
import type { Check, Lesson, PracticeBank, QuestionStep, Step, StepView } from "./types";

/**
 * 骨学の学習の進み具合（1つの授業ごと。端末の db.settings に osteology.progress.v1.<授業ID> で保存。src/osteology/progress.ts）。
 * ここは画面と保存から切り離した、純粋な移り変わり（tests/osteology-session.test.ts）。
 * 「見た」「自分で答えた」「通常の復習に入れた」を分けて持つ（docs/骨学の学習.md「記録の境界」）
 */

/** 1回の答え。outcome の sample は「見本を見る」で答えを見たもの。assisted はヒントを見てから答えたもの */
export interface Attempt {
  outcome: "correct" | "wrong" | "sample";
  assisted: boolean;
  /** まちがえて選んだ（タップした）所の語ID（決められなかったら null） */
  picked?: string | null;
  view?: StepView;
  at: string;
  /** 答え合わせの直後に「自分で指し直す」で答えたもの（元の誤答・ヒントありの答えの指し直し。講座の中だけ） */
  retry?: boolean;
}

/** 初めの答え。registered は通常の復習（FSRS）に入れたか */
export interface FirstResult extends Attempt {
  registered: boolean;
}

/** 目印ごとの講座の中の記録（翌日以降の見直しに使う） */
export interface TermRecord {
  firstCheckedAt: string;
  lastPracticedAt: string;
  /** 最後に自力で正解したか */
  lastSelf: boolean;
  /** 初めて確かめた日より後の日に、自力で正解したか（講座の中の見直しを終えた印） */
  confirmedLater: boolean;
}

export interface Progress {
  schemaVersion: 1;
  lessonId: string;
  revision: number;
  currentStepId: string;
  /** 思い出す節の中で解いている問題（無ければ null） */
  currentCheckId: string | null;
  visitedStepIds: string[];
  firstResults: Record<string, FirstResult>;
  /** 問題ごとの最後の練習の答え（初めの答えは書きかえない） */
  practiceResults: Record<string, Attempt>;
  terms: Record<string, TermRecord>;
  /** 向きを確かめる節の答え（講座の中だけ） */
  orient: { correct: boolean; at: string } | null;
  /** 問いの節（初めての骨学）の初めの答え。節の ID ごと（講座の中だけ。2回目からは書きかえない） */
  answers: Record<string, QuestionAnswer>;
  /** 答える前に使ったヒント（読み直しても自力の答えに戻さない） */
  pending: { checkId: string; hints: number } | null;
  /** 追加練習の記録（問題集の ID ごと。前からある記録には無い＝空として読む） */
  bank?: Record<string, BankRecord>;
  /** 全範囲から復習の今の問題（総まとめの記録だけ。答えは元の授業の記録に残す。前からある記録には無い） */
  range?: RangeRecord | null;
  completedAt: string | null;
  updatedAt: string;
}

/** 追加練習の問題ごとの最後の答え。tries は答えた回数、everSelf は一度でも自力で正解したか（その向きを確かめた印） */
export interface BankResult extends Attempt {
  tries: number;
  everSelf: boolean;
}

/** 追加練習の記録。current は今の練習の問題（読み直しても同じ並び。done は答えた問題） */
export interface BankRecord {
  results: Record<string, BankResult>;
  current: { ids: string[]; done: string[]; startedAt: string } | null;
}

/** 全範囲から復習で出す1問（どの授業の、初回の問題か追加の練習の問題か） */
export interface RangePick {
  lessonId: string;
  checkId: string;
  bank: boolean;
}

/** 全範囲から復習の今の問題（読み直しても同じ並び。done は答えた問題の rangeKey） */
export interface RangeRecord {
  picks: RangePick[];
  done: string[];
  startedAt: string;
}

export const rangeKey = (pick: RangePick): string => `${pick.lessonId}:${pick.checkId}`;

/** 問いの節の答え。sample は「答えを見る」で見たもの */
export interface QuestionAnswer {
  outcome: "correct" | "wrong" | "sample";
  at: string;
}

export function newProgress(lesson: Lesson, now: Date): Progress {
  return {
    schemaVersion: 1, lessonId: lesson.id, revision: lesson.revision, currentStepId: lesson.steps[0].id, currentCheckId: null,
    visitedStepIds: [], firstResults: {}, practiceResults: {}, terms: {}, orient: null, answers: {}, pending: null, completedAt: null, updatedAt: now.toISOString(),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * 保存した値を読む。形がちがえば null（壊れた講座の記録は捨てるだけで、通常の記録には触れない）。
 * 版（revision）が上がっていたら、確認の答えは正解が変わった恐れがあるので消し、見た節と目印の記録は残す。
 * 消えた節にいたら、まだ見ていない最初の節（無ければ最初の節）へ
 */
export function parseProgress(value: unknown, lesson: Lesson, now: Date): Progress | null {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.lessonId !== lesson.id || typeof value.currentStepId !== "string"
    || !Array.isArray(value.visitedStepIds) || !isRecord(value.firstResults) || !isRecord(value.practiceResults) || !isRecord(value.terms)) return null;
  const stepIds = new Set(lesson.steps.map((step) => step.id));
  const checkIds = new Set(lesson.checks.map((check) => check.id));
  const progress: Progress = {
    ...newProgress(lesson, now),
    ...(value as unknown as Progress),
    visitedStepIds: (value.visitedStepIds as unknown[]).filter((id): id is string => typeof id === "string" && stepIds.has(id)),
  };
  if (progress.revision !== lesson.revision) {
    Object.assign(progress, { revision: lesson.revision, firstResults: {}, practiceResults: {}, pending: null, currentCheckId: null, completedAt: null, orient: null, answers: {} });
  }
  // 問いの節の答え（前からある記録には無い）。今ある問いの節の、形の合うものだけ
  const questions = new Set(lesson.steps.filter((step) => step.kind === "question").map((step) => step.id));
  progress.answers = Object.fromEntries(Object.entries(isRecord(progress.answers) ? progress.answers : {})
    .filter(([id, value]) => questions.has(id) && isRecord(value) && ["correct", "wrong", "sample"].includes(value.outcome as string) && typeof value.at === "string"));
  progress.firstResults = Object.fromEntries(Object.entries(progress.firstResults).filter(([id]) => checkIds.has(id)));
  progress.practiceResults = Object.fromEntries(Object.entries(progress.practiceResults).filter(([id]) => checkIds.has(id)));
  progress.bank = parseBank(progress.bank, lesson.practiceBank);
  progress.range = lesson.range ? parseRange(progress.range) : null;
  const bankIds = new Set((lesson.practiceBank?.checks ?? []).map((check) => check.id));
  if (progress.currentCheckId && !checkIds.has(progress.currentCheckId)) progress.currentCheckId = null;
  if (progress.pending && !checkIds.has(progress.pending.checkId) && !bankIds.has(progress.pending.checkId)) progress.pending = null;
  if (!stepIds.has(progress.currentStepId)) {
    progress.currentStepId = (lesson.steps.find((step) => !progress.visitedStepIds.includes(step.id)) ?? lesson.steps[0]).id;
    progress.currentCheckId = null;
  }
  return progress;
}

/**
 * 追加練習の記録を読む（形の合わないものは捨てる。今の問題集にない問題は除く。版が上がっても消さない＝初回の確認とは別の記録）
 */
function parseBank(value: unknown, bank: PracticeBank | undefined): Record<string, BankRecord> {
  if (!bank || !isRecord(value) || !isRecord(value[bank.id])) return {};
  const raw = value[bank.id] as Record<string, unknown>;
  const ids = new Set(bank.checks.map((check) => check.id));
  const results = Object.fromEntries(Object.entries(isRecord(raw.results) ? raw.results : {}).filter(([id, r]) => ids.has(id) && isRecord(r)
    && ["correct", "wrong", "sample"].includes(r.outcome as string) && typeof r.at === "string" && typeof r.tries === "number")) as Record<string, BankResult>;
  const cur = isRecord(raw.current) && Array.isArray(raw.current.ids) && Array.isArray(raw.current.done) && typeof raw.current.startedAt === "string" ? raw.current : null;
  const current = cur ? { ids: (cur.ids as unknown[]).filter((id): id is string => typeof id === "string" && ids.has(id)), done: (cur.done as unknown[]).filter((id): id is string => typeof id === "string" && ids.has(id)), startedAt: cur.startedAt as string } : null;
  return { [bank.id]: { results, current: current?.ids.length ? current : null } };
}

export const stepById = (lesson: Lesson, id: string): Step | undefined => lesson.steps.find((step) => step.id === id);
export const stepNumber = (lesson: Lesson, id: string): number => lesson.steps.findIndex((step) => step.id === id) + 1;

export function nextStepId(lesson: Lesson, id: string): string | null {
  const i = lesson.steps.findIndex((step) => step.id === id);
  return lesson.steps[i + 1]?.id ?? null;
}

export function prevStepId(lesson: Lesson, id: string): string | null {
  const i = lesson.steps.findIndex((step) => step.id === id);
  return i > 0 ? lesson.steps[i - 1].id : null;
}

/** 節を開いた（開けたときに保存する）。まとめの節に着いたら終えた日時を残す（ヒントや見本を使っても終えたことにする） */
export function visit(lesson: Lesson, progress: Progress, stepId: string, now: Date): Progress {
  const step = stepById(lesson, stepId);
  if (!step) return progress;
  const at = now.toISOString();
  return {
    ...progress,
    currentStepId: stepId,
    currentCheckId: step.kind === "recall" ? progress.currentCheckId : null,
    visitedStepIds: progress.visitedStepIds.includes(stepId) ? progress.visitedStepIds : [...progress.visitedStepIds, stepId],
    completedAt: step.kind === "wrap" ? (progress.completedAt ?? at) : progress.completedAt,
    updatedAt: at,
  };
}

/** 問いの節に答えた（初めの答えだけを残す。もう答えていれば変えない） */
export function answerQuestion(progress: Progress, stepId: string, outcome: QuestionAnswer["outcome"], now: Date): Progress {
  if (progress.answers[stepId]) return progress;
  const at = now.toISOString();
  return { ...progress, answers: { ...progress.answers, [stepId]: { outcome, at } }, updatedAt: at };
}

/** 問いの節の結果（まとめの一覧。答えていない問いは none） */
export function questionResults(lesson: Lesson, progress: Progress): { step: QuestionStep; result: ResultKind }[] {
  return lesson.steps.filter((step): step is QuestionStep => step.kind === "question").map((step) => {
    const answer = progress.answers[step.id];
    return { step, result: !answer ? "none" : answer.outcome === "correct" ? "self" : answer.outcome === "sample" ? "sample" : "unsure" };
  });
}

/** 思い出す節で、次に出す問題（まだ初めの答えの無いもの。全部答えたら null） */
export function nextCheck(lesson: Lesson, progress: Progress): Check | null {
  return checksOf(lesson).find((check) => !progress.firstResults[check.id]) ?? null;
}

/** 解いている問題を覚える（読み直したら同じ問題から） */
export function startCheck(progress: Progress, checkId: string, now: Date): Progress {
  return { ...progress, currentCheckId: checkId, updatedAt: now.toISOString() };
}

/** ヒントを1つ見た（答える前）。その問題の答えは補助ありになる */
export function useHint(progress: Progress, checkId: string, now: Date): Progress {
  const hints = progress.pending?.checkId === checkId ? progress.pending.hints + 1 : 1;
  return { ...progress, pending: { checkId, hints }, updatedAt: now.toISOString() };
}

/** 答える前にヒントを使ったか（読み直したあとも） */
export const hintsUsed = (progress: Progress, checkId: string): number => (progress.pending?.checkId === checkId ? progress.pending.hints : 0);

/** 自力の答えか（ヒント・見本なしの答え） */
export const selfAnswer = (attempt: Pick<Attempt, "outcome" | "assisted">): boolean => attempt.outcome !== "sample" && !attempt.assisted;

/**
 * 答えを残す。思い出す節（mode が recall）でその問題の初めての答えなら firstResults（registered は呼ぶ側が通常の復習に入れたか）、
 * 2回目から・練習（practice）では practiceResults（初めの答えは書きかえない）。目印の記録も更新する。first が初めての答えだったか
 */
export function answer(progress: Progress, check: Check, attempt: Attempt, registered: boolean, mode: "recall" | "practice" = "recall"): { progress: Progress; first: boolean } {
  const first = mode === "recall" && !progress.firstResults[check.id];
  const at = attempt.at;
  const self = selfAnswer(attempt) && attempt.outcome === "correct";
  const before = progress.terms[check.targetId];
  const laterDay = !!before && localDay(at) > localDay(before.firstCheckedAt);
  const term: TermRecord = {
    firstCheckedAt: before?.firstCheckedAt ?? at,
    lastPracticedAt: at,
    lastSelf: self,
    confirmedLater: self ? (before?.confirmedLater || laterDay) : false,
  };
  const next: Progress = {
    ...progress,
    pending: progress.pending?.checkId === check.id ? null : progress.pending,
    terms: { ...progress.terms, [check.targetId]: term },
    updatedAt: at,
  };
  if (first) next.firstResults = { ...progress.firstResults, [check.id]: { ...attempt, registered } };
  else next.practiceResults = { ...progress.practiceResults, [check.id]: attempt };
  return { progress: next, first };
}

/** 端末のその日（ローカルの日付。今日の復習の区切り src/ui/review.ts と同じく 0時で区切る）を "YYYY-MM-DD" で */
export function localDay(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 結果の分け方（自力で正解／迷った／見本で確認／未回答）。未回答はまちがいにしない */
export type ResultKind = "self" | "unsure" | "sample" | "none";

export function resultKind(attempt: Attempt | undefined): ResultKind {
  if (!attempt) return "none";
  if (attempt.outcome === "sample") return "sample";
  return attempt.outcome === "correct" && !attempt.assisted ? "self" : "unsure";
}

export const RESULT_LABELS: Record<ResultKind, string> = { self: "自力で正解", unsure: "迷った", sample: "見本で確認", none: "未回答" };

/** 問題の今の結果（練習があればその最後、無ければ初めの答え） */
export const latestAttempt = (progress: Progress, checkId: string): Attempt | undefined => progress.practiceResults[checkId] ?? progress.firstResults[checkId];

/** まとめに出す数（事実だけを分けて） */
export function wrapSummary(lesson: Lesson, progress: Progress): { seen: string[]; self: string[]; again: string[]; registered: string[]; lessonOnly: string[] } {
  const checks = checksOf(lesson);
  const seen = lesson.targetIds.filter((id) => lesson.steps.some((step) => stepTargets(step).includes(id) && progress.visitedStepIds.includes(step.id)));
  const self = checks.filter((check) => resultKind(progress.firstResults[check.id]) === "self").map((check) => check.targetId);
  const again = checks.filter((check) => { const kind = resultKind(latestAttempt(progress, check.id)); return kind === "unsure" || kind === "sample"; }).map((check) => check.targetId);
  const registered = checks.filter((check) => progress.firstResults[check.id]?.registered).map((check) => check.targetId);
  const lessonOnly = checks.filter((check) => progress.firstResults[check.id] && !progress.firstResults[check.id].registered).map((check) => check.targetId);
  return { seen, self, again, registered, lessonOnly };
}

/**
 * 授業で紹介する名前（節で教える語＝色分けの凡例・目印の節・名前を分ける節・見くらべる2つ・切りかえの実例と、確かめる目印。ID で重複を除く）。
 * 全身をめぐるレッスンでは目次の names と同じ（build の検査で確かめている）
 */
export function introducedNames(lesson: Lesson): string[] {
  const ids = lesson.steps.filter((step) => step.kind !== "recall" && step.kind !== "wrap").flatMap(stepTargets);
  return [...new Set([...ids, ...lesson.targetIds])];
}

/**
 * まとめの数（docs/骨学の学習.md「まとめの数」）。introduced＝この授業で紹介する名前、checks＝初回の確認の問題の数（練習を何回しても変わらない）、
 * answered＝初回に答えた問題、firstSelf＝初回に自力で正解した問題、missed＝今見直したい問題（最新の結果。missedChecks と同じ）
 */
export function wrapCounts(lesson: Lesson, progress: Progress): { introduced: string[]; checks: number; answered: number; firstSelf: Check[]; missed: Check[] } {
  const checks = checksOf(lesson);
  return {
    introduced: introducedNames(lesson),
    checks: checks.length,
    answered: checks.filter((check) => progress.firstResults[check.id]).length,
    firstSelf: checks.filter((check) => resultKind(progress.firstResults[check.id]) === "self"),
    missed: missedChecks(lesson, progress),
  };
}

/** 答え合わせの画面で選べる操作。retry＝指し直す・ヒントなしで試す・自分で試す、review＝この骨を見直す、resave＝保存を再試行 */
export type NoteAction = "retry" | "review" | "resave";

/**
 * 答えを決めたあとの一言と、選べる操作（tests/osteology-session.test.ts）。
 * 「その答えをどこに残したか」（通常の復習・講座の中・練習・保存できず）と「答えがどうだったか」（自力の正解・ヒントあり・見本・まちがい）を別々に決める。
 * mode: recall＝思い出す節、practice＝練習・指し直し（講座の中だけ）、assist＝日本語で確かめる補助の問題（どこにも残さない）。
 * inReview は、通常の復習にすでに入っている語で今回は入れなかったとき（理由が分からないときは false のままにして推測しない）
 */
export function answerNote(
  attempt: Pick<Attempt, "outcome" | "assisted">,
  { mode, first, registered, saved, inReview = false }: { mode: "recall" | "practice" | "assist"; first: boolean; registered: boolean; saved: boolean; inReview?: boolean },
): { lead: string; record: string; actions: NoteAction[]; retryLabel: string } {
  // 日本語で確かめる問題: 日本語で正解なら英語の問題へ、まちがいなら形・位置の見くらべへ
  if (mode === "assist") {
    const ok = attempt.outcome === "correct";
    return {
      lead: ok ? "日本語では答えられました。英語の名前をもう一度確かめましょう。" : attempt.outcome === "wrong" ? "位置と形から、2つの違いを見くらべましょう。" : "見本で確認しました。",
      record: "確かめの問題は記録しません（通常の復習にも入りません）。", actions: ["retry"], retryLabel: "英語でもう一度",
    };
  }
  const lead = attempt.outcome === "sample" ? "見本で確認しました。"
    : attempt.outcome === "wrong" ? "もう一度、違いを確かめましょう。"
      : attempt.assisted ? "ヒントを使って正解しました。" : "";
  const retryLabel = attempt.outcome === "sample" ? "自分で試す" : attempt.outcome === "wrong" ? "自分で指し直す" : "ヒントなしで試す";
  const record = !saved ? "保存できませんでした。この答えは記録されていません。"
      : mode === "practice" || !first ? "練習として記録しました（初めの答えはそのまま。通常の復習の予定は変わりません）。"
        : registered ? "通常の復習に追加しました。"
          : inReview ? "この講座に記録しました。通常の復習予定は変わりません。"
            : "この講座に記録しました。";
  const actions: NoteAction[] = [selfAnswer(attempt) && attempt.outcome === "correct" ? "review" : "retry"];
  if (!saved) actions.unshift("resave");
  return { lead, record, actions, retryLabel };
}

/**
 * 練習の名前（入口のボタン・練習の画面名・まとめのボタンをそろえる）。all は、問題がみな3Dをタップする問題なら「違う角度から探す」、
 * 名前を選ぶ・日英の問題が混じるなら「5問をもう一度」。missed は最新の結果で迷った問題を順に出すだけなので「迷った問題を練習」（2つを見くらべる練習ではない）
 */
export function practiceTitle(lesson: Lesson, kind: "all" | "missed" | "recheck" | "try" | "bank" | "range"): string {
  if (kind === "bank") return lesson.practiceBank?.title ?? "練習";
  if (kind === "range") return lesson.range?.title ?? "全範囲から復習";
  if (kind === "recheck") return "前回の見直し";
  if (kind === "missed") return "迷った問題を練習";
  if (kind === "try") return "1問だけ自分で試す";
  const checks = checksOf(lesson);
  return checks.every((check) => check.kind === "point") ? "違う角度から探す" : `${checks.length}問をもう一度`;
}

/** 初めの答えがみな見本だったか（全部「見本を見る」で進んだ人。まとめで「1問だけ自分で試す」を先に勧める） */
export function allSamples(lesson: Lesson, progress: Progress): boolean {
  const checks = checksOf(lesson);
  return checks.length > 0 && checks.every((check) => progress.firstResults[check.id]?.outcome === "sample");
}

/** 「迷ったところだけ」で出す問題（最後の答えが自力の正解でないもの） */
export function missedChecks(lesson: Lesson, progress: Progress): Check[] {
  return checksOf(lesson).filter((check) => { const kind = resultKind(latestAttempt(progress, check.id)); return kind === "unsure" || kind === "sample"; });
}

/**
 * 日をまたいだ見直し（講座の中だけ）。前の日までに確かめた目印のうち、最後が自力の正解でないものと、
 * まだ後の日に確かめていないものを、自力でなかったものから古い順に最大 limit 個。
 * 通常の復習の今日の問題に出る語（skip）は出さない（同じ日に2か所で出さない）。独自の長い間隔の復習はしない
 */
export function recheckChecks(lesson: Lesson, progress: Progress, now: Date, skip: Set<string> = new Set(), limit = 3): Check[] {
  const today = localDay(now);
  return checksOf(lesson)
    .filter((check) => {
      const term = progress.terms[check.targetId];
      return !!term && localDay(term.lastPracticedAt) < today && !skip.has(check.targetId) && (!term.lastSelf || !term.confirmedLater);
    })
    .sort((a, b) => Number(progress.terms[a.targetId].lastSelf) - Number(progress.terms[b.targetId].lastSelf)
      || progress.terms[a.targetId].lastPracticedAt.localeCompare(progress.terms[b.targetId].lastPracticedAt))
    .slice(0, limit);
}

/**
 * 前回迷ったところ（1件）。最後の答えが自力の正解でない問題のうち新しいもの。
 * まちがえて選んだ所が分かれば、その2つを見比べる
 */
export function lastConfusion(lesson: Lesson, progress: Progress): { check: Check; picked: string | null } | null {
  let best: { check: Check; picked: string | null; at: string } | null = null;
  for (const check of checksOf(lesson)) {
    const attempt = latestAttempt(progress, check.id);
    const kind = resultKind(attempt);
    if (!attempt || (kind !== "unsure" && kind !== "sample")) continue;
    if (!best || attempt.at > best.at) best = { check, picked: attempt.picked ?? null, at: attempt.at };
  }
  return best && { check: best.check, picked: best.picked };
}

/** 授業の状態（目次・今やることの出し分け） */
/** 全範囲から復習の今の問題を読む（形の合わないものは捨てる。授業・問題があるかは開くときに確かめる） */
function parseRange(value: unknown): RangeRecord | null {
  if (!isRecord(value) || !Array.isArray(value.picks) || !Array.isArray(value.done) || typeof value.startedAt !== "string") return null;
  const picks = (value.picks as unknown[]).filter((pick): pick is RangePick => isRecord(pick) && typeof pick.lessonId === "string"
    && typeof pick.checkId === "string" && typeof pick.bank === "boolean").map(({ lessonId, checkId, bank }) => ({ lessonId, checkId, bank }));
  const keys = new Set(picks.map(rangeKey));
  const done = (value.done as unknown[]).filter((key): key is string => typeof key === "string" && keys.has(key));
  return picks.length ? { picks, done, startedAt: value.startedAt } : null;
}

export type LessonState = "new" | "doing" | "done";

export function lessonState(progress: Progress | null): LessonState {
  if (!progress || !progress.visitedStepIds.length) return "new";
  return progress.completedAt ? "done" : "doing";
}

/**
 * 入口の「今やること」（1つ。list は目次の順）。main があれば、主の道すじ（全身の骨をめぐる）の中で先に選び、
 * 主の道すじをみな終えてから、ほかのレッスン（理解を深める）も含めて選ぶ（肩甲骨の目印のレッスンを途中にしていても、全身めぐりを先に）
 */
export function pickNow<T extends { progress: Progress | null }>(list: T[], main?: (item: T) => boolean): { item: T; state: LessonState } | null {
  if (main) {
    const mine = list.filter(main);
    const picked = pickFrom(mine);
    if (picked && picked.state !== "done") return picked;
  }
  return pickFrom(list);
}

/**
 * 入口の「今やること」を段（はじめの一歩 → 全身をめぐる → 理解を深める → 医学へ進む）で選ぶ。
 * 全身をめぐるレッスンを1つでも始めている人（はじめの一歩ができる前からの人・とばした人）には、まだの「はじめの一歩」を勧めない（途中にしているものは残す）。
 * はじめの一歩は、前のレッスンの骨だけを使って進むので、目次の順に初めのまだのレッスンから（後ろの「向きの言葉」だけを先に終えていても、1本目から）。
 * whole は、骨に出会うレッスン（meet）の骨をまとめて見るレッスン。それをもう始めている人には、まだの「骨に出会う」レッスンを勧めない（一覧からは開ける）。
 * 区切りのまとめ（checkpoint）は、すぐ次のレッスンを同じように使う
 */
export function pickToday<T extends { progress: Progress | null }>(all: T[], shelf: (item: T) => "start" | "main" | "deepen" | "medical", whole?: (item: T) => T | undefined): { item: T; state: LessonState } | null {
  const state = (item: T) => lessonState(item.progress);
  const list = all.filter((item) => {
    const later = whole?.(item);
    return !later || state(item) !== "new" || state(later) === "new";
  });
  const main = (item: T) => shelf(item) === "start" || shelf(item) === "main";
  const starters = list.filter((item) => shelf(item) === "start");
  if (list.some((item) => shelf(item) === "main" && state(item) !== "new")) {
    return pickNow(list.filter((item) => shelf(item) !== "start" || state(item) !== "new"), main);
  }
  const fresh = starters.find((item) => state(item) === "new");
  if (fresh && !starters.some((item) => state(item) === "doing")) return { item: fresh, state: "new" };
  return pickNow(list, main);
}

/**
 * 途中の授業があれば最後にさわったもの。
 * 無ければ、最後にさわった授業の次から目次の順に（最後まで行ったら初めから）まだ始めていない授業（上腕骨の上端を終えたら下端）。
 * みな終えていれば最後にさわった授業（「もう一度探す」）
 */
function pickFrom<T extends { progress: Progress | null }>(list: T[]): { item: T; state: LessonState } | null {
  const touched = (item: T) => item.progress?.updatedAt ?? "";
  const doing = list.filter((item) => lessonState(item.progress) === "doing").sort((a, b) => touched(b).localeCompare(touched(a)));
  if (doing.length) return { item: doing[0], state: "doing" };
  const latest = list.reduce<T | null>((best, item) => (touched(item) > (best ? touched(best) : "") ? item : best), null);
  const from = latest ? list.indexOf(latest) + 1 : 0;
  const fresh = [...list.slice(from), ...list.slice(0, from)].find((item) => lessonState(item.progress) === "new");
  if (fresh) return { item: fresh, state: "new" };
  return latest ? { item: latest, state: "done" } : null;
}

/* ── 追加練習（D。docs/骨学の学習.md「追加練習」） ── */

const emptyBank = (): BankRecord => ({ results: {}, current: null });

/** 追加練習の記録（無ければ空） */
export const bankRecord = (lesson: Lesson, progress: Progress): BankRecord => (lesson.practiceBank && progress.bank?.[lesson.practiceBank.id]) || emptyBank();

/**
 * 追加練習の答えを残す（講座の中だけ。初回の答え・練習の答え・目印の記録・通常の復習には触れない）。
 * 今の練習の問題なら done に入れる（同じ問題を2回答えても1つ）
 */
export function answerBank(lesson: Lesson, progress: Progress, check: Check, attempt: Attempt): Progress {
  const bank = lesson.practiceBank;
  if (!bank) return progress;
  const record = bankRecord(lesson, progress);
  const before = record.results[check.id];
  const self = selfAnswer(attempt) && attempt.outcome === "correct";
  const result: BankResult = { ...attempt, tries: (before?.tries ?? 0) + 1, everSelf: !!before?.everSelf || self };
  const current = record.current && record.current.ids.includes(check.id) && !record.current.done.includes(check.id)
    ? { ...record.current, done: [...record.current.done, check.id] } : record.current;
  return {
    ...progress,
    pending: progress.pending?.checkId === check.id ? null : progress.pending,
    bank: { ...progress.bank, [bank.id]: { results: { ...record.results, [check.id]: result }, current } },
    updatedAt: attempt.at,
  };
}

/**
 * 名前→模型を自力で正解した語（「手根骨の位置を自力で確認 3 / 8」）。追加練習の point と、初回・練習の point の自力の正解。
 * 英語・名前を選ぶ問題の正解は数えない（位置を指したことにならない）。押せない語（問題集の tapless）だけは、追加練習の模型→名前の自力の正解で数える
 */
export function bankConfirmed(lesson: Lesson, progress: Progress): string[] {
  const bank = lesson.practiceBank;
  if (!bank) return [];
  const record = bankRecord(lesson, progress);
  // 押せない語（tapless）は模型→名前を自力で正解したら確かめたとする（周りを薄くして光らせた所の名前）
  const counts = (check: Check) => (bank.tapless?.[check.targetId] ? check.kind === "locate" : check.kind === "point");
  const fromBank = bank.checks.filter((check) => counts(check) && record.results[check.id]?.everSelf).map((check) => check.targetId);
  const fromLesson = checksOf(lesson).filter((check) => check.kind === "point" && check.lang !== "en"
    && [progress.firstResults[check.id], progress.practiceResults[check.id]].some((a) => a && resultKind(a) === "self")).map((check) => check.targetId);
  return bank.terms.filter((id) => fromBank.includes(id) || fromLesson.includes(id));
}

/** 練習で映す向き（初めの向きと、確かめた別の向き。答えた回数で順に回し、直前と同じ向きは避ける） */
export function bankView(check: Check, result: BankResult | undefined): Check["view"] {
  const views = [...new Set([check.view, ...check.practiceViews])];
  const tries = result?.tries ?? 0;
  let view = views[tries % views.length];
  if (views.length > 1 && view === result?.view) view = views[(tries + 1) % views.length];
  return view;
}

/**
 * 追加練習の問題を選ぶ（毎回 size 問。同じ語は1回に1つ）。枠は ①最後が自力の正解でない語（迷ったまま）1つ ②まだ出していない語1つ
 * ③別の向き（名前→模型・模型→名前）をまだ自力で確かめていない語1つ。空いた枠は、まだ出していない語 → 前に答えてから時間の空いた語の順に。
 * まだ出していない語があれば必ず1つは入れる（迷ったままの語が続いても、新しい語がいつまでも出ない、にしない）。
 * 語の中の向きは、迷ったままの向き → まだ確かめていない向き（初回に模型→名前で問うた語は名前→模型を先に）→ 名前→模型。
 * 8語みな両方の向きを自力で確かめたら done（自由に練習。時間の空いた語から）
 */
export function pickBankChecks(lesson: Lesson, progress: Progress): { checks: Check[]; done: boolean } {
  const bank = lesson.practiceBank;
  if (!bank) return { checks: [], done: true };
  const { results } = bankRecord(lesson, progress);
  const of = (term: string) => bank.checks.filter((check) => check.targetId === term);
  const seen = (term: string) => of(term).some((check) => results[check.id]);
  const unresolved = (term: string) => of(term).some((check) => results[check.id] && resultKind(results[check.id]) !== "self");
  const missingDir = (term: string) => of(term).some((check) => !results[check.id]?.everSelf);
  const lastAt = (term: string) => of(term).reduce((at, check) => (results[check.id]?.at ?? "") > at ? results[check.id].at : at, "");
  const oldest = (list: string[]) => [...list].sort((a, b) => lastAt(a).localeCompare(lastAt(b)));
  const done = bank.terms.every((term) => seen(term) && !unresolved(term) && !missingDir(term));
  const chosen: string[] = [];
  const take = (term: string | undefined) => { if (term && !chosen.includes(term) && chosen.length < bank.size) chosen.push(term); };
  const free = () => bank.terms.filter((term) => !chosen.includes(term));
  if (!done) {
    take(oldest(free().filter(unresolved))[0]);
    take(free().find((term) => !seen(term)));
    take(oldest(free().filter((term) => seen(term) && !unresolved(term) && missingDir(term)))[0]);
    for (const term of free().filter((term) => !seen(term))) take(term);
  }
  for (const term of oldest(free())) take(term);
  // 初回に模型→名前（locate）で問うた語は、名前→模型（point）を先に
  const firstKind = (term: string) => checksOf(lesson).find((check) => check.targetId === term && check.lang !== "en")?.kind;
  const checks = chosen.map((term) => {
    const list = of(term);
    const rank = (check: Check) => {
      const result = results[check.id];
      if (result && resultKind(result) !== "self") return 0;
      if (!result?.everSelf) return check.kind === "point" || firstKind(term) !== "locate" ? 1 : 2;
      return 3 + (check.kind === "point" ? 0 : 1) + (result?.tries ?? 0) * 2;
    };
    return [...list].sort((a, b) => rank(a) - rank(b) || (a.kind === "point" ? -1 : 1))[0];
  });
  return { checks, done };
}

/**
 * 今の練習の問題（読み直しても同じ並び）。続きがあればそれを、無ければ新しく選んで current に入れる（保存は呼ぶ側）。
 * 答え終えた練習は新しく選ぶ
 */
export function startBank(lesson: Lesson, progress: Progress, now: Date): { progress: Progress; checks: Check[]; done: boolean } {
  const bank = lesson.practiceBank;
  if (!bank) return { progress, checks: [], done: true };
  const record = bankRecord(lesson, progress);
  const byId = (id: string) => bank.checks.find((check) => check.id === id);
  if (record.current && record.current.ids.some((id) => !record.current!.done.includes(id))) {
    return { progress, checks: record.current.ids.flatMap((id) => byId(id) ?? []), done: false };
  }
  const picked = pickBankChecks(lesson, progress);
  const current = { ids: picked.checks.map((check) => check.id), done: [], startedAt: now.toISOString() };
  return { progress: { ...progress, bank: { ...progress.bank, [bank.id]: { ...record, current } }, updatedAt: now.toISOString() }, checks: picked.checks, done: picked.done };
}

/** 練習を終えた（current を外す。次は新しく選ぶ） */
export function finishBank(lesson: Lesson, progress: Progress, now: Date): Progress {
  const bank = lesson.practiceBank;
  if (!bank) return progress;
  return { ...progress, bank: { ...progress.bank, [bank.id]: { ...bankRecord(lesson, progress), current: null } }, updatedAt: now.toISOString() };
}

/**
 * 入口の「前回の見直し」に出す授業（D3-5）。授業ごとの見直しの問題（recheckChecks。今日の通常の復習に出る語は除いたもの）を全部集めてから、
 * 最後が自力の正解でないもの → 前に答えた日の古いものの順で、いちばん先の問題を持つ授業を選ぶ（目次の近さでは決めない）
 */
export function pickRecheck<T extends { lesson: Lesson; progress: Progress; checks: Check[] }>(items: T[]): T | null {
  const key = (item: T) => item.checks.map((check) => item.progress.terms[check.targetId]).filter(Boolean)
    .map((term) => `${term.lastSelf ? 1 : 0}${term.lastPracticedAt}`).sort()[0] ?? "~";
  return items.filter((item) => item.checks.length).sort((a, b) => key(a).localeCompare(key(b)))[0] ?? null;
}

/* ── 全範囲から復習（総まとめ。指示書 D3・6.1） ── */

/** 位置を確かめる問題（名前→模型・模型→名前。英語で問う問題・骨1本を見せて種類を選ぶ問題は除く） */
const positional = (check: Check): boolean => (check.kind === "point" || check.kind === "locate") && !check.lang && !check.specimen;

/**
 * 全範囲から復習の問題を選ぶ（size 問。同じ語は1回に1つ）。学び終えた授業（completedAt）の初回の問題と追加の練習の問題から、
 * 枠は ①迷ったまま（最後が自力の正解でない。古いものから）②まだ出していない（追加の練習で答えたことのない問題。名前→模型を先に）
 * ③別の向き（同じ授業・同じ語で、名前→模型か模型→名前の片方だけ自力で正解）。空いた枠は、まだ出していない → 前に答えてから時間の空いた順。
 * exclude の語（総まとめの8語・今日の通常の復習に出る語）は出さない。初回の問題は答えたことのあるものだけ（未学習の問題を混ぜない）
 */
export function pickRangeChecks(items: { lesson: Lesson; progress: Progress | null }[], exclude: Set<string>, size: number): RangePick[] {
  interface Candidate { pick: RangePick; check: Check; attempt: Attempt | undefined; everSelf: boolean }
  const candidates: Candidate[] = [];
  for (const { lesson, progress } of items) {
    if (!progress || lessonState(progress) !== "done") continue;
    for (const check of checksOf(lesson)) {
      const attempt = latestAttempt(progress, check.id);
      if (!attempt || exclude.has(check.targetId)) continue;
      const everSelf = [progress.firstResults[check.id], progress.practiceResults[check.id]].some((a) => a && resultKind(a) === "self");
      candidates.push({ pick: { lessonId: lesson.id, checkId: check.id, bank: false }, check, attempt, everSelf });
    }
    const { results } = bankRecord(lesson, progress);
    for (const check of lesson.practiceBank?.checks ?? []) {
      if (exclude.has(check.targetId)) continue;
      candidates.push({ pick: { lessonId: lesson.id, checkId: check.id, bank: true }, check, attempt: results[check.id], everSelf: !!results[check.id]?.everSelf });
    }
  }
  const chosen: Candidate[] = [];
  const used = (candidate: Candidate) => chosen.some((other) => other.check.targetId === candidate.check.targetId);
  const take = (candidate: Candidate | undefined) => { if (candidate && chosen.length < size && !used(candidate)) chosen.push(candidate); };
  const at = (candidate: Candidate) => candidate.attempt?.at ?? "";
  const oldest = (list: Candidate[]) => [...list].sort((a, b) => at(a).localeCompare(at(b)));
  const fresh = candidates.filter((candidate) => candidate.pick.bank && !candidate.attempt);
  const pointFirst = (list: Candidate[]) => [...list].sort((a, b) => (a.check.kind === "point" ? 0 : 1) - (b.check.kind === "point" ? 0 : 1));
  take(oldest(candidates.filter((candidate) => candidate.attempt && resultKind(candidate.attempt) !== "self"))[0]);
  take(pointFirst(fresh.filter((candidate) => !used(candidate)))[0]);
  const otherDirection = candidates.filter((candidate) => positional(candidate.check) && !candidate.everSelf && !used(candidate)
    && candidates.some((done) => done.pick.lessonId === candidate.pick.lessonId && done.check.targetId === candidate.check.targetId
      && positional(done.check) && done.check.kind !== candidate.check.kind && done.everSelf));
  take(oldest(otherDirection)[0]);
  for (const candidate of pointFirst(fresh)) take(candidate);
  for (const candidate of oldest(candidates.filter((candidate) => candidate.attempt))) take(candidate);
  return chosen.map((candidate) => candidate.pick);
}

/**
 * 今の全範囲から復習（読み直しても同じ並び）。続きがあればそれを、無ければ新しく選んで range に入れる（保存は呼ぶ側）
 */
export function startRange(progress: Progress, picked: () => RangePick[], now: Date): { progress: Progress; picks: RangePick[] } {
  const current = progress.range;
  if (current && current.picks.some((pick) => !current.done.includes(rangeKey(pick)))) return { progress, picks: current.picks };
  const picks = picked();
  return { progress: { ...progress, range: picks.length ? { picks, done: [], startedAt: now.toISOString() } : null, updatedAt: now.toISOString() }, picks };
}

/** 全範囲から復習の1問を答えた（同じ問題を2回答えても1つ） */
export function rangeAnswered(progress: Progress, pick: RangePick, now: Date): Progress {
  const current = progress.range;
  if (!current || current.done.includes(rangeKey(pick)) || !current.picks.some((other) => rangeKey(other) === rangeKey(pick))) return progress;
  return { ...progress, range: { ...current, done: [...current.done, rangeKey(pick)] }, updatedAt: now.toISOString() };
}
