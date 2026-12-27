import "fake-indexeddb/auto";
import { isPlateUnit, onPlateShelf, organById, organOfLesson, plateOfTerm, termById, terms, units } from "../src/content";
import { beginnerUnits, organLessons } from "../src/course";
import { preferences } from "../src/settings";
import { facetsFor, TERM_FACETS } from "../src/study";
import { nextLesson, pathUnits } from "../src/ui/lessons";
import { termCard } from "../src/ui/term-card";

const withMode = async (mode: "beginner" | "detail", run: () => void | Promise<void>) => {
  const before = preferences.mode;
  preferences.mode = mode;
  try {
    await run();
  } finally {
    preferences.mode = before;
  }
};

describe("語の棚（docs/学びやすさ.md の案1）", () => {
  it("平面図の語と3Dの小さい語は図の棚、ふつうの3Dの語は立体の棚", () => {
    expect(onPlateShelf(termById.get("epidermis")!)).toBe(true);
    expect(onPlateShelf(termById.get("atrioventricular-node")!)).toBe(true);
    expect(termById.get("atrioventricular-node")!.small).toBe(true);
    expect(onPlateShelf(termById.get("humerus")!)).toBe(false);
    expect(onPlateShelf(termById.get("greater-tubercle")!)).toBe(false);
    // 図の棚は全体の2割ほど
    const share = terms.filter(onPlateShelf).length / terms.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.25);
  });

  it("組織・発生・皮膚のレッスンは図のレッスンで、学ぶの道すじには出ない", async () => {
    for (const id of ["tis-levels", "tis-cell", "cv-heart-tube", "dig-gut-development", "integ-skin", "uro-nephron", "nerv-brainstem-nuclei"]) {
      expect(isPlateUnit(units.find((unit) => unit.id === id)!)).toBe(true);
    }
    for (const id of ["cv-heart", "resp-lobes"]) expect(isPlateUnit(units.find((unit) => unit.id === id)!)).toBe(false);
    await withMode("detail", () => {
      const path = pathUnits();
      expect(path.some((unit) => unit.id === "tis-levels")).toBe(false);
      // 爪のレッスン（integ-nail）は 2026-12-11 に3Dの模式の形にして3Dのレッスンになった（docs/模型とピンの欠け.md 段階3 その5）。
      // 乳房と乳腺（integ-breast）も 2026-12-14 に女性の体の3Dの形にして3Dのレッスンになった（段階5 その1）
      const shaped = ["integ-nail", "integ-breast"];
      expect(path.some((unit) => unit.system === "tissues" || (unit.system === "integumentary" && !shaped.includes(unit.id)))).toBe(false);
      for (const id of shaped) expect(path.some((unit) => unit.id === id), id).toBe(true);
      expect(path.length).toBeGreaterThan(200);
      // 次のレッスンも道すじから（最後に学んだのが図のレッスンでも）
      const tissue = units.find((unit) => unit.id === "tis-levels")!;
      const learned = tissue.terms.map((term) => ({ termId: term.id, unitId: tissue.id, learnedAt: "2026-11-01T00:00:00.000Z" }));
      expect(isPlateUnit(nextLesson(learned)!)).toBe(false);
    });
  });

  it("初心者コースは図のレッスンも学ぶの道すじに出す（docs/追加・改訂案.md の①）", async () => {
    await withMode("beginner", () => {
      const path = pathUnits();
      for (const id of ["b-uro-kidney-inside", "b-integ-skin", "b-tis-levels"]) {
        const unit = path.find((item) => item.id === id);
        expect(unit, id).toBeTruthy();
        expect(isPlateUnit(unit!), id).toBe(true);
      }
      // 女性の生殖器は 2026-12-14 から女性の体の3Dのレッスン（docs/模型とピンの欠け.md 段階5 その1）
      expect(isPlateUnit(path.find((item) => item.id === "b-uro-female")!)).toBe(false);
      // 尿の通り道 → 尿がつくられる所、男性の生殖器 → 女性の生殖器 の順
      const at = (id: string) => path.findIndex((unit) => unit.id === id);
      expect(at("b-uro-kidney-inside")).toBe(at("b-uro-urinary") + 1);
      expect(at("b-uro-female")).toBe(at("b-uro-male") + 1);
      // 尿の通り道を終えたら、次は図のレッスンの「尿がつくられる所」
      const urinary = path[at("b-uro-urinary")];
      const learned = urinary.terms.map((term) => ({ termId: term.id, unitId: term.unit, learnedAt: "2026-11-01T00:00:00.000Z" }));
      expect(nextLesson(learned)?.id).toBe("b-uro-kidney-inside");
      // 3つとも臓器の図に入る（図のレッスンは臓器の図の「図で学ぶレッスン」にも出る）
      expect(organOfLesson(path[at("b-uro-kidney-inside")])?.id).toBe("renal");
      expect(organOfLesson(path[at("b-uro-female")])?.id).toBe("female");
      expect(organOfLesson(path[at("b-integ-skin")])?.id).toBe("skin");
    });
    // ほかのコースは今までどおり道すじに出さない
    await withMode("detail", () => expect(pathUnits().some(isPlateUnit)).toBe(false));
  });

  it("図のレッスンは、どれも臓器の図の「図で学ぶレッスン」に入る（初心者コースも）", async () => {
    await withMode("detail", () => {
      const plateUnits = units.filter(isPlateUnit);
      expect(plateUnits.length).toBeGreaterThan(50);
      for (const unit of plateUnits) expect(organOfLesson(unit), unit.id).toBeTruthy();
      expect(organLessons(organById.get("tissues")!).map((unit) => unit.id)).toContain("tis-levels");
      expect(organLessons(organById.get("development")!).map((unit) => unit.id)).toEqual(["cv-heart-tube", "cv-heart-septation", "dig-gut-development", "dig-liver-pancreas-development", "tis-implantation", "tis-germ-layers"]);
    });
    await withMode("beginner", () => {
      for (const unit of beginnerUnits.filter(isPlateUnit)) expect(organOfLesson(unit), unit.id).toBeTruthy();
      expect(organLessons(organById.get("tissues")!).every((unit) => unit.id.startsWith("b-"))).toBe(true);
      expect(organLessons(organById.get("tissues")!).length).toBeGreaterThan(0);
    });
  });
});

