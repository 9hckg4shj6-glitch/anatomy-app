import { describe, expect, it } from "vitest";
// @ts-expect-error 型の無い node のスクリプト
import { audit, loadData, orderProblems } from "../scripts/audit-osteology.mjs";
import { termById } from "../src/content";
import { catalog, loadLesson } from "../src/osteology/catalog";
import type { Lesson } from "../src/osteology/types";

/** 骨ごとの目印のレッスン10本（理解を深めるの「肩と腕の骨の目印」「骨盤と脚の骨の目印」。書き方の決まりは docs/骨学の教え方.md） */
const lessons: Lesson[] = [];
for (const entry of catalog.filter((other) => !other.kind && !other.primer)) lessons.push((await loadLesson(entry.id)).lesson!);
const byLesson = (id: string) => lessons.find((lesson) => lesson.id === id)!;

/** 前からある節の順（途中の問いを足しても、消さない・入れかえない・ID を変えない。学ぶ人の記録が節の ID で残っているため） */
const BEFORE: Record<string, string> = {
  "scapula-basics": "where shape spine socket angle orient recall wrap",
  "scapula-processes": "two acromion coracoid orient recall wrap",
  "scapula-fossae": "divide supra infra sub orient recall wrap",
  "scapula-borders": "triangle medial lateral superior recall wrap",
  "humerus-upper": "where shape head greater lesser orient recall wrap",
  "humerus-lower": "elbow capitulum trochlea olecranon-fossa orient recall wrap",
  "femur-upper": "where shape head neck greater lesser orient recall wrap",
  "femur-lower": "knee patellar medial lateral fossa orient recall wrap",
  "hip-parts": "where shape ilium ischium pubis join orient recall wrap",
  "hip-outer": "outside acetabulum obturator crest orient recall wrap",
};

/** からだの外からさわれる目印だけに「さわる」がある（ほかは、深い・筋の下・確かでない） */
const TOUCH = [
  "spine-of-scapula", "inferior-angle-of-scapula", "acromion", "coracoid-process", "medial-border-of-scapula", "greater-tubercle",
  "greater-trochanter", "medial-condyle-of-femur", "lateral-condyle-of-femur", "ilium", "ischium", "pubis", "iliac-crest",
];

const sentences = (text: string) => text.split("。").filter(Boolean);

describe("目印のレッスン10本を教え方の型に", () => {
  it("前からある節の順と ID・revision は変えず、足したのは問いの節だけ", () => {
    expect(lessons.map((lesson) => lesson.id).sort()).toEqual(Object.keys(BEFORE).sort());
    for (const lesson of lessons) {
      expect(lesson.steps.filter((step) => step.kind !== "question").map((step) => step.id).join(" "), lesson.id).toBe(BEFORE[lesson.id]);
      expect(lesson.revision, lesson.id).toBe(1);
      for (const step of lesson.steps) if (step.kind === "question") expect(step.id, lesson.id).toMatch(/^q-/);
    }
  });

  it("前回の1問で始まり、どの目印も3画面以内に問い、教えていない語を選択肢・まちがいの説明に出さない（build の検査と同じ）", () => {
    const data = loadData();
    const byId = new Map(data.terms.map((term: { id: string }) => [term.id, term]));
    expect(orderProblems(data.lessons, byId)).toEqual([]);
    expect(audit(data).errors).toEqual([]);
    for (const lesson of lessons) expect(lesson.steps.filter((step) => step.kind === "question").length, lesson.id).toBeGreaterThanOrEqual(3);
  });

  it("決まりをやぶると検査が見つける", () => {
    type Row = { entry: { id: string }; lesson: Lesson };
    const cases: [string, (lesson: Lesson) => void, RegExp][] = [
      ["前回の1問が無い", (l) => { l.steps.shift(); }, /前回の1問（q-before）で始まっていない/],
      ["前のレッスンで教えていない答え", (l) => { (l.steps[0] as { answer: string }).answer = "greater-tubercle"; }, /前のレッスンで教えたものでない/],
      ["途中の問いが無い", (l) => { l.steps = l.steps.filter((step) => !["q-spine", "q-socket"].includes(step.id)); }, /spine: 見せてから3画面以内に/],
      ["教えていない選択肢", (l) => { const q = l.steps.find((step) => step.id === "q-spine") as { options: { id: string; label: string }[] }; q.options.push({ id: "acromion", label: "肩峰" }); }, /q-spine: まだ教えていない語が選択肢にある: acromion/],
      ["教えていない語の説明", (l) => { l.checks[0].confusions!.acromion = "そこは肩峰です。"; }, /find-spine: まだ教えていない語が.*acromion/],
    ];
    for (const [name, damage, expected] of cases) {
      const data = loadData();
      const byId = new Map(data.terms.map((term: { id: string }) => [term.id, term]));
      damage((data.lessons as Row[]).find((row) => row.entry.id === "scapula-basics")!.lesson);
      expect(orderProblems(data.lessons, byId).join("\n"), name).toMatch(expected);
    }
  });

  it("どの目印にも覚え方があり、名前は本文に「」で出す。さわるは、からだの外からさわれる目印だけ", () => {
    const touched: string[] = [];
    for (const lesson of lessons) for (const step of lesson.steps) {
      if (step.kind !== "landmark") continue;
      const where = `${lesson.id} ${step.id}`;
      expect(step.memo, where).toBeTruthy();
      expect(step.cue, where).toContain(`「${termById.get(step.targetId!)!.ja.replace(/（.*）$/, "")}」`);
      if (step.touch) touched.push(step.targetId!);
    }
    expect(touched.sort()).toEqual([...TOUCH].sort());
  });

  it("本文・さわる・覚え方・問いの説明・まちがいの説明は、1文45字まで", () => {
    for (const lesson of lessons) {
      const texts: [string, string | undefined][] = [];
      for (const step of lesson.steps) {
        if (step.kind === "wrap") continue;
        texts.push([step.id, step.cue]);
        if ("touch" in step) texts.push([step.id, step.touch]);
        if ("memo" in step) texts.push([step.id, step.memo]);
        if (step.kind === "question" || step.kind === "orient") texts.push([step.id, step.why]);
        if (step.kind === "question") texts.push([step.id, step.wrong]);
      }
      for (const check of lesson.checks) for (const text of [check.generic, ...Object.values(check.confusions ?? {})]) texts.push([check.id, text]);
      for (const [where, text] of texts) for (const sentence of sentences(text ?? "")) expect(sentence.length, `${lesson.id} ${where}: ${sentence}`).toBeLessThanOrEqual(45);
    }
  });

  it("まちがいの説明は「そこは〜」「〜です。光っているのは〜」の2文までで、選択肢ごとにある", () => {
    for (const lesson of lessons) for (const check of lesson.checks) {
      for (const [id, text] of Object.entries(check.confusions ?? {})) {
        const where = `${lesson.id} ${check.id} ${id}`;
        expect(sentences(text).length, where).toBe(2);
        expect(text, where).toMatch(check.kind === "point" ? /^そこは/ : /。光っているのは、/);
      }
      for (const id of check.choices ?? []) if (id !== check.targetId) expect(check.confusions?.[id], `${lesson.id} ${check.id} ${id}`).toBeTruthy();
    }
  });

  it("前回の1問は、前のレッスンの骨を見せられる（上腕骨の初めに肩甲骨、大腿骨の初めに上腕骨、寛骨の初めに大腿骨）", () => {
    const bones = ["humerus-upper", "femur-upper", "hip-parts"].map((id) => byLesson(id).steps[0].bone);
    expect(bones).toEqual(["scapula", "humerus", "femur"]);
  });
});
