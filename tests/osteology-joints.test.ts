import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import { catalog, lessonProblems, loadLesson, regions, shelfOf, stepTargets } from "../src/osteology/catalog";
import type { Lesson } from "../src/osteology/types";

/** 関節と靱帯（#/osteology の4段目の見出し。骨と靱帯を一緒に見せる together）と、2026-12-31 に足した部位・見分けるのレッスン。docs/骨学の学習.md */
const joints: Lesson[] = [];
for (const entry of catalog.filter((other) => other.region === "med-joints" || other.region === "med-joints-more")) joints.push((await loadLesson(entry.id)).lesson!);
const every: Lesson[] = [];
for (const entry of catalog) every.push((await loadLesson(entry.id)).lesson!);
const byId = (id: string) => every.find((lesson) => lesson.id === id)!;

describe("関節と靱帯", () => {
  it("医学へ進むの、全身をつなげて見るの前に、基本の15本（総仕上げを入れて）と、くわしくの20本。骨を見分けるは5本", () => {
    expect(catalog.filter((entry) => entry.region === "med-joints").length).toBe(15);
    expect(joints.length).toBe(35);
    const shelf = regions.filter((region) => region.section === "medical").map((region) => region.id);
    expect(shelf.slice(-3)).toEqual(["med-joints", "med-joints-more", "med-all"]);
    for (const lesson of joints) expect(shelfOf(catalog.find((entry) => entry.id === lesson.id)!), lesson.id).toBe("medical");
    expect(catalog.filter((entry) => entry.region === "compare").map((entry) => entry.id)).toEqual(["compare-scapula", "compare-joints", "compare-forearm", "compare-leg", "compare-vertebrae"]);
  });

  it("主な靱帯・半月・円板と、関節の名前を、名前を見せて教える", () => {
    const shown = new Set(joints.flatMap((lesson) => lesson.steps.flatMap((step) => [...stepTargets(step), ...("words" in step ? step.words ?? [] : [])])));
    for (const id of ["ball-and-socket-joint", "hinge-joint", "ellipsoid-joint", "saddle-joint", "pivot-joint", "plane-joint", "shoulder-joint", "glenoid-labrum", "coracoclavicular-ligament",
      "annular-ligament-of-radius", "radiocarpal-joint", "intervertebral-disc", "nucleus-pulposus", "ligamenta-flava", "median-atlanto-axial-joint", "temporomandibular-joint", "sacro-iliac-joint",
      "pubic-symphysis", "hip-joint", "iliofemoral-ligament", "knee-joint", "anterior-cruciate-ligament", "medial-meniscus", "tibial-collateral-ligament", "patellar-ligament", "ankle-joint",
      "anterior-talofibular-ligament", "deltoid-ligament", "plantar-calcaneonavicular-ligament",
      "joint-of-head-of-rib", "costotransverse-joint", "sternoclavicular-joint", "carpometacarpal-joint-of-thumb"]) expect(shown.has(id), id).toBe(true);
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

describe("骨の出っ張りと、そこに付く筋", () => {
  const lessons = ["shoulder-muscles", "hip-muscles"].map(byId);

  it("骨の部位を、付く筋と一緒に見せて教え、部位の名前で答える", () => {
    const pairs = lessons.flatMap((lesson) => lesson.steps.flatMap((step) => (step.kind === "landmark" ? [`${step.targetId}: ${(step.words ?? []).join(" ")}`] : [])));
    expect(pairs).toEqual([
      "lesser-tubercle: subscapularis",
      "greater-tubercle: supraspinatus infraspinatus teres-minor",
      "coracoid-process: pectoralis-minor coracobrachialis short-head-of-biceps-brachii",
      "medial-border-of-scapula: serratus-anterior rhomboid-major rhomboid-minor",
      "greater-trochanter: gluteus-medius gluteus-minimus piriformis",
      "lesser-trochanter: iliopsoas",
      "anterior-superior-iliac-spine: sartorius tensor-fasciae-latae",
      "anterior-inferior-iliac-spine: rectus-femoris",
      "ischial-tuberosity: semitendinosus semimembranosus long-head-of-biceps-femoris",
    ]);
  });

  it("光らせる筋は、その節で一緒に見せている（見えない筋を問わない）", () => {
    for (const lesson of every) for (const step of lesson.steps) for (const id of step.glow ?? []) {
      if (termById.get(id)!.system !== "muscular") continue;
      expect(step.scope, `${lesson.id} ${step.id}`).toBe("single");
      expect(step.together ?? lesson.together ?? [], `${lesson.id} ${step.id} ${id}`).toContain(id);
    }
  });
});

describe("名前を答えさせていなかった所の補い（2026-12-31）", () => {
  it("どれも、名前を選ぶ問いがある", () => {
    const answers = new Set(every.flatMap((lesson) => lesson.steps.flatMap((step) => (step.kind === "question" ? [step.options?.find((option) => option.id === step.answer)?.label ?? ""] : []))));
    for (const name of ["生理的弯曲", "眼窩口", "小泉門", "ヤコビー線", "分界線", "オトガイ孔", "肩甲切痕", "仙骨管", "後仙骨孔", "仙骨裂孔", "小口蓋孔", "下眼窩裂", "坐骨結節",
      "肋骨頭関節", "肋横突関節", "胸鎖関節", "母指の手根中手関節", "前縁", "後縁", "内側稜", "果溝", "橈骨頚", "外側上顆", "内側上顆", "関節面"]) expect(answers.has(name), name).toBe(true);
  });
});
