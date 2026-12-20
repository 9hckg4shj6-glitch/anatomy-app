import fs from "node:fs";
import path from "node:path";
import shapesJson from "../content/osteology/basics/bone-shapes.json";
import skeletal from "../content/terms/skeletal.json";
import pins from "../content/pins.json";
import { termById } from "../src/content";
import { lessonProblems } from "../src/osteology/catalog";
import { switchTo, type StageState } from "../src/osteology/scene";
import type { Lesson, ObserveStep, QuestionStep } from "../src/osteology/types";

/** 長骨の中（骨のつくり。docs/骨学の学習.md「長骨の中を切って見る」） */

const shapes = shapesJson as unknown as Lesson;
const INSIDE = ["compact-substance", "spongy-substance", "medullary-cavity", "epiphyseal-line", "bone-periosteum"];
const PINNED = ["bone-diaphysis", "bone-epiphysis", "bone-nutrient-foramen"];

describe("骨のつくり（長骨の中）の語", () => {
  it("骨格系の先頭の単元「骨のつくり（長骨の中）」に8語。中の5語は大腿骨の模式の部品、3語は大腿骨のピン", () => {
    const unit = skeletal.units[0];
    expect(unit.id).toBe("skel-bone-structure");
    expect(unit.terms.map((t) => t.id).sort()).toEqual([...INSIDE, ...PINNED].sort());
    for (const id of INSIDE) {
      const term = termById.get(id)!;
      expect(term.parts?.[0]).toMatch(/ of femur$/);
      // 骨の中にあって外から見えない（名前→位置の問い方は出さない）
      expect(term.xray).toBe(true);
    }
    // 骨膜は骨の面をおおう膜なので、強調したときだけ描く
    expect(termById.get("bone-periosteum")).toMatchObject({ veil: true, tuck: true });
    for (const id of PINNED) {
      expect(termById.get(id)?.of).toBe("femur");
      expect((pins as Record<string, unknown>)[id]).toBeTruthy();
    }
  });

  it("作った部品の作り方を scripts/made/index.mjs に登録してある（data-raw は公開しない）", () => {
    const made = fs.readFileSync(path.join(__dirname, "../scripts/made/index.mjs"), "utf8");
    expect(made).toContain("data-raw/bone-inside/parts.json");
  });
});

describe("骨を切って中を見せる節", () => {
  const inside = shapes.steps.find((step) => step.id === "inside") as ObserveStep;

  it("「骨の中」の節は、この骨だけの範囲で大腿骨を縦に切り、中の5語を凡例に出す", () => {
    expect(lessonProblems(shapes)).toEqual([]);
    expect(inside.scope).toBe("single");
    expect(inside.cut?.show).toEqual(INSIDE);
    expect(inside.names).toEqual(INSIDE);
    // 後ろ半分を残す（面の向きは後ろ）。前から見る
    expect(inside.cut!.normal[2]).toBeLessThan(-0.99);
    expect(inside.view).toBe("front");
  });

  it("切りかえで切るのをやめ（cut: null）、もう一度切れる。書かなければ切ったまま", () => {
    const base: StageState = { bone: "femur", scope: "single", view: "front", glow: [], cut: inside.cut };
    expect(switchTo(base, { id: "a", label: "寄る", closeUp: ["head-of-femur"], cue: "" }).cut).toEqual(inside.cut);
    const outside = switchTo(base, inside.alt!.find((alt) => alt.id === "outside")!);
    expect(outside.cut).toBeNull();
    expect(switchTo(outside, inside.alt!.find((alt) => alt.id === "inside")!).cut).toEqual(inside.cut);
  });

  it("切り口で海綿質をタップする問い（答えは講座の中だけ。確認の問題・revision は変えない）", () => {
    const q = shapes.steps.find((step) => step.id === "q-spongy") as QuestionStep;
    expect(q.tap?.termId).toBe("spongy-substance");
    expect(q.cut?.show).toContain("spongy-substance");
    expect(shapes.checks).toEqual([]);
    expect(shapes.revision).toBe(1);
  });

  it("全身の範囲で切る・部品の無い語を切り口に見せる・凡例が切り口に無い、は教材の検査で落ちる", () => {
    const broken = (patch: Partial<ObserveStep>) => ({ ...shapes, steps: shapes.steps.map((step) => (step.id === "inside" ? { ...step, ...patch } : step)) }) as Lesson;
    expect(lessonProblems(broken({ scope: "whole" })).join()).toContain("この骨だけ");
    expect(lessonProblems(broken({ cut: { ...inside.cut!, show: ["head-of-femur"] } })).join()).toContain("部品を持つ語だけ");
    expect(lessonProblems(broken({ names: [...INSIDE, "femur"] })).join()).toContain("切り口に見せる語に無い");
  });

  it("今までの節の ID は変えずに残す（足したのは q-spongy だけ）", () => {
    const ids = shapes.steps.map((step) => step.id);
    for (const id of ["kinds", "long", "short", "flat", "irregular", "sesamoid", "parts", "inside", "q-long", "q-short", "q-flat", "q-irregular", "q-inside", "wrap"]) expect(ids).toContain(id);
    expect(ids.indexOf("q-spongy")).toBe(ids.indexOf("q-inside") + 1);
  });
});
