import { describe, expect, it } from "vitest";
import { isPlateUnit, organById, organOfLesson, plateOfTerm, termById, units } from "../src/content";
import { ORGAN_GROUPS } from "../src/ui/organs";
import { sceneFor } from "../src/ui/context";
import { fullPlate } from "../src/organ-details";

// 口腔・歯・唾液腺、横隔膜と骨盤底・会陰の臓器の図と、下垂体・小脳・食道の平面図（docs/設計.md「口腔・横隔膜と骨盤底の臓器の図と平面図を足す」）
describe("口腔・横隔膜と骨盤底の臓器の図と平面図", () => {
  const plateIds = (organ: string) => organById.get(organ)?.plates.map((plate) => plate.id) ?? [];

  it("新しい臓器の図は平面図だけ（3Dの場面にならない）で、一覧の消化器のまとまりに入る", () => {
    expect(plateIds("mouth")).toEqual(["teeth", "tooth-structure", "tongue-dorsum", "taste-bud", "salivary-glands"]);
    expect(plateIds("diaphragms")).toEqual(["diaphragm-inferior", "pelvic-floor", "perineum-muscles"]);
    for (const id of ["mouth", "diaphragms"]) {
      expect(organById.get(id)?.box, id).toBeUndefined();
      expect(ORGAN_GROUPS.some((group) => group.organs.includes(id)), id).toBe(true);
    }
  });

  it("今までの臓器に足した図", () => {
    expect(plateIds("brain")).toEqual(expect.arrayContaining(["pituitary", "cerebellum-lateral"]));
    expect(plateIds("mediastinum")).toContain("esophagus-course");
  });

  it("新しいレッスンは図のレッスンで、その臓器の図に入る（場面は全身のまま）", () => {
    // 横隔膜の腱中心と脚は 2026-12-08 に横隔膜の上のピンにした（docs/模型とピンの欠け.md）ので、図のレッスンではなくなった
    // 舌乳頭4つも 2026-12-08 に舌の上のピンにしたので、味覚のレッスン（sens-taste）は3Dのレッスンになり、場面に舌（消化器）を添える
    // 会陰の筋は 2026-12-11 に3Dの模式の形にした（docs/模型とピンの欠け.md 段階3 その4）ので、図のレッスンではなくなった
    const lessons = { "dig-tooth-structure": "mouth" };
    const taste = units.find((item) => item.id === "sens-taste")!;
    expect(isPlateUnit(taste)).toBe(false);
    expect(sceneFor(taste.system, taste.id).context).toContain("digestive");
    for (const [id, organ] of Object.entries(lessons)) {
      const unit = units.find((item) => item.id === id)!;
      expect(unit, id).toBeTruthy();
      expect(isPlateUnit(unit), id).toBe(true);
      expect(organOfLesson(unit)?.id, id).toBe(organ);
      expect(sceneFor(unit.system, id).organ, id).toBeUndefined();
    }
  });

  it("平面図の語はその図の上にある", () => {
    const on = (id: string) => plateOfTerm(termById.get(id)!)?.plate.id;
    expect(on("enamel")).toBe("tooth-structure");
    expect(on("periodontal-ligament")).toBe("tooth-structure");
    // 第3大臼歯は 2026-12-11 から3Dの模式の形（docs/模型とピンの欠け.md 段階3 その5）
    expect(on("third-molar")).toBeUndefined();
    expect(termById.get("third-molar")?.parts).toEqual(["* third secondary molar tooth"]);
    expect(on("deciduous-teeth")).toBe("teeth");
    expect(termById.get("vallate-papillae")?.of).toBe("tongue");
    expect(on("vallate-papillae")).toBeUndefined();
    expect(on("taste-bud")).toBe("taste-bud");
    expect(on("gustatory-cell")).toBe("taste-bud");
    // 横隔膜の腱中心と脚は3Dのピン（平面図 diaphragm-inferior には名前として残る）
    expect(termById.get("central-tendon-of-diaphragm")?.of).toBe("diaphragm");
    expect(on("central-tendon-of-diaphragm")).toBeUndefined();
    const diaphragm = units.find((item) => item.id === "mus-diaphragm-parts")!;
    expect(isPlateUnit(diaphragm)).toBe(false);
    expect(organOfLesson(diaphragm)?.id).toBe("diaphragms");
    // 会陰腱中心は 2026-12-08 に外肛門括約筋の前の端のピンにした
    expect(termById.get("perineal-body")?.of).toBe("external-anal-sphincter");
    // 球海綿体筋は 2026-12-11 から3Dの模式の形（平面図 perineum-muscles には名前として残る）
    expect(on("bulbospongiosus")).toBeUndefined();
    expect(termById.get("bulbospongiosus")?.parts).toEqual(["za:bulbospongiosus"]);
    expect(isPlateUnit(units.find((item) => item.id === "uro-perineal-muscles")!)).toBe(false);
  });

  it("横隔膜の脚は心臓の刺激伝導系の右脚・左脚と別の語", () => {
    expect(termById.get("right-crus-of-diaphragm")?.ja).toBe("右脚（横隔膜）");
    expect(termById.get("right-bundle-branch")?.ja).toBe("右脚");
  });

  it("元の図は Commons の自由なライセンスの図", () => {
    const ids = ["teeth", "tooth-structure", "tongue-dorsum", "taste-bud", "salivary-glands", "diaphragm-inferior", "pelvic-floor", "perineum-muscles", "pituitary", "cerebellum-lateral", "esophagus-course"];
        for (const id of ids) {
      const art = fullPlate(id)?.art;
      expect(art?.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art?.license, id).toMatch(/^CC BY(-SA)? \d\.\d$/);
    }
  });
});
