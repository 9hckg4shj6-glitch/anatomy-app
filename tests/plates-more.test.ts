import { describe, expect, it } from "vitest";
import { organById, organOf, plateOfTerm, termById } from "../src/content";
import { sceneFor } from "../src/ui/context";
import { fullPlate } from "../src/organ-details";

// 主要な臓器と解剖学で大事な所の平面図を増やす（docs/設計.md「主要な臓器と大事な所の平面図を増やす」）
describe("主要な臓器と大事な所の平面図", () => {
  const plateIds = (organ: string) => organById.get(organ)?.plates.map((plate) => plate.id) ?? [];

  it("新しい臓器の図: 肩・肘・股関節と腕神経叢は立体つき、リンパ系と脾臓は平面図だけ", () => {
    for (const id of ["shoulder", "elbow", "hip", "brachial-plexus"]) {
      expect(organById.get(id)?.box, id).toBeTruthy();
      expect(organById.get(id)?.plates.length, id).toBeGreaterThan(0);
    }
    expect(organById.get("lymph")?.box).toBeUndefined();
    expect(plateIds("lymph")).toEqual(["lymphatic-system", "lymph-node", "spleen-pulp", "thoracic-duct"]);
    expect(plateIds("elbow")).toEqual(["elbow-sagittal", "elbow-lateral", "elbow-medial"]);
    expect(plateIds("hip")).toEqual(["hip-anterior", "hip-posterior"]);
  });

  it("今までの臓器に足した図", () => {
    expect(plateIds("heart")).toContain("coronary-arteries");
    for (const id of ["brain-ventricles", "basal-nuclei", "meninges", "dural-sinuses"]) expect(plateIds("brain")).toContain(id);
    for (const id of ["liver-lobule", "portal-system"]) expect(plateIds("liver")).toContain(id);
    expect(plateIds("kidney")).toContain("bladder");
    expect(plateIds("male")).toContain("testis");
    for (const id of ["thyroid-anterior", "thyroid-posterior", "thyroid-follicles"]) expect(plateIds("larynx")).toContain(id);
    expect(plateIds("renal")).toContain("adrenal-layers");
  });

  it("新しいレッスンは臓器の場面（リンパ系は立体が無いので全身）", () => {
    expect(sceneFor("nervous", "nerv-meninges").organ).toBe("brain");
    expect(sceneFor("nervous", "nerv-brachial-cords").organ).toBe("brachial-plexus");
    expect(sceneFor("joints", "joint-shoulder-inside").organ).toBe("shoulder");
    expect(sceneFor("joints", "joint-elbow-bursae").organ).toBe("elbow");
    expect(sceneFor("joints", "joint-hip-bursae").organ).toBe("hip");
    expect(sceneFor("digestive", "dig-liver-lobule").organ).toBe("liver");
    expect(sceneFor("urogenital", "uro-bladder-inner").organ).toBe("kidney");
    expect(sceneFor("urogenital", "uro-testis-inner").organ).toBe("male");
    expect(sceneFor("endocrine", "endo-thyroid-follicle").organ).toBe("larynx");
    expect(sceneFor("endocrine", "endo-adrenal-layers").organ).toBe("renal");
    expect(sceneFor("lymphatic", "lymph-node-structure").organ).toBeUndefined();
    // 関節の靱帯は図鑑で開くとその関節の場面
    expect(organOf("glenoid-labrum")?.id).toBe("shoulder");
    expect(organOf("annular-ligament-of-radius")?.id).toBe("elbow");
    expect(organOf("iliofemoral-ligament")?.id).toBe("hip");
    expect(organOf("knee-joint")?.id).toBe("knee");
  });

  it("新しい平面図の語はその図の上にある", () => {
    const on = (id: string) => plateOfTerm(termById.get(id)!)?.plate.id;
    // 硬膜・くも膜下腔は 2026-12-10 から3Dの膜（docs/模型とピンの欠け.md 段階3 その1）。図「髄膜」には大脳皮質が残る
    expect(on("dura-mater")).toBeUndefined();
    expect(on("subarachnoid-space")).toBeUndefined();
    expect(on("cerebral-cortex")).toBe("meninges");
    // 静脈洞交会は 2026-12-10 から道すじの管（3D。docs/模型とピンの欠け.md 段階2 その6）
    expect(on("confluence-of-sinuses")).toBeUndefined();
    expect(on("hepatic-lobule")).toBe("liver-lobule");
    // 膀胱三角は 2026-12-14 から3Dの模式の形（docs/模型とピンの欠け.md 段階4 その1。平面図 bladder には名前として残る）
    expect(on("trigone-of-bladder")).toBeUndefined();
    expect(termById.get("trigone-of-bladder")?.parts).toEqual(["trigone of bladder"]);
    expect(on("seminiferous-tubules")).toBe("testis");
    expect(on("parafollicular-cell")).toBe("thyroid-follicles");
    expect(on("zona-fasciculata")).toBe("adrenal-layers");
    // リンパ節（総称）は 2026-12-08 から全身のリンパ節の形の組み合わせ（3D）。平面図の名前としては残る
    expect(on("lymph-node")).toBeUndefined();
    expect(termById.get("lymph-node")?.parts?.length).toBeGreaterThan(40);
    expect(on("white-pulp")).toBe("spleen-pulp");
    // 外側・内側神経束は 2026-12-09 から道すじの管（3D。docs/模型とピンの欠け.md 段階2 その4）
    expect(on("lateral-cord-of-brachial-plexus")).toBeUndefined();
    expect(on("synovial-membrane")).toBe("shoulder-coronal");
    // 肘頭皮下包は 2026-12-11 から3Dの模式の形（docs/模型とピンの欠け.md 段階3 その5。平面図 elbow-sagittal には名前として残る）
    expect(on("subcutaneous-olecranon-bursa")).toBeUndefined();
    expect(termById.get("subcutaneous-olecranon-bursa")?.parts).toEqual(["subcutaneous olecranon bursa"]);
  });

  it("副腎皮質の3層と甲状腺の細胞にホルモンがある（ホルモンの問い方）", () => {
    for (const id of ["zona-glomerulosa", "zona-fasciculata", "zona-reticularis", "adrenal-medulla", "follicular-cell", "parafollicular-cell"]) {
      expect(termById.get(id)?.hormones, id).toBeTruthy();
    }
  });

  it("元の図は Commons の自由なライセンスの図", () => {
    const ids = ["coronary-arteries", "brain-ventricles", "basal-nuclei", "meninges", "dural-sinuses", "liver-lobule", "portal-system", "bladder", "testis",
      "thyroid-anterior", "adrenal-layers", "shoulder-coronal", "elbow-sagittal", "hip-anterior", "brachial-plexus", "lymphatic-system", "lymph-node", "spleen-pulp"];
        for (const id of ids) {
      const art = fullPlate(id)?.art;
      expect(art?.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art?.license, id).toMatch(/^(CC BY(-SA)? \d\.\d|Public domain)$/);
    }
  });
});
