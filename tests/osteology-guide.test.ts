import guideJson from "../content/osteology/bone-guide.json";
import { termById } from "../src/content";
import { catalog, loadLesson } from "../src/osteology/catalog";
import { boneGuides, GUIDE_LABELS, guideOf } from "../src/osteology/guide";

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
