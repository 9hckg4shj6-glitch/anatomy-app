import { describe, expect, it } from "vitest";
// @ts-expect-error 型の無い node のスクリプト
import { audit, loadData, orderProblems } from "../scripts/audit-osteology.mjs";
import { pins, termById } from "../src/content";
import { hitsPin, type Vec3 } from "../src/landmarks";
import { catalog, checkBone, lessonProblems, loadLesson, shelfOf, targetBone } from "../src/osteology/catalog";
import type { Lesson } from "../src/osteology/types";

/** 骨ごとの目印のレッスン26本（理解を深めるの「肩と腕」「骨盤と脚」「背骨」「頭」の骨の目印。書き方の決まりは docs/骨学の教え方.md。医学へ進むの段は osteology-medical.test.ts） */
const lessons: Lesson[] = [];
for (const entry of catalog.filter((other) => !other.kind && !other.primer && shelfOf(other) === "deepen")) lessons.push((await loadLesson(entry.id)).lesson!);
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
  "clavicle-ends": "where shape sternal acromial orient recall wrap",
  "radius-landmarks": "where shape head tuberosity styloid orient recall wrap",
  "ulna-landmarks": "where shape olecranon coronoid head orient recall wrap",
  "hand-landmarks": "where metacarpal-head scaphoid hook orient recall wrap",
  "tibia-upper": "where shape medial lateral tuberosity orient recall wrap",
  "fibula-ankle": "where shape head lateral medial recall wrap",
  "foot-heel": "where tuberosity sustentaculum trochlea orient recall wrap",
  "foot-edges": "where navicular fifth head orient recall wrap",
  "vertebra-parts": "where body arch foramen spinous orient recall wrap",
  "vertebra-processes": "shape transverse superior inferior recall wrap",
  "atlas-axis": "where anterior posterior dens recall wrap",
  "skull-front": "shape orbit piriform mental recall wrap",
  "skull-side": "shape arch acoustic mastoid orient recall wrap",
  "skull-sutures": "shape coronal sagittal lambdoid recall wrap",
  "skull-base": "shape protuberance foramen condyle orient recall wrap",
  "mandible-parts": "where shape angle head coronoid orient recall wrap",
};

/** からだの外からさわれる目印だけに「さわる」がある（ほかは、深い・筋の下・確かでない） */
const TOUCH = [
  "spine-of-scapula", "inferior-angle-of-scapula", "acromion", "coracoid-process", "medial-border-of-scapula", "greater-tubercle",
  "greater-trochanter", "medial-condyle-of-femur", "lateral-condyle-of-femur", "ilium", "ischium", "pubis", "iliac-crest",
  // 鎖骨・前腕・手
  "sternal-end-of-clavicle", "acromial-end-of-clavicle", "head-of-radius", "radial-styloid-process", "olecranon", "head-of-ulna",
  "head-of-metacarpal", "tubercle-of-scaphoid",
  // 下腿・足
  "medial-condyle-of-tibia", "tibial-tuberosity", "head-of-fibula", "lateral-malleolus", "medial-malleolus", "calcaneal-tuberosity",
  "tuberosity-of-navicular", "tuberosity-of-fifth-metatarsal", "head-of-metatarsal",
  // 背骨・頭
  "spinous-process", "orbit", "mental-protuberance", "zygomatic-arch", "mastoid-process", "external-occipital-protuberance",
  "angle-of-mandible", "head-of-mandible",
];

const sentences = (text: string) => text.split("。").filter(Boolean);

describe("目印のレッスン26本を教え方の型に", () => {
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
      ["前のレッスンで教えていない答え", (l) => { (l.steps[0] as { answer: string }).answer = "olecranon-fossa"; }, /前のレッスンで教えたものでない/],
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

  it("前回の1問は、前のレッスンの骨を見せられる（上腕骨の初めに鎖骨、大腿骨の初めに手根骨、寛骨の初めに大腿骨）", () => {
    const bones = ["humerus-upper", "femur-upper", "hip-parts"].map((id) => byLesson(id).steps[0].bone);
    expect(bones).toEqual(["clavicle", "carpal-bones", "femur"]);
  });

  it("問題の bone（見せる骨）: まとまりの中の1本（第3腰椎）や頭蓋の中で問える。授業の骨だけで、目印の骨と部品が重なるもの", () => {
    const vertebra = byLesson("vertebra-parts"), side = byLesson("skull-side"), sound = byLesson("humerus-upper");
    expect(vertebra.checks.map(checkBone)).toEqual(vertebra.checks.map(() => "third-lumbar-vertebra"));
    expect(termById.get("external-acoustic-opening")!.of).toBe("temporal-bone");
    expect(targetBone(side, "external-acoustic-opening")).toBe("skull");
    // 書かなければ目印の骨
    expect(targetBone(sound, "head-of-humerus")).toBe("humerus");
    const bad = structuredClone(side);
    bad.checks[0].bone = "femur";
    expect(lessonProblems(bad).join("\n")).toContain("見せる骨が授業の骨に無い: femur");
    // 授業の骨に足しても、部品が重ならなければ build の検査が見つける
    type Row = { entry: { id: string }; lesson: Lesson };
    const data = loadData();
    const lesson = (data.lessons as Row[]).find((row) => row.entry.id === "skull-side")!.lesson;
    lesson.bones = [...(lesson.bones ?? []), "femur"];
    lesson.checks[0].bone = "femur";
    expect(audit(data).errors.join("\n")).toMatch(/見せる骨 femur に、目印の骨 .* の部品が無い/);
  });

  it("目印のピンの範囲: となりの目印にかからない（筋突起と下顎頭、乳様突起と外耳孔、椎体と椎弓）", () => {
    const center = (id: string) => pins[id].region!.c as Vec3;
    // 筋突起の範囲に下顎頭の先を入れない（前は下顎頭まで光っていた）
    expect(hitsPin(center("head-of-mandible"), pins["coronoid-process-of-mandible"], 0)).toBe(false);
    // 乳様突起は外耳孔の後ろの下で、先まで 3cm も離れない
    const ear = pins["external-acoustic-opening"].at[0], mastoid = pins["mastoid-process"].at[0];
    expect(mastoid[2]).toBeLessThan(ear[2]);
    expect(mastoid[1]).toBeLessThan(ear[1]);
    expect(ear[2] - mastoid[2]).toBeLessThan(0.03);
    // 椎体は前、椎弓は後ろ
    expect(center("vertebral-body")[2]).toBeGreaterThan(center("vertebral-arch")[2]);
    expect(hitsPin(center("vertebral-body"), pins["vertebral-arch"], 0)).toBe(false);
    // 頬骨弓は、ピンの4点の間も切れずに入る
    const arch = pins["zygomatic-arch"].at;
    for (let i = 1; i < arch.length; i++) expect(hitsPin([0, 1, 2].map((k) => (arch[i - 1][k] + arch[i][k]) / 2) as Vec3, pins["zygomatic-arch"], 0)).toBe(true);
  });
});