describe("3Dで無理な語の問い方（docs/学びやすさ.md の案3）", () => {
  it("小さい語には名前→位置（タップ）を出さない", () => {
    const small = termById.get("anterior-communicating-artery")!;
    expect(small.small).toBe(true);
    expect(facetsFor(small, false, TERM_FACETS)).not.toContain("point");
    expect(facetsFor(small, false, TERM_FACETS)).toContain("locate");
    expect(facetsFor(termById.get("humerus"), false, TERM_FACETS)).toContain("point");
  });

  it("平面図に載っている小さい語は、その図で問う", () => {
    const withPlate = terms.filter((term) => term.seePlate);
    expect(withPlate.length).toBeGreaterThan(10);
    for (const term of withPlate) expect(plateOfTerm(term)?.plate.id).toBe(term.seePlate);
  });

  it("模式の立体の語のカードには「模式」の札を出す", () => {
    const pyramid = termById.get("renal-pyramid")!;
    expect(pyramid.schematic).toBe(true);
    expect(termCard(pyramid).querySelector(".term-schematic")?.textContent).toContain("模式");
    expect(termCard(termById.get("humerus")!).querySelector(".term-schematic")).toBeNull();
    // 肺区域・胸膜・心臓の刺激伝導系も
    for (const id of ["apical-segment-of-lung", "costodiaphragmatic-recess", "sinuatrial-node"]) expect(termById.get(id)!.schematic).toBe(true);
  });
});
