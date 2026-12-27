import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import organsJson from "../content/organs.json";
import { organById, plateOfTerm } from "../src/content";

// 発生の図の差し替え（2026-11-29）: 自作の模式図4枚を、Commons の教科書・論文の図8枚に（docs/設計.md「発生の図を教科書・論文の図に」）
describe("発生の図を教科書・論文の図に", () => {
  type Spec = { id: string; art?: { page: string; license: string; file?: string; author: string } };
  const specs = organsJson.organs.find((organ) => organ.id === "development")!.plates as Spec[];
  const labelsOf = (plate: string) => organById.get("development")!.plates.find((item) => item.id === plate)!.labels.map((label) => (typeof label === "string" ? label : label.term));

  it("心臓 → 消化管 → 着床と神経管の順に10枚", () => {
    expect(specs.map((plate) => plate.id)).toEqual([
      "heart-tube", "heart-partitioning", "atrial-septation", "embryo-folding", "gut-tube", "gut-mesentery", "midgut-rotation", "pancreas-development",
      "implantation", "neurulation",
    ]);
  });

  it("どれも Commons の自由なライセンスの図で、自作の模式図は残っていない", () => {
    for (const plate of specs) {
      expect(plate.art?.page, plate.id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(plate.art?.license, plate.id).toMatch(/^CC BY(-SA)? \d\.\d$|^Public domain$/);
      expect(plate.art?.file, plate.id).toMatch(/^content\/diagrams\/[a-z-]+\.png$/);
      expect(existsSync(path.resolve(import.meta.dirname, "..", plate.art!.file!)), plate.id).toBe(true);
    }
    for (const name of ["heart-tube", "atrial-septation", "gut-tube", "pancreas-development"]) {
      expect(existsSync(path.resolve(import.meta.dirname, `../content/diagrams/${name}.svg`)), name).toBe(false);
    }
  });

  it("発生のレッスンの語は、それぞれの図の上にある", () => {
    const where = {
      "heart-tube": ["primitive-heart-tube", "truncus-arteriosus", "bulbus-cordis", "primitive-ventricle", "primitive-atrium", "sinus-venosus"],
      "heart-partitioning": ["ostium-primum", "septum-primum", "endocardial-cushion"],
      "atrial-septation": ["septum-primum", "ostium-secundum", "septum-secundum", "endocardial-cushion"],
      "gut-tube": ["foregut", "midgut", "hindgut", "vitelline-duct", "yolk-sac", "cloaca", "septum-transversum"],
      "gut-mesentery": ["dorsal-mesentery", "ventral-mesentery", "celiac-trunk", "superior-mesenteric-artery", "inferior-mesenteric-artery"],
      "midgut-rotation": ["primary-intestinal-loop", "physiological-umbilical-herniation", "superior-mesenteric-artery"],
      "pancreas-development": ["hepatic-diverticulum", "dorsal-pancreatic-bud", "ventral-pancreatic-bud"],
    };
    for (const [plate, terms] of Object.entries(where)) expect(labelsOf(plate), plate).toEqual(expect.arrayContaining(terms));
    expect(plateOfTerm({ plate: "midgut-rotation" })?.organ.id).toBe("development");
    expect(plateOfTerm({ plate: "gut-mesentery" })?.organ.id).toBe("development");
  });
});
