import * as THREE from "three";
import { organById, organOf, organOfUnit, organTerms, plateOfTerm, sceneOrganOf } from "../src/content";
import { sceneFor } from "../src/ui/context";
// @ts-expect-error 型定義の無いビルド用スクリプト
import { partitionMesh } from "../scripts/split-mesh.mjs";
import { fullOrganById, fullPlate } from "../src/organ-details";

const mesh = (geometry: THREE.BufferGeometry) => {
  geometry.computeVertexNormals();
  return {
    positions: new Float32Array(geometry.getAttribute("position").array),
    normals: new Float32Array(geometry.getAttribute("normal").array),
    indices: new Uint32Array(geometry.index!.array),
  };
};

describe("臓器の場面", () => {
  it("心臓の場面に部屋・弁・大血管・表面の部位が入る", () => {
    const heart = organById.get("heart")!;
    const ids = organTerms(heart);
    for (const id of ["heart", "right-ventricle", "mitral-valve", "apex-of-heart", "ascending-aorta", "pulmonary-trunk"]) expect(ids).toContain(id);
    expect(ids).not.toContain("splenic-hilum");
    expect(organOf("left-atrium")?.id).toBe("heart");
    expect(organOf("femur")).toBeUndefined();
  });

  it("心臓のレッスンは心臓だけを見せ、ほかは今までどおり", () => {
    expect(organOfUnit("cv-heart")?.id).toBe("heart");
    expect(sceneFor("cardiovascular", "cv-heart")).toEqual({ systems: ["cardiovascular"], organ: "heart" });
    expect(sceneFor("cardiovascular", "cv-vein").organ).toBeUndefined();
  });

  it("肺・胃・肝臓・腎臓・脳のレッスンもその臓器だけを見せる", () => {
    expect(sceneFor("respiratory", "resp-lobes").organ).toBe("lung");
    expect(sceneFor("digestive", "dig-pt-gi").organ).toBe("stomach");
    expect(sceneFor("digestive", "dig-glands").organ).toBe("liver");
    expect(sceneFor("urogenital", "uro-urinary").organ).toBe("kidney");
    expect(sceneFor("nervous", "nerv-lobes").organ).toBe("brain");
  });

  it("眼・耳・鼻腔と咽頭・喉頭・腸・男性生殖器・脊髄のレッスンもその臓器だけを見せる", () => {
    expect(sceneFor("sensory", "sens-eyeball").organ).toBe("eye");
    expect(sceneFor("sensory", "sens-ear").organ).toBe("ear");
    expect(sceneFor("respiratory", "resp-nose").organ).toBe("nose");
    expect(sceneFor("digestive", "dig-mouth").organ).toBe("pharynx");
    expect(sceneFor("respiratory", "resp-larynx").organ).toBe("larynx");
    expect(sceneFor("digestive", "dig-intestine").organ).toBe("intestine");
    expect(sceneFor("urogenital", "uro-male").organ).toBe("male");
    expect(sceneFor("nervous", "nerv-cord-inner").organ).toBe("spinal-cord");
    // 体じゅうに散らばる語や、2つの臓器にまたがる語のレッスンは今までどおり
    expect(sceneFor("sensory", "sens-accessory").organ).toBeUndefined();
    expect(sceneFor("endocrine", "endo-glands").organ).toBeUndefined();
    expect(sceneFor("digestive", "dig-tract").organ).toBeUndefined();
    expect(sceneFor("nervous", "nerv-spinal").organ).toBeUndefined();
    // レッスンの外の語（with）も、図鑑でその臓器の見せ方になる
    expect(organOf("superior-rectus")?.id).toBe("eye");
    expect(organOf("thyroid-gland")?.id).toBe("larynx");
    expect(organOf("sigmoid-colon")?.id).toBe("intestine");
    // 長く続く脊髄そのものは添えるだけ
    expect(organOf("spinal-cord")).toBeUndefined();
  });

  it("腎臓の中・被膜・面と縁・血管・ネフロンのレッスンは臓器「腎臓」で見せ、腎臓そのものは腎臓と尿路のまま", () => {
    for (const unit of ["uro-kidney-inner", "uro-kidney-pt", "uro-kidney-coverings", "uro-kidney-vessels", "uro-nephron"]) {
      expect(sceneFor("urogenital", unit).organ).toBe("renal");
    }
    expect(organOf("renal-pyramid")?.id).toBe("renal");
    expect(organOf("renal-fascia")?.id).toBe("renal");
    expect(organOf("kidney")?.id).toBe("kidney");
    expect(organOf("renal-pelvis")?.id).toBe("kidney");
  });

  it("鼻腔と副鼻腔は咽頭から分けた臓器で、咽頭の立体には鼻腔を添えるだけ", () => {
    expect(organOf("frontal-sinus")?.id).toBe("nose");
    expect(organOf("nasal-septal-cartilage")?.id).toBe("nose");
    // CT から作った鼻甲介・鼻道・上顎洞のレッスンも鼻腔の場面。骨の下鼻甲介は鼻甲介（粘膜）の形で示すので場面に入れない
    expect(sceneFor("respiratory", "resp-nose-wall").organ).toBe("nose");
    expect(organOf("middle-nasal-meatus")?.id).toBe("nose");
    expect(organOf("maxillary-sinus")?.id).toBe("nose");
    expect(organTerms(organById.get("nose")!)).not.toContain("inferior-nasal-concha");
    expect(organTerms(organById.get("pharynx")!)).toContain("nasal-cavity");
    // 頭蓋の骨は添えるだけ（図鑑で骨を開いたときは今までどおり全身で見せる）
    expect(organTerms(organById.get("nose")!)).toContain("ethmoid-bone");
    expect(organOf("ethmoid-bone")).toBeUndefined();
  });

  it("添えるだけの語（around）は場面に入るが、図鑑でその臓器だけの見せ方にはしない", () => {
    const stomach = organById.get("stomach")!;
    expect(organTerms(stomach)).toContain("esophagus");
    expect(organOf("esophagus")).toBeUndefined();
    expect(organOf("trachea")?.id).toBe("lung");
    expect(organOf("frontal-lobe")?.id).toBe("brain");
  });

  it("膝関節・脳の底面・縦隔・腹膜の臓器の図", () => {
    // 膝関節: 靱帯・半月は図鑑でも膝の見せ方に。骨は添えるだけ。レッスンの場面には骨（骨格系）も読み込む
    expect(organOf("anterior-cruciate-ligament")?.id).toBe("knee");
    expect(organOf("anserine-bursa")?.id).toBe("knee");
    expect(organOf("femur")).toBeUndefined();
    expect(sceneFor("joints", "joint-knee-bursae")).toEqual({ systems: ["joints", "muscular", "skeletal"], organ: "knee" });
    expect(sceneFor("joints", "joint-hip-knee").organ).toBeUndefined();
    // 脳の底面: 脳幹と視覚の経路のレッスンはこの臓器の場面。脳を出て遠くへ行く神経（迷走神経など）は添えるだけ
    expect(sceneFor("nervous", "nerv-stem").organ).toBe("brain-base");
    expect(organOf("basilar-artery")?.id).toBe("brain-base");
    expect(organOf("vagus-nerve")).toBeUndefined();
    expect(sceneFor("nervous", "nerv-cranial").organ).toBeUndefined();
    // 縦隔・腹膜: ほかの臓器の語を集めて見せる（図鑑の見せ方は変えない）。添える語も欄に一覧で出す
    for (const id of ["mediastinum", "peritoneum"]) expect(fullOrganById(id)?.aroundTitle).toBeTruthy();
    expect(organTerms(organById.get("mediastinum")!)).toContain("esophagus");
    expect(organOf("thymus")?.id).toBe("mediastinum");
    expect(organOf("heart")?.id).toBe("heart");
    expect(organOf("greater-omentum")?.id).toBe("intestine");
    expect(organTerms(organById.get("peritoneum")!)).toContain("kidney");
    expect(sceneFor("digestive", "dig-peritoneum").organ).toBe("peritoneum");
  });

  it("講義に合わせた心臓・肝臓・消化管のレッスンと、平面図だけの臓器（血管の壁・発生）", () => {
    // 心臓の面と縁・壁・刺激伝導系・内面は臓器「心臓」、肝臓の圧痕と膵島は「肝臓」、消化管の壁は「腸」、口腔の区分は「咽頭」
    for (const unit of ["cv-heart-surfaces", "cv-heart-wall", "cv-conduction", "cv-heart-interior"]) expect(sceneFor("cardiovascular", unit).organ).toBe("heart");
    for (const unit of ["dig-pt-liver-impressions", "dig-pancreas-islets"]) expect(sceneFor("digestive", unit).organ).toBe("liver");
    expect(sceneFor("digestive", "dig-gi-wall").organ).toBe("intestine");
    expect(sceneFor("digestive", "dig-oral-cavity-parts").organ).toBe("pharynx");
    expect(organOf("gastric-impression")?.id).toBe("liver");
    // 血管の壁と胎児循環・心臓と消化管の発生は3Dが無いので、レッスンは全身のまま。語は平面図で見せる
    for (const id of ["vessels", "development"]) expect(organById.get(id)?.box).toBeUndefined();
    for (const unit of ["cv-vessel-wall", "cv-fetal-circulation", "cv-heart-tube", "cv-heart-septation"]) expect(sceneFor("cardiovascular", unit).organ).toBeUndefined();
    expect(sceneFor("digestive", "dig-gut-development").organ).toBeUndefined();
    expect(organOf("ductus-arteriosus")).toBeUndefined();
    expect(plateOfTerm({ plate: "fetal-circulation" })?.organ.id).toBe("vessels");
    expect(plateOfTerm({ plate: "gut-tube" })?.organ.id).toBe("development");
    // 発生の図は 2026-11-29 に自作の模式図から Commons の教科書・論文の図に差し替えた（tests/plates-development.test.ts）
    expect(fullPlate(plateOfTerm({ plate: "atrial-septation" })?.plate.id)?.art?.page).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
  });
});

