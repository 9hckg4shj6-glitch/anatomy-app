import { describe, expect, it } from "vitest";
import indexJson from "../public/models/index.json";
import sexJson from "../content/sex.json";
import { organById, termById } from "../src/content";

/** 女性の体（docs/模型とピンの欠け.md 段階5 その1・HRA の女性の形を BodyParts3D の体に合わせた） */
describe("女性の体", () => {
  type T = { elements: string[]; center: number[]; radius: number };
  const index = indexJson as unknown as { terms: Record<string, T>; sex?: { male: string[]; female: string[] } };
  const terms = index.terms;
  const sex = index.sex!;
  const c = (id: string) => terms[id].center;

  it("男性の体と女性の体の部品の一覧があり、重ならない", () => {
    expect(sex).toBeTruthy();
    const male = new Set(sex.male);
    for (const element of sex.female) expect(male.has(element), element).toBe(false);
    // 女性の部品はみな FM_（女性の体の皮膚も）、男性の体の皮膚は BodyParts3D のまま
    expect(sex.female.every((element) => element.startsWith("FM_"))).toBe(true);
    expect(sex.female).toContain("FM_skin");
    expect(sex.male).toContain("FJ2810");
  });

  it("男性だけの語（前立腺・精巣・陰茎など）の部品は男性の体の一覧に入る", () => {
    const male = new Set(sex.male);
    for (const id of ["prostate", "testis", "penis", "scrotum", "ductus-deferens"]) {
      expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
      for (const element of terms[id].elements) expect(male.has(element), `${id} ${element}`).toBe(true);
    }
  });

  it("女性の語は女性の体の形を持つ（子宮・卵巣・卵管・腟・間膜と靱帯・子宮動静脈・乳房）", () => {
    const female = new Set(sex.female);
    const ids = [
      "ovary", "uterine-tube", "uterus", "cervix-of-uterus", "vagina", "ovarian-ligament", "broad-ligament-of-uterus", "round-ligament-of-uterus",
      "cardinal-ligament", "uterosacral-ligament", "vesicouterine-pouch", "uterine-artery", "uterine-vein", "breast", "mammary-gland", "nipple", "areola",
    ];
    for (const id of ids) {
      expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
      for (const element of terms[id].elements) expect(female.has(element), `${id} ${element}`).toBe(true);
    }
  });

  it("尿道は男性の尿道と女性の尿道（模式の管）の両方を持ち、体に合わせてどちらかを出す", () => {
    const elements = terms.urethra.elements;
    expect(elements).toContain("FM_urethra");
    expect(elements.some((element) => sex.male.includes(element))).toBe(true);
    expect(sexJson.male.parts).toContain("urethra");
    // 前立腺部・隔膜部・海綿体部は男性の尿道の部位なので、男性の尿道だけを指す（女性の体を選んでいても男性の体で見せる）
    for (const id of ["prostatic-urethra", "membranous-urethra", "spongy-urethra"]) {
      expect(terms[id].elements.length, id).toBeGreaterThan(0);
      for (const element of terms[id].elements) expect(sex.male.includes(element), `${id} ${element}`).toBe(true);
    }
  });

  it("並びが解剖どおり（前が +z・本人の右が -x）", () => {
    // 子宮は膀胱の後ろ・直腸の前。卵巣は子宮の両わき
    expect(c("uterus")[2]).toBeLessThan(c("urinary-bladder")[2]);
    expect(c("uterus")[2]).toBeGreaterThan(c("rectum")[2]);
    // 語の中心と大きさは右（-x）の部品のもの。右の卵巣は子宮より 3cm 以上右
    expect(c("ovary")[0]).toBeLessThan(c("uterus")[0] - 0.03);
    // 腟は子宮頚より下
    expect(c("vagina")[1]).toBeLessThan(c("cervix-of-uterus")[1]);
    // 子宮底は子宮頚より上、膀胱子宮窩は子宮より前
    expect(c("fundus-of-uterus")[1]).toBeGreaterThan(c("cervix-of-uterus")[1]);
    expect(c("vesicouterine-pouch")[2]).toBeGreaterThan(c("uterus")[2]);
    // 乳房は胸（大胸筋の前）
    expect(c("breast")[2]).toBeGreaterThan(c("pectoralis-major")[2]);
    expect(c("breast")[1]).toBeGreaterThan(1.15);
    expect(c("breast")[1]).toBeLessThan(1.35);
    expect(c("nipple")[2]).toBeGreaterThan(c("mammary-gland")[2]);
  });

  it("女性生殖器と乳房の臓器の図は3Dを持つ", () => {
    for (const id of ["female", "breast"]) expect(organById.get(id)?.box, id).toBeTruthy();
  });

  it("content/sex.json の語・臓器の図はみなある", () => {
    for (const group of [sexJson.male, sexJson.female]) for (const id of group.terms) expect(termById.get(id), id).toBeTruthy();
    for (const group of [sexJson.male, sexJson.female]) for (const id of group.organs) expect(organById.get(id), id).toBeTruthy();
    // 腎臓と尿路の図は男女どちらの体でも見る（設定の「3Dの体」）
    expect([...sexJson.male.organs, ...sexJson.female.organs]).not.toContain("kidney");
    expect(termById.get("uterus")?.parts?.length).toBeGreaterThan(0);
  });
});
