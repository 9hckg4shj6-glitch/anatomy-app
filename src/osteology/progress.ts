import { termById } from "../content";
import { courseUnitOf, inCourse, studyFacets } from "../course";
import { db, nowIso, OSTEOLOGY_PREFIX, type Facet } from "../db";
import { putReview, Rating, State } from "../fsrs";
import { facetsFor } from "../study";
import { answer, answerBank, newProgress, parseProgress, selfAnswer, type Attempt, type Progress } from "./session";
import type { Check, Lesson } from "./types";

/**
 * 骨学の学習の記録と、通常の学習の記録（学んだ語・復習の予定・解いた記録）の橋わたし（docs/骨学の学習.md「記録の境界」）。
 * 講座の続き・講座の中の答えは、この端末だけの設定（db.settings の osteology.progress.v1.<授業ID>。同期・書き出しに入れない。src/db.ts の isDeviceSetting）。
 * 通常の復習に入れるのは、思い出す節の初めての自力の答えで、今のコースの語・学ぶ問い方に入っていて、まだ学んでいない語だけ（正解も不正解も1回）。
 * 講座の初めの答え・学んだ語・復習の予定・解いた記録は1つのトランザクションで書く（途中で落ちても片方だけ残らない。2つのタブで同時に答えても重ならない）
 */

export const progressKey = (lessonId: string): string => `${OSTEOLOGY_PREFIX}progress.v1.${lessonId}`;

/** 講座の問題の種類と、通常の問い方（名前→位置・位置→名前・日→英・英→日） */
export const FACET_OF: Record<Check["kind"], Facet> = { point: "point", locate: "locate", ja2en: "ja2en", en2ja: "en2ja" };

/** 問題を通常の復習に入れるときの問い方。英語の名前で問う名前→位置・位置→名前は、通常の問い方（日本語の名前）と違うので入れない（null） */
export const facetOf = (check: Check): Facet | null => (check.lang === "en" ? null : FACET_OF[check.kind]);

export async function loadProgress(lesson: Lesson, now = new Date()): Promise<Progress | null> {
  const row = await db.settings.get(progressKey(lesson.id));
  return row ? parseProgress(row.value, lesson, now) : null;
}

export async function loadOrCreate(lesson: Lesson, now = new Date()): Promise<Progress> {
  return (await loadProgress(lesson, now)) ?? newProgress(lesson, now);
}

/** 保存する（失敗したら例外。画面が「保存できませんでした」を出す） */
export async function saveProgress(progress: Progress): Promise<void> {
  await db.settings.put({ key: progressKey(progress.lessonId), value: progress, updatedAt: nowIso() });
}

/**
 * 通常の復習に入れてよいか。入れるなら入れるレッスンのID（今のコースのレッスン。講座のIDは使わない）、だめなら null。
 * 今のコースの外の語・学ぶ問い方で外した問い方・その語に出せない問い方（隠れた部位の名前→位置など）は入れない
 */
export function normalUnitFor(termId: string, facet: Facet): string | null {
  const term = termById.get(termId);
  if (!term || !inCourse(termId)) return null;
  const study = studyFacets();
  if (!study.includes(facet) || !facetsFor(term, false, study).includes(facet)) return null;
  return courseUnitOf(termId)?.id ?? null;
}

/**
 * 答えを確定して保存する。思い出す節（recall）の同じ問題の初めての答えはこの1回だけ（すでにあれば練習として残し、通常の記録には触れない）。
 * 初めての自力の答えで、通常の復習に入れてよい未学習の語なら、既存の採点（正解＝Good・不正解＝Again、出どころはレッスン）で1回書き、学んだ語に入れる。
 * 練習（practice。もう一度探す・迷ったところ・見直し）は講座の中だけに残し、初めの答えにも通常の記録にもしない
 */
export async function commitAnswer(
  lesson: Lesson,
  check: Check,
  attempt: Attempt,
  durationMs: number | null = null,
  mode: "recall" | "practice" = "recall",
): Promise<{ progress: Progress; first: boolean; registered: boolean; inReview: boolean }> {
  const at = new Date(attempt.at);
  const facet = facetOf(check);
  const result = await db.transaction("rw", [db.settings, db.schedules, db.reviewEvents, db.learned], async () => {
    const row = await db.settings.get(progressKey(lesson.id));
    const base = (row && parseProgress(row.value, lesson, at)) || newProgress(lesson, at);
    let registered = false;
    // すでに学んだ語（通常の復習に入っている語）で、今回は入れなかったか（画面の「通常の復習予定は変わりません」。理由は推測しない）
    let inReview = false;
    if (mode === "recall" && !base.firstResults[check.id]) {
      const learned = await db.learned.get(check.targetId);
      if (selfAnswer(attempt)) {
        const unitId = facet ? normalUnitFor(check.targetId, facet) : null;
        const card = facet ? await db.schedules.get(`${check.targetId}:${facet}`) : undefined;
        if (unitId && !learned && (!card || card.state === State.New)) {
          await putReview(check.targetId, facet!, attempt.outcome === "correct" ? Rating.Good : Rating.Again, { durationMs, source: "lesson" }, at);
          await db.learned.put({ termId: check.targetId, unitId, learnedAt: attempt.at });
          registered = true;
        }
      }
      inReview = !registered && !!learned;
    }
    const next = answer(base, check, attempt, registered, mode);
    await db.settings.put({ key: progressKey(lesson.id), value: next.progress, updatedAt: attempt.at });
    return { progress: next.progress, first: next.first, registered, inReview };
  });
  // 書き終えてから知らせる（今日の復習の数など）
  if (result.registered) window.dispatchEvent(new CustomEvent("anatomy:reviewed"));
  return result;
}

/**
 * 追加練習の答えを保存する（D。講座の記録だけを書き、学んだ語・復習の予定・解いた記録には触れない）。
 * 保存した記録を読み直してから書くので、2つのタブ・読み直しのあとでも前の答えを消さない
 */
export async function commitBankAnswer(lesson: Lesson, check: Check, attempt: Attempt): Promise<Progress> {
  const at = new Date(attempt.at);
  return db.transaction("rw", [db.settings], async () => {
    const row = await db.settings.get(progressKey(lesson.id));
    const base = (row && parseProgress(row.value, lesson, at)) || newProgress(lesson, at);
    const next = answerBank(lesson, base, check, attempt);
    await db.settings.put({ key: progressKey(lesson.id), value: next, updatedAt: attempt.at });
    return next;
  });
}

/** 今日の通常の復習に出る目印（期限が今日の終わりまでに来る問い方がある語）。講座の中の見直しでは出さない */
export async function dueInReview(termIds: string[], now = new Date()): Promise<Set<string>> {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const schedules = await db.schedules.where("termId").anyOf(termIds).toArray();
  return new Set(schedules.filter((s) => s.state !== State.New && new Date(s.due) <= end).map((s) => s.termId));
}
