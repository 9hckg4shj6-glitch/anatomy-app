import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import { catalog, checksOf, loadLesson, nextEntry, shelfOf, stepTargets } from "../src/osteology/catalog";
import { newProgress, pickToday, visit } from "../src/osteology/session";
import type { Lesson, QuestionStep } from "../src/osteology/types";

/** はじめの一歩（骨を1つも知らない人の段。書き方の決まりは docs/骨学の教え方.md） */
const entries = catalog.filter((entry) => shelfOf(entry) === "start");
const lessons: Lesson[] = [];
for (const entry of entries) lessons.push((await loadLesson(entry.id)).lesson!);
const starters = lessons.filter((lesson) => lesson.starter);

/** 節・問題で問う骨と、選択肢に出す骨 */
const asks = (step: QuestionStep): string[] => [...(step.tap ? [step.tap.termId] : []), ...(step.options ?? []).map((option) => option.id).filter((id) => termById.get(id)?.system === "skeletal")];
/** その節で初めて会う骨 */
const meets = (lesson: Lesson): string[] => lesson.steps.flatMap((step) => ("targetId" in step && step.targetId ? [step.targetId] : []));

describe("はじめの一歩", () => {
  it("骨のレッスン7本 → 向きの言葉 → まとめ → 全身をめぐる の順に続く", () => {
    expect(entries.map((entry) => entry.id)).toEqual(["first-core", "first-arm", "first-leg", "first-shoulder", "first-hip", "first-hand", "first-foot", "first-steps", "first-review"]);
    expect(catalog.slice(0, 9)).toEqual(entries);
    expect(nextEntry("first-review")?.id).toBe("skeleton-map");
  });

  it("新しい骨は1本に3〜4つで、画面1つに骨1つ。どの骨にも、さわる所と覚え方がある", () => {
    for (const lesson of starters.filter((other) => other.id !== "first-review")) {
      const fresh = meets(lesson);
      expect(fresh.length, lesson.id).toBeGreaterThanOrEqual(3);
      expect(fresh.length, lesson.id).toBeLessThanOrEqual(4);
      expect([...fresh].sort(), lesson.id).toEqual([...lesson.targetIds].sort());
      for (const step of lesson.steps) if ("targetId" in step && step.targetId) {
        expect(step.touch, `${lesson.id} ${step.id}`).toBeTruthy();
        expect(step.memo, `${lesson.id} ${step.id}`).toBeTruthy();
        // 名前は本文に「」で出す（読みは名前の行のふりがなで。本文で繰り返すと、さわる所が画面の下にかくれる）
        const term = termById.get(step.targetId)!;
        expect(step.cue, `${lesson.id} ${step.id}`).toContain(`「${term.ja.replace(/（.*）$/, "")}」`);
      }
    }
  });

  it("教えていない骨は、問いにも選択肢にも、まちがいの説明にも出さない（肋軟骨だけは、押したときに言う）", () => {
    const known = new Set<string>();
    for (const lesson of lessons) {
      for (const step of lesson.steps) {
        for (const id of stepTargets(step)) known.add(id);
        if (step.kind === "question") for (const id of asks(step)) expect(known.has(id), `${lesson.id} ${step.id} ${id}`).toBe(true);
      }
      for (const check of [...checksOf(lesson), ...(lesson.practiceBank?.checks ?? [])]) {
        for (const id of [check.targetId, ...(check.choices ?? []), ...Object.keys(check.confusions ?? {})]) {
          expect(known.has(id) || id === "costal-cartilages", `${lesson.id} ${check.id} ${id}`).toBe(true);
        }
        // まちがいの選択肢にはみな説明があり、英語は見せるだけで問わない
        for (const id of check.choices ?? []) if (id !== check.targetId) expect(check.confusions?.[id], `${lesson.id} ${check.id} ${id}`).toBeTruthy();
        expect(["point", "locate"]).toContain(check.kind);
        expect(check.lang).toBeUndefined();
      }
    }
    expect(known.size).toBeGreaterThanOrEqual(22);
  });

  it("出会ってから3つ先の画面までに、問いがある。2本目からは前回の骨の1問で始まる", () => {
    for (const lesson of starters.filter((other) => other.id !== "first-review")) {
      lesson.steps.forEach((step, i) => {
        if (!("targetId" in step) || !step.targetId) return;
        expect(lesson.steps.slice(i + 1, i + 4).some((other) => other.kind === "question" || other.kind === "recall"), `${lesson.id} ${step.id}`).toBe(true);
      });
      if (lesson.id === "first-core") continue;
      const before = lesson.steps[0];
      expect(before.kind, lesson.id).toBe("question");
      const previous = starters[starters.indexOf(lesson) - 1];
      if (before.kind === "question") expect(previous.targetIds, lesson.id).toContain(before.tap?.termId ?? before.answer);
    }
  });

  it("まとめの練習は、教えた22語をみな1回ずつ持つ", () => {
    const taught = starters.flatMap(meets);
    const bank = lessons.find((lesson) => lesson.id === "first-review")!.practiceBank!;
    expect(new Set(taught).size).toBe(22);
    expect([...bank.terms].sort()).toEqual([...taught].sort());
  });
});

