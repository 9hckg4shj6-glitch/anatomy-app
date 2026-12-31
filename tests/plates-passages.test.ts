import { describe, expect, it } from "vitest";
import organsJson from "../content/organs.json";
import pinsJson from "../content/pins.json";
import { isPlateUnit, organById, organOfLesson, plateOfTerm, termById, units } from "../src/content";
import { ORGAN_GROUPS } from "../src/ui/organs";
import { sceneFor } from "../src/ui/context";

const pins = pinsJson as unknown as Record<string, { at: number[][] }>;

// 臓器の図の続き: 声帯・肝臓の臓側面・胸管と乳び槽・手根管・鼡径管の平面図（docs/設計.md「臓器の図の続き（声帯・肝臓の臓側面・胸管・手根管・鼡径管）」）
describe("臓器の図の続き（声帯・肝臓の臓側面・胸管・手根管・鼡径管）", () => {
  const plateIds = (organ: string) => organById.get(organ)?.plates.map((plate) => plate.id) ?? [];
  const spec = (id: string) => organsJson.organs.flatMap((organ) => organ.plates as { id: string; art?: { page: string; license: string } }[]).find((plate) => plate.id === id);

  it("今までの臓器に足した図", () => {
    expect(plateIds("larynx").slice(0, 3)).toEqual(["larynx-anterior", "larynx-superior", "larynx-coronal"]);
    expect(plateIds("liver").slice(0, 2)).toEqual(["liver-anterior", "liver-visceral"]);
    expect(plateIds("lymph")).toContain("thoracic-duct");
  });

  it("新しい臓器の図「手根管と鼡径管」は平面図だけで、一覧の局所の通り道のまとまりに入る", () => {
    // 平面図の点検と追加（2026-11-26）で、大腿三角と腹直筋鞘の図を後ろに足した
    expect(plateIds("passages").slice(0, 2)).toEqual(["carpal-tunnel-section", "inguinal-posterior"]);
    expect(organById.get("passages")?.box).toBeUndefined();
    expect(ORGAN_GROUPS.find((group) => group.organs.includes("passages"))?.title).toBe("局所の通り道");
  });

  it("新しいレッスンは図のレッスンで、その臓器の図に入る（場面は立体のある臓器ならその臓器、無ければ全身）", () => {
    // 胸管と乳び槽は 2026-12-09 に3語とも道すじの管になり、3Dのレッスンになった（docs/模型とピンの欠け.md 段階2 その2）
    const lessons = { "resp-larynx-cavity": "larynx", "reg-inguinal-ring": "passages" };
    for (const [id, organ] of Object.entries(lessons)) {
      const unit = units.find((item) => item.id === id)!;
      expect(unit, id).toBeTruthy();
      expect(isPlateUnit(unit), id).toBe(true);
      expect(organOfLesson(unit)?.id, id).toBe(organ);
      expect(sceneFor(unit.system, id).organ, id).toBe(organById.get(organ)?.box ? organ : undefined);
    }
  });

  it("平面図の語はその図の上にある（右リンパ本幹はよく見える図へ移した。喉頭の中は緻密なモデル その3 で3Dの語になり、小さい語だけ図の棚に入る）", () => {
    const on = (id: string) => plateOfTerm(termById.get(id)!)?.plate.id;
    expect(on("vestibular-fold")).toBe("larynx-superior");
    expect(on("laryngeal-ventricle")).toBe("larynx-coronal");
    expect(on("vocal-fold")).toBeUndefined();
    expect(on("glottis")).toBeUndefined();
    // 胸管・乳び槽・右リンパ本幹は 2026-12-09 に道すじの管にした（平面図には名前として残る）
    expect(termById.get("thoracic-duct")?.plate).toBeUndefined();
    expect(termById.get("cisterna-chyli")?.plate).toBeUndefined();
    // 静脈角は 2026-12-08 に腕頭静脈の上のピンにした（docs/模型とピンの欠け.md。平面図には名前として残る）
    expect(termById.get("venous-angle")?.of).toBe("brachiocephalic-vein");
    expect(on("venous-angle")).toBeUndefined();
    expect(termById.get("right-lymphatic-duct")?.plate).toBeUndefined();
    // 深鼡径輪・鼡径三角・大腿輪は 2026-12-11 から3Dの模式の形（docs/模型とピンの欠け.md 段階3 その5。平面図には名前として残る）。
    // 大腿輪は3Dの形が小さいので、図の棚の語としてこの図に載る
    for (const id of ["deep-inguinal-ring", "inguinal-triangle", "femoral-ring"]) expect(termById.get(id)?.parts?.[0], id).toMatch(/^za:/);
    expect(on("deep-inguinal-ring")).toBeUndefined();
    expect(on("inguinal-triangle")).toBeUndefined();
    expect(on("femoral-ring")).toBe("inguinal-posterior");
  });

  it("手根管の図には手根管と、通るもの・囲むものが載る", () => {
    const labels = organById.get("passages")!.plates[0].labels.map((label) => (typeof label === "string" ? label : label.term));
    expect(labels).toEqual(expect.arrayContaining(["carpal-tunnel", "flexor-retinaculum-of-wrist", "median-nerve", "flexor-pollicis-longus", "flexor-digitorum-superficialis", "flexor-digitorum-profundus", "ulnar-nerve", "ulnar-artery"]));
  });

  it("肝臓の臓側面は Sobotta の図（2026-12-31 に3Dの絵から差し替え）で、肝門・圧痕・裂を指す", () => {
    expect(spec("liver-visceral")?.art?.page).toBe("https://commons.wikimedia.org/wiki/File:Sobo_1906_389.png");
    const labels = organById.get("liver")!.plates[1].labels.map((label) => (typeof label === "string" ? label : label.term));
    expect(labels).toEqual(expect.arrayContaining(["porta-hepatis", "caudate-lobe", "quadrate-lobe", "gastric-impression", "renal-impression", "fissure-for-ligamentum-venosum", "fissure-for-round-ligament", "bare-area-of-liver"]));
  });

  it("肝鎌状間膜は肝臓の前と上の図に、冠状間膜・左右の三角間膜も肝臓の図に載る", () => {
    const names = (id: string) => organById.get("liver")!.plates.find((plate) => plate.id === id)!.labels.map((label) => (typeof label === "string" ? label : label.term));
    expect(names("liver-anterior")).toEqual(expect.arrayContaining(["falciform-ligament", "coronary-ligament-of-liver", "right-lobe-of-liver", "left-lobe-of-liver"]));
    expect(names("liver-superior")).toEqual(expect.arrayContaining(["falciform-ligament", "coronary-ligament-of-liver", "right-triangular-ligament", "left-triangular-ligament", "bare-area-of-liver"]));
  });

  it("肝臓の3Dの圧痕の印は、食道圧痕が左葉の溝、副腎圧痕が下大静脈の右にある", () => {
    const eso = pins["esophageal-impression"].at[0];
    expect(eso[0]).toBeGreaterThan(0.0115); // 尾状葉の左の縁より左
    const cava = pins["groove-for-vena-cava"].at[0];
    const adrenal = pins["suprarenal-impression"].at[0];
    expect(adrenal[0]).toBeLessThan(cava[0]);
    expect(adrenal[1]).toBeGreaterThan(pins["renal-impression"].at[0][1]); // 腎圧痕の上
  });

  it("元の図は自由なライセンスの図", () => {
    for (const id of ["larynx-superior", "larynx-coronal", "thoracic-duct", "carpal-tunnel-section", "inguinal-posterior", "liver-anterior", "liver-visceral", "liver-superior", "liver-vessels"]) {
      const art = spec(id)?.art;
      expect(art?.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art?.license, id).toMatch(/^CC BY(-SA)? \d\.\d$|^Public domain$/);
    }
  });
});
