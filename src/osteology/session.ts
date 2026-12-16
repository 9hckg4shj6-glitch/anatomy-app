import type { ViewName } from "../point-views";
import { checksOf, stepTargets } from "./catalog";
import type { Check, Lesson, QuestionStep, Step } from "./types";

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
  view?: ViewName;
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
  completedAt: string | null;
  updatedAt: string;
}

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
  if (progress.currentCheckId && !checkIds.has(progress.currentCheckId)) progress.currentCheckId = null;
  if (progress.pending && !checkIds.has(progress.pending.checkId)) progress.pending = null;
  if (!stepIds.has(progress.currentStepId)) {
    progress.currentStepId = (lesson.steps.find((step) => !progress.visitedStepIds.includes(step.id)) ?? lesson.steps[0]).id;
    progress.currentCheckId = null;
  }
  return progress;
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
export function practiceTitle(lesson: Lesson, kind: "all" | "missed" | "recheck" | "try"): string {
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
