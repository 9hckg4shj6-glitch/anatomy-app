import { describe, expect, it } from "vitest";
import organsJson from "../content/organs.json";
import { isPlateUnit, organById, organOfLesson, plateOfTerm, termById, units } from "../src/content";
import { ORGAN_GROUPS } from "../src/ui/organs";

// 臓器の図を足す（2026-11-29）: 乳房と乳腺・大脳の回と溝・脳幹の背面・喉頭の筋・肝区域・肺区域・胃底腺・網膜・卵胞（docs/設計.md「臓器の図を足す（乳房・大脳の回と溝・肝区域・肺区域ほか）」）
describe("臓器の図を足す（乳房・大脳の回と溝・肝区域・肺区域ほか）", () => {
  const plateIds = (organ: string) => organById.get(organ)?.plates.map((plate) => plate.id) ?? [];
  const spec = (id: string) => organsJson.organs.flatMap((organ) => organ.plates as { id: string; art?: { page: string; license: string }; view?: unknown }[]).find((plate) => plate.id === id);
  const labelsOf = (organ: string, plate: string) => organById.get(organ)!.plates.find((item) => item.id === plate)!.labels.map((label) => (typeof label === "string" ? label : label.term));

  it("新しい臓器の図「乳房と乳腺」は泌尿器と生殖器のまとまりの女性生殖器の次（2026-12-14 から女性の体の3Dも持つ）", () => {
    expect(plateIds("breast")).toEqual(["breast-sagittal", "breast-lactating"]);
    // 乳房は HRA の女性の形を3Dに（docs/模型とピンの欠け.md 段階5 その1）
    expect(organById.get("breast")?.box).toBeTruthy();
    const group = ORGAN_GROUPS.find((item) => item.organs.includes("breast"))!;
    expect(group.title).toBe("泌尿器と生殖器");
    expect(group.organs.indexOf("breast")).toBe(group.organs.indexOf("female") + 1);
  });

  it("今までの臓器に足した図", () => {
    expect(plateIds("brain").slice(0, 3)).toEqual(["brain-lateral", "brain-gyri-lateral", "brain-gyri-medial"]);
    expect(plateIds("brain")).toContain("brainstem-dorsal");
    expect(plateIds("liver")).toEqual(expect.arrayContaining(["liver-segments-anterior", "liver-segments-posterior"]));
    expect(plateIds("lung-segments")).toEqual(["lung-segments-right-lateral", "lung-segments-right-medial", "lung-segments-left-lateral", "lung-segments-left-medial"]);
    expect(plateIds("larynx")).toContain("larynx-muscles-posterior");
    expect(plateIds("stomach")).toContain("gastric-glands");
    expect(plateIds("eye")).toContain("retina-layers");
    expect(plateIds("female")).toContain("ovary-follicles");
  });

  it("新しいレッスンは図のレッスンで、その臓器の図に入る", () => {
    const lessons = { "dig-gastric-glands": "stomach", "sens-retina": "eye", "uro-ovarian-follicles": "female" };
    for (const [id, organ] of Object.entries(lessons)) {
      const unit = units.find((item) => item.id === id)!;
      expect(unit, id).toBeTruthy();
      expect(isPlateUnit(unit), id).toBe(true);
      expect(organOfLesson(unit)?.id, id).toBe(organ);
    }
    // 乳房と乳腺のレッスンは 2026-12-14 から3Dのレッスン（語の多くが女性の体の形を持つ）。臓器の図は乳房のまま
    const breast = units.find((item) => item.id === "integ-breast")!;
    expect(isPlateUnit(breast)).toBe(false);
    expect(organOfLesson(breast)?.id).toBe("breast");
  });

  it("平面図の語はその図の上にある", () => {
    const on = (id: string) => plateOfTerm(termById.get(id)!)?.plate.id;
    // 乳房後隙は 2026-12-14 から3Dの語（模式の層）。平面図にもラベルは残る
    expect(labelsOf("breast", "breast-sagittal")).toContain("retromammary-space");
    expect(labelsOf("breast", "breast-sagittal")).toContain("nipple");
    expect(on("lobules-of-mammary-gland")).toBe("breast-lactating");
    expect(on("parietal-cells")).toBe("gastric-glands");
    expect(on("rod-cells")).toBe("retina-layers");
    expect(on("corpus-luteum")).toBe("ovary-follicles");
  });

  it("語はあるのに図に無かった大脳の回と溝・喉頭の筋・肝区域・肺区域が図に載る", () => {
    expect(labelsOf("brain", "brain-gyri-lateral")).toEqual(expect.arrayContaining(["precentral-gyrus", "postcentral-gyrus", "central-sulcus", "lateral-sulcus", "supramarginal-gyrus", "angular-gyrus", "triangular-part-of-inferior-frontal-gyrus"]));
    expect(labelsOf("brain", "brain-gyri-medial")).toEqual(expect.arrayContaining(["cingulate-gyrus", "precuneus", "cuneus", "calcarine-sulcus", "parieto-occipital-sulcus", "lingual-gyrus", "paracentral-lobule"]));
    expect(labelsOf("brain", "brainstem-dorsal")).toEqual(expect.arrayContaining(["superior-colliculus", "inferior-colliculus", "rhomboid-fossa", "trochlear-nerve"]));
    expect(labelsOf("larynx", "larynx-muscles-posterior")).toEqual(expect.arrayContaining(["posterior-cricoarytenoid", "transverse-arytenoid", "oblique-arytenoid"]));
    expect(labelsOf("liver", "liver-segments-posterior")).toEqual(Array.from({ length: 8 }, (_, i) => `liver-segment-${i + 1}`));
    expect(labelsOf("lung-segments", "lung-segments-right-lateral")).toContain("lateral-segment-of-lung");
  });

  it("肺区域は3Dの形から描き、ほかは自由なライセンスの元の図", () => {
    for (const id of plateIds("lung-segments")) expect(spec(id)?.view, id).toBeTruthy();
    // 肝区域は BodyParts3D の S6・S7 の形が重なっているので3Dから描かず、区域を塗り分けた図（DBCLS）を使う
    for (const id of ["liver-segments-anterior", "liver-segments-posterior", "brain-gyri-lateral", "brain-gyri-medial", "brainstem-dorsal", "larynx-muscles-posterior", "gastric-glands", "retina-layers", "ovary-follicles", "breast-sagittal", "breast-lactating"]) {
      const art = spec(id)?.art;
      expect(art?.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art?.license, id).toMatch(/^CC BY(-SA)? \d\.\d( JP)?$|^Public domain$/);
    }
  });
});
