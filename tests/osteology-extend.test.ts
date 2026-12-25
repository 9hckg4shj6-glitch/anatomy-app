import handJson from "../content/osteology/tour/hand.json";
// @ts-expect-error 型の無い node のスクリプト
import { audit, loadData } from "../scripts/audit-osteology.mjs";
import { lessonProblems } from "../src/osteology/catalog";
import { checkState, switchTo, type StageState } from "../src/osteology/scene";
import { answerBank, bankConfirmed, newProgress, parseProgress, pickRangeChecks, rangeAnswered, rangeKey, startRange, type Attempt, type Progress } from "../src/osteology/session";
import type { Check, Lesson } from "../src/osteology/types";

/** 骨学の学習の追加改訂 E（残りの授業への展開）。docs/骨学の学習.md「未出題31語の扱い」 */

const hand = handJson as unknown as Lesson;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 17, 2, minute)).toISOString();
const self = (when: string): Attempt => ({ outcome: "correct", assisted: false, at: when });

describe("E 見せ方の部品", () => {
  const base: StageState = { bone: "skull", scope: "whole", view: "front", glow: [], paint: [["maxilla", "#d1495b"]] };

  it("切りかえの bone で骨を替える（ことばのレッスンの「肩甲棘を見る」・頭蓋の「篩骨を取り出す」）。書かなければ節の骨のまま", () => {
    expect(switchTo(base, { id: "x", label: "篩骨を取り出す", scope: "single", bone: "ethmoid-bone", cue: "" })).toMatchObject({ bone: "ethmoid-bone", scope: "single" });
    expect(switchTo(base, { id: "y", label: "後ろから", view: "back", cue: "" })).toMatchObject({ bone: "skull", view: "back" });
  });

  it("色を消す切りかえ（plain）は色分けをやめ、向きだけの切りかえは色分けのまま", () => {
    expect(switchTo(base, { id: "plain", label: "色を消す", plain: true, cue: "" }).paint).toBeNull();
    expect(switchTo(base, { id: "back", label: "後ろから", view: "back", cue: "" }).paint).toEqual(base.paint);
  });

  it("骨1本を見せる問題は、その骨だけを光らせずに見せる。周りを薄くする問題は、光らせたときだけ薄くする", () => {
    const specimen = { id: "p", kind: "locate", targetId: "cervical-vertebrae", specimen: "fifth-cervical-vertebra", scope: "whole", focus: ["vertebral-column"], view: "above" } as unknown as Check;
    expect(checkState(specimen, "above", ["cervical-vertebrae"])).toMatchObject({ bone: "fifth-cervical-vertebra", scope: "single", glow: [] });
    const hidden = { id: "q", kind: "locate", targetId: "ethmoid-bone", seeThrough: true, scope: "whole", focus: ["skull"], view: "front" } as unknown as Check;
    expect(checkState(hidden, "front", ["ethmoid-bone"])).toMatchObject({ bone: "ethmoid-bone", scope: "whole", glow: ["ethmoid-bone"], isolate: true });
    // 答えのあとの見せ方（glow なし）は薄くしない
    expect(checkState(hidden, "front", []).isolate).toBeUndefined();
  });

  it("specimen・seeThrough は模型→名前だけ。骨1本を見せる問題には問いの文がいる", () => {
    const point = { ...hand.practiceBank!.checks.find((c) => c.kind === "point")!, seeThrough: true };
    const locate = { ...hand.practiceBank!.checks.find((c) => c.kind === "locate")!, specimen: "lunate" };
    const bad = { ...hand, practiceBank: { ...hand.practiceBank!, checks: hand.practiceBank!.checks.map((c) => (c.id === point.id ? point : c.id === locate.id ? locate : c)) } };
    const problems = lessonProblems(bad).join("\n");
    expect(problems).toContain(`${point.id}: specimen・seeThrough は模型→名前（locate）だけ`);
    expect(problems).toContain(`${locate.id}: 骨1本を見せる問題に問い（prompt）が無い`);
  });
});

