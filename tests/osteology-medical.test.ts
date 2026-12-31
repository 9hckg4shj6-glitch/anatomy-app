import terms from "./osteology-medical-terms.json";
import { termById } from "../src/content";
import { catalog, lessonProblems, loadLesson, nextEntry, regions, shelfOf, stepTargets } from "../src/osteology/catalog";
import { STEP_VIEWS, type Lesson, type Step } from "../src/osteology/types";

/** 骨学の学習で使わない言葉（この学習は、試験のためのものではない） */
const PLAIN_WORDS_BANNED = /試験|授業|講義|記述|exam/;
/** 文を「。」「？」で区切る */
const sentences = (text: string): string[] => (text.match(/[^。？！]+[。？！]?/g) ?? []).map((part) => part.trim());

/** 医学へ進む（#/osteology の4段目。docs/骨学の学習.md「医学へ進む」） */
const entries = catalog.filter((entry) => shelfOf(entry) === "medical");
const lessons: Lesson[] = [];
for (const entry of entries) lessons.push((await loadLesson(entry.id)).lesson!);
const everyLesson: Lesson[] = [];
for (const entry of catalog) everyLesson.push((await loadLesson(entry.id)).lesson!);

/** 名前の行・凡例・切りかえで、語の名前（日本語・英語）を見せる語 */
const named = (step: Step): string[] => [...stepTargets(step), ...("words" in step ? step.words ?? [] : [])];
const plain = (id: string) => termById.get(id)!.ja.replace(/（.*?）/g, "");
const spoken = (step: Step): string[] => [step.cue, ...("memo" in step ? [step.memo] : []), ...("touch" in step ? [step.touch] : []), ...(step.more ?? []),
  ...("alt" in step ? (step.alt ?? []).map((alt) => alt.cue) : []), ...(step.kind === "question" ? [step.question, step.why, step.wrong] : [])].filter((text): text is string => !!text);

describe("医学へ進む: 段と並び", () => {
  it("4つめの段で、理解を深めるの後ろに並ぶ。見出しは9つ、どれもレッスンがある", () => {
    expect(entries.length).toBe(137);
    expect(catalog.slice(-entries.length)).toEqual(entries);
    const shelf = regions.filter((region) => region.section === "medical");
    expect(shelf.map((region) => region.id)).toEqual(["med-basic", "med-trunk", "med-upper", "med-lower", "med-skull", "med-skull-more", "med-joints", "med-joints-more", "med-all"]);
    for (const region of shelf) expect(entries.some((entry) => entry.region === region.id), region.id).toBe(true);
    // 理解を深めるの最後（骨を見分ける）から、骨のつくりへ続く
    expect(nextEntry("compare-vertebrae")?.id).toBe("bone-living");
  });

  it("どのレッスンも、前回の1問から始まり、まとめで終わる。問いの節が2つ以上ある", () => {
    for (const lesson of lessons) {
      expect(lessonProblems(lesson), lesson.id).toEqual([]);
      expect(lesson.steps[0], lesson.id).toMatchObject({ id: "q-before", kind: "question" });
      expect(lesson.steps.at(-1)!.kind, lesson.id).toBe("wrap");
      expect(lesson.steps.filter((step) => step.kind === "question").length, lesson.id).toBeGreaterThan(2);
    }
  });
});

describe("医学へ進む: 骨の内容がそろっている", () => {
  it("医学で学ぶ骨と、骨のそばの語382が、骨学の学習だけで、名前を見せて教えられている", () => {
    const shown = new Set(everyLesson.flatMap((lesson) => lesson.steps.flatMap(named)));
    expect(terms.length).toBe(382);
    for (const id of terms) expect(termById.has(id), id).toBe(true);
    expect(terms.filter((id) => !shown.has(id))).toEqual([]);
  });

  it("答えを書かせる問いは無く、選ぶか、3Dで指すだけ", () => {
    for (const lesson of lessons) {
      for (const step of lesson.steps) if (step.kind === "question") expect(step.options ?? step.tap, `${lesson.id} ${step.id}`).toBeTruthy();
      for (const check of lesson.checks) expect(["point", "locate"], check.id).toContain(check.kind);
    }
  });
});

describe("医学へ進む: 文の決まり", () => {
  it("1文は46字まで。使わない言葉（試験・授業など）が無い", () => {
    for (const lesson of lessons) for (const step of lesson.steps) for (const text of spoken(step)) {
      for (const sentence of sentences(text)) expect(sentence.length, `${lesson.id} ${step.id}: ${sentence}`).toBeLessThanOrEqual(46);
      expect(text, `${lesson.id} ${step.id}`).not.toMatch(PLAIN_WORDS_BANNED);
    }
  });

  it("目印は、本文に名前を「」で出し、覚え方がある。問いの手がかりは18字まで、選択肢は8字まで", () => {
    for (const lesson of lessons) for (const step of lesson.steps) {
      const where = `${lesson.id} ${step.id}`;
      if (step.kind === "landmark") {
        expect(step.cue, where).toContain(`「${plain(step.targetId!)}」`);
        expect(step.memo, where).toBeTruthy();
      }
      if (step.kind !== "question") continue;
      expect(step.cue.length, where).toBeLessThanOrEqual(18);
      for (const option of step.options ?? []) {
        if (termById.has(option.id)) expect(option.label, where).toBe(plain(option.id));
        else expect(option.label.length, where).toBeLessThanOrEqual(8);
      }
    }
  });
});

describe("医学へ進む: 頭蓋の中を、じゃまな所を外して見せる（look）", () => {
  it("真上・真下などの向きを問題に使うのは、外して見せるレッスンだけ", () => {
    for (const lesson of everyLesson) for (const check of lesson.checks) {
      if ([check.view, ...check.practiceViews].some((view) => view in STEP_VIEWS)) expect(lesson.look, `${lesson.id} ${check.id}`).toBeTruthy();
    }
    const orbit = lessons.find((lesson) => lesson.id === "skull-orbit")!;
    const check = { ...orbit.checks[0], view: "top" as const };
    expect(lessonProblems({ ...orbit, checks: [check, ...orbit.checks.slice(1)] }).join()).toContain("向きの名前が無い: top");
  });

  it("頭蓋の中の8本は頭蓋冠を外して上から、天井の1本は下から見る。底と奥は、骨を外して見る", () => {
    const cuts = lessons.filter((lesson) => lesson.look?.cut);
    expect(cuts.filter((lesson) => lesson.look!.cut!.normal[1] === -1).map((lesson) => lesson.id)).toEqual(["skull-in-front", "skull-in-sella", "skull-in-middle", "skull-in-back", "skull-in-sinus", "skull-in-petrous", "skull-in-midline", "whole-holes"]);
    expect(cuts.filter((lesson) => lesson.look!.cut!.normal[1] === 1).map((lesson) => lesson.id)).toEqual(["skull-in-roof"]);
    for (const lesson of lessons.filter((other) => other.look?.hide)) expect(lesson.look!.hide, lesson.id).toContain("mandible");
  });

  it("外す所が無い・切る面の長さがちがう・骨でない語は、検査で止まる", () => {
    const lesson = lessons.find((other) => other.id === "skull-in-front")!;
    expect(lessonProblems({ ...lesson, look: { bone: "neurocranium" } }).join()).toContain("外す所");
    expect(lessonProblems({ ...lesson, look: { bone: "neurocranium", cut: { normal: [0, -2, 0], at: -1.56 } } }).join()).toContain("長さが 1 でない");
    expect(lessonProblems({ ...lesson, look: { bone: "neurocranium", hide: ["crista-galli"] } }).join()).toContain("骨の語が無い");
  });
});
