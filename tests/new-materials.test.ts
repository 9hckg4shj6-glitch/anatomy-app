import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import plateIndex from "../public/plates/index.json";
import art from "../content/trace-art.json";
import { organs, termById, type PlateIndex } from "../src/content";
import { EMBRYO_GLB } from "../src/embryo-file";
import { EMBRYO_STAGES } from "../src/embryo-stages";
import { measureOf, PELVIS_POINTS, PELVIS_QUIZ_POINTS, PELVIS_TERMS, pelvisPointById, SEXES } from "../src/pelvis";
import { PELVIS_GLB, PELVIS_UNIT } from "../src/pelvis-file";
import { pelvisQuestions } from "../src/ui/pelvis";
import { traceModel, TRACES } from "../src/traces";

// 使えそうな素材とUI（docs/使えそうな素材とUI.md）で足したもの: 胚の育ち・なぞって描く・男女の骨盤
const index = plateIndex as unknown as PlateIndex;
const plateIds = new Set(organs.flatMap((organ) => organ.plates.map((plate) => plate.id)));

describe("胚の育ち", () => {
  it("3Dのファイルがあり、中に全部の段階が入っている", () => {
    const file = `public/${EMBRYO_GLB}`;
    expect(existsSync(file)).toBe(true);
    const buffer = readFileSync(file);
    const json = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString("utf8")) as { nodes: { name?: string }[] };
    for (const item of EMBRYO_STAGES) expect(json.nodes.some((node) => node.name === `stage-${item.stage}`), `段階${item.stage}`).toBe(true);
  });

  it("段階が進むほど大きく、つなぐ平面図は発生の臓器の図にある", () => {
    const development = new Set(organs.find((organ) => organ.id === "development")!.plates.map((plate) => plate.id));
    EMBRYO_STAGES.forEach((item, i) => {
      expect(item.length[0]).toBeLessThan(item.length[1]);
      if (i) expect(item.length[1]).toBeGreaterThan(EMBRYO_STAGES[i - 1].length[1]);
      expect(item.marks.length).toBeGreaterThanOrEqual(3);
      for (const [id] of item.plates) expect(development.has(id), id).toBe(true);
    });
  });
});

describe("なぞって描く", () => {
  it("すすめる4枚の手本の絵があり、描く順とくらべる所がある", () => {
    expect(TRACES).toHaveLength(4);
    for (const item of TRACES) {
      const model = traceModel(item.id, index)!;
      expect(model, item.id).toBeTruthy();
      expect(existsSync(`public/${model.url}`), model.url).toBe(true);
      expect(model.w).toBeGreaterThan(0);
      expect(item.steps.length).toBeGreaterThanOrEqual(4);
      expect(new Set(item.checks).size).toBe(item.checks.length);
      if (item.plate) expect(plateIds.has(item.plate)).toBe(true);
      else expect(item.id in art).toBe(true);
    }
  });

  it("どの平面図も手本にできる。知らない ID は手本なし", () => {
    for (const id of plateIds) if (index.plates[id]) expect(traceModel(id, index)?.steps.length, id).toBeGreaterThan(0);
    expect(traceModel("no-such-plate", index)).toBeNull();
  });
});

describe("男女の骨盤", () => {
  it("3Dのファイルに、男女の寛骨と仙骨が入っている", () => {
    const buffer = readFileSync(`public/${PELVIS_GLB}`);
    const json = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString("utf8")) as { nodes: { name?: string }[] };
    const names = new Set(json.nodes.map((node) => node.name));
    for (const sex of ["m", "f"]) for (const part of ["", "-hip-r", "-hip-l", "-sacrum"]) expect(names.has(sex + part), sex + part).toBe(true);
  });

  it("測った値が、書いてある男女の違いと同じ向きで、線の長さとも合う", () => {
    const [m, f] = [measureOf("m"), measureOf("f")];
    expect(f.subpubic).toBeGreaterThan(m.subpubic + 15);
    expect(f.transverse / f.conjugate).toBeGreaterThan(m.transverse / m.conjugate);
    expect(f.spinous).toBeGreaterThan(m.spinous);
    expect(f.sacrumLength).toBeLessThan(m.sacrumLength);
    expect(f.notch).toBeGreaterThan(m.notch);
    for (const sex of ["m", "f"] as const) {
      const { marks, spinous, transverse, conjugate } = measureOf(sex);
      const mm = (a: number[], b: number[]) => Math.hypot(...a.map((v, k) => v - b[k])) / PELVIS_UNIT;
      expect(Math.abs(mm(marks.spines[0], marks.spines[1]) - spinous)).toBeLessThan(1);
      expect(Math.abs(mm(marks.sides[0], marks.sides[1]) - transverse)).toBeLessThan(1);
      expect(Math.abs(mm(marks.top, marks.promontory) - conjugate)).toBeLessThan(1);
      // x の大きい方が本人の左（体の3Dと同じ決まり）
      expect(marks.sides[0][0]).toBeLessThan(marks.sides[1][0]);
      expect(marks.notch[0][0]).toBeGreaterThan(0);
    }
  });

  it("見くらべる所の語があり、値の無い所は無い", () => {
    for (const item of PELVIS_POINTS) {
      expect(termById.has(item.term), item.term).toBe(true);
      for (const row of item.rows) for (const sex of ["m", "f"] as const) expect(row.of(measureOf(sex))).toMatch(/\d(°|cm)$/);
    }
    for (const [term, point] of PELVIS_TERMS) {
      expect(termById.has(term), term).toBe(true);
      if (point) expect(pelvisPointById.has(point), point).toBe(true);
    }
  });

  it("問いは見る所ごとに男女1回ずつで、同じ見る所が続かない", () => {
    for (let n = 0; n < 60; n++) {
      const questions = pelvisQuestions();
      expect(questions).toHaveLength(PELVIS_QUIZ_POINTS.length * 2);
      expect(new Set(questions.map((q) => q.point + q.sex)).size).toBe(questions.length);
      questions.forEach((q, i) => { if (i) expect(q.point).not.toBe(questions[i - 1].point); });
      for (const q of questions) expect(SEXES[q.sex]).toBeTruthy();
    }
  });
});
