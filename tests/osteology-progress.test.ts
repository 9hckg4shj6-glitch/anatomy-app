import "fake-indexeddb/auto";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { exportBackup } from "../src/backup";
import { db, isDeviceSetting } from "../src/db";
import { recordReview, Rating } from "../src/fsrs";
import { commitAnswer, facetOf, loadProgress, progressKey, saveProgress } from "../src/osteology/progress";
import { newProgress, type Attempt } from "../src/osteology/session";
import type { Lesson } from "../src/osteology/types";
import { preferences } from "../src/settings";
import { eraseLocal } from "../src/sync";

const lesson = scapulaJson as unknown as Lesson;
const check = (id: string) => lesson.checks.find((c) => c.id === id)!;
const at = "2026-12-15T01:00:00.000Z";
const attempt = (outcome: Attempt["outcome"], assisted = false): Attempt => ({ outcome, assisted, at });

const useCourse = (mode: "beginner" | "detail") => {
  preferences.mode = mode;
  preferences.course = mode === "beginner" ? "basic" : "free";
  preferences.studyFacets = ["locate", "point", "ja2en"];
};

/** 確認の3問を初めて自力で答える（肩甲棘○・関節窩×・下角○） */
const answerAll = async () => {
  await commitAnswer(lesson, check("find-spine"), attempt("correct"), 4000);
  await commitAnswer(lesson, check("name-socket"), attempt("wrong"), 5000);
  await commitAnswer(lesson, check("find-angle"), attempt("correct"), 6000);
};