describe("E 押せない語（tapless）", () => {
  const bank = hand.practiceBank!;
  // 豆状骨を「押せない語」にした問題集（検査と数え方を確かめるための作り物。教材は手根骨8個とも押せる）
  const tapless = {
    ...hand,
    practiceBank: { ...bank, tapless: { pisiform: "三角骨の手のひら側に重なり、押せる面が狭い" }, checks: bank.checks.filter((c) => !(c.targetId === "pisiform" && c.kind === "point")) },
  } as Lesson;

  it("理由を書いた語は模型→名前だけでよい。名前→模型を残したり、理由が空・練習の語に無いと検査で落ちる", () => {
    expect(lessonProblems(tapless)).toEqual([]);
    const withPoint = { ...tapless, practiceBank: { ...tapless.practiceBank!, checks: bank.checks } };
    expect(lessonProblems(withPoint).join("\n")).toContain("押さない語に名前→模型がある: pisiform");
    const empty = { ...tapless, practiceBank: { ...tapless.practiceBank!, tapless: { pisiform: "", radius: "x" } } };
    expect(lessonProblems(empty).join("\n")).toContain("押さない理由が無い: pisiform");
    expect(lessonProblems(empty).join("\n")).toContain("押さない理由の語が練習の語に無い: radius");
  });

  it("押せない語は、模型→名前を自力で正解したら確かめた数に入る。ほかの語は今までどおり名前→模型だけ", () => {
    let p = newProgress(tapless, new Date(at(0)));
    const locate = (term: string) => tapless.practiceBank!.checks.find((c) => c.targetId === term && c.kind === "locate")!;
    p = answerBank(tapless, p, locate("pisiform"), self(at(1)));
    p = answerBank(tapless, p, locate("lunate"), self(at(2)));
    expect(bankConfirmed(tapless, p)).toEqual(["pisiform"]);
  });
});

describe("E 監査の数え方", () => {
  const { gaps, errors } = audit(loadData());

  // 指示書 付録の31語（基準 a2cbdf5 の目次 names と初回の正解の差）。初回の問題は変えないので、どれも初回では問わないまま
  const APPENDIX = [
    "skull", "bones-of-free-upper-limb", "bones-of-free-lower-limb", "neurocranium", "viscerocranium", "sphenoid-bone", "ethmoid-bone", "maxilla", "nasal-bone",
    "lacrimal-bone", "palatine-bone", "vomer", "inferior-nasal-concha", "hyoid-bone", "coccyx", "body-of-sternum", "true-ribs", "false-ribs", "phalanges-hand",
    "lunate", "triquetrum", "pisiform", "trapezium", "trapezoid", "proximal-phalanges-of-hand", "middle-phalanges-of-hand", "phalanges-foot", "cuneiforms",
    "proximal-phalanges-of-foot", "middle-phalanges-of-foot", "distal-phalanges-of-foot",
  ];

  it("変更前と同じ数え方（初回の確認だけ）で、付録の31語はみな残る。足した名前（内側楔状骨など）も同じ数え方で数え、3つの扱いのどれかに入る", () => {
    expect(errors).toEqual([]);
    for (const id of APPENDIX) expect(gaps.unasked.some((g: string) => g.includes(`: ${id}（`))).toBe(true);
    expect(gaps.ways.bank.length + gaps.ways.parts.length + gaps.ways.none.length).toBe(gaps.unasked.length);
  });

  it("手根骨5語と足根骨の楔状骨3つは追加の練習で問い、楔状骨（3つの集まり）は構成する骨を問う。大きな集まりに入っているだけの語（尾骨と脊柱）は数えない", () => {
    for (const id of ["lunate", "triquetrum", "pisiform", "trapezium", "trapezoid", "medial-cuneiform", "intermediate-cuneiform", "lateral-cuneiform"]) expect(gaps.ways.bank.some((g: string) => g.includes(`: ${id}（`))).toBe(true);
    expect(gaps.ways.parts.some((g: string) => g.includes(": cuneiforms（"))).toBe(true);
    expect(gaps.ways.parts.some((g: string) => g.includes(": coccyx（"))).toBe(false);
  });
});

