import { describe, expect, it } from "vitest";
// @ts-expect-error 型定義の無いビルド用スクリプト
import { gapReport } from "../scripts/model-gaps.mjs";
// @ts-expect-error 型定義の無いビルド用スクリプト
import { pathNames, pathSystems } from "../scripts/paths/index.mjs";
import pins from "../content/pins.json";
import indexJson from "../public/models/index.json";

/** 模型とピンの欠けの台帳（docs/模型とピンの欠け.md・content/model-gaps.json） */
describe("模型とピンの欠けの台帳", () => {
  const { plate, errors, kinds } = gapReport() as {
    plate: { id: string; kind: string }[];
    errors: string[];
    kinds: Record<string, { keep: boolean }>;
  };

  it("平面図だけの語にはみな種類があり、3Dにした語は台帳に残っていない", () => {
    expect(errors).toEqual([]);
  });

  it("3Dを作る語は減っていくだけ（増えたら台帳の種類を見直す）", () => {
    // 2026-12-08 の初回（段階1 その1）で 212 → 204、段階1 その2（ピン22語）で 182、その3（リンパ節）で 181、段階2 その1（道すじの管5語）で 176、その2（胸管・乳び槽）で 174、その3（脊髄神経と枝・交通枝）で 169、その4（神経叢15語）で 154、その5（自律神経10語）で 144、その6（血管7語）で 137、段階3 その1（脳と脊髄の膜・嗅球・嗅索8語）で 129、その2（胸膜腔・腹膜8語）で 121、その3（口腔の区分と口蓋弓・咽頭扁桃・舌扁桃6語）で 115、その4（会陰と骨盤の筋・肛門管・陰嚢など13語）で 102、その5（鼡径部・関節・腎傍脂肪体・第3大臼歯・爪の17語）で 85、段階5 その1（女性の体21語・乳腺小葉は micro）で 63、その2（外陰部・子宮腔・子宮内膜・直腸子宮窩・乳房後隙の14語）で 49、段階4 その1（膀胱の中5語）で 44。3Dにしたら下の数を減らす
    const todo = plate.filter((term) => !kinds[term.kind].keep).length;
    // 2026-12-27 図にあるのに無かった語を足したとき、道や核の形がまだ無い3語（視放線・内側毛帯・黒質）が増えて 47
    expect(todo).toBeLessThanOrEqual(46);
    expect(plate.filter((term) => term.kind === "female")).toEqual([]);
  });

  it("段階1 その1で3Dにした語は、形かピンを持つ", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[] }> }).terms;
    for (const id of ["cerebral-arterial-circle", "ileal-arteries", "subtendinous-bursa-of-triceps-brachii", "pericardium"]) expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
    for (const id of ["central-tendon-of-diaphragm", "right-crus-of-diaphragm", "left-crus-of-diaphragm", "medial-arcuate-ligament"]) {
      expect((pins as Record<string, unknown>)[id], id).toBeTruthy();
      expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
    }
  });

  it("部品がほかの系統の GLB にある語は homes を持ち、図鑑がその系統を読み込める", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { homes?: string[] }> }).terms;
    expect(terms["cerebral-arterial-circle"]?.homes).toEqual(["cardiovascular"]);
    expect(terms.pericardium?.homes).toEqual(["cardiovascular"]);
  });

  it("段階1 その2のピン22語は、ピンと3Dの形を持つ（台帳の pin は0）", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[] }> }).terms;
    const ids = [
      "venous-angle", "naris", "nasal-vestibule", "superior-nasal-meatus", "sphenoethmoidal-recess", "kiesselbach-area", "incisive-canal",
      "pharyngeal-opening-of-auditory-tube", "cricothyroid-joint", "haustra-of-colon", "omental-appendices", "anus", "crown-of-tooth", "root-of-tooth",
      "oral-fissure", "fauces", "perineal-body", "lacrimal-punctum", "vallate-papillae", "fungiform-papillae", "filiform-papillae", "foliate-papillae",
    ];
    for (const id of ids) {
      expect((pins as Record<string, unknown>)[id], id).toBeTruthy();
      expect(terms[id]?.elements.length, id).toBeGreaterThan(0);
    }
    expect(plate.filter((term) => term.kind === "pin")).toEqual([]);
  });

  it("ほかの系統の部位の語（切歯管・肛門・耳管咽頭口）が、親の器官の部品をほかの系統の GLB へ動かさない", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { homes?: string[] }> }).terms;
    for (const id of ["maxilla", "external-anal-sphincter", "auditory-tube", "nasopharynx", "brachiocephalic-vein"]) expect(terms[id]?.homes, id).toBeUndefined();
    expect(terms["incisive-canal"]?.homes).toEqual(["skeletal"]);
    expect(terms.anus?.homes).toEqual(["urogenital"]);
  });

  it("舌乳頭の並び: 有郭乳頭は分界溝の前、茸状乳頭は舌尖寄り、葉状乳頭は外側縁", () => {
    const P = pins as Record<string, { at: number[][] }>;
    const meanZ = (id: string) => P[id].at.reduce((s, p) => s + p[2], 0) / P[id].at.length;
    // 前が +z
    expect(meanZ("vallate-papillae")).toBeGreaterThan(meanZ("terminal-sulcus-of-tongue"));
    expect(meanZ("fungiform-papillae")).toBeGreaterThan(meanZ("vallate-papillae") + 0.02);
    expect(Math.abs(P["foliate-papillae"].at[0][0])).toBeGreaterThan(0.015);
  });

  it("段階2 その1の道すじの管（横隔神経・心膜横隔動脈・反回神経・上喉頭神経・動脈管索）は形を持ち、局所解剖の語の部品は神経系・循環器系の GLB にある", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; homes?: string[] }> }).terms;
    const want: Record<string, number> = {
      "phrenic-nerve": 2, "pericardiacophrenic-artery": 2, "recurrent-laryngeal-nerve": 2, "superior-laryngeal-nerve": 2, "ligamentum-arteriosum": 1,
    };
    for (const [id, n] of Object.entries(want)) {
      expect(terms[id]?.elements.length, id).toBe(n);
      expect(terms[id].elements.every((e) => e.startsWith("ZP_")), id).toBe(true);
    }
    expect(terms["phrenic-nerve"].homes).toEqual(["nervous"]);
    expect(terms["pericardiacophrenic-artery"].homes).toEqual(["cardiovascular"]);
    expect(terms["ligamentum-arteriosum"].homes).toEqual(["cardiovascular"]);
    expect(terms["recurrent-laryngeal-nerve"].homes).toBeUndefined();
    // 局所解剖の GLB は作らない
    expect((indexJson as unknown as { systems: Record<string, unknown> }).systems.regional).toBeUndefined();
  });

  it("段階2 その2の胸管・乳び槽・右リンパ本幹は道すじの管の形を持ち、リンパ系の GLB に入る", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; homes?: string[]; center: number[]; radius: number }> }).terms;
    const want: Record<string, string> = { "thoracic-duct": "ZP_thoracic_duct", "cisterna-chyli": "ZP_cisterna_chyli", "right-lymphatic-duct": "ZP_right_lymphatic_duct" };
    for (const [id, part] of Object.entries(want)) {
      expect(terms[id]?.elements, id).toEqual([part]);
      expect(terms[id].homes, id).toBeUndefined();
    }
    // 胸管は腰から首の付け根まで（長さ 30cm 以上）、乳び槽は腰（第1〜2腰椎）の正中のすぐ右、右リンパ本幹は右の首の付け根
    const duct = terms["thoracic-duct"], cisterna = terms["cisterna-chyli"], right = terms["right-lymphatic-duct"];
    expect(duct.radius).toBeGreaterThan(0.15);
    expect(cisterna.center[1]).toBeGreaterThan(1.0);
    expect(cisterna.center[1]).toBeLessThan(1.07);
    expect(cisterna.center[0]).toBeLessThan(0);
    expect(cisterna.center[0]).toBeGreaterThan(-0.01);
    expect(right.center[0]).toBeLessThan(-0.015);
    expect(right.center[1]).toBeGreaterThan(1.33);
    expect(right.center[1]).toBeLessThan(1.38);
    const systems = pathSystems() as Map<string, string>;
    for (const part of Object.values(want)) expect(systems.get(part), part).toBe("lymphatic");
  });

  it("段階2 その3の脊髄神経（第7胸神経の1対）・前枝・後枝・白交通枝・灰白交通枝は道すじの管の形を持ち、並びが解剖どおり", () => {
    type T = { elements: string[]; homes?: string[]; center: number[]; radius: number };
    const terms = (indexJson as unknown as { terms: Record<string, T> }).terms;
    const want: Record<string, string> = {
      "spinal-nerve": "spinal_nerve", "anterior-ramus": "anterior_ramus", "posterior-ramus": "posterior_ramus",
      "white-ramus-communicans": "white_ramus_communicans", "gray-ramus-communicans": "gray_ramus_communicans",
    };
    for (const [id, slug] of Object.entries(want)) {
      expect(terms[id]?.elements.sort(), id).toEqual([`ZP_${slug}_l`, `ZP_${slug}_r`]);
      expect(terms[id].homes, id).toBeUndefined();
    }
    // 第7胸椎の高さ（y 約1.21）。前が +z: 後枝は脊髄神経より後ろ、交通枝は前（交感神経幹の側）、前枝は外側へ長く
    const c = (id: string) => terms[id].center;
    for (const id of Object.keys(want)) {
      expect(c(id)[1], id).toBeGreaterThan(1.18);
      expect(c(id)[1], id).toBeLessThan(1.24);
    }
    expect(c("posterior-ramus")[2]).toBeLessThan(c("spinal-nerve")[2] - 0.005);
    expect(c("white-ramus-communicans")[2]).toBeGreaterThan(c("spinal-nerve")[2]);
    expect(c("gray-ramus-communicans")[2]).toBeGreaterThan(c("spinal-nerve")[2]);
    expect(terms["anterior-ramus"].radius).toBeGreaterThan(terms["spinal-nerve"].radius * 3);
  });

  it("段階2 その4の神経叢（頚・腕の神経束・腰・仙骨）と枝15語は道すじの管の形を持ち、並びが解剖どおり", () => {
    type T = { elements: string[]; homes?: string[]; center: number[]; radius: number };
    const terms = (indexJson as unknown as { terms: Record<string, T> }).terms;
    const want: Record<string, string> = {
      "cervical-plexus": "cervical_plexus", "lesser-occipital-nerve": "lesser_occipital_nerve", "great-auricular-nerve": "great_auricular_nerve",
      "transverse-cervical-nerve": "transverse_cervical_nerve", "supraclavicular-nerves": "supraclavicular_nerves", "ansa-cervicalis": "ansa_cervicalis",
      "lateral-cord-of-brachial-plexus": "lateral_cord_of_brachial_plexus", "medial-cord-of-brachial-plexus": "medial_cord_of_brachial_plexus",
      "lumbar-plexus": "lumbar_plexus", "subcostal-nerve": "subcostal_nerve", "lumbosacral-trunk": "lumbosacral_trunk",
      "sacral-plexus": "sacral_plexus", "inferior-gluteal-nerve": "inferior_gluteal_nerve", "nerve-to-obturator-internus": "nerve_to_obturator_internus",
      "coccygeal-plexus": "coccygeal_plexus",
    };
    for (const [id, slug] of Object.entries(want)) {
      expect(terms[id]?.elements.sort(), id).toEqual([`ZP_${slug}_l`, `ZP_${slug}_r`]);
      expect(terms[id].homes, id).toBeUndefined();
    }
    const c = (id: string) => terms[id].center;
    // 頚: 小後頭神経は大耳介神経より後ろ（前が +z）、頚横神経はそれより前。鎖骨上神経は神経点より下へ
    expect(c("lesser-occipital-nerve")[2]).toBeLessThan(c("great-auricular-nerve")[2]);
    expect(c("transverse-cervical-nerve")[2]).toBeGreaterThan(c("great-auricular-nerve")[2]);
    expect(c("supraclavicular-nerves")[1]).toBeLessThan(c("cervical-plexus")[1]);
    expect(c("ansa-cervicalis")[2]).toBeGreaterThan(c("cervical-plexus")[2]);
    // 腋窩: 外側神経束は筋皮神経の始まり（上腕）までのびるので、内側神経束より外へ
    expect(Math.abs(c("lateral-cord-of-brachial-plexus")[0])).toBeGreaterThan(Math.abs(c("medial-cord-of-brachial-plexus")[0]));
    // 腰と仙骨: 上から 肋下神経・腰神経叢・腰仙骨神経幹・仙骨神経叢・尾骨神経叢。下殿神経は仙骨神経叢より後ろ
    const ys = ["subcostal-nerve", "lumbar-plexus", "lumbosacral-trunk", "sacral-plexus", "coccygeal-plexus"].map((id) => c(id)[1]);
    expect([...ys].sort((a, b) => b - a)).toEqual(ys);
    expect(c("inferior-gluteal-nerve")[2]).toBeLessThan(c("sacral-plexus")[2]);
    expect(c("nerve-to-obturator-internus")[1]).toBeLessThan(c("sacral-plexus")[1]);
  });

  it("段階2 その5の自律神経10語は道すじの管の形を持ち、並びが解剖どおり", () => {
    type T = { elements: string[]; homes?: string[]; center: number[]; radius: number };
    const terms = (indexJson as unknown as { terms: Record<string, T> }).terms;
    const pair = (slug: string) => [`ZP_${slug}_l`, `ZP_${slug}_r`];
    const want: Record<string, string[]> = {
      "greater-splanchnic-nerve": pair("greater_splanchnic_nerve"), "lesser-splanchnic-nerve": pair("lesser_splanchnic_nerve"),
      "celiac-ganglion": pair("celiac_ganglion"), "superior-mesenteric-ganglion": ["ZP_superior_mesenteric_ganglion"],
      "inferior-mesenteric-ganglion": ["ZP_inferior_mesenteric_ganglion"], "pelvic-splanchnic-nerves": pair("pelvic_splanchnic_nerves"),
      "pterygopalatine-ganglion": pair("pterygopalatine_ganglion"), "submandibular-ganglion": pair("submandibular_ganglion"), "otic-ganglion": pair("otic_ganglion"),
      "prevertebral-ganglia": [...pair("aorticorenal_ganglion"), ...pair("celiac_ganglion"), "ZP_inferior_mesenteric_ganglion", "ZP_superior_mesenteric_ganglion"],
    };
    for (const [id, elements] of Object.entries(want)) expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
    // 大内臓神経は局所解剖の語で、部品は神経系の GLB にある
    expect(terms["greater-splanchnic-nerve"].homes).toEqual(["nervous"]);
    const c = (id: string) => terms[id].center;
    // 腹: 上から 腹腔神経節・上腸間膜動脈神経節・下腸間膜動脈神経節。内臓神経は胸から下りるので腹腔神経節より上
    const ys = ["greater-splanchnic-nerve", "celiac-ganglion", "superior-mesenteric-ganglion", "inferior-mesenteric-ganglion", "pelvic-splanchnic-nerves"].map((id) => c(id)[1]);
    expect([...ys].sort((a, b) => b - a)).toEqual(ys);
    expect(c("lesser-splanchnic-nerve")[1]).toBeLessThan(c("greater-splanchnic-nerve")[1]);
    // 頭: 翼口蓋神経節が上、耳神経節、顎下神経節がいちばん下。翼口蓋神経節は耳神経節より前
    expect(c("pterygopalatine-ganglion")[1]).toBeGreaterThan(c("otic-ganglion")[1]);
    expect(c("otic-ganglion")[1]).toBeGreaterThan(c("submandibular-ganglion")[1]);
    expect(c("pterygopalatine-ganglion")[2]).toBeGreaterThan(c("otic-ganglion")[2]);
  });

  it("段階2 その6の血管7語は道すじの管の形を持ち、ずれていた直静脈洞・後頭静脈洞も作り直した形になる", () => {
    type T = { elements: string[]; homes?: string[]; center: number[]; radius: number };
    const terms = (indexJson as unknown as { terms: Record<string, T> }).terms;
    const want: Record<string, string[]> = {
      "short-gastric-arteries": ["ZP_short_gastric_arteries"], "vasa-recta": ["ZP_vasa_recta"],
      "internal-rectal-venous-plexus": ["ZP_internal_rectal_venous_plexus"], "external-rectal-venous-plexus": ["ZP_external_rectal_venous_plexus"],
      "spermatic-cord": ["ZP_spermatic_cord_l", "ZP_spermatic_cord_r"], "confluence-of-sinuses": ["ZP_confluence_of_sinuses"],
      "great-cerebral-vein": ["ZP_great_cerebral_vein"], "straight-sinus": ["ZP_straight_sinus"], "occipital-sinus": ["ZP_occipital_sinus"],
    };
    for (const [id, elements] of Object.entries(want)) expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
    expect(terms["ileal-arteries"].elements).toContain("ZP_ileal_arcade");
    // 静脈洞交会・大大脳静脈は神経系の語で、部品も神経系の GLB にある（脳の場面に出る。tests/scene-elements.test.ts）
    expect(terms["confluence-of-sinuses"].homes).toBeUndefined();
    expect(terms["great-cerebral-vein"].homes).toBeUndefined();
    const c = (id: string) => terms[id].center;
    // 静脈洞交会は上矢状静脈洞の後ろの下の端（直静脈洞・大大脳静脈より後ろ）、後頭静脈洞はその下
    expect(c("confluence-of-sinuses")[2]).toBeLessThan(c("straight-sinus")[2]);
    expect(c("straight-sinus")[2]).toBeLessThan(c("great-cerebral-vein")[2]);
    expect(c("occipital-sinus")[1]).toBeLessThan(c("confluence-of-sinuses")[1]);
    // 外直腸静脈叢は内直腸静脈叢より下（櫛状線の下）、精索は右と左
    expect(c("external-rectal-venous-plexus")[1]).toBeLessThan(c("internal-rectal-venous-plexus")[1]);
    expect(c("short-gastric-arteries")[1]).toBeGreaterThan(c("vasa-recta")[1]);
  });

  it("段階3 その2の胸膜腔・腹膜の8語は模式の形を持ち、並びが解剖どおり", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[]; homes?: string[] }> }).terms;
    const want: Record<string, string[]> = {
      "pleural-cavity": ["ZP_cavity_l", "ZP_cavity_r"],
      "parietal-peritoneum": ["ZR_parietal_peritoneum"],
      "visceral-peritoneum": ["ZR_visceral_peritoneum"],
      "peritoneal-cavity": ["ZR_peritoneal_cavity"],
      "omental-bursa": ["ZR_omental_bursa"],
      "omental-foramen": ["ZR_omental_foramen"],
      "hepatoduodenal-ligament": ["ZR_hepatoduodenal_ligament"],
      "hepatorenal-recess": ["ZR_hepatorenal_recess"],
    };
    for (const [id, elements] of Object.entries(want)) {
      expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
      expect(terms[id].homes, id).toBeUndefined();
    }
    const c = (id: string) => terms[id].center;
    // 網嚢は胃の後ろ・膵臓の前。網嚢孔は網嚢の右（本人の右は -x）で、肝十二指腸間膜の後ろ・下大静脈の前
    expect(c("omental-bursa")[2]).toBeLessThan(c("stomach")[2]);
    expect(c("omental-bursa")[2]).toBeGreaterThan(c("pancreas")[2]);
    expect(c("omental-foramen")[0]).toBeLessThan(c("omental-bursa")[0]);
    expect(c("omental-foramen")[2]).toBeLessThan(c("hepatoduodenal-ligament")[2]);
    expect(c("omental-foramen")[2]).toBeGreaterThan(c("inferior-vena-cava")[2]);
    // 肝十二指腸間膜は十二指腸より上。肝腎陥凹は右で、右の腎臓の前
    expect(c("hepatoduodenal-ligament")[1]).toBeGreaterThan(c("duodenum")[1]);
    expect(c("hepatorenal-recess")[0]).toBeLessThan(-0.03);
    expect(c("hepatorenal-recess")[2]).toBeGreaterThan(c("kidney")[2]);
  });

  it("段階3 その3の口腔の区分・口蓋弓・扁桃は模式の形を持ち、並びが解剖どおり", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[]; homes?: string[] }> }).terms;
    const want: Record<string, string[]> = {
      "oral-vestibule": ["ZO_oral_vestibule"],
      "oral-cavity-proper": ["ZO_oral_cavity_proper"],
      "palatoglossal-arch": ["MO_left_palatoglossal_arch", "MO_right_palatoglossal_arch"],
      "palatopharyngeal-arch": ["MO_left_palatopharyngeal_arch", "MO_right_palatopharyngeal_arch"],
      "palatine-tonsil": ["MO_left_palatine_tonsil", "MO_right_palatine_tonsil"],
      "pharyngeal-tonsil": ["ZO_pharyngeal_tonsil"],
      "lingual-tonsil": ["ZO_lingual_tonsil"],
    };
    for (const [id, elements] of Object.entries(want)) {
      expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
      expect(terms[id].homes, id).toBeUndefined();
    }
    const c = (id: string) => terms[id].center;
    // 口峡の両わきは前から口蓋舌弓・口蓋扁桃・口蓋咽頭弓。どれも軟口蓋より下
    expect(c("palatoglossal-arch")[2]).toBeGreaterThan(c("palatine-tonsil")[2]);
    expect(c("palatine-tonsil")[2]).toBeGreaterThan(c("palatopharyngeal-arch")[2]);
    for (const id of ["palatoglossal-arch", "palatine-tonsil", "palatopharyngeal-arch"]) expect(c(id)[1], id).toBeLessThan(c("soft-palate")[1]);
    // 咽頭扁桃は軟口蓋より上（咽頭鼻部）、舌扁桃は舌の後ろの部分（分界溝より後ろ）
    expect(c("pharyngeal-tonsil")[1]).toBeGreaterThan(c("soft-palate")[1]);
    expect(c("lingual-tonsil")[2]).toBeLessThan(c("tongue")[2]);
    expect(c("lingual-tonsil")[2]).toBeLessThan((pins as Record<string, { at: number[][] }>)["foramen-caecum-of-tongue"].at[0][2]);
    // 固有口腔は舌の上・硬口蓋の下。口腔前庭は歯列の外なので、固有口腔より前に広がる
    expect(c("oral-cavity-proper")[1]).toBeGreaterThan(c("tongue")[1]);
    expect(c("oral-cavity-proper")[1]).toBeLessThan(c("hard-palate")[1]);
    expect(c("oral-vestibule")[2]).toBeGreaterThan(c("oral-cavity-proper")[2]);
  });

  it("段階3 その4の会陰と骨盤の筋・肛門管・陰嚢などは模式の形を持ち、並びが解剖どおり", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[]; homes?: string[] }> }).terms;
    const both = (name: string) => [`ZG_left_${name}`, `ZG_right_${name}`];
    const want: Record<string, string[]> = {
      "anal-canal": ["ZG_anal_canal"],
      "internal-anal-sphincter": ["ZG_internal_anal_sphincter"],
      "ischioanal-fossa": both("ischioanal_fossa"),
      "anococcygeal-ligament": ["ZG_anococcygeal_ligament"],
      ischiocavernosus: both("ischiocavernosus"),
      bulbospongiosus: ["ZG_bulbospongiosus"],
      "superficial-transverse-perineal": both("superficial_transverse_perineal_muscle"),
      "external-urethral-sphincter": ["ZG_external_urethral_sphincter"],
      "bulbourethral-gland": both("bulbourethral_gland"),
      scrotum: ["ZG_scrotum"],
      "prepuce-of-penis": ["ZG_prepuce_of_penis"],
      cremaster: both("cremaster"),
      "tunica-vaginalis": both("tunica_vaginalis"),
    };
    for (const [id, elements] of Object.entries(want)) {
      expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
      expect(terms[id].homes, id).toBeUndefined();
    }
    const c = (id: string) => terms[id].center;
    // 肛門管は直腸の下の端で、肛門尾骨靱帯はその後ろ（尾骨の側）
    expect(c("anal-canal")[1]).toBeLessThan(c("rectum")[1]);
    expect(c("anococcygeal-ligament")[2]).toBeLessThan(c("anal-canal")[2]);
    // 尿生殖三角の筋（球海綿体筋・坐骨海綿体筋）は肛門管より前。坐骨海綿体筋は球海綿体筋の外側
    expect(c("bulbospongiosus")[2]).toBeGreaterThan(c("anal-canal")[2]);
    expect(c("ischiocavernosus")[2]).toBeGreaterThan(c("anal-canal")[2]);
    // 外尿道括約筋と尿道球腺は前立腺の下、尿道球より上
    for (const id of ["external-urethral-sphincter", "bulbourethral-gland"]) {
      expect(c(id)[1], id).toBeLessThan(c("prostate")[1]);
      expect(c(id)[1], id).toBeGreaterThan(c("bulbospongiosus")[1]);
    }
    // 陰嚢・精巣鞘膜は精巣を包む。陰茎包皮は亀頭のまわり
    for (const id of ["scrotum", "tunica-vaginalis"]) expect(Math.abs(c(id)[1] - c("testis")[1]), id).toBeLessThan(0.02);
    expect(Math.hypot(...c("prepuce-of-penis").map((v, k) => v - c("glans-penis")[k]))).toBeLessThan(0.01);
  });

  it("段階3 その5の鼡径部・関節・腎傍脂肪体・第3大臼歯・爪は模式の形を持ち、並びが解剖どおり", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[]; homes?: string[] }> }).terms;
    const both = (prefix: string, name: string) => [`${prefix}_left_${name}`, `${prefix}_right_${name}`];
    const fingers = ["thumb", "index_finger", "middle_finger", "ring_finger", "little_finger"];
    const want: Record<string, string[]> = {
      "third-molar": ["Left_lower", "Left_upper", "Right_lower", "Right_upper"].map((q) => `XB_${q}_third_secondary_molar_tooth`),
      nail: fingers.map((f) => `XB_nail_plate_of_right_${f}`),
      "nail-plate": ["XB_nail_plate_of_right_index_finger"],
      "nail-bed": ["XB_nail_bed_of_right_index_finger"],
      "nail-matrix": ["XB_nail_matrix_of_right_index_finger"],
      lunula: ["XB_lunula_of_right_index_finger"],
      eponychium: ["XB_eponychium_of_right_index_finger"],
      "nail-fold": ["XB_nail_fold_of_right_index_finger"],
      "coracoacromial-ligament": both("XB", "coracoacromial_ligament"),
      "subcutaneous-olecranon-bursa": both("XB", "subcutaneous_olecranon_bursa"),
      "joint-articular-cartilage": ["femur", "tibia", "patella"].flatMap((b) => [`XB_articular_cartilage_of_left_${b}`, `XB_articular_cartilage_of_right_${b}`]),
      "quadriceps-tendon": both("XB", "quadriceps_tendon"),
      "pararenal-fat-body": both("ZX", "pararenal_fat_body"),
      "deep-inguinal-ring": both("ZX", "deep_inguinal_ring"),
      "inguinal-triangle": both("ZX", "inguinal_triangle"),
      "femoral-ring": both("ZX", "femoral_ring"),
      "lacunar-ligament": both("ZX", "lacunar_ligament"),
    };
    for (const [id, elements] of Object.entries(want)) expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
    // 局所解剖の鼡径部の4語の部品は筋系の GLB に入る
    for (const id of ["deep-inguinal-ring", "inguinal-triangle", "femoral-ring", "lacunar-ligament"]) expect(terms[id].homes, id).toEqual(["muscular"]);
    const c = (id: string) => terms[id].center;
    // 第3大臼歯は第2大臼歯の奥（後ろ）
    expect(c("third-molar")[2]).toBeLessThan(c("second-molar")[2] - 0.005);
    // 大腿四頭筋腱は膝蓋骨の上、肘頭皮下包は尺骨の後ろ、腎傍脂肪体は腎臓の後ろ
    expect(c("quadriceps-tendon")[1]).toBeGreaterThan(c("patella")[1]);
    expect(c("subcutaneous-olecranon-bursa")[2]).toBeLessThan(c("ulna")[2]);
    expect(c("pararenal-fat-body")[2]).toBeLessThan(c("kidney")[2]);
    // 烏口肩峰靱帯は上腕骨頭の上（肩関節の高さ）
    expect(c("coracoacromial-ligament")[1]).toBeGreaterThan(1.32);
    // 鼡径部（右の部品の中心で比べる。x は本人の右が -x）: 深鼡径輪は鼡径三角の外側、大腿輪は鼡径靱帯の下で、裂孔靱帯の外側
    const right = (id: string) => terms[id].elements.filter((e) => e.includes("_right_"));
    expect(right("deep-inguinal-ring").length).toBe(1);
    expect(c("deep-inguinal-ring")[1]).toBeGreaterThan(c("femoral-ring")[1] + 0.02);
  });

  it("段階4 その1の膀胱の中の5語は模式の形を持ち、並びが解剖どおり", () => {
    const terms = (indexJson as unknown as { terms: Record<string, { elements: string[]; center: number[] }> }).terms;
    const want: Record<string, string[]> = {
      detrusor: ["XB_urinary_bladder"],
      "trigone-of-bladder": ["XB_trigone_of_bladder"],
      "ureteric-orifice": ["XB_ureteric_orifice"],
      "internal-urethral-orifice": ["XB_internal_urethral_orifice"],
      "internal-urethral-sphincter": ["XB_internal_urethral_sphincter"],
      "urinary-bladder": ["XB_urinary_bladder", "XB_trigone_of_bladder", "XB_ureteric_orifice",
        "XB_internal_urethral_orifice", "XB_internal_urethral_sphincter"],
      // BodyParts3D の尿管は膀胱の壁の中で終わる形に置きかえた
      ureter: ["XB_left_ureter", "XB_right_ureter"],
    };
    for (const [id, elements] of Object.entries(want)) expect(terms[id]?.elements.sort(), id).toEqual(elements.sort());
    const c = (id: string) => terms[id].center;
    // 内尿道口と括約筋は膀胱の下の端（前立腺の上）、膀胱三角は内尿道口と尿管口の間で膀胱の後ろの壁
    expect(c("internal-urethral-orifice")[1]).toBeLessThan(c("trigone-of-bladder")[1]);
    expect(c("trigone-of-bladder")[1]).toBeLessThan(c("ureteric-orifice")[1]);
    expect(c("internal-urethral-sphincter")[1]).toBeGreaterThan(c("prostate")[1]);
    expect(c("trigone-of-bladder")[2]).toBeLessThan(c("detrusor")[2] - 0.01);
  });

  it("道すじの管の一覧: 部品ID・名前・系統がそろう", () => {
    const names = pathNames() as Map<string, string>;
    const systems = pathSystems() as Map<string, string>;
    expect([...names.keys()].sort()).toEqual([...systems.keys()].sort());
    expect(names.get("ZP_phrenic_nerve_r")).toBe("right phrenic nerve");
    expect(names.get("ZP_ligamentum_arteriosum")).toBe("ligamentum arteriosum");
    expect(systems.get("ZP_pericardiacophrenic_artery_l")).toBe("cardiovascular");
  });

  it("右脚は左脚より長く下へのびる（第3腰椎と第2腰椎）", () => {
    const low = (id: string) => Math.min(...(pins as Record<string, { at: number[][] }>)[id].at.map((p) => p[1]));
    expect(low("right-crus-of-diaphragm")).toBeLessThan(low("left-crus-of-diaphragm") - 0.02);
  });
});