describe("骨学の学習の記録と通常の記録", () => {
  beforeEach(async () => {
    await Promise.all([db.learned.clear(), db.schedules.clear(), db.reviewEvents.clear(), db.settings.clear(), db.outbox.clear()]);
    vi.restoreAllMocks();
  });

  it("初心者コース: コースの語（肩甲棘・関節窩）だけを1回ずつ通常の復習に入れ、下角は講座の中だけ", async () => {
    useCourse("beginner");
    await answerAll();
    const events = await db.reviewEvents.toArray();
    expect(events.map((e) => [e.termId, e.facet, e.rating, e.source]).sort()).toEqual([
      ["glenoid-cavity", "locate", Rating.Again, "lesson"],
      ["spine-of-scapula", "point", Rating.Good, "lesson"],
    ]);
    // 学んだ語のレッスンは今のコースのレッスン（講座の ID ではない）
    const learned = await db.learned.toArray();
    expect(learned.map((l) => l.unitId)).toEqual(["b-skel-arm-parts", "b-skel-arm-parts"]);
    expect(await db.learned.get("inferior-angle-of-scapula")).toBeUndefined();
    const progress = await loadProgress(lesson);
    expect(progress?.firstResults["find-angle"].registered).toBe(false);
    expect(progress?.firstResults["find-spine"].registered).toBe(true);
  });

  it("全身をめぐるレッスン: 日→英は日→英の問い方で入れ、英語の名前で問う名前→位置は講座の中だけ", async () => {
    useCourse("detail");
    const tour = (await import("../content/osteology/tour/upper-limb.json")).default as unknown as Lesson;
    const by = (id: string) => tour.checks.find((c) => c.id === id)!;
    expect(facetOf(by("c-humerus"))).toBe("ja2en");
    expect(facetOf(by("c-scapula"))).toBeNull();
    expect(facetOf(by("c-clavicle"))).toBe("point");
    await commitAnswer(tour, by("c-humerus"), attempt("correct"));
    await commitAnswer(tour, by("c-scapula"), attempt("correct"));
    const events = await db.reviewEvents.toArray();
    expect(events.map((e) => [e.termId, e.facet])).toEqual([["humerus", "ja2en"]]);
    expect((await loadProgress(tour))?.firstResults["c-scapula"].registered).toBe(false);
  });

  it("すべての語のコース: 3語とも入り、下角はそのコースのレッスン", async () => {
    useCourse("detail");
    await answerAll();
    expect(await db.reviewEvents.count()).toBe(3);
    expect((await db.learned.get("inferior-angle-of-scapula"))?.unitId).toBe("skel-pt-shoulder");
  });

  it("同じ問題を2回答えても通常の記録は1回だけ（2回目からは練習）", async () => {
    useCourse("detail");
    await commitAnswer(lesson, check("find-spine"), attempt("wrong"));
    await commitAnswer(lesson, check("find-spine"), attempt("correct"));
    await Promise.all([commitAnswer(lesson, check("find-angle"), attempt("correct")), commitAnswer(lesson, check("find-angle"), attempt("correct"))]);
    expect(await db.reviewEvents.where("termId").equals("spine-of-scapula").count()).toBe(1);
    expect(await db.reviewEvents.where("termId").equals("inferior-angle-of-scapula").count()).toBe(1);
    const progress = await loadProgress(lesson);
    expect(progress?.firstResults["find-spine"].outcome).toBe("wrong");
    expect(progress?.practiceResults["find-spine"].outcome).toBe("correct");
  });

  it("学んだ語・もう復習している語は、上書きも二重の記録もしない", async () => {
    useCourse("detail");
    await db.learned.put({ termId: "spine-of-scapula", unitId: "skel-pt-shoulder", learnedAt: "2026-11-01T00:00:00.000Z" });
    await recordReview("inferior-angle-of-scapula", "point", Rating.Good, { durationMs: 1000, source: "review" }, new Date("2026-12-01T00:00:00Z"));
    const before = await db.schedules.get("inferior-angle-of-scapula:point");
    await commitAnswer(lesson, check("find-spine"), attempt("correct"));
    await commitAnswer(lesson, check("find-angle"), attempt("wrong"));
    expect(await db.reviewEvents.count()).toBe(1);
    expect(await db.schedules.get("inferior-angle-of-scapula:point")).toEqual(before);
    expect((await db.learned.get("spine-of-scapula"))?.learnedAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("見本・ヒントあり・練習・学ぶ問い方で外した問い方は通常の記録にしない", async () => {
    useCourse("detail");
    await commitAnswer(lesson, check("find-spine"), attempt("sample"));
    await commitAnswer(lesson, check("find-angle"), attempt("correct", true));
    await commitAnswer(lesson, check("name-socket"), attempt("correct"), null, "practice");
    expect(await db.reviewEvents.count()).toBe(0);
    expect(await db.learned.count()).toBe(0);
    // 練習の答えは初めの答えにならないので、あとで思い出す節で答えれば入る
    await commitAnswer(lesson, check("name-socket"), attempt("correct"));
    expect(await db.reviewEvents.count()).toBe(1);

    await db.reviewEvents.clear();
    await db.settings.clear();
    preferences.studyFacets = ["locate", "ja2en"];
    await commitAnswer(lesson, check("find-spine"), attempt("correct"));
    expect(await db.reviewEvents.count()).toBe(0);
  });

  it("途中で書けなかったら、講座の答えも通常の記録も残らない", async () => {
    useCourse("detail");
    vi.spyOn(db.learned, "put").mockRejectedValueOnce(new Error("書けない"));
    await expect(commitAnswer(lesson, check("find-spine"), attempt("correct"))).rejects.toThrow();
    expect(await db.schedules.count()).toBe(0);
    expect(await db.reviewEvents.count()).toBe(0);
    expect(await db.settings.get(progressKey(lesson.id))).toBeUndefined();
    // もう一度答えれば、初めの答えとして入る
    await commitAnswer(lesson, check("find-spine"), attempt("correct"));
    expect(await db.reviewEvents.count()).toBe(1);
  });

  it("講座の続きはこの端末だけ（同期・書き出しに入れない。ログアウトして消すときは消す）", async () => {
    useCourse("detail");
    await saveProgress(newProgress(lesson, new Date(at)));
    await db.settings.put({ key: "deviceId", value: "device-1", updatedAt: at });
    expect(isDeviceSetting(progressKey(lesson.id))).toBe(true);
    expect((await exportBackup()).settings.map((s) => s.key)).not.toContain(progressKey(lesson.id));
    expect((await db.outbox.toArray()).map((o) => o.key).join(" ")).not.toContain("osteology.");
    await eraseLocal();
    expect(await db.settings.get(progressKey(lesson.id))).toBeUndefined();
    expect(await db.settings.get("deviceId")).toBeTruthy();
  });
});
