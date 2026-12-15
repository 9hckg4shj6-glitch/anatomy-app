import "fake-indexeddb/auto";
import { db, isDeviceSetting } from "../src/db";
import { putReview, Rating, recordReview } from "../src/fsrs";

// 骨学の学習のために分けた所（src/fsrs.ts の putReview・src/db.ts の端末ごとの設定）が、今までの記録を変えないこと
describe("骨学の学習を足しても今までの記録は変わらない", () => {
  beforeEach(async () => {
    await Promise.all([db.schedules.clear(), db.reviewEvents.clear(), db.settings.clear()]);
  });

  it("ふつうの答えは今までどおり1回書いて1回知らせる", async () => {
    let told = 0;
    const listener = () => told++;
    window.addEventListener("anatomy:reviewed", listener);
    await recordReview("femur", "point", Rating.Good, { durationMs: 1000, source: "review" }, new Date("2026-12-01T00:00:00Z"));
    window.removeEventListener("anatomy:reviewed", listener);
    expect(told).toBe(1);
    expect(await db.reviewEvents.count()).toBe(1);
    expect((await db.schedules.get("femur:point"))?.reps).toBe(1);
  });

  it("putReview はトランザクションの中で、前の覚え具合から次を決める（知らせない）", async () => {
    let told = 0;
    const listener = () => told++;
    window.addEventListener("anatomy:reviewed", listener);
    await db.transaction("rw", db.schedules, db.reviewEvents, () => putReview("femur", "locate", Rating.Good, { durationMs: null, source: "lesson" }, new Date("2026-12-01T00:00:00Z")));
    await db.transaction("rw", db.schedules, db.reviewEvents, () => putReview("femur", "locate", Rating.Good, { durationMs: null, source: "review" }, new Date("2026-12-05T00:00:00Z")));
    window.removeEventListener("anatomy:reviewed", listener);
    expect(told).toBe(0);
    expect((await db.schedules.get("femur:locate"))?.reps).toBe(2);
    expect((await db.reviewEvents.orderBy("reviewedAt").toArray()).map((e) => e.source)).toEqual(["lesson", "review"]);
  });

  it("端末ごとの設定は今までのものと osteology. だけ（ほかの設定は今までどおり同期する）", () => {
    for (const key of ["deviceId", "sync.owner", "osteology.progress.v1.scapula-basics"]) expect(isDeviceSetting(key)).toBe(true);
    for (const key of ["course", "mode", "studyFacets", "profile", "osteology", "exam.progress"]) expect(isDeviceSetting(key)).toBe(false);
  });
});
