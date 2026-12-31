import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import { catalog, lessonProblems, loadLesson, regions, shelfOf, stepTargets } from "../src/osteology/catalog";
import type { Lesson } from "../src/osteology/types";

/** 関節と靱帯（#/osteology の4段目の見出し。骨と靱帯を一緒に見せる together）と、2026-12-31 に足した部位・見分けるのレッスン。docs/骨学の学習.md */
const joints: Lesson[] = [];
for (const entry of catalog.filter((other) => other.region === "med-joints")) joints.push((await loadLesson(entry.id)).lesson!);
const every: Lesson[] = [];
for (const entry of catalog) every.push((await loadLesson(entry.id)).lesson!);
const byId = (id: string) => every.find((lesson) => lesson.id === id)!;

describe("関節と靱帯", () => {
  it("医学へ進むの、全身をつなげて見るの前に13本。骨を見分けるは5本", () => {
    expect(joints.length).toBe(13);
    const shelf = regions.filter((region) => region.section === "medical").map((region) => region.id);
    expect(shelf.slice(-2)).toEqual(["med-joints", "med-all"]);
    for (const lesson of joints) expect(shelfOf(catalog.find((entry) => entry.id === lesson.id)!), lesson.id).toBe("medical");
    expect(catalog.filter((entry) => entry.region === "compare").map((entry) => entry.id)).toEqual(["compare-scapula", "compare-joints", "compare-forearm", "compare-leg", "compare-vertebrae"]);
  });

  it("主な靱帯・半月・円板と、関節の名前を、名前を見せて教える", () => {
    const shown = new Set(joints.flatMap((lesson) => lesson.steps.flatMap((step) => [...stepTargets(step), ...("words" in step ? step.words ?? [] : [])])));
    for (const id of ["ball-and-socket-joint", "hinge-joint", "ellipsoid-joint", "saddle-joint", "pivot-joint", "plane-joint", "shoulder-joint", "glenoid-labrum", "coracoclavicular-ligament",
      "annular-ligament-of-radius", "radiocarpal-joint", "intervertebral-disc", "nucleus-pulposus", "ligamenta-flava", "median-atlanto-axial-joint", "temporomandibular-joint", "sacro-iliac-joint",
      "pubic-symphysis", "hip-joint", "iliofemoral-ligament", "knee-joint", "anterior-cruciate-ligament", "medial-meniscus", "tibial-collateral-ligament", "patellar-ligament", "ankle-joint",
      "anterior-talofibular-ligament", "deltoid-ligament", "plantar-calcaneonavicular-ligament"]) expect(shown.has(id), id).toBe(true);
  });

  it("光らせる・さがす靱帯は、その節で一緒に見せている（見えないものを問わない）", () => {
    for (const lesson of joints) for (const step of lesson.steps) {
      if (step.scope !== "single" || (step.bone && step.bone !== lesson.boneId)) continue;
      const beside = step.together ?? lesson.together ?? [];
      for (const id of [...(step.glow ?? []), ...(step.kind === "question" && step.tap ? [step.tap.termId] : [])]) {
        if (termById.get(id)!.system === "joints") expect(beside, `${lesson.id} ${step.id} ${id}`).toContain(id);
      }
    }
  });

  it("一緒に見せる語が無い・部位の語は、検査で止まる", () => {
    const lesson = joints.find((other) => other.id === "joint-knee")!;
    expect(lessonProblems(lesson)).toEqual([]);
    expect(lessonProblems({ ...lesson, together: ["no-such-term"] }).join()).toContain("一緒に見せる語が無い: no-such-term");
    expect(lessonProblems({ ...lesson, together: ["tibial-tuberosity"] }).join()).toContain("一緒に見せる語が無い: tibial-tuberosity");
  });
});

describe("骨を見分ける: 椎骨は1個だけを見て当てる", () => {
  it("3つの問題は、光らせずに1個の椎骨を見せる", () => {
    expect(byId("compare-vertebrae").checks.map((check) => check.specimen)).toEqual(["sixth-thoracic-vertebra", "fifth-cervical-vertebra", "third-lumbar-vertebra"]);
  });
});
