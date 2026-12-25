import { describe, expect, it } from "vitest";
// @ts-expect-error 型の無い node のスクリプト
import { loadData, orderProblems } from "../scripts/audit-osteology.mjs";
import { pins, termById } from "../src/content";
import { hitsPin, type Vec3 } from "../src/landmarks";
import { catalog, lessonProblems, loadLesson } from "../src/osteology/catalog";
import type { Lesson, QuestionStep } from "../src/osteology/types";
import { boneWords, charOf } from "../src/osteology/words";

/** 理解を深めるのうち、骨ごとの目印でない11本（骨のつくりとつながり・骨のことば・骨を見分ける。書き方の決まりは docs/骨学の教え方.md） */

/** 前からある節（問いの節の、足す前からのものも）。消さない・ID を変えない（学ぶ人の記録が節の ID で残っているため） */
const BEFORE: Record<string, string> = {
  "bone-shapes": "kinds long short q-long q-short flat irregular q-flat q-irregular sesamoid parts inside q-inside q-spongy wrap",
  "bone-joints": "intro glenoid humeral-head acetabulum femoral-head recall wrap",
  "words-read": "intro supra spines recall wrap",
  "words-ridges": "intro spine crest border recall wrap",
  "words-hollows": "intro fossa groove notch q-groove q-notch recall wrap",
  "compare-scapula": "intro spine-acromion fossae recall wrap",
  "compare-joints": "intro heads sockets recall wrap",
  "compare-forearm": "intro pair ends recall wrap",
};
/** 2026-12-25 に足した問い */
const ADDED: Record<string, string> = {
  "bone-shapes": "q-before q-parts",
  "bone-joints": "q-before q-glenoid q-humeral-head q-acetabulum q-partner",
  "words-read": "q-before q-infra q-asis q-piis",
  "words-ridges": "q-before q-spine q-crest q-new",
  "words-hollows": "q-before q-fossa",
  "compare-scapula": "q-before q-spine q-supra",
  "compare-joints": "q-before q-head q-socket",
  "compare-forearm": "q-before q-ulna q-radius-head",
};
/** 骨のことばの続きの3本（孔・管・裂／頭・頚・顆／突起・結節・粗面）の節の順。公開したあとは、消さない・ID を変えない */
const WORDS_MORE: Record<string, string> = {
  "words-holes": "q-before intro foramen q-foramen canal fissure q-canal q-new q-fissure recall wrap",
  "words-ends": "q-before intro head neck q-head condyle q-neck q-new-condyle q-new-head recall wrap",
  "words-bumps": "q-before intro process q-process tubercle tuberosity q-tubercle q-new-process q-new-tuberosity recall wrap",
};
/** 確認の問題（ID と順・正解の語） */
const CHECKS: Record<string, string> = {
  "bone-shapes": "",
  "bone-joints": "find-glenoid:glenoid-cavity find-humeral-head:head-of-humerus find-acetabulum:acetabulum find-femoral-head:head-of-femur",
  "words-read": "find-infra:infraspinous-fossa find-psis:posterior-superior-iliac-spine name-aiis:anterior-inferior-iliac-spine",
  "words-ridges": "find-ischial-spine:ischial-spine find-intertrochanteric-crest:intertrochanteric-crest find-interosseous-border:interosseous-border-of-ulna",
  "words-hollows": "find-sulcus:intertubercular-sulcus find-sciatic-notch:greater-sciatic-notch find-trochlear-notch:trochlear-notch",
  "words-holes": "name-foramen-magnum:foramen-magnum find-optic-canal:optic-canal name-orbital-fissure:superior-orbital-fissure",
  "words-ends": "find-radial-head:head-of-radius find-femoral-neck:neck-of-femur find-medial-condyle:medial-condyle-of-femur",
  "words-bumps": "find-coracoid:coracoid-process name-greater-tubercle:greater-tubercle find-tibial-tuberosity:tibial-tuberosity",
  "compare-scapula": "name-acromion:acromion find-spine:spine-of-scapula name-infra:infraspinous-fossa",
  "compare-joints": "name-head:head-of-femur name-socket:glenoid-cavity",
  "compare-forearm": "name-radius:radius name-ulna:ulna",
};
/** 「さわる」のある節（からだの外から本当にさわれる所だけ） */
const TOUCH = ["words-read spines", "words-ends head", "words-ends condyle", "words-bumps process", "words-bumps tubercle", "words-bumps tuberosity", "compare-scapula spine-acromion", "compare-forearm pair", "compare-forearm ends"];

