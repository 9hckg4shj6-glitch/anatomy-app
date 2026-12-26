import "fake-indexeddb/auto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { termById } from "../src/content";
import { beginnerUnits } from "../src/course";
import { nextLesson } from "../src/ui/lessons";
import type { LearnedTerm } from "../src/db";
import { facetsFor } from "../src/study";
import { preferences } from "../src/settings";
import { LAYERS, layerAt } from "../src/ui/body-layers";
import { tappedRate, TOUR_QUESTIONS, TOUR_WORDS, tourUnitOf } from "../src/ui/first-tour";
import { SHOWCASE_UNTIL, showsShowcase, SIGHTS } from "../src/ui/showcase";
import * as motionList from "../src/motion-list";
import { JOINT_MOTIONS } from "../src/joint-motions";

/** docs/最初の体験.md */
describe("最初の体験", () => {
  it("学ぶ3語は初心者コースのレッスンにあり、確かめる問い方で出せる", () => {
    for (const id of TOUR_WORDS) expect(beginnerUnits.map((unit) => unit.id)).toContain(tourUnitOf(id));
    expect(TOUR_QUESTIONS.map((question) => question.term).sort()).toEqual([...TOUR_WORDS].sort());
    for (const { term, facet } of TOUR_QUESTIONS) expect(facetsFor(termById.get(term)!)).toContain(facet);
  });

  it("選択肢に答えがあり、すべて語としてある", () => {
    for (const { term, facet, choices } of TOUR_QUESTIONS) {
      if (facet === "point") continue;
      expect(choices).toContain(term);
      for (const id of choices!) expect(termById.has(id)).toBe(true);
    }
  });

  it("体験のあとの「次の1つ」は、体験で最後に学んだ膝蓋骨のレッスン（脚の骨）", () => {
    const before = { ...preferences };
    preferences.mode = "beginner";
    try {
      const learned: LearnedTerm[] = TOUR_WORDS.map((termId, i) => ({ termId, unitId: tourUnitOf(termId), learnedAt: new Date(2026, 11, 25, 10, 0, i).toISOString() }));
      expect(nextLesson(learned)?.id).toBe(tourUnitOf("patella"));
    } finally {
      Object.assign(preferences, before);
    }
  });

  it("層は筋→骨→内臓→心臓と血管と替わり、間では重なる", () => {
    LAYERS.forEach((layer, i) => expect(layerAt(i)).toEqual(layer.opacity));
    expect(layerAt(0.5).muscular).toBeCloseTo(0.5);
    expect(layerAt(-1)).toEqual(layerAt(0));
    expect(layerAt(9)).toEqual(layerAt(LAYERS.length - 1));
  });

  it("脈の速さは4回そろってから出し、1回の間延びでは変わらない", () => {
    expect(tappedRate([0, 1000, 2000])).toBeNull();
    expect(tappedRate([0, 1000, 2000, 3000])).toBe(60);
    expect(tappedRate([0, 1000, 2000, 9000])).toBe(60);
    expect(tappedRate([0, 3000, 6000, 9000])).toBeNull();
  });
});

describe("今日の見どころ", () => {
  it("はじめのうちだけ出し、× で閉じたら出さない", () => {
    expect(showsShowcase(3, undefined)).toBe(true);
    expect(showsShowcase(3, true)).toBe(false);
    expect(showsShowcase(SHOWCASE_UNTIL, undefined)).toBe(false);
  });

  it("絵があり、動きの図鑑へのリンクは実際にある動き", () => {
    const motions = new Set<string>([...motionList.MOTIONS, ...JOINT_MOTIONS].map((motion) => motion.id));
    for (const { image, href } of SIGHTS) {
      expect(existsSync(join("public", image)), image).toBe(true);
      const id = /^#\/motions\/(.+)$/.exec(href)?.[1];
      if (id) expect(motions.has(id), id).toBe(true);
    }
  });
});