describe("E 足の骨", async () => {
  const foot = (await import("../content/osteology/tour/foot.json")).default as unknown as Lesson;
  const bank = foot.practiceBank!;

  it("初回の5問・revision はそのまま。足根骨7個（楔状骨は内側・中間・外側）を名前→模型と模型→名前で練習する", () => {
    expect(foot.checks.map((c) => c.id)).toEqual(["c-calcaneus", "c-cuboid", "c-talus", "c-metatarsals", "c-navicular"]);
    expect(foot.revision).toBe(1);
    expect(bank.terms).toEqual(["talus", "calcaneus", "navicular", "cuboid", "medial-cuneiform", "intermediate-cuneiform", "lateral-cuneiform"]);
    for (const term of bank.terms) expect(bank.checks.filter((c) => c.targetId === term).map((c) => c.kind).sort()).toEqual(["locate", "point"]);
    expect(lessonProblems(foot)).toEqual([]);
  });

  it("節の ID は前のまま（足した節は楔状骨だけ）。足の指骨は初出で「趾骨」と言い換える", () => {
    expect(foot.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["foot", "tarsal", "cuneiforms", "toes", "recall", "wrap"]);
    expect(foot.steps.find((s) => s.id === "foot")!.cue).toContain("趾骨（足の指骨）");
  });

  it("選択肢で同じ語を別の答えにしない（趾骨と指骨（足）は同じ語 phalanges-foot）。手の舟状骨 scaphoid と足の navicular の取りちがえに説明がある", () => {
    for (const check of [...foot.checks, ...bank.checks]) expect(new Set(check.choices ?? []).size).toBe((check.choices ?? []).length);
    expect(foot.checks.find((c) => c.id === "c-navicular")!.confusions!.scaphoid).toContain("navicular");
  });
});

describe("E 頭蓋の骨", async () => {
  const skull = (await import("../content/osteology/tour/skull-bones.json")).default as unknown as Lesson;
  const bank = skull.practiceBank!;
  const HIDDEN = ["ethmoid-bone", "lacrimal-bone", "palatine-bone", "vomer", "inferior-nasal-concha"];

  it("初回の5問・revision・節の ID はそのまま。初出に「舌骨を含めて23個／含めない教材では22個」", () => {
    expect(skull.checks.map((c) => c.id)).toEqual(["c-temporal", "c-occipital", "c-mandible", "c-zygomatic", "c-parietal"]);
    expect(skull.revision).toBe(1);
    expect(skull.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["skull", "neuro", "face", "hyoid", "recall", "wrap"]);
    // 数は「くわしく」の先頭に（docs/骨学の教え方.md「くわしい数は『くわしく』に」。2026-12-25）
    const first = skull.steps.find((s) => s.id === "skull")!;
    expect(first.more![0]).toContain("舌骨を含めて23個");
    expect(first.more![0]).toContain("22個");
    expect(lessonProblems(skull)).toEqual([]);
  });

  it("外から押せない5語は、理由を書いて周りを薄くした模型→名前だけ。ほかは名前→模型と模型→名前", () => {
    expect(Object.keys(bank.tapless ?? {}).sort()).toEqual([...HIDDEN].sort());
    for (const term of bank.terms) {
      const kinds = bank.checks.filter((c) => c.targetId === term).map((c) => c.kind).sort();
      expect(kinds).toEqual(HIDDEN.includes(term) ? ["locate"] : ["locate", "point"]);
    }
    for (const term of HIDDEN) expect(bank.checks.find((c) => c.targetId === term)!.seeThrough).toBe(true);
    // 名前→模型には周りを薄くする見せ方を使わない（押す所が分かってしまう）
    expect(bank.checks.filter((c) => c.kind === "point" && c.seeThrough)).toEqual([]);
  });

  it("蝶形骨・篩骨を取り出して戻せる（切りかえの bone）", () => {
    const neuro = skull.steps.find((s) => s.id === "neuro")! as { alt?: { bone?: string; scope?: string }[] };
    expect(neuro.alt!.map((a) => a.bone).filter(Boolean)).toEqual(["sphenoid-bone", "ethmoid-bone", "skull"]);
    expect(neuro.alt!.at(-1)!.scope).toBe("whole");
  });
});

