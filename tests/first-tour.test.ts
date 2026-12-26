import "fake-indexeddb/auto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { termById } from "../src/content";
import { beginnerUnits } from "../src/course";
import { nextLesson } from "../src/ui/lessons";
import type { LearnedTerm } from "../src/db";
import { preferences } from "../src/settings";
import { LAYERS, layerAt } from "../src/ui/body-layers";
import { FINGER_FLEXORS, FLEXOR_CHOICES, inHeart, tappedRate, TOUR_WORDS, tourUnitOf, type HeartBox } from "../src/ui/first-tour";
import { SHOWCASE_UNTIL, showsShowcase, SIGHTS } from "../src/ui/showcase";
import * as motionList from "../src/motion-list";
import { JOINT_MOTIONS, type JointMotionData } from "../src/joint-motions";

/** docs/最初の体験.md */
describe("最初の体験", () => {
  it("学ぶ2語は初心者コースのレッスンにあり、指を曲げる筋は動きのデータにある", () => {
    expect(TOUR_WORDS).toHaveLength(2);
    for (const id of TOUR_WORDS) expect(beginnerUnits.map((unit) => unit.id)).toContain(tourUnitOf(id));
    const grip = JSON.parse(readFileSync("public/motions/joints/grip.json", "utf8")) as JointMotionData;
    for (const id of FINGER_FLEXORS) {
      expect(termById.has(id), id).toBe(true);
      expect(grip.muscles.map((m) => m.term)).toContain(id);
    }
    expect(grip.spans.map((span) => span.key)).toContain("squeeze");
    expect(FLEXOR_CHOICES.map((choice) => choice.id)).toContain("forearm");
  });

  it("心臓の予想は、正面から見て心臓の中かどうかで分ける", () => {
    const box: HeartBox = { x: [-0.04, 0.07], y: [1.16, 1.29] };
    expect(inHeart([0.01, 1.22, 0.1], box)).toBe(true);
    for (const point of [[0.1, 1.22, 0.1], [-0.1, 1.22, 0.1], [0.01, 1.0, 0.1], [0.065, 1.285, 0.1]] as [number, number, number][]) expect(inHeart(point, box)).toBe(false);
  });

  it("体験のあとの「次の1つ」は、体験で最後に学んだ心尖のレッスン（心臓）", () => {
    const before = { ...preferences };
    preferences.mode = "beginner";
    try {
      const learned: LearnedTerm[] = TOUR_WORDS.map((termId, i) => ({ termId, unitId: tourUnitOf(termId), learnedAt: new Date(2026, 11, 25, 10, 0, i).toISOString() }));
      expect(nextLesson(learned)?.id).toBe("b-cv-heart");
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
  it("3つだけに絞ってある", () => expect(SIGHTS).toHaveLength(3));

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
