import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import plateIndex from "../public/plates/index.json";
import art from "../content/trace-art.json";
import { organs, type PlateIndex } from "../src/content";
import { EMBRYO_GLB } from "../src/embryo-file";
import { EMBRYO_STAGES } from "../src/embryo-stages";
import { SECTION_FINDS } from "../src/section-finds";
import { traceModel, TRACES } from "../src/traces";

// 使えそうな素材とUI（docs/使えそうな素材とUI.md）で足したもの: 大腿の輪切り・胚の育ち・なぞって描く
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

describe("大腿の輪切り（写真・CT・色分け）", () => {
  it("3つの見え方の画像があり、断面図で探すの答えはその図のラベルにある", () => {
    const layers = index.plates["thigh-midsection"].layers!;
    expect(layers.map((layer) => layer.ja)).toEqual(expect.arrayContaining(["CT", "色分け"]));
    for (const url of [index.plates["thigh-midsection"].url, ...layers.map((layer) => layer.url)]) expect(existsSync(`public/${url}`), url).toBe(true);
    expect(SECTION_FINDS.some((find) => find.plate === "thigh-midsection")).toBe(true);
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
