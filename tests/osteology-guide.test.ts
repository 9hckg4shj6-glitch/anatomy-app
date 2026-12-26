import guideJson from "../content/osteology/bone-guide.json";
import { termById } from "../src/content";
import { catalog, loadLesson } from "../src/osteology/catalog";
import { boneGuides, GUIDE_LABELS, guideGroups, guideLessons, guideMatches, guideOf, guidePlaces } from "../src/osteology/guide";

// 骨の説明（content/osteology/bone-guide.json。docs/骨学の学習.md の「骨の説明」）
describe("骨の説明", () => {
  it("全身の骨をめぐるレッスンの凡例に出る骨には、みな説明がある", async () => {
    const missing: string[] = [];
    for (const entry of catalog) {
      const { lesson } = await loadLesson(entry.id);
      if (lesson?.kind !== "tour") continue;
      for (const step of lesson.steps) for (const id of ("names" in step ? step.names : undefined) ?? []) if (!guideOf(id)) missing.push(`${lesson.id}/${step.id}: ${id}`);
    }
    expect(missing).toEqual([]);
  });

  it("凡例に無い骨のまとまり（胸郭・骨盤・頭蓋冠・肋骨弓・隆椎・種子骨・浮遊肋）は、切りかえで光らせて説明を出す", async () => {
    const shown = new Map<string, string>();
    const missing: string[] = [];
    for (const entry of catalog) {
      const { lesson } = await loadLesson(entry.id);
      if (lesson?.kind !== "tour") continue;
      for (const step of lesson.steps) {
        for (const alt of ("alt" in step ? step.alt : undefined) ?? []) {
          if (!alt.termId || !alt.glow?.includes(alt.termId) || termById.get(alt.termId)?.of) continue;
          shown.set(alt.termId, `${lesson.id}/${step.id}`);
          if (!guideOf(alt.termId)) missing.push(`${lesson.id}/${step.id}/${alt.id}: ${alt.termId}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(Object.fromEntries(shown)).toMatchObject({
      "thoracic-cage": "thorax/cage", "costal-arch": "thorax/ribs", "floating-ribs": "thorax/ribs", pelvis: "lower-limb/pelvis",
      "sesamoid-bones": "lower-limb/leg", calvaria: "skull-bones/skull", "vertebra-prominens": "spine/letters",
    });
  });

  it("説明の語は骨格系の骨（部位ではない）で、3つの文がそろい、短い", () => {
    for (const [id, guide] of Object.entries(boneGuides)) {
      const term = termById.get(id);
      expect(term, id).toBeTruthy();
      expect(term?.of, id).toBeUndefined();
      for (const [key] of GUIDE_LABELS) {
        const text = guide[key];
        expect(text, `${id}.${key}`).toMatch(/。$/);
        expect(text.length, `${id}.${key}`).toBeLessThanOrEqual(80);
        // 画面の文は「授業」と書かない（tests/no-book-names.test.ts と同じ決まり）
        expect(text).not.toContain("授業");
      }
    }
  });

  it("出典と確認日がある", () => {
    expect(guideJson.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(guideJson.sources.length).toBeGreaterThan(0);
  });

  it("手と足の舟状骨は英語の名前で区別する", () => {
    expect(guideOf("scaphoid")?.look).toContain("navicular");
    expect(guideOf("navicular")?.look).toContain("scaphoid");
  });

  it("数は全身めぐりの文と合う（脳頭蓋6種8個・顔面頭蓋は舌骨を含めて9種15個・手足とも片側30個）", () => {
    expect(guideOf("neurocranium")?.look).toContain("6種8個");
    expect(guideOf("viscerocranium")?.look).toContain("9種15個");
    expect(guideOf("bones-of-free-upper-limb")?.look).toContain("片側30個");
    expect(guideOf("bones-of-free-lower-limb")?.look).toContain("片側30個");
  });
});

// 骨の説明の一覧（#/osteology/bones。src/ui/osteology-bones.ts）
describe("骨の説明の一覧", () => {
  it("地域は全身・頭・脊柱・胸郭・上肢・手・下肢・足の順で、説明のある骨がみな1回ずつ入る", () => {
    expect(guideGroups.map((group) => group.title)).toEqual(["全身", "頭", "脊柱", "胸郭", "上肢", "手", "下肢", "足"]);
    const listed = guideGroups.flatMap((group) => group.bones);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(Object.keys(boneGuides).sort());
  });

  it("骨が出る全身めぐりの節と、その骨を扱うレッスン", async () => {
    const tours = (await Promise.all(catalog.filter((entry) => entry.kind === "tour" && !entry.starter).map((entry) => loadLesson(entry.id)))).flatMap(({ lesson }) => (lesson ? [lesson] : []));
    // 切りかえで光らせる骨は、その節と切りかえの向き
    expect(guidePlaces(tours, "thoracic-cage")).toEqual([{ lessonId: "thorax", stepId: "cage", stepTitle: "胸郭", view: "frontRight" }]);
    expect(guidePlaces(tours, "vertebra-prominens")[0]).toMatchObject({ lessonId: "spine-top", stepId: "together", view: "back" });
    // 凡例に出る骨は、出るレッスンを目次の順に。理解を深めるのレッスンは目印を学ぶ骨
    const scapula = guideLessons(catalog, guidePlaces(tours, "scapula"), "scapula").map((entry) => entry.id);
    expect(scapula.slice(0, 1)).toEqual(["upper-limb"]);
    expect(scapula).toContain("scapula-basics");
    expect(scapula).not.toContain("first-steps");
    // どの骨にも、少なくとも1つのレッスンがある
    for (const id of Object.keys(boneGuides)) expect(guideLessons(catalog, guidePlaces(tours, id), id).length, id).toBeGreaterThan(0);
  });

  it("名前・読み・ローマ字・英語・別名で探せる", () => {
    expect(guideMatches("pelvis", "骨盤")).toBe(true);
    expect(guideMatches("pelvis", "こつばん")).toBe(true);
    expect(guideMatches("pelvis", "kotsuban")).toBe(true);
    expect(guideMatches("thoracic-cage", "rib cage")).toBe(true);
    expect(guideMatches("vertebra-prominens", "第7頚椎")).toBe(true);
    expect(guideMatches("vertebra-prominens", "第7頸椎")).toBe(true);
    expect(guideMatches("femur", "骨盤")).toBe(false);
    expect(guideMatches("femur", "  ")).toBe(true);
  });
});
