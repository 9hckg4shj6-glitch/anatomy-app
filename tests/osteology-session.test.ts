import scapulaJson from "../content/osteology/upper/scapula.json";
import {
  answer, lessonState, missedChecks, newProgress, nextCheck, nextStepId, parseProgress, pickNow, prevStepId, recheckChecks, selfAnswer, startCheck, useHint, visit, wrapSummary,
  type Attempt,
} from "../src/osteology/session";
import type { Lesson } from "../src/osteology/types";

const lesson = scapulaJson as unknown as Lesson;
const at = new Date("2026-12-15T01:00:00Z");
const check = (id: string) => lesson.checks.find((c) => c.id === id)!;
const attempt = (outcome: Attempt["outcome"], assisted = false, when = at): Attempt => ({ outcome, assisted, at: when.toISOString() });

describe("骨学の学習の進み方", () => {
  it("初めは最初の節、前後へ移れて、まとめを見たら終わり", () => {
    let p = newProgress(lesson, at);
    expect(p.currentStepId).toBe("where");
    expect(lessonState(p)).toBe("new");
    expect(prevStepId(lesson, "where")).toBeNull();
    expect(nextStepId(lesson, "where")).toBe("shape");
    expect(nextStepId(lesson, "wrap")).toBeNull();
    p = visit(lesson, p, "shape", at);
    expect(p.currentStepId).toBe("shape");
    expect(lessonState(p)).toBe("doing");
    p = visit(lesson, p, "wrap", at);
    expect(lessonState(p)).toBe("done");
    expect(p.completedAt).toBeTruthy();
  });

  it("保存した値から同じ節・同じ問題に戻る。壊れた値は捨てる", () => {
    let p = visit(lesson, newProgress(lesson, at), "recall", at);
    p = startCheck(p, "find-spine", at);
    const back = parseProgress(JSON.parse(JSON.stringify(p)), lesson, at)!;
    expect(back.currentStepId).toBe("recall");
    expect(back.currentCheckId).toBe("find-spine");
    expect(parseProgress(null, lesson, at)).toBeNull();
    expect(parseProgress({ schemaVersion: 9 }, lesson, at)).toBeNull();
    expect(parseProgress({ ...p, lessonId: "other" }, lesson, at)).toBeNull();
  });

  it("教材の版が上がったら確認の答えは消し、見た節は残す。消えた節にいたら見ていない最初の節へ", () => {
    let p = visit(lesson, newProgress(lesson, at), "where", at);
    p = visit(lesson, p, "shape", at);
    p = answer(p, check("find-spine"), attempt("correct"), true).progress;
    const newer = { ...lesson, revision: lesson.revision + 1 };
    const upgraded = parseProgress({ ...p, currentStepId: "gone" }, newer, at)!;
    expect(upgraded.firstResults).toEqual({});
    expect(upgraded.visitedStepIds).toEqual(expect.arrayContaining(["where", "shape"]));
    expect(upgraded.currentStepId).toBe("spine");
  });

  it("初めの答えは1回だけ。2回目以降と練習は練習として残る", () => {
    let p = newProgress(lesson, at);
    const first = answer(p, check("find-spine"), attempt("wrong"), false);
    expect(first.first).toBe(true);
    p = first.progress;
    const again = answer(p, check("find-spine"), attempt("correct"), true);
    expect(again.first).toBe(false);
    expect(again.progress.firstResults["find-spine"].outcome).toBe("wrong");
    expect(again.progress.practiceResults["find-spine"].outcome).toBe("correct");
    // 練習（もう一度探す）で先に答えても、初めの答えにはならない
    const practice = answer(newProgress(lesson, at), check("find-angle"), attempt("correct"), false, "practice");
    expect(practice.first).toBe(false);
    expect(practice.progress.firstResults["find-angle"]).toBeUndefined();
    expect(practice.progress.practiceResults["find-angle"].outcome).toBe("correct");
  });

  it("ヒント・見本は自力の答えにしない。ヒントは読み直しても残る", () => {
    expect(selfAnswer(attempt("correct"))).toBe(true);
    expect(selfAnswer(attempt("correct", true))).toBe(false);
    expect(selfAnswer(attempt("sample"))).toBe(false);
    let p = startCheck(newProgress(lesson, at), "find-angle", at);
    p = useHint(p, "find-angle", at);
    const back = parseProgress(JSON.parse(JSON.stringify(p)), lesson, at)!;
    expect(back.pending).toEqual({ checkId: "find-angle", hints: 1 });
  });

  it("まとめ: 自力・迷った・通常の復習に入れた語・講座の中だけの語。迷ったものだけを選び直せる", () => {
    let p = newProgress(lesson, at);
    p = answer(p, check("find-spine"), attempt("correct"), true).progress;
    p = answer(p, check("name-socket"), attempt("wrong"), true).progress;
    p = answer(p, check("find-angle"), attempt("sample"), false).progress;
    const sum = wrapSummary(lesson, p);
    expect(sum.self).toEqual(["spine-of-scapula"]);
    expect(sum.registered).toEqual(expect.arrayContaining(["spine-of-scapula", "glenoid-cavity"]));
    expect(sum.lessonOnly).toEqual(["inferior-angle-of-scapula"]);
    expect(missedChecks(lesson, p).map((c) => c.id)).toEqual(["name-socket", "find-angle"]);
    expect(nextCheck(lesson, p)).toBeNull();
  });

  it("翌日以降の見直しは、前の日に答えた目印を最大3つ（同じ日には出さない）", () => {
    let p = newProgress(lesson, at);
    for (const id of ["find-spine", "name-socket", "find-angle"]) p = answer(p, check(id), attempt("correct"), false).progress;
    expect(recheckChecks(lesson, p, at)).toEqual([]);
    const tomorrow = new Date(at.getTime() + 36 * 3600 * 1000);
    expect(recheckChecks(lesson, p, tomorrow).length).toBe(3);
    expect(recheckChecks(lesson, p, tomorrow, new Set(["spine-of-scapula"])).map((c) => c.targetId)).not.toContain("spine-of-scapula");
  });

  it("入口の今やること: 途中の授業（最後にさわったもの）→ まだの最初の授業 → みな終えたら最後にさわった授業", () => {
    const later = new Date("2026-12-15T05:00:00Z");
    const doing = (when: Date) => visit(lesson, newProgress(lesson, when), "shape", when);
    const done = (when: Date) => visit(lesson, newProgress(lesson, when), "wrap", when);
    expect(pickNow([])).toBeNull();
    // 何もしていなければ目次の最初
    expect(pickNow([{ id: "a", progress: null }, { id: "b", progress: null }])).toEqual({ item: { id: "a", progress: null }, state: "new" });
    // 終えた授業の次の、まだの授業
    expect(pickNow([{ id: "a", progress: done(at) }, { id: "b", progress: null }])?.item.id).toBe("b");
    // 目次の途中の授業を終えたら、その次（初めの授業に戻らない）。最後まで行ったら初めから
    expect(pickNow([{ id: "a", progress: null }, { id: "b", progress: done(at) }, { id: "c", progress: null }])?.item.id).toBe("c");
    expect(pickNow([{ id: "a", progress: null }, { id: "b", progress: null }, { id: "c", progress: done(at) }])?.item.id).toBe("a");
    // 途中が2つなら、最後にさわった方
    const two = pickNow([{ id: "a", progress: doing(at) }, { id: "b", progress: doing(later) }, { id: "c", progress: null }]);
    expect(two?.item.id).toBe("b");
    expect(two?.state).toBe("doing");
    // みな終えていれば、最後にさわった授業の「もう一度」
    const all = pickNow([{ id: "a", progress: done(later) }, { id: "b", progress: done(at) }]);
    expect(all).toMatchObject({ item: { id: "a" }, state: "done" });
  });
});