describe("全身をめぐるの途中の問い", () => {
  it("5つ以上の名前を続けて見せるレッスンは、確かめる節の前にも問いがある。問う骨はそれまでに見せている", async () => {
    for (const entry of catalog.filter((other) => other.kind === "tour" && !other.starter && other.id !== "review-all")) {
      const lesson = (await loadLesson(entry.id)).lesson!;
      const questions = lesson.steps.filter((step) => step.kind === "question");
      expect(questions.length, entry.id).toBeGreaterThanOrEqual(2);
      const known = new Set<string>();
      for (const step of lesson.steps) {
        for (const id of stepTargets(step)) known.add(id);
        // 見くらべる節で2つ一緒に光らせる骨（橈骨と尺骨、脛骨と腓骨）
        if (step.kind === "compare") for (const id of step.pair.flatMap((side) => side.glow ?? [])) known.add(id);
        if (step.kind === "question") for (const id of asks(step)) expect(known.has(id), `${entry.id} ${step.id} ${id}`).toBe(true);
      }
    }
  });
});

describe("今やることを段で選ぶ", () => {
  const at = new Date("2026-12-25T01:00:00Z");
  const row = (id: string, state: "new" | "doing" | "done") => {
    const lesson = lessons.find((other) => other.id === id) ?? lessons[0];
    const progress = state === "new" ? null : visit(lesson, newProgress(lesson, at), state === "done" ? "wrap" : lesson.steps[1].id, at);
    return { id, progress };
  };
  const shelf = (item: { id: string }) => shelfOf(catalog.find((entry) => entry.id === item.id)!);

  it("はじめての人は1本目。向きの言葉だけを前に終えていた人も1本目から", () => {
    expect(pickToday([row("first-core", "new"), row("first-steps", "new"), row("skeleton-map", "new")], shelf)).toMatchObject({ item: { id: "first-core" }, state: "new" });
    expect(pickToday([row("first-core", "new"), row("first-steps", "done"), row("first-review", "new"), row("skeleton-map", "new")], shelf)?.item.id).toBe("first-core");
    expect(pickToday([row("first-core", "done"), row("first-arm", "doing"), row("first-leg", "new")], shelf)).toMatchObject({ item: { id: "first-arm" }, state: "doing" });
  });

  it("段を終えたら全身をめぐるへ。もう全身をめぐるを始めている人には、はじめの一歩を勧めない", () => {
    expect(pickToday([row("first-core", "done"), row("first-review", "done"), row("skeleton-map", "new"), row("scapula-basics", "new")], shelf)?.item.id).toBe("skeleton-map");
    expect(pickToday([row("first-core", "new"), row("skeleton-map", "done"), row("skull-bones", "new")], shelf)?.item.id).toBe("skull-bones");
    expect(pickToday([row("first-core", "new"), row("skeleton-map", "done"), row("scapula-basics", "new")], shelf)?.item.id).toBe("scapula-basics");
  });
});