describe("近い目印の形で分ける", () => {
  it("板を、左右に置いた目印の近い方へ、境目で三角形を切って分ける", () => {
    const plate = mesh(new THREE.PlaneGeometry(0.1, 0.05, 40, 20));
    const left = mesh(new THREE.SphereGeometry(0.01).translate(-0.04, 0, 0.02));
    const right = mesh(new THREE.SphereGeometry(0.01).translate(0.04, 0, 0.02));
    const [a, b] = partitionMesh(plate, [left, right]);
    expect(a.indices.length + b.indices.length).toBeGreaterThan(plate.indices.length);
    // 左の片は x ≤ 0 の側、右の片は x ≥ 0 の側（境目は真ん中の近くの線で切る）
    expect(a.bounds[1][0]).toBeLessThan(0.003);
    expect(b.bounds[0][0]).toBeGreaterThan(-0.003);
  });
});

it("場面の箱からはみ出す語（正中神経など）は、図鑑で開くと初めから体の中で見せる", () => {
  expect(sceneOrganOf("median-nerve")).toBeUndefined();
  expect(organOf("median-nerve")?.id).toBe("brachial-plexus");
  expect(sceneOrganOf("subscapularis")).toBeUndefined();
  expect(sceneOrganOf("left-atrium")?.id).toBe("heart");
});
