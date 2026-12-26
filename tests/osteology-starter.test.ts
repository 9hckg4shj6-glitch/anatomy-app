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

const tours: Lesson[] = [];
for (const entry of catalog.filter((other) => other.kind === "tour" && !other.starter)) tours.push((await loadLesson(entry.id)).lesson!);
const meetings = tours.filter((lesson) => lesson.meet);

describe("全身をめぐる: 骨に出会うレッスン", () => {
  it("新しい骨は1本に3〜4つで、画面1つに骨1つ。さわる所と覚え方があり、3つ先の画面までに問う", () => {
    expect(meetings.length).toBe(14);
    for (const lesson of meetings) {
      const fresh = meets(lesson);
      expect(fresh.length, lesson.id).toBeGreaterThanOrEqual(3);
      expect(fresh.length, lesson.id).toBeLessThanOrEqual(4);
      expect(fresh, lesson.id).toEqual(lesson.targetIds);
      lesson.steps.forEach((step, i) => {
        if (!("targetId" in step) || !step.targetId) return;
        const where = `${lesson.id} ${step.id}`;
        expect(step.touch, where).toBeTruthy();
        expect(step.memo, where).toBeTruthy();
        expect(step.cue, where).toContain(`「${termById.get(step.targetId)!.ja.replace(/（.*）$/, "")}」`);
        expect(lesson.steps.slice(i + 1, i + 4).some((other) => other.kind === "question" || other.kind === "recall"), where).toBe(true);
      });
      // 並べて見る（色を消して思い出せる）→ 確かめる → まとめ
      expect(lesson.steps.slice(-3).map((step) => step.id), lesson.id).toEqual(["together", "recall", "wrap"]);
      const together = lesson.steps.at(-3)!;
      expect("names" in together && together.names, lesson.id).toEqual(lesson.targetIds);
      expect("alt" in together && together.alt!.some((alt) => alt.plain), lesson.id).toBe(true);
      // 名前→場所 と 場所→名前 を混ぜる
      const kinds = new Set(checksOf(lesson).map((check) => check.kind));
      expect(kinds.has("point") && kinds.has("locate"), lesson.id).toBe(true);
    }
  });

  it("まとめて見るレッスンの骨は、みな前に出会った骨か大きなまとまり（まとめて見る画面で初めて会う骨は無い）", () => {
    // 骨1本の名前ではない、大きなまとまり
    const known = new Set([...starters.flatMap(meets), "neurocranium", "viscerocranium", "pectoral-girdle", "bones-of-free-upper-limb", "bones-of-free-lower-limb", "cuneiforms"]);
    for (const lesson of tours) {
      if (lesson.meet) {
        for (const id of meets(lesson)) known.add(id);
        continue;
      }
      const fresh = [...new Set(lesson.steps.flatMap((step) => ("names" in step ? step.names ?? [] : [])))].filter((id) => !known.has(id));
      expect(fresh, lesson.id).toEqual([]);
    }
  });

  it("1つの文は長くしない（まとめのほか、本文・さわる・覚え方は1文50字まで）", () => {
    for (const lesson of tours) for (const step of lesson.steps) {
      if (step.kind === "wrap") continue;
      for (const text of [step.cue, "touch" in step ? step.touch : "", "memo" in step ? step.memo : ""]) {
        for (const sentence of (text ?? "").split("。")) expect(sentence.length, `${lesson.id} ${step.id}: ${sentence}`).toBeLessThanOrEqual(50);
      }
    }
  });
});

describe("全身をめぐる: 区切りのまとめ", () => {
  const reviews = catalog.filter((entry) => entry.checkpoint);

  it("部位の見出しの終わりにあり、値はすぐ次のレッスン。新しい骨は出さない", () => {
    expect(reviews.map((entry) => entry.id)).toEqual(["trunk-review", "arm-review", "leg-review"]);
    for (const entry of reviews) {
      const next = nextEntry(entry.id)!;
      expect(next.id, entry.id).toBe(entry.checkpoint);
      expect(next.region, entry.id).not.toBe(entry.region);
      const before = new Set([...lessons, ...tours.slice(0, tours.findIndex((lesson) => lesson.id === entry.id))].flatMap((lesson) => lesson.steps.flatMap(stepTargets)));
      const lesson = tours.find((other) => other.id === entry.id)!;
      for (const id of lesson.steps.flatMap(stepTargets)) expect(before.has(id), `${entry.id} ${id}`).toBe(true);
    }
  });

  it("見直す前に思い出す問いが3つ（前回の1問と、何本か前の骨2つ）。確かめる問題の選択肢には、みな説明がある", () => {
    for (const entry of reviews) {
      const lesson = tours.find((other) => other.id === entry.id)!;
      expect(lesson.steps.slice(0, 3).map((step) => step.kind), entry.id).toEqual(["question", "question", "question"]);
      expect(lesson.steps.slice(3).some((step) => step.kind === "question"), entry.id).toBe(false);
      const previous = tours[tours.indexOf(lesson) - 1].steps.flatMap(stepTargets);
      for (const step of lesson.steps.slice(1, 3)) if (step.kind === "question") expect(previous, `${entry.id} ${step.id}`).not.toContain(step.tap?.termId ?? step.answer);
      for (const check of checksOf(lesson)) for (const id of check.choices ?? []) if (id !== check.targetId) expect(check.confusions?.[id], `${entry.id} ${check.id} ${id}`).toBeTruthy();
      expect(lesson.range?.size, entry.id).toBe(3);
    }
  });

  it("総まとめまでに、骨の名前はどれも一度は英語で問う（頭蓋の区分・自由上肢骨などの大きなまとまりのほか）", () => {
    const english = new Set(tours.flatMap((lesson) => checksOf(lesson).filter((check) => check.lang === "en" || check.kind === "ja2en" || check.kind === "en2ja").map((check) => check.targetId)));
    const taught = new Set([...starters, ...meetings].flatMap(meets));
    expect([...taught].filter((id) => !english.has(id))).toEqual([]);
  });
});