describe("E 脊柱", async () => {
  const spine = (await import("../content/osteology/tour/spine.json")).default as unknown as Lesson;
  const bank = spine.practiceBank!;
  const TYPES = ["cervical-vertebrae", "thoracic-vertebrae", "lumbar-vertebrae"];

  it("初回の5問・revision はそのまま。足した節は「1個の椎骨のつくり」「頚椎・胸椎・腰椎をくらべる」だけ", () => {
    expect(spine.checks.map((c) => c.id)).toEqual(["c-lumbar", "c-sacrum", "c-cervical", "c-atlas", "c-thoracic"]);
    expect(spine.revision).toBe(1);
    expect(spine.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["column", "letters", "typical", "types", "atlas", "sacrum", "recall", "wrap"]);
    expect(lessonProblems(spine)).toEqual([]);
  });

  it("頚椎・胸椎・腰椎は、取り出した1個（色なし）から種類を選ぶ。選択肢は3つの種類で、環椎・軸椎は別の問い（2択）", () => {
    for (const type of TYPES) {
      const specimens = bank.checks.filter((c) => c.targetId === type && c.specimen);
      expect(specimens.length).toBe(2);
      for (const check of specimens) {
        expect(check.choices).toEqual(TYPES);
        expect(checkState(check, check.view, [type])).toMatchObject({ scope: "single", bone: check.specimen, glow: [] });
        // まちがえた相手ごとに、その種類なら何があるか（判断の根拠）を言う
        for (const other of TYPES.filter((t) => t !== type)) expect(check.confusions![other]).toMatch(/横突孔|肋骨窩|椎体が大きく/);
      }
    }
    for (const id of ["atlas", "axis"]) expect(bank.checks.find((c) => c.targetId === id && c.specimen)!.choices).toEqual(["atlas", "axis"]);
  });

  it("椎体・椎弓・椎孔は真上から見る（top。見る節だけの向き）", () => {
    const typical = spine.steps.find((s) => s.id === "typical")!;
    expect(typical.view).toBe("top");
    expect(("alt" in typical ? typical.alt ?? [] : []).map((a) => a.termId).filter(Boolean)).toEqual(["vertebral-body", "vertebral-arch", "vertebral-foramen"]);
  });
});

describe("E 全身の骨の地図", async () => {
  const map = (await import("../content/osteology/tour/skeleton-map.json")).default as unknown as Lesson;
  const bank = map.practiceBank!;

  it("初回の5問・revision・節の ID はそのまま。帯と自由肢・からだの芯を光らせ、色を消して思い出し、色を戻せる", () => {
    expect(map.checks.map((c) => c.id)).toEqual(["c-spine", "c-sternum", "c-girdle", "c-hip", "c-ribs"]);
    expect(map.revision).toBe(1);
    expect(map.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["map", "axial", "limbs", "count", "recall", "wrap"]);
    const alts = (id: string) => (map.steps.find((s) => s.id === id) as { alt?: { id: string; plain?: boolean; glow?: string[] }[] }).alt ?? [];
    expect(alts("limbs").map((a) => a.id)).toEqual(["girdles", "plain", "color"]);
    expect(alts("limbs")[0].glow).toEqual(["pectoral-girdle", "hip-bone"]);
    expect(alts("limbs")[1].plain).toBe(true);
    expect(alts("map").some((a) => a.plain)).toBe(true);
    expect(lessonProblems(map)).toEqual([]);
  });

  it("練習は頭蓋・自由上肢骨・自由下肢骨と2つの帯（範囲をタップ・位置→名前）。帯と自由肢の取りちがえに個別の説明", () => {
    expect(bank.terms).toEqual(["skull", "pectoral-girdle", "bones-of-free-upper-limb", "hip-bone", "bones-of-free-lower-limb"]);
    const point = (id: string) => bank.checks.find((c) => c.targetId === id && c.kind === "point")!;
    expect(point("bones-of-free-upper-limb").confusions).toHaveProperty("clavicle");
    expect(point("bones-of-free-upper-limb").confusions).toHaveProperty("scapula");
    expect(point("pectoral-girdle").confusions).toHaveProperty("humerus");
    expect(point("bones-of-free-lower-limb").confusions).toHaveProperty("hip-bone");
    for (const check of bank.checks.filter((c) => c.kind === "locate")) for (const id of check.choices!) if (id !== check.targetId) expect(check.confusions![id]).toBeTruthy();
  });
});

