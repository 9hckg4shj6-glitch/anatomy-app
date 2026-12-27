import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import indexJson from "../public/models/index.json";
import pinsJson from "../content/pins.json";

// 口の模型（docs/口の模型.md、scripts/mouth/）と、IE-Map から作った内耳（docs/設計.md、scripts/ear/）
const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[] }> }).terms;
const elements = (id: string) => (terms[id]?.elements ?? []).slice().sort();
const pins = pinsJson as unknown as Record<string, { at: number[][] }>;

describe("口の模型", () => {
  it("唇・舌・歯肉・口蓋・口蓋弓・扁桃は、口の模型の部品だけで描く", () => {
    for (const id of ["lip", "tongue", "gingiva", "hard-palate", "soft-palate", "uvula", "palatoglossal-arch", "palatopharyngeal-arch", "palatine-tonsil"]) {
      expect(elements(id).length, id).toBeGreaterThan(0);
      expect(elements(id).filter((e) => !e.startsWith("MO_")), id).toEqual([]);
    }
    expect(elements("fauces").every((e) => e.startsWith("MO_"))).toBe(true);
  });

  it("前から 唇・舌・口蓋垂 の順に並び、口蓋垂は軟口蓋の下にたれる", () => {
    const c = (id: string) => terms[id].center;
    expect(c("lip")[2]).toBeGreaterThan(c("tongue")[2]);
    expect(c("tongue")[2]).toBeGreaterThan(c("uvula")[2]);
    expect(c("uvula")[1]).toBeLessThan(c("soft-palate")[1]);
    expect(c("hard-palate")[1]).toBeGreaterThan(c("tongue")[1]);
  });

  it("舌のピンは 舌尖→舌体→舌盲孔→舌根 の順で前から後ろへ並ぶ", () => {
    const z = ["apex-of-tongue", "body-of-tongue", "foramen-caecum-of-tongue", "root-of-tongue"].map((id) => pins[id].at[0][2]);
    expect(z).toEqual(z.slice().sort((a, b) => b - a));
  });
});

describe("内耳（IE-Map から）", () => {
  it("商用に使えない Z-Anatomy の蝸牛・前庭を使わず、作った部品だけで描く", () => {
    for (const id of ["cochlea", "vestibule", "bony-labyrinth", "membranous-labyrinth", "semicircular-canals", "utricle", "saccule", "ampullary-crest", "oval-window", "round-window"]) {
      expect(elements(id).length, id).toBeGreaterThan(0);
      expect(elements(id).filter((e) => !e.startsWith("ZE_")), id).toEqual([]);
    }
    const all = Object.values(terms).flatMap((t) => t.elements);
    expect(all.filter((e) => /^ZA_(left_|right_)?(cochlea|vestibule)$/i.test(e))).toEqual([]);
  });

  it("蝸牛は前庭の前、半規管は後ろ。前庭窓は蝸牛窓より上で、どちらもアブミ骨の近く", () => {
    const c = (id: string) => terms[id].center;
    expect(c("cochlea")[2]).toBeGreaterThan(c("vestibule")[2]);
    expect(c("semicircular-canals")[2]).toBeLessThan(c("vestibule")[2]);
    expect(c("oval-window")[1]).toBeGreaterThan(c("round-window")[1]);
    expect(Math.abs(c("oval-window")[1] - c("stapes")[1])).toBeLessThan(0.002);
  });

  it("実測から作った骨迷路は模式と書かず、作った蝸牛管・稜・窓は模式と書く", () => {
    for (const id of ["bony-labyrinth", "utricle", "saccule", "scala-tympani"]) expect(termById.get(id)?.schematic, id).toBeFalsy();
    for (const id of ["cochlear-duct", "ampullary-crest", "oval-window", "round-window"]) expect(termById.get(id)?.schematic, id).toBe(true);
  });
});
