import { describe, expect, it } from "vitest";
import { terms } from "../src/content";
import { catalog, loadLesson, stepTargets } from "../src/osteology/catalog";
import type { Lesson, Step } from "../src/osteology/types";

/** 4段目の終わりの総仕上げ5本と、細かい部位・靱帯の続き（2026-12-31）。docs/骨学の学習.md・docs/骨学の教え方.md の「総仕上げの型」 */
const every: Lesson[] = [];
for (const entry of catalog) every.push((await loadLesson(entry.id)).lesson!);
const taughtIn = (step: Step): string[] => [...(step.kind === "landmark" && step.targetId ? [step.targetId] : []), ...("words" in step ? step.words ?? [] : [])];
const finishes = ["trunk-finish", "upper-finish", "lower-finish", "skull-finish", "joint-finish"];

describe("総仕上げ", () => {
  it("5本とも、その見出しの最後にある", () => {
    for (const id of finishes) {
      const entry = catalog.find((other) => other.id === id)!;
      expect(catalog.filter((other) => other.region === entry.region).at(-1)!.id, id).toBe(id);
    }
  });

  it("新しい語を出さず、前のレッスンで名前を見せた語だけを問う。前回の1問で始まり、見直しが2画面、名前の問いが6つ以上", () => {
    for (const id of finishes) {
      const at = every.findIndex((lesson) => lesson.id === id);
      const lesson = every[at];
      const before = new Set(every.slice(0, at).flatMap((other) => other.steps.flatMap((step) => [...stepTargets(step), ...taughtIn(step)])));
      expect(lesson.steps[0].id, id).toBe("q-before");
      expect(lesson.steps.at(-1)!.kind, id).toBe("wrap");
      expect(lesson.steps.flatMap(taughtIn), id).toEqual([]);
      const looks = lesson.steps.filter((step) => step.kind === "shape");
      expect(looks.length, id).toBe(2);
      for (const step of looks) expect(step.kind === "shape" && (step.alt ?? []).length, `${id} ${step.id}`).toBeGreaterThanOrEqual(2);
      const names = lesson.steps.filter((step) => step.kind === "question" && step.id.startsWith("q-") && step.id !== "q-before");
      expect(names.length, id).toBeGreaterThanOrEqual(6);
      for (const step of names) if (step.kind === "question") for (const option of step.options ?? []) expect(before.has(option.id), `${id} ${step.id} ${option.id}`).toBe(true);
      expect(lesson.steps.filter((step) => step.id.startsWith("f-")).length, id).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("骨と関節の語は、ほとんどがレッスンで名前を見せている", () => {
  it("どこでも光らせず、名前も見せていない骨・関節の語は4つだけ（特別な目印の無い番号の椎骨3つと、肘関節）", () => {
    const shown = new Set(every.flatMap((lesson) => lesson.steps.flatMap((step) => [...taughtIn(step), ...stepTargets(step), ...("alt" in step ? (step.alt ?? []).flatMap((alt) => [...(alt.termId ? [alt.termId] : []), ...(alt.glow ?? [])]) : [])])));
    for (const entry of catalog) for (const id of [...(entry.names ?? []), ...(entry.targetIds ?? [])]) shown.add(id);
    const rest = terms.filter((term) => (term.system === "skeletal" || term.system === "joints") && !shown.has(term.id)).map((term) => term.id);
    // 肘関節は、腕尺・腕橈・上橈尺関節をまとめた名前として文で教える
    expect(rest.sort()).toEqual(["elbow-joint", "eleventh-thoracic-vertebra", "fourth-cervical-vertebra", "second-lumbar-vertebra"]);
  });
});