describe("E 胸郭", async () => {
  const thorax = (await import("../content/osteology/tour/thorax.json")).default as unknown as Lesson;
  const bank = thorax.practiceBank!;

  it("初回の5問・revision はそのまま。足した節は「1本の肋骨をたどる」だけ（第7・第8・第11肋骨を光らせる）", () => {
    expect(thorax.checks.map((c) => c.id)).toEqual(["c-xiphoid", "c-floating", "c-sternum", "c-manubrium", "c-cartilage"]);
    expect(thorax.revision).toBe(1);
    expect(thorax.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["cage", "sternum", "ribs", "trace", "recall", "wrap"]);
    const trace = thorax.steps.find((s) => s.id === "trace") as { glow?: string[]; alt?: { glow?: string[] }[] };
    expect(trace.glow).toEqual(["seventh-rib"]);
    expect(trace.alt!.map((a) => a.glow?.[0]).filter(Boolean)).toEqual(["eighth-rib", "eleventh-rib", "seventh-rib"]);
    expect(lessonProblems(thorax)).toEqual([]);
  });

  it("練習は胸骨体・真肋・仮肋・浮遊肋。仮肋の選択肢に浮遊肋（含まれる関係を説明）、浮遊肋の選択肢には仮肋を入れない", () => {
    expect(bank.terms).toEqual(["body-of-sternum", "true-ribs", "false-ribs", "floating-ribs"]);
    const locate = (id: string) => bank.checks.find((c) => c.targetId === id && c.kind === "locate")!;
    expect(locate("false-ribs").choices).toContain("floating-ribs");
    expect(locate("false-ribs").confusions!["floating-ribs"]).toContain("含む");
    expect(locate("floating-ribs").choices).not.toContain("false-ribs");
    expect(thorax.checks.find((c) => c.id === "c-floating")!.confusions!["false-ribs"]).toContain("仮肋");
    for (const check of bank.checks.filter((c) => c.kind === "locate")) for (const id of check.choices!) if (id !== check.targetId) expect(check.confusions![id]).toBeTruthy();
  });
});

describe("E 上肢", async () => {
  const upper = (await import("../content/osteology/tour/upper-limb.json")).default as unknown as Lesson;
  const bank = upper.practiceBank!;

  it("初回の5問・revision はそのまま。足した節は「親指側と小指側」だけ（本人の右の前腕と手に寄せる）", () => {
    expect(upper.checks.map((c) => c.id)).toEqual(["c-clavicle", "c-ulna", "c-scapula", "c-humerus", "c-metacarpals"]);
    expect(upper.revision).toBe(1);
    expect(upper.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["limb", "girdle", "arm", "forearm", "hand", "recall", "wrap"]);
    const forearm = upper.steps.find((s) => s.id === "forearm")!;
    expect(forearm).toMatchObject({ side: "right", glow: ["radius"] });
    expect(forearm.focus).toContain("phalanges-hand");
    expect(lessonProblems(upper)).toEqual([]);
  });

  it("練習は橈骨・尺骨。模型→名前は手のひらの向きを書き、腕と脚の骨を区別させる", () => {
    expect(bank.terms).toEqual(["radius", "ulna"]);
    for (const check of bank.checks) expect(check.side).toBe("right");
    for (const check of bank.checks.filter((c) => c.kind === "locate")) {
      expect(check.prompt).toContain("手のひらは前向き");
      for (const id of check.choices!) if (id !== check.targetId) expect(check.confusions![id]).toBeTruthy();
    }
    expect(bank.checks.find((c) => c.id === "p-ulna-point")!.confusions!.radius).toContain("肘頭");
  });
});

