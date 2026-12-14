import { describe, expect, it } from "vitest";
import { isDrawn, plateOfTerm, termById, terms } from "../src/content";
import { facetsFor } from "../src/study";

describe("外皮（平面図の語）", () => {
  const skin = terms.filter((term) => term.system === "integumentary");

  it("外皮の語は爪と乳房の形のある語のほかはみな平面図の語で、皮膚の図（乳房と乳腺の語は乳房の図）の上にある", () => {
    expect(skin.length).toBeGreaterThanOrEqual(30);
    // 爪の7語は 2026-12-11 から3Dの模式の形（docs/模型とピンの欠け.md 段階3 その5）。爪半月・爪上皮は形が小さいので図の棚の語として爪の図に載る
    const nail = ["nail", "nail-plate", "nail-bed", "nail-matrix", "lunula", "eponychium", "nail-fold"];
    for (const id of nail) expect(termById.get(id)?.parts?.length, id).toBeGreaterThan(0);
    for (const id of ["lunula", "eponychium"]) expect(plateOfTerm(termById.get(id)!)?.plate.id).toBe("nail");
    // 乳房の8語は 2026-12-14 から女性の体の3Dの形（HRA、docs/模型とピンの欠け.md 段階5 その1）、乳房後隙も同じ日から模式の層（その2）。乳腺小葉は平面図のまま
    const breast = ["breast", "mammary-gland", "lobes-of-mammary-gland", "lactiferous-ducts", "lactiferous-sinus", "nipple", "areola", "suspensory-ligaments-of-breast", "retromammary-space"];
    for (const id of breast) expect(termById.get(id)?.parts?.length, id).toBeGreaterThan(0);
    for (const term of skin.filter((item) => !nail.includes(item.id) && !breast.includes(item.id))) {
      expect(term.plate, term.id).toBeTruthy();
      expect(plateOfTerm(term)?.organ.id).toBe(term.unit === "integ-breast" ? "breast" : "skin");
      expect(isDrawn(term)).toBe(true);
    }
  });

  it("平面図の語には名前→位置（3Dでタップ）を出さない", () => {
    const facets = facetsFor(termById.get("epidermis"), true);
    expect(facets).toContain("locate");
    expect(facets).not.toContain("point");
  });
});

describe("ホルモン", () => {
  it("内分泌腺とホルモンを出す器官にホルモンがあり、場所を覚えてから出す", () => {
    for (const id of ["adenohypophysis", "neurohypophysis", "thyroid-gland", "parathyroid-gland", "adrenal-gland", "pancreas", "testis", "kidney"]) {
      expect(termById.get(id)?.hormones).toBeTruthy();
    }
    expect(facetsFor(termById.get("adrenal-gland"), true)).toContain("hormone");
    expect(facetsFor(termById.get("adrenal-gland"), false)).not.toContain("hormone");
  });

  it("前葉・後葉と重なる下垂体そのものにはホルモンを書かない（どちらとも答えられてしまう）", () => {
    expect(termById.get("pituitary-gland")?.hormones).toBeUndefined();
  });
});
