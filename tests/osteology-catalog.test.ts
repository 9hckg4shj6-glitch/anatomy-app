import { spawnSync } from "node:child_process";
import path from "node:path";
import indexJson from "../content/osteology/index.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins, termById } from "../src/content";
import { catalog, checksOf, entryOf, isLessonId, lessonProblems, loadLesson } from "../src/osteology/catalog";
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