describe("E 下肢", async () => {
  const lower = (await import("../content/osteology/tour/lower-limb.json")).default as unknown as Lesson;
  const bank = lower.practiceBank!;

  it("初回の5問・revision はそのまま。足した節は「脛骨と腓骨を足首まで」「大腿骨の前と後ろ」（大腿骨を取り出して後ろから、全身に戻す）", () => {
    expect(lower.checks.map((c) => c.id)).toEqual(["c-fibula", "c-tibia", "c-hip", "c-femur", "c-patella"]);
    expect(lower.revision).toBe(1);
    expect(lower.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["limb", "pelvis", "leg", "shin", "thigh", "foot", "recall", "wrap"]);
    const thigh = lower.steps.find((s) => s.id === "thigh") as { glow?: string[]; alt?: { scope?: string; bone?: string }[] };
    expect(thigh.glow).toEqual(["patella"]);
    expect(thigh.alt!.map((a) => [a.scope, a.bone])).toEqual([["single", "femur"], ["whole", "femur"]]);
    expect(lessonProblems(lower)).toEqual([]);
  });

  it("練習は脛骨・腓骨。模型→名前はつま先の向きを書き、腕と脚の骨を区別させる。誤答の説明はくるぶしで", () => {
    expect(bank.terms).toEqual(["tibia", "fibula"]);
    for (const check of bank.checks.filter((c) => c.kind === "locate")) {
      expect(check.prompt).toContain("つま先は前向き");
      for (const id of check.choices!) if (id !== check.targetId) expect(check.confusions![id]).toBeTruthy();
    }
    expect(bank.checks.find((c) => c.id === "p-fibula-point")!.confusions!.tibia).toContain("くるぶし");
  });
});

describe("E 上肢と下肢をくらべる", async () => {
  const limbs = (await import("../content/osteology/tour/limbs-compare.json")).default as unknown as Lesson;
  const bank = limbs.practiceBank!;
  const SEG = ["proximal-phalanges-of-hand", "middle-phalanges-of-hand", "distal-phalanges-of-hand", "proximal-phalanges-of-foot", "middle-phalanges-of-foot", "distal-phalanges-of-foot"];

  it("初回の5問・revision はそのまま。足した節は「8個と7個」と指の3つの骨（手・足を別の節にして同じ並びの色）", () => {
    expect(limbs.checks.map((c) => c.id)).toEqual(["c-tarsal", "c-carpal", "c-radius", "c-tibia", "c-metatarsals"]);
    expect(limbs.revision).toBe(1);
    expect(limbs.steps.filter((s) => s.kind !== "question").map((s) => s.id)).toEqual(["pattern", "girdle", "one", "two", "wrist", "count", "meta", "digits", "segments", "toe-segments", "recall", "wrap"]);
    const names = (id: string) => (limbs.steps.find((s) => s.id === id) as { names?: string[] }).names;
    expect(names("segments")).toEqual(SEG.slice(0, 3));
    expect(names("toe-segments")).toEqual(SEG.slice(3));
    const count = limbs.steps.find((s) => s.id === "count") as { alt?: { bone?: string; scope?: string }[] };
    expect(count.alt!.map((a) => a.bone)).toEqual(["carpal-bones", "tarsal-bones", "humerus"]);
    expect(lessonProblems(limbs)).toEqual([]);
  });

  it("練習は手根骨・足根骨（取り出した1まとまりで2択）と基節骨・中節骨・末節骨。中節骨を問うとき親指を押したら「2個だけ」", () => {
    expect(bank.terms).toEqual(["carpal-bones", "tarsal-bones", ...SEG]);
    const specimens = bank.checks.filter((c) => c.specimen);
    expect(specimens.map((c) => [c.targetId, c.choices])).toEqual([["carpal-bones", ["carpal-bones", "tarsal-bones"]], ["tarsal-bones", ["tarsal-bones", "carpal-bones"]]]);
    for (const id of ["middle-phalanges-of-hand", "middle-phalanges-of-foot"]) {
      const point = bank.checks.find((c) => c.targetId === id && c.kind === "point")!;
      for (const text of Object.values(point.confusions!).slice(0, 2)) expect(text).toContain("2個だけ");
    }
    for (const check of bank.checks.filter((c) => c.kind === "locate")) for (const id of check.choices!) if (id !== check.targetId) expect(check.confusions![id]).toBeTruthy();
  });

  it("付録の31語は、まだ問わない語が無い", () => {
    const report = audit(loadData());
    expect(report.gaps.ways.none).toEqual([]);
  });
});