describe("全身をめぐるの途中の問い", () => {
  it("どのレッスンにも途中の問いがあり、2本目からは前回の骨の1問で始まる。教えていない骨は、問いにも選択肢にも出さない", () => {
    // はじめの一歩からの順で、それまでに見せた骨
    const known = new Set(lessons.flatMap((lesson) => lesson.steps.flatMap(stepTargets)));
    tours.forEach((lesson, at) => {
      const questions = lesson.steps.filter((step) => step.kind === "question");
      if (lesson.id !== "review-all") {
        expect(questions.length, lesson.id).toBeGreaterThanOrEqual(2);
        if (at > 0) expect(lesson.steps[0].id, lesson.id).toBe("q-before");
      }
      const before = lesson.steps[0];
      if (before.id === "q-before" && before.kind === "question") {
        // 前回の骨は、すぐ前のレッスンで見せた骨
        expect(tours[at - 1].steps.flatMap(stepTargets), lesson.id).toContain(before.tap?.termId ?? before.answer);
      }
      for (const step of lesson.steps) {
        if (step.kind === "question") for (const id of asks(step)) expect(known.has(id), `${lesson.id} ${step.id} ${id}`).toBe(true);
        for (const id of stepTargets(step)) known.add(id);
        // 見くらべる節で2つ一緒に光らせる骨（橈骨と尺骨、脛骨と腓骨）
        if (step.kind === "compare") for (const id of step.pair.flatMap((side) => side.glow ?? [])) known.add(id);
      }
      if (lesson.meet) for (const check of checksOf(lesson)) {
        for (const id of [check.targetId, ...(check.choices ?? []), ...Object.keys(check.confusions ?? {})]) expect(known.has(id), `${lesson.id} ${check.id} ${id}`).toBe(true);
        for (const id of check.choices ?? []) if (id !== check.targetId) expect(check.confusions?.[id], `${lesson.id} ${check.id} ${id}`).toBeTruthy();
      }
    });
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

  it("まとめて見るレッスンを始めている人には、その前の「骨に出会う」レッスンを勧めない。まだの人には目次の順に勧める", () => {
    const pick = (list: ReturnType<typeof row>[]) => pickToday(list, shelf, (item) => list.find((other) => other.id === catalog.find((entry) => entry.id === item.id)!.meet))?.item.id;
    expect(pick([row("skeleton-map", "done"), row("skull-cover", "new"), row("skull-bones", "new")])).toBe("skull-cover");
    expect(pick([row("skeleton-map", "done"), row("skull-cover", "new"), row("skull-bones", "done"), row("spine-parts", "new"), row("spine", "new")])).toBe("spine-parts");
    // 区切りのまとめも、先の部位を始めている人には勧めない
    const next = (list: ReturnType<typeof row>[]) => pickToday(list, shelf, (item) => { const entry = catalog.find((other) => other.id === item.id)!; return list.find((other) => other.id === (entry.meet ?? entry.checkpoint)); })?.item.id;
    expect(next([row("thorax", "done"), row("trunk-review", "new"), row("upper-limb", "new")])).toBe("trunk-review");
    expect(next([row("thorax", "done"), row("trunk-review", "new"), row("upper-limb", "done"), row("hand-near", "new"), row("hand", "new")])).toBe("hand-near");
    expect(next([row("thorax", "done"), row("trunk-review", "new"), row("upper-limb", "done"), row("review-all", "done"), row("scapula-basics", "new")])).toBe("scapula-basics");
    // 途中にしている「骨に出会う」レッスンは残す
    expect(pick([row("skeleton-map", "done"), row("skull-cover", "doing"), row("skull-bones", "done")])).toBe("skull-cover");
    // 前からの人（まとめて見る10本をみな終えた人）は、理解を深めるへ
    expect(pick([row("skeleton-map", "done"), row("hand-near", "new"), row("hand", "done"), row("review-all", "done"), row("scapula-basics", "new")])).toBe("scapula-basics");
  });
});
