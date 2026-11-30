import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { organById, termById, type PlateIndex } from "../src/content";
import { journeyById } from "../src/journeys";
import { PLATE_ROUTES } from "../src/plate-routes";
import { SECTION_FINDS, sectionFindHref } from "../src/section-finds";

// 追加・改訂案の③ 呼吸と嚥下の見比べ・⑥ 3Dで見た場所を断面図で探す（docs/追加・改訂案.md）
const plates = (JSON.parse(readFileSync("public/plates/index.json", "utf8")) as PlateIndex).plates;
const models = JSON.parse(readFileSync("public/models/index.json", "utf8")) as { terms: Record<string, unknown> };
const inside = ([x, y]: readonly number[]) => x >= 0 && x <= 1 && y >= 0 && y <= 1;

describe("③ 平面図の通り道（呼吸と飲み込む）", () => {
  it("通り道のある図は臓器の図にあり、道の語は図の名前にある（食道のように図に無い所は ja で書く）", () => {
    for (const [plateId, config] of Object.entries(PLATE_ROUTES)) {
      expect([...organById.values()].some((organ) => organ.plates.some((plate) => plate.id === plateId)), plateId).toBe(true);
      const labels = plates[plateId].labels;
      for (const route of config.routes) {
        for (const step of route.steps) {
          if (step.term) {
            expect(termById.has(step.term), step.term).toBe(true);
            expect(labels.some((label) => label.term === step.term), `${route.id} ${step.term}`).toBe(true);
          } else expect(step.ja, route.id).toBeTruthy();
        }
        expect(route.path.length).toBeGreaterThan(3);
        for (const p of [...route.path, route.travelerAt, ...route.gates.flatMap((gate) => [gate.from, gate.to, gate.tagAt])]) expect(inside(p), `${route.id} ${p}`).toBe(true);
      }
      for (const question of config.questions) {
        expect(config.routes.some((route) => route.id === question.route), question.prompt).toBe(true);
        expect(question.answer).toBeLessThan(question.choices.length);
        expect(new Set(question.choices).size).toBe(question.choices.length);
      }
    }
  });

  it("飲み込むときは鼻と気管への道をふさぎ、呼吸のときは食道の入口が閉じている", () => {
    const config = PLATE_ROUTES["pharynx-sagittal"];
    const swallow = config.routes.find((route) => route.id === "swallow")!;
    expect(swallow.gates.map((gate) => gate.tag)).toEqual(["軟口蓋が上がる", "喉頭蓋が倒れる", "声門も閉じる"]);
    expect(config.routes.find((route) => route.id === "breath")!.gates.map((gate) => gate.tag)).toEqual(["食道の入口は閉じている"]);
  });

  it("食べ物の旅の咽頭から、のどの図の「飲み込む」へ行ける", () => {
    const stop = journeyById.get("food")!.stops.find((item) => item.id === "pharynx")!;
    expect(stop.see?.href).toBe("#/organs/pharynx/pharynx-sagittal/@swallow");
  });
});

describe("⑥ 3Dで見た場所を断面図で探す", () => {
  it("局所解剖の語は3Dで切って見せる語で、探す語は図の大きく見せる所の中にあり、3Dにも形がある", () => {
    for (const find of SECTION_FINDS) {
      expect(termById.get(find.region)?.region?.section, find.id).toBeTruthy();
      expect(organById.get(find.organ)?.plates.some((plate) => plate.id === find.plate), find.id).toBe(true);
      expect(sectionFindHref(find)).toBe(`#/organs/${find.organ}/${find.plate}/@find`);
      const [x0, y0, x1, y1] = find.view;
      for (const target of find.targets) {
        const label = plates[find.plate].labels.find((item) => item.term === target.term);
        expect(label, target.term).toBeTruthy();
        expect(label!.at[0] >= x0 && label!.at[0] <= x1 && label!.at[1] >= y0 && label!.at[1] <= y1, target.term).toBe(true);
        expect(models.terms[target.term], target.term).toBeTruthy();
        expect(target.where.length).toBeGreaterThan(10);
      }
    }
  });

  it("手根管は、中を通る神経・腱と、屋根・床と、手根管の外の尺骨神経を探す", () => {
    const find = SECTION_FINDS.find((item) => item.id === "carpal-tunnel")!;
    expect(find.targets.map((target) => target.term)).toEqual(["median-nerve", "flexor-retinaculum-of-wrist", "flexor-pollicis-longus", "ulnar-nerve", "hamate"]);
  });
});