const lessons: Lesson[] = [];
for (const { id } of catalog) if (BEFORE[id] || WORDS_MORE[id]) lessons.push((await loadLesson(id)).lesson!);
const sentences = (text: string) => text.split("。").filter(Boolean);
const questions = (lesson: Lesson) => lesson.steps.filter((step): step is QuestionStep => step.kind === "question");
type Row = { entry: { id: string }; lesson: Lesson };
const problems = (id: string, damage: (lesson: Lesson) => void): string => {
  const data = loadData();
  damage((data.lessons as Row[]).find((row) => row.entry.id === id)!.lesson);
  return orderProblems(data.lessons, new Map(data.terms.map((term: { id: string }) => [term.id, term]))).join("\n");
};

describe("骨のつくり・骨のことば・骨を見分けるの11本を教え方の型に", () => {
  it("前からある節・確認の問題・revision は変えず、足したのは問いの節だけ", () => {
    for (const lesson of lessons) {
      const added = ADDED[lesson.id]?.split(" ") ?? [];
      expect(lesson.steps.map((step) => step.id).filter((id) => !added.includes(id)).join(" "), lesson.id).toBe(BEFORE[lesson.id] ?? WORDS_MORE[lesson.id]);
      for (const id of added) expect(lesson.steps.find((step) => step.id === id)?.kind, `${lesson.id} ${id}`).toBe("question");
      expect(lesson.checks.map((check) => `${check.id}:${check.targetId}`).join(" "), lesson.id).toBe(CHECKS[lesson.id]);
      expect(lesson.revision, lesson.id).toBe(1);
      expect(lessonProblems(lesson), lesson.id).toEqual([]);
    }
  });

  it("前回の1問で始まり、見せてから3画面以内に問う。やぶると検査が見つける", () => {
    expect(problems("words-read", () => {})).toBe("");
    for (const lesson of lessons) expect(lesson.steps[0].id, lesson.id).toBe("q-before");
    const drop = (...ids: string[]) => (lesson: Lesson) => { lesson.steps = lesson.steps.filter((step) => !ids.includes(step.id)); };
    expect(problems("bone-shapes", drop("q-before"))).toMatch(/bone-shapes: 前回の1問（q-before）で始まっていない/);
    expect(problems("words-hollows", drop("q-fossa"))).toMatch(/fossa: 見せてから3画面以内に/);
    // 切痕は、字を当てる問い（label が「切痕（…」）で問うたことになる
    expect(problems("words-hollows", drop("q-notch"))).toBe("");
    expect(problems("words-hollows", (l) => { l.steps.splice(l.steps.findIndex((s) => s.id === "q-notch"), 1, ...["a", "b"].map((id) => ({ ...l.steps[0], id }))); })).toMatch(/notch: 見せてから3画面以内に/);
    expect(problems("compare-joints", (l) => { (l.steps[0] as QuestionStep).answer = "acetabulum"; })).toMatch(/前のレッスンで教えたものでない: acetabulum/);
    expect(problems("words-ridges", (l) => { (l.steps.find((s) => s.id === "q-spine") as QuestionStep).options!.push({ id: "ischial-tuberosity", label: "坐骨結節" }); })).toMatch(/q-spine: まだ教えていない語が選択肢にある: ischial-tuberosity/);
  });

  it("骨の形は、2つ見せるごとに問う（前は8画面あとまで問いが無かった）", () => {
    const steps = lessons[0].steps;
    let seen = 0;
    for (const step of steps.slice(0, steps.findIndex((other) => other.id === "wrap"))) {
      seen = step.kind === "question" ? 0 : seen + 1;
      expect(seen, step.id).toBeLessThanOrEqual(3);
    }
    // 長骨と短骨しか見ていない問いに、まだ見ていない形を出さない
    expect(questions(lessons[0]).find((q) => q.id === "q-long")!.options!.map((option) => option.id)).toEqual(["long", "short"]);
  });

  it("目印の節には覚え方があり、名前は本文に「」で出す。さわるは、からだの外からさわれる所だけ", () => {
    const touched: string[] = [];
    for (const lesson of lessons) for (const step of lesson.steps) {
      if ("touch" in step && step.touch) touched.push(`${lesson.id} ${step.id}`);
      if (step.kind !== "landmark") continue;
      expect(step.memo, `${lesson.id} ${step.id}`).toBeTruthy();
      expect(step.cue, `${lesson.id} ${step.id}`).toContain(`「${termById.get(step.targetId!)!.ja.replace(/（.*）$/, "")}」`);
    }
    expect(touched).toEqual(TOUCH);
  });

  it("文は1文45字まで、問いの本文は18字まで。選択肢の名前は語の名前と同じ", () => {
    for (const lesson of lessons) {
      const texts: [string, string | undefined][] = [];
      for (const step of lesson.steps) {
        if (step.kind === "wrap") continue;
        texts.push([step.id, step.cue]);
        for (const key of ["touch", "memo", "why", "wrong", "common"] as const) texts.push([`${step.id} ${key}`, (step as unknown as Record<string, string>)[key]]);
        if ("alt" in step) for (const alt of step.alt ?? []) texts.push([`${step.id} ${alt.id}`, alt.cue]);
        if (step.kind === "compare") for (const text of [...step.clues, ...step.pair.map((side) => side.cue)]) texts.push([step.id, text]);
        if (step.kind === "question") {
          expect(step.cue.length, `${lesson.id} ${step.id}: ${step.cue}`).toBeLessThanOrEqual(18);
          for (const option of step.options ?? []) {
            // 375×548 で2行に折れると、3つめの選択肢が画面の下に隠れる
            expect(option.label.length, `${lesson.id} ${step.id}: ${option.label}`).toBeLessThanOrEqual(8);
            const term = termById.get(option.id);
            if (term) expect(option.label, `${lesson.id} ${step.id}`).toBe(term.ja.replace(/（.*）$/, ""));
          }
        }
      }
      for (const check of lesson.checks) for (const text of [check.feedback, check.generic, ...Object.values(check.confusions ?? {})]) texts.push([check.id, text]);
      for (const [where, text] of texts) for (const sentence of sentences(text ?? "")) expect(sentence.length, `${lesson.id} ${where}: ${sentence}`).toBeLessThanOrEqual(45);
    }
  });

  it("まちがいの説明は選択肢ごとにあり、「そこは〜」「〜です。光っているのは〜」の形", () => {
    for (const lesson of lessons) for (const check of lesson.checks) {
      for (const [id, text] of Object.entries(check.confusions ?? {})) expect(text, `${lesson.id} ${check.id} ${id}`).toMatch(check.kind === "point" ? /^そこは/ : /。光っているのは、/);
      for (const id of check.choices ?? []) if (id !== check.targetId) expect(check.confusions?.[id], `${lesson.id} ${check.id} ${id}`).toBeTruthy();
    }
  });

  it("骨のことば: 辞書の15字は、どれも教えるレッスンがあり、字の札の節と、字か名前を問う節がある", () => {
    const words = lessons.filter((lesson) => lesson.kind === "words");
    for (const word of boneWords) {
      const lesson = words.find((other) => other.id === word.lesson);
      expect(lesson, word.char).toBeTruthy();
      const step = lesson!.steps.find((other) => "char" in other && other.char === word.char);
      expect(step, word.char).toBeTruthy();
      expect(lesson!.title, word.char).toContain(word.char);
      // 字の札の節の目印は、その字で終わる名前（別の骨の実例も）
      if (step?.kind !== "landmark") throw new Error(word.char);
      for (const id of [step.targetId!, ...(step.alt ?? []).flatMap((alt) => alt.termId ?? [])]) expect(charOf(termById.get(id)!)?.char, id).toBe(word.char);
      expect(new Set([step.targetId, ...(step.alt ?? []).map((alt) => alt.termId)].filter(Boolean)).size, word.char).toBeGreaterThanOrEqual(2);
    }
  });

  it("大腿骨頚は、頭と転子の間の帯だけが正解（前は上の点が大腿骨頭のてっぺんに乗っていた）", () => {
    const neck = pins["neck-of-femur"];
    expect(hitsPin([-0.1066, 0.7993, 0.0915], neck)).toBe(true);
    expect(hitsPin([-0.0878, 0.8342, 0.0781], neck)).toBe(false);
    for (const id of ["head-of-femur", "greater-trochanter", "lesser-trochanter"]) for (const at of pins[id].at) expect(hitsPin(at as Vec3, neck), id).toBe(false);
  });

  it("つくりの名前は、語の名前と同じ「海綿質」「緻密質」にそろえる", () => {
    expect(JSON.stringify(lessons[0])).not.toMatch(/海綿骨|緻密骨は/);
  });
});
