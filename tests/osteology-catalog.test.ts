import { spawnSync } from "node:child_process";
import path from "node:path";
import indexJson from "../content/osteology/index.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins, termById } from "../src/content";
import { catalog, checksOf, entryOf, isLessonId, lessonMatches, lessonProblems, loadLesson, nextEntry, regions } from "../src/osteology/catalog";
import type { Lesson } from "../src/osteology/types";
import { VIEW_DIRECTIONS } from "../src/point-views";
// @ts-expect-error 型の無い node のスクリプト
import { audit, lessonProblems as scriptProblems, loadData, toTsv, VIEW_NAMES } from "../scripts/audit-osteology.mjs";

const ROOT = path.resolve(__dirname, "..");
const scapula = scapulaJson as unknown as Lesson;
const copy = (): Lesson => structuredClone(scapula);

// 骨学の学習の教材と目次（docs/骨学の学習.md）
describe("骨学の学習の教材", () => {
  it("目次の授業はすべて開け、今の語・ピンで問題が無い", async () => {
    expect(catalog.length).toBe(indexJson.lessons.length);
    for (const entry of catalog) {
      const { lesson, problems } = await loadLesson(entry.id);
      expect(problems).toEqual([]);
      expect(lesson?.id).toBe(entry.id);
      expect(lesson?.boneId).toBe(entry.boneId);
    }
  });

  it("肩甲骨の基本は8つの節と3つの確認（肩甲棘・関節窩・下角）", () => {
    expect(scapula.steps.map((step) => step.id)).toEqual(["where", "shape", "spine", "socket", "angle", "orient", "recall", "wrap"]);
    expect(checksOf(scapula).map((check) => [check.id, check.kind, check.targetId])).toEqual([
      ["find-spine", "point", "spine-of-scapula"],
      ["name-socket", "locate", "glenoid-cavity"],
      ["find-angle", "point", "inferior-angle-of-scapula"],
    ]);
    // 目印はすべて肩甲骨の部位で、ピンがある（3Dで押して確かめられる）
    for (const id of scapula.targetIds) {
      expect(termById.get(id)?.of).toBe("scapula");
      expect(pins[id]).toBeTruthy();
    }
    // 別の角度は授業の向きと違う向き
    for (const check of scapula.checks) {
      expect(check.practiceViews.length).toBeGreaterThan(0);
      expect(check.practiceViews).not.toContain(check.view);
    }
  });

  it("どの授業も: 目印はその骨の部位でピンがあり、目印ごとに見る節と問題が1つずつ。練習の向きは授業の向きと違う", async () => {
    for (const entry of catalog) {
      if (entry.primer) continue;
      const { lesson } = await loadLesson(entry.id);
      expect(lesson!.targetIds, entry.id).toEqual(entry.targetIds);
      expect(lesson!.targetIds.length, entry.id).toBeGreaterThanOrEqual(2);
      expect(lesson!.targetIds.length, entry.id).toBeLessThanOrEqual(4);
      for (const id of lesson!.targetIds) {
        expect(termById.get(id)?.of, id).toBe(entry.boneId);
        expect(pins[id], id).toBeTruthy();
        expect(lesson!.steps.filter((step) => step.kind === "landmark" && step.targetId === id).length, id).toBe(1);
        expect(checksOf(lesson!).filter((check) => check.targetId === id).length, id).toBe(1);
      }
      for (const check of lesson!.checks) {
        expect(check.practiceViews.length, check.id).toBeGreaterThan(0);
        expect(check.practiceViews, `${entry.id} ${check.id}`).not.toContain(check.view);
      }
      // 最後はまとめ、その前に思い出す節
      expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
      expect(lesson!.steps.at(-2)?.kind).toBe("recall");
    }
  });

  it("目次: 部位の見出しにみな入り、「次へ」は目次の順（最後は無し）", () => {
    for (const entry of catalog) expect(regions.some((region) => region.id === entry.region), entry.id).toBe(true);
    expect(catalog[0].id).toBe("first-steps");
    expect(nextEntry("first-steps")?.id).toBe("scapula-basics");
    expect(nextEntry("scapula-basics")?.id).toBe(catalog[catalog.findIndex((entry) => entry.id === "scapula-basics") + 1].id);
    expect(nextEntry(catalog.at(-1)!.id)).toBeNull();
    expect(nextEntry("nothing")).toBeNull();
  });

  it("骨から選ぶ: 骨・目印の名前、読み（ローマ字も）、英語で探せる", () => {
    const ids = (query: string) => catalog.filter((entry) => lessonMatches(entry, query)).map((entry) => entry.id);
    expect(ids("")).toEqual(catalog.map((entry) => entry.id));
    expect(ids("肩峰")).toEqual(["scapula-processes"]);
    expect(ids("けんぽう")).toEqual(["scapula-processes"]);
    expect(ids("ケンポウ")).toEqual(["scapula-processes"]);
    expect(ids("kenpou")).toEqual(["scapula-processes"]);
    expect(ids("Acromion")).toEqual(["scapula-processes"]);
    // 寛骨の外形は「大腿骨を受けるくぼみ」で、紹介の言葉にも当たる
    expect(ids("大腿骨")).toEqual(["femur-upper", "femur-lower", "hip-outer"]);
    expect(ids("femur")).toEqual(["femur-upper", "femur-lower"]);
    expect(ids("寛骨臼")).toEqual(["hip-outer"]);
    expect(ids("存在しない骨")).toEqual([]);
  });

  it("初めての骨学: いちばん初めにあり、目印・確認の問題を持たず、問いの節で向きの言葉を確かめる", async () => {
    const entry = entryOf("first-steps")!;
    expect(entry.primer).toBe(true);
    expect(entry.region).toBe("intro");
    const { lesson, problems } = await loadLesson("first-steps");
    expect(problems).toEqual([]);
    expect(lesson!.primer).toBe(true);
    expect(lesson!.targetIds).toEqual([]);
    expect(lesson!.checks).toEqual([]);
    const questions = lesson!.steps.filter((step) => step.kind === "question");
    expect(questions.map((step) => step.id)).toEqual(["q-right", "q-back", "q-lateral", "q-proximal"]);
    // 本人の右は3Dのタップ、ほかは言葉を選ぶ（正解は解剖学的正位で決まる向き）
    expect(questions.map((step) => (step.kind === "question" ? step.tap?.termId ?? step.answer : ""))).toEqual(["humerus", "posterior", "lateral", "proximal"]);
    // 教える言葉は共通の語（右・左・上・下・前・後・内側・外側・近位・遠位）
    const words = lesson!.steps.flatMap((step) => ("words" in step ? step.words ?? [] : []));
    expect(words).toEqual(["right", "left", "superior", "inferior", "anterior", "posterior", "medial", "lateral", "proximal", "distal"]);
    for (const id of words) expect(termById.get(id)?.system, id).toBe("basics");
    // 問いの前に、その言葉を教える節がある（教えていない言葉を問わない）
    const at = (id: string) => lesson!.steps.findIndex((step) => step.id === id);
    expect(at("right")).toBeLessThan(at("q-right"));
    expect(at("updown")).toBeLessThan(at("q-back"));
    expect(at("medial")).toBeLessThan(at("q-lateral"));
    expect(at("proximal")).toBeLessThan(at("q-proximal"));
    expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
    // 骨の名前で探しても出ない（例に使う上腕骨は骨のレッスンへ）。向きの言葉では出る
    expect(lessonMatches(entry, "上腕骨")).toBe(false);
    expect(lessonMatches(entry, "向き")).toBe(true);
  });

  it("問いの節の壊れ方も見つける（正解の欠け・タップと選択肢の両方・部位をタップ）", async () => {
    const primer = (await loadLesson("first-steps")).lesson!;
    const question = (l: Lesson) => l.steps.find((step) => step.kind === "question" && !!step.options)! as Extract<Lesson["steps"][number], { kind: "question" }>;
    const tapped = (l: Lesson) => l.steps.find((step) => step.kind === "question" && !!step.tap)! as Extract<Lesson["steps"][number], { kind: "question" }>;
    const cases: [string, (lesson: Lesson) => void, RegExp][] = [
      ["正解が無い", (l) => { question(l).answer = "nothing"; }, /正解がちょうど1つ無い/],
      ["両方", (l) => { tapped(l).options = [{ id: "a", label: "a" }]; }, /どちらか1つ/],
      ["部位をタップ", (l) => { tapped(l).tap = { termId: "greater-tubercle", side: "right" }; }, /タップで答える骨の語が無い/],
      ["言葉の語が無い", (l) => { const step = l.steps.find((s) => "words" in s && s.words); if (step && "words" in step) step.words = ["no-such-term"]; }, /言葉の語が無い: no-such-term/],
      ["目印を足す", (l) => l.targetIds.push("greater-tubercle"), /初めての骨学に目印/],
    ];
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    for (const [name, broke, message] of cases) {
      const lesson = structuredClone(primer);
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("目次に無い授業・おかしなアドレスは開かない", async () => {
    expect(isLessonId("scapula-basics")).toBe(true);
    expect(isLessonId("../exam")).toBe(false);
    expect(isLessonId("<script>")).toBe(false);
    expect(entryOf("nothing")).toBeUndefined();
    expect((await loadLesson("nothing")).lesson).toBeNull();
    expect((await loadLesson("../../x")).lesson).toBeNull();
  });

  it("壊れた教材は理由つきで開かない（参照切れ・別の骨の部位・正解の欠け・向きの名前）", () => {
    const cases: [string, (lesson: Lesson) => void, RegExp][] = [
      ["語が無い", (l) => l.contextIds.push("no-such-term"), /語が無い: no-such-term/],
      ["別の骨の部位", (l) => l.targetIds.push("greater-trochanter"), /greater-trochanter は scapula の部位ではない/],
      ["向きの名前", (l) => (l.steps[0].view = "top" as never), /向きの名前が無い: top/],
      ["節の重複", (l) => (l.steps[1].id = "where"), /節の ID が重複: where/],
      ["問題が無い", (l) => { const recall = l.steps.find((s) => s.kind === "recall"); if (recall?.kind === "recall") recall.checks.push("missing"); }, /問題が無い: missing/],
      ["正解が無い選択肢", (l) => { const c = l.checks.find((x) => x.kind === "locate")!; c.choices = c.choices!.filter((id) => id !== c.targetId); }, /正解がちょうど1つ無い/],
      ["正解が2つ", (l) => { const c = l.checks.find((x) => x.kind === "locate")!; c.choices = [...c.choices!, c.targetId]; }, /正解がちょうど1つ無い/],
      ["まちがいの説明が別の骨", (l) => (l.checks[0].confusions = { "head-of-humerus": "x" }), /同じ骨の部位ではない: head-of-humerus/],
      ["まちがいの説明に正解", (l) => (l.checks[0].confusions = { [l.checks[0].targetId]: "x" }), /正解をまちがいの説明に入れている/],
    ];
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    for (const [name, broke, message] of cases) {
      const lesson = copy();
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      // build の検査（scripts/audit-osteology.mjs）も同じものを見つける
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("build の検査の向きの名前は 3D の向きと同じ", () => {
    expect([...VIEW_NAMES].sort()).toEqual(Object.keys(VIEW_DIRECTIONS).sort());
  });

  it("build の検査（--check）が通り、一覧は毎回同じ・560語を骨の数として数えない", () => {
    const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/audit-osteology.mjs"), "--check"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const first = audit();
    expect(first.errors).toEqual([]);
    expect(toTsv(first.rows)).toBe(toTsv(audit().rows));
    const rows = first.rows as { termId: string; of: string; 入門unit: string; 確認状態: string; 対応レッスン: string }[];
    expect(rows.every((row) => ["利用可", "要視点調整", "要原典確認", "代替図が必要", "対象外"].includes(row.確認状態))).toBe(true);
    // 部位と、骨1本・骨の集まりを分ける。入門の語は骨格系の語の中にある
    expect(rows.filter((row) => row.of).length).toBeGreaterThan(rows.filter((row) => !row.of).length);
    expect(rows.filter((row) => row.入門unit).length).toBeLessThan(rows.length);
    for (const id of scapula.targetIds) expect(rows.find((row) => row.termId === id)?.対応レッスン).toContain("scapula-basics");
  });
});