describe("E 総まとめ", async () => {
  const review = (await import("../content/osteology/tour/review-all.json")).default as unknown as Lesson;
  const thorax = (await import("../content/osteology/tour/thorax.json")).default as unknown as Lesson;
  const wrong = (when: string): Attempt => ({ outcome: "wrong", assisted: false, picked: null, at: when });
  /** 胸郭を学び終えた記録（初回の5問は c-sternum だけまちがえ、ほかは自力で正解） */
  const finished = (): Progress => {
    const p = newProgress(thorax, new Date(at(0)));
    const firstResults = Object.fromEntries(thorax.checks.map((c, i) => [c.id, { ...(c.id === "c-sternum" ? wrong(at(1 + i)) : self(at(1 + i))), registered: false }]));
    return { ...p, visitedStepIds: thorax.steps.map((s) => s.id), firstResults, completedAt: at(9) };
  };

  it("初回の8問・revision はそのまま。はじめの節で「まず思い出す」（思い出す節へとぶ）と「見直してから」を選べ、名前は出さない", () => {
    expect(review.checks.map((c) => c.id)).toEqual(["c-frontal", "c-axis", "c-sternum", "c-scapula", "c-radius", "c-capitate", "c-femur", "c-calcaneus"]);
    expect(review.revision).toBe(1);
    expect(review.steps.map((s) => s.id)).toEqual(["start", "review", "recall", "wrap"]);
    const start = review.steps[0] as { names?: string[]; skipTo?: { to: string }; next?: string; glow?: string[] };
    expect(start.names).toBeUndefined();
    expect(start.glow).toEqual([]);
    expect(start.skipTo!.to).toBe("recall");
    expect(start.next).toContain("見直して");
    expect(lessonProblems(review)).toEqual([]);
    const back = { ...review, steps: review.steps.map((s, i) => (i === 0 ? { ...s, skipTo: { label: "x", to: "start" } } : s)) } as Lesson;
    expect(lessonProblems(back).join("\n")).toContain("とぶ先がこの節より後の節に無い: start");
  });

  it("全範囲から3問: 迷ったまま・まだ出していない（名前→模型を先に）・別の向きを1つずつ。同じ語は1回に1つ", () => {
    let p = finished();
    const bankCheck = (id: string) => thorax.practiceBank!.checks.find((c) => c.id === id)!;
    p = answerBank(thorax, p, bankCheck("p-floating-ribs-point"), self(at(10)));
    const picks = pickRangeChecks([{ lesson: thorax, progress: p }], new Set(), 3);
    expect(picks).toEqual([
      { lessonId: "thorax", checkId: "c-sternum", bank: false },
      { lessonId: "thorax", checkId: "p-body-sternum-point", bank: true },
      { lessonId: "thorax", checkId: "p-floating-ribs-locate", bank: true },
    ]);
  });

  it("総まとめの8語・今日の通常の復習に出る語は出さない。学び終えていない授業からは出さない", () => {
    const p = finished();
    const picks = pickRangeChecks([{ lesson: thorax, progress: p }], new Set(["sternum", "body-of-sternum"]), 3);
    expect(picks.map((pick) => pick.checkId)).not.toContain("c-sternum");
    expect(picks.map((pick) => pick.checkId)).not.toContain("p-body-sternum-point");
    expect(pickRangeChecks([{ lesson: thorax, progress: { ...p, completedAt: null } }], new Set(), 3)).toEqual([]);
    expect(pickRangeChecks([{ lesson: thorax, progress: null }], new Set(), 3)).toEqual([]);
  });

  it("選んだ3問は総まとめの記録に残し、読み直しても同じ並びで続ける。答え終えたら新しく選ぶ。前からある記録も読める", () => {
    const now = new Date(at(20));
    const picks = pickRangeChecks([{ lesson: thorax, progress: finished() }], new Set(), 3);
    let p = newProgress(review, now);
    p = startRange(p, () => picks, now).progress;
    const again = startRange(p, () => [], now);
    expect(again.picks).toEqual(picks);
    p = rangeAnswered(p, picks[0], now);
    p = rangeAnswered(p, picks[0], now);
    expect(p.range!.done).toEqual([rangeKey(picks[0])]);
    const read = parseProgress(JSON.parse(JSON.stringify(p)), review, now)!;
    expect(read.range).toEqual(p.range);
    for (const pick of picks.slice(1)) p = rangeAnswered(p, pick, now);
    expect(startRange(p, () => [], now).progress.range).toBeNull();
    // 前からある記録（range が無い）・形の合わない range は空として読む。全範囲から復習の無い授業では持たない
    const { range: _drop, ...old } = p;
    expect(parseProgress(old, review, now)!.range).toBeNull();
    expect(parseProgress({ ...p, range: { picks: "x" } }, review, now)!.range).toBeNull();
    expect(parseProgress({ ...finished(), range: p.range }, thorax, now)!.range).toBeNull();
    // 初回の答えと通常の記録の形は変えない
    expect(read.firstResults).toEqual(p.firstResults);
  });
});

