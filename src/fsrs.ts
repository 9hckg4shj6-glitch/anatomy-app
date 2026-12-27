import { dateChrono, defineScheduler, Rating, State, type Grade } from "ts-fsrs";
import {
  schedulerDesiredRetentionMiddleware, schedulerFuzzingMiddleware, schedulerLearningStepsMiddleware, schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware, schedulerScheduledDaysMiddleware, schedulerStatsMiddleware,
} from "ts-fsrs/middlewares";
import { FSRS6Model, migrateFSRS6Parameters } from "ts-fsrs/models/fsrs-6";
import { db, nowIso, type Facet, type ReviewEvent, type StoredSchedule } from "./db";

/**
 * 復習の間隔の計算。ts-fsrs は 6 に上げたが（2026-12-27）、計算の型は今までと同じ FSRS-6 のまま
 * （6 の初めの設定の FSRS-7 は覚え具合の形が違い、今の記録をそのまま使えない。移すときは全部の復習の記録から計算し直す。
 * docs/使えそうな素材とUI.md 4章）。値は基礎医学演習アプリ（src/fsrs.ts）と同じ。並べる順も移行の説明どおり（間隔の部品は順番で結果が変わる）
 */
const scheduler = defineScheduler({ model: FSRS6Model, chrono: dateChrono })
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerFuzzingMiddleware)
  .use(schedulerStatsMiddleware)
  .use(schedulerScheduledDaysMiddleware)
  .use(schedulerLearningStepsMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .use(schedulerMonotonicIntervalMiddleware)
  .create({
    config: {
      weights: migrateFSRS6Parameters(),
      fractionalDays: false,
      enableShortTerm: true,
      numRelearningSteps: 1,
      desiredRetention: 0.9,
      learningSteps: ["1m", "10m"],
      relearningSteps: ["10m"],
      enableFuzz: true,
      maximumInterval: 36500,
      clearStatsOnForget: false,
    },
  });

export { Rating, State };

type FsrsCard = ReturnType<typeof scheduler.newCard>;

export function storedToCard(card: StoredSchedule): FsrsCard {
  return {
    cardId: card.cardId,
    dueAt: new Date(card.due),
    lastReviewAt: card.lastReview ? new Date(card.lastReview) : null,
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: card.scheduledDays,
    learningStep: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as State,
    scheduleStatus: card.state === State.New ? "new" : card.state === State.Review ? "review" : "learning",
  };
}

/** elapsedDays は前の復習から今回までの日数（計算には使わない。今までの記録・同期の形のまま残す） */
export function cardToStored(termId: string, facet: Facet, card: FsrsCard, elapsedDays = 0): StoredSchedule {
  return {
    cardId: `${termId}:${facet}`,
    termId,
    facet,
    due: card.dueAt.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays,
    scheduledDays: card.scheduledDays,
    learningSteps: card.learningStep,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.lastReviewAt?.toISOString() ?? null,
    updatedAt: nowIso(),
  };
}

export function nextSchedule(
  previous: StoredSchedule | undefined,
  termId: string,
  facet: Facet,
  rating: Grade,
  at = new Date(),
): StoredSchedule {
  const card = previous ? storedToCard(previous) : scheduler.newCard({ now: at, cardId: `${termId}:${facet}` });
  // 端末の時計ずれで最終復習が未来だと計算できないので、その場合は今を最終復習とみなす
  if (card.lastReviewAt && card.lastReviewAt.getTime() > at.getTime()) card.lastReviewAt = at;
  const elapsed = card.lastReviewAt ? scheduler.chrono.difference(card.lastReviewAt, at) : 0;
  return cardToStored(termId, facet, scheduler.review({ card, now: at, grade: rating }).card, elapsed);
}

/**
 * 記録した1回の答え。undo で押しまちがいを取り消せる（解いた記録を消し、覚え具合を解く前に戻す）。
 * regrade は判定を付け直す（正解したけれど自信が無かったときに Hard へ）。付け直した覚え具合を返す
 */
export interface RecordedReview {
  schedule: StoredSchedule;
  rating: Grade;
  undo: () => Promise<void>;
  regrade: (rating: Grade) => Promise<StoredSchedule>;
}

export async function recordReview(
  termId: string,
  facet: Facet,
  rating: Grade,
  options: { durationMs: number | null; source: ReviewEvent["source"] },
  at = new Date(),
): Promise<RecordedReview> {
  // 付け直したら、最後に書いた記録を取り消してから書く（解いた記録が重ならないように）
  let latest = await writeReview(termId, facet, rating, options, at);
  const recorded: RecordedReview = {
    schedule: latest.schedule,
    rating,
    undo: () => latest.undo(),
    regrade: async (next) => {
      await latest.undo();
      latest = await writeReview(termId, facet, next, options, at);
      recorded.schedule = latest.schedule;
      return latest.schedule;
    },
  };
  return recorded;
}

/**
 * 1回の答えの記録（解いた記録と次の出題）を書く。トランザクションの中から呼ぶ（schedules と reviewEvents を含むもの）。
 * 通知（anatomy:reviewed）は出さないので、書き終えた側で出す。骨学の学習（src/osteology/progress.ts）は、
 * 講座の初めの答え・学んだ語と同じトランザクションで書くためにこれを使う
 */
export async function putReview(
  termId: string,
  facet: Facet,
  rating: Grade,
  options: { durationMs: number | null; source: ReviewEvent["source"] },
  at: Date,
): Promise<{ schedule: StoredSchedule; event: ReviewEvent; previous: StoredSchedule | undefined }> {
  const cardId = `${termId}:${facet}`;
  const previous = await db.schedules.get(cardId);
  const schedule = nextSchedule(previous, termId, facet, rating, at);
  const event: ReviewEvent = {
    id: crypto.randomUUID(),
    cardId,
    termId,
    facet,
    rating,
    reviewedAt: at.toISOString(),
    durationMs: options.durationMs,
    isNew: !previous || previous.state === State.New,
    source: options.source,
  };
  await db.reviewEvents.add(event);
  await db.schedules.put(schedule);
  return { schedule, event, previous };
}

async function writeReview(
  termId: string,
  facet: Facet,
  rating: Grade,
  options: { durationMs: number | null; source: ReviewEvent["source"] },
  at: Date,
): Promise<{ schedule: StoredSchedule; undo: () => Promise<void> }> {
  const { schedule, event, previous } = await db.transaction("rw", db.schedules, db.reviewEvents, () => putReview(termId, facet, rating, options, at));
  const cardId = event.cardId;
  window.dispatchEvent(new CustomEvent("anatomy:reviewed"));
  const undo = async () => {
    await db.transaction("rw", db.schedules, db.reviewEvents, async () => {
      await db.reviewEvents.delete(event.id);
      if (previous) await db.schedules.put(previous);
      else await db.schedules.delete(cardId);
    });
    window.dispatchEvent(new CustomEvent("anatomy:reviewed"));
  };
  return { schedule, undo };
}

/** 今この時点で思い出せる確率（0〜1）。一度も解いていなければ null。 */
export function retrievability(schedule: StoredSchedule | undefined, at = new Date()): number | null {
  if (!schedule || schedule.state === State.New || !schedule.lastReview) return null;
  // 経った日数は24時間ごとに数える（日付の境目では数えない。1時間前に解いた語が、日付が変わっただけで「忘れそう」にならないように）
  const days = Math.max(0, Math.floor((at.getTime() - new Date(schedule.lastReview).getTime()) / 86_400_000));
  return scheduler.model.forgettingCurve(storedToCard(schedule), days);
}

/** 次の復習までを「10分後」「3日後」のように */
export function dueLabel(schedule: StoredSchedule, from = new Date()): string {
  const minutes = Math.round((new Date(schedule.due).getTime() - from.getTime()) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}分後`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}時間後`;
  const days = Math.round(minutes / 60 / 24);
  return days < 31 ? `${days}日後` : `${Math.round(days / 30)}か月後`;
}
