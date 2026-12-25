import primerJson from "../content/osteology/intro/first-steps.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import {
  answerQuestion, questionResults,
  answer, lessonState, missedChecks, newProgress, nextCheck, nextStepId, parseProgress, pickNow, prevStepId, recheckChecks, selfAnswer, startCheck, useHint, visit, wrapSummary,
  type Attempt,
} from "../src/osteology/session";
import type { Lesson } from "../src/osteology/types";

const lesson = scapulaJson as unknown as Lesson;
const at = new Date("2026-12-15T01:00:00Z");
const check = (id: string) => lesson.checks.find((c) => c.id === id)!;
const attempt = (outcome: Attempt["outcome"], assisted = false, when = at): Attempt => ({ outcome, assisted, at: when.toISOString() });

describe("初めての骨学の問いの節（講座の中だけ）", () => {
  const primer = primerJson as unknown as Lesson;
  it("初めの答えだけを残し、読み直しても同じ。まとめは自分で正解・まちがい・見た・未回答を分ける", () => {
    let p = newProgress(primer, at);
    expect(p.answers).toEqual({});
    p = answerQuestion(p, "q-right", "wrong", at);
    p = answerQuestion(p, "q-right", "correct", at);
    expect(p.answers["q-right"].outcome).toBe("wrong");
    p = answerQuestion(p, "q-back", "correct", at);
    p = answerQuestion(p, "q-lateral", "sample", at);
    const back = parseProgress(JSON.parse(JSON.stringify(p)), primer, at)!;
    expect(back.answers).toEqual(p.answers);
    expect(questionResults(primer, back).map(({ step, result }) => [step.id, result])).toEqual([
      ["q-right", "unsure"], ["q-back", "self"], ["q-lateral", "sample"], ["q-proximal", "none"],
    ]);
  });

  it("前からある記録（answers が無い）も読め、知らない節・形の合わない答えは捨てる。版が上がったら消す", () => {
    const old = { ...newProgress(primer, at) } as Record<string, unknown>;
    delete old.answers;
    expect(parseProgress(old, primer, at)!.answers).toEqual({});
    const odd = { ...newProgress(primer, at), answers: { "q-back": { outcome: "correct", at: at.toISOString() }, gone: { outcome: "correct", at: at.toISOString() }, "q-right": { outcome: "maybe", at: 1 } } };
    expect(Object.keys(parseProgress(odd, primer, at)!.answers)).toEqual(["q-back"]);
    expect(parseProgress(odd, { ...primer, revision: primer.revision + 1 }, at)!.answers).toEqual({});
  });

  it("はじめての人の今やることは初めての骨学。肩甲骨を始めた人には、その続きを", () => {
    const items = [{ id: "first-steps", progress: null }, { id: "scapula-basics", progress: null }, { id: "scapula-processes", progress: null }];
    expect(pickNow(items)?.item.id).toBe("first-steps");
    const done = { ...visit(lesson, newProgress(lesson, at), "wrap", at) };
    const started = [items[0], { id: "scapula-basics", progress: done }, items[2]];
    expect(pickNow(started)?.item.id).toBe("scapula-processes");
  });

  it("主の道すじ（全身の骨をめぐる）を先に。目印のレッスンを途中にしていても、全身めぐりのまだの授業を出す", () => {
    const doing = visit(lesson, newProgress(lesson, at), "shape", at);
    const done = visit(lesson, newProgress(lesson, at), "wrap", at);
    const main = (item: { id: string }) => !item.id.startsWith("scapula");
    const items = [{ id: "first-steps", progress: done }, { id: "skeleton-map", progress: null }, { id: "scapula-basics", progress: doing }];
    expect(pickNow(items, main)).toMatchObject({ item: { id: "skeleton-map" }, state: "new" });
    // 主の道すじをみな終えたら、目印のレッスンの続き
    const finished = [{ id: "first-steps", progress: done }, { id: "skeleton-map", progress: done }, { id: "scapula-basics", progress: doing }];
    expect(pickNow(finished, main)).toMatchObject({ item: { id: "scapula-basics" }, state: "doing" });
    // main を渡さなければ今まで通り（途中の授業が先）
    expect(pickNow(items)).toMatchObject({ item: { id: "scapula-basics" }, state: "doing" });
  });
});

describe("骨学の学習の進み方", () => {
  it("初めは最初の節、前後へ移れて、まとめを見たら終わり", () => {
    let p = newProgress(lesson, at);
    expect(p.currentStepId).toBe("q-before");
    expect(lessonState(p)).toBe("new");
    expect(prevStepId(lesson, "q-before")).toBeNull();
    expect(prevStepId(lesson, "where")).toBe("q-before");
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
    let p = visit(lesson, newProgress(lesson, at), "q-before", at);
    p = visit(lesson, p, "where", at);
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
