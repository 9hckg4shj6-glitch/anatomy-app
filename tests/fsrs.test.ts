import "fake-indexeddb/auto";
import { db } from "../src/db";
import { nextSchedule, Rating, recordReview, retrievability, State } from "../src/fsrs";

describe("押しまちがいの取り消し", () => {
  beforeEach(async () => {
    await Promise.all([db.schedules.clear(), db.reviewEvents.clear()]);
  });

  it("初めて解いた問題を取り消すと、覚え具合も解いた記録も残らない", async () => {
    const { undo } = await recordReview("femur", "point", Rating.Again, { durationMs: 1000, source: "review" });
    expect(await db.schedules.count()).toBe(1);
    await undo();
    expect(await db.schedules.count()).toBe(0);
    expect(await db.reviewEvents.count()).toBe(0);
  });

  it("前に解いたことのある問題は、解く前の覚え具合に戻る", async () => {
    const first = await recordReview("femur", "point", Rating.Good, { durationMs: 1000, source: "review" }, new Date("2026-10-01T00:00:00Z"));
    const second = await recordReview("femur", "point", Rating.Again, { durationMs: 1000, source: "review" }, new Date("2026-10-10T00:00:00Z"));
    expect(second.schedule.lapses + second.schedule.reps).toBeGreaterThan(first.schedule.reps);
    await second.undo();
    expect(await db.schedules.get("femur:point")).toEqual(first.schedule);
    expect(await db.reviewEvents.count()).toBe(1);
    expect((await db.schedules.get("femur:point"))?.state).not.toBe(State.New);
  });

  it("自信なしで付け直すと、記録は1回分のまま判定だけ替わり、何度押しても重ならない", async () => {
    const at = new Date("2026-10-01T00:00:00Z");
    const recorded = await recordReview("femur", "locate", Rating.Good, { durationMs: 1000, source: "review" }, at);
    const good = recorded.schedule;
    const hard = await recorded.regrade(Rating.Hard);
    expect(new Date(hard.due).getTime()).toBeLessThanOrEqual(new Date(good.due).getTime());
    expect(await db.reviewEvents.count()).toBe(1);
    expect((await db.reviewEvents.toArray())[0].rating).toBe(Rating.Hard);
    await recorded.regrade(Rating.Good);
    expect(await db.reviewEvents.count()).toBe(1);
    expect((await db.reviewEvents.toArray())[0].rating).toBe(Rating.Good);
    await recorded.undo();
    expect(await db.schedules.count()).toBe(0);
    expect(await db.reviewEvents.count()).toBe(0);
  });
});

/**
 * ts-fsrs を 5.4.2 から 6 に上げたとき（2026-12-27）の見張り。上げる前の版で計算した値と同じで、今までの記録がそのまま続くこと。
 * 1行は [評価, 前の復習からの日数, 段階, 強さ, 難しさ, 回数, 忘れた回数, 次までの日数（ゆらぎ無し）]
 */
const OLD_VERSION: [number, number, number, number, number, number, number, number][][] = [[[3,0,1,2.3065,2.11810397,1,0,0],
[3,0.01,2,2.3065,2.11121424,2,0,2],
[3,3,2,13.8358397,2.1043314,3,0,14],
[3,10,2,47.48846445,2.09745544,4,0,47],
[2,30,2,98.47799773,4.73915103,5,0,98],
[1,60,3,3.55601778,8.25602309,6,1,0],
[3,0.01,2,3.55601778,8.24299544,7,1,4],
[3,4,2,8.20147147,8.22998081,8,1,8]],
[[1,0,1,0.212,6.4133,1,0,0],
[3,0.001,1,0.24668919,6.40211507,2,0,0],
[3,0.01,2,0.28420636,6.39094132,3,0,1],
[2,2,2,1.81690253,7.58936704,4,0,2],
[3,7,2,8.60082761,7.57700604,5,0,9],
[1,9,3,1.26148585,9.18880673,6,1,0],
[1,0.01,3,0.44108467,9.71859466,7,1,0],
[3,0.02,2,0.48910215,9.70410443,8,1,1],
[3,1,2,1.10308083,9.68962869,9,1,2]],
[[2,0,1,1.2931,5.11217071,1,0,0],
[2,0.01,1,1.2931,6.74045952,2,0,0],
[3,0.5,1,1.33589976,6.72894743,3,0,0],
[3,1,2,3.70134855,6.71744685,4,0,4],
[3,40,2,27.29372013,6.70595777,5,0,27],
[3,200,2,135.60437419,6.69448018,6,0,136]]];

describe("ts-fsrs を上げても、計算の型は FSRS-6 のまま", () => {
  it("強さ・難しさ・段階・回数は上げる前の版と同じで、次の日はゆらぎの範囲", () => {
    for (const run of OLD_VERSION) {
      let at = new Date("2026-01-01T03:00:00Z");
      let schedule: ReturnType<typeof nextSchedule> | undefined;
      for (const [rating, days, state, stability, difficulty, reps, lapses, scheduled] of run) {
        at = new Date(at.getTime() + days * 86_400_000);
        schedule = nextSchedule(schedule, "femur", "locate", rating as 1 | 2 | 3, at);
        expect([schedule.state, schedule.reps, schedule.lapses]).toEqual([state, reps, lapses]);
        expect(schedule.stability).toBeCloseTo(stability, 5);
        expect(schedule.difficulty).toBeCloseTo(difficulty, 5);
        expect(Math.abs(schedule.scheduledDays - scheduled)).toBeLessThanOrEqual(Math.max(2, Math.ceil(scheduled * 0.2)));
        expect(schedule.cardId).toBe("femur:locate");
      }
    }
  });

  it("解いた直後は 100%、日付が変わっただけでは下がらず、日がたつほど下がる", () => {
    const at = new Date("2026-01-01T23:50:00Z");
    const schedule = nextSchedule(undefined, "femur", "locate", Rating.Good, at);
    expect(retrievability(schedule, new Date("2026-01-02T00:30:00Z"))).toBe(1);
    const week = retrievability(schedule, new Date("2026-01-08T23:55:00Z"))!;
    const month = retrievability(schedule, new Date("2026-02-01T00:00:00Z"))!;
    expect(week).toBeLessThan(0.9);
    expect(month).toBeLessThan(week);
    expect(retrievability(undefined)).toBeNull();
  });

  it("端末の時計がずれて、前の復習が未来になっていても解ける", () => {
    const first = nextSchedule(undefined, "femur", "locate", Rating.Good, new Date("2026-03-01T00:00:00Z"));
    expect(() => nextSchedule(first, "femur", "locate", Rating.Good, new Date("2026-02-01T00:00:00Z"))).not.toThrow();
  });
});
