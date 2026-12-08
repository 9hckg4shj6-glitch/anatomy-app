import { describe, expect, it } from "vitest";
// @ts-expect-error 型定義の無いビルド用スクリプト
import { gapReport } from "../scripts/model-gaps.mjs";
import pins from "../content/pins.json";
import indexJson from "../public/models/index.json";

/** 模型とピンの欠けの台帳（docs/模型とピンの欠け.md・content/model-gaps.json） */
describe("模型とピンの欠けの台帳", () => {
  const { plate, errors, kinds } = gapReport() as {
    plate: { id: string; kind: string }[];
    errors: string[];
    kinds: Record<string, { keep: boolean }>;
  };

  it("平面図だけの語にはみな種類があり、3Dにした語は台帳に残っていない", () => {
    expect(errors).toEqual([]);
  });

  it("3Dを作る語は減っていくだけ（増えたら台帳の種類を見直す）", () => {
    // 2026-12-08 の初回（段階1 その1）で 212 → 204。3Dにしたら下の数を減らす
    const todo = plate.filter((term) => !kinds[term.kind].keep).length;
    expect(todo).toBeLessThanOrEqual(204);
  });

  it("段階1 その1で3Dにした語は、形かピンを持つ", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[] }> }).terms;
    for (const id of ["cerebral-arterial-circle", "ileal-arteries", "subtendinous-bursa-of-triceps-brachii", "pericardium"]) expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
    for (const id of ["central-tendon-of-diaphragm", "right-crus-of-diaphragm", "left-crus-of-diaphragm", "medial-arcuate-ligament"]) {
      expect((pins as Record<string, unknown>)[id], id).toBeTruthy();
      expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
    }
  });

  it("部品がほかの系統の GLB にある語は homes を持ち、図鑑がその系統を読み込める", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { homes?: string[] }> }).terms;
    expect(terms["cerebral-arterial-circle"]?.homes).toEqual(["cardiovascular"]);
    expect(terms.pericardium?.homes).toEqual(["cardiovascular"]);
  });

  it("右脚は左脚より長く下へのびる（第3腰椎と第2腰椎）", () => {
    const low = (id: string) => Math.min(...(pins as Record<string, { at: number[][] }>)[id].at.map((p) => p[1]));
    expect(low("right-crus-of-diaphragm")).toBeLessThan(low("left-crus-of-diaphragm") - 0.02);
  });
});