describe("6.2 骨のつくりとつながり", async () => {
  const fs = await import("node:fs");
  const { catalog, isMainEntry } = await import("../src/osteology/catalog");
  const shapes = (await import("../content/osteology/basics/bone-shapes.json")).default as unknown as Lesson;
  const joints = (await import("../content/osteology/basics/bone-joints.json")).default as unknown as Lesson;
  type Linked = { links?: { label: string; href: string }[] };

  it("2本は理解を深めるの「骨のつくりとつながり」で、主の道すじには入らない", () => {
    for (const id of ["bone-shapes", "bone-joints"]) {
      const entry = catalog.find((e) => e.id === id)!;
      expect(entry.region).toBe("basics");
      expect(isMainEntry(entry)).toBe(false);
    }
    expect(lessonProblems(shapes)).toEqual([]);
    expect(lessonProblems(joints)).toEqual([]);
  });

  it("骨の形と内部構造は確認の問題を持たず（通常の復習に入れない）、問いの節で確かめる。短骨のタップは案内に名前を出さない", () => {
    expect(shapes.primer).toBe(true);
    expect(shapes.checks).toEqual([]);
    expect(shapes.targetIds).toEqual([]);
    const questions = shapes.steps.filter((s) => s.kind === "question") as { id: string; options?: { id: string }[]; answer?: string; tap?: { termId: string; hideName?: boolean } }[];
    expect(questions.map((q) => q.id)).toEqual(["q-before", "q-long", "q-short", "q-flat", "q-irregular", "q-parts", "q-inside", "q-spongy"]);
    for (const q of questions) if (q.options) expect(q.options.map((o) => o.id)).toContain(q.answer);
    expect(questions.find((q) => q.id === "q-short")!.tap).toEqual({ termId: "carpal-bones", side: "right", hideName: true });
  });

  it("開く先（平面図・動きの図鑑）がある", () => {
    const organs = fs.readFileSync("content/organs.json", "utf8");
    const motions = fs.readFileSync("src/joint-motions.ts", "utf8");
    const links = [...shapes.steps, ...joints.steps].flatMap((s) => (s as Linked).links ?? []);
    expect(links.map((l) => l.href)).toEqual(["#/organs/tissues/compact-bone", "#/motions/shoulder-abd", "#/motions/hip-flex"]);
    for (const { href } of links) {
      const [, kind, a, b] = href.split("/");
      if (kind === "organs") {
        expect(organs).toContain(`"id": "${a}"`);
        expect(organs).toContain(`"id": "${b}"`);
      } else expect(motions).toContain(`id: "${a}"`);
    }
    const bad = { ...joints, steps: joints.steps.map((s) => (s.id === "intro" ? { ...s, links: [{ label: "x", href: "https://example.com" }] } : s)) } as Lesson;
    expect(lessonProblems(bad).join("\n")).toContain("アドレスの形がちがう");
  });

  it("骨のつながりは、4つの面を相手の骨を重ねて見せ、名前→位置で確かめる", () => {
    expect(joints.targetIds).toEqual(["glenoid-cavity", "head-of-humerus", "acetabulum", "head-of-femur"]);
    const overlays = joints.steps.flatMap((s) => ("overlay" in s && s.overlay ? [[("targetId" in s ? s.targetId : ""), s.overlay.termId]] : []));
    expect(overlays).toEqual([["glenoid-cavity", "humerus"], ["head-of-humerus", "scapula"], ["acetabulum", "femur"], ["head-of-femur", "hip-bone"]]);
    expect(joints.checks.map((c) => [c.targetId, c.kind])).toEqual(joints.targetIds.map((id) => [id, "point"]));
  });
});
