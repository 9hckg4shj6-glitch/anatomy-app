import fs from "node:fs";
import path from "node:path";
import { termById } from "../src/content";
import { isDeviceSetting } from "../src/db";
import {
  ALL_RANGE, choicesFor, DIRS, emptyRecord, ENGLISH_KEY, knownCount, likeness, missedQuestions, parseRecord, pickRound, quizBones, recordAnswer, shownName,
  type EnRecord,
} from "../src/osteology/english";
import { guideGroups } from "../src/osteology/guide";

/** くり返し同じ並びになる乱数（テスト用） */
function seeded(seed: number): () => number {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

const at = (day: number) => new Date(Date.UTC(2026, 11, day));

// 骨の名前の日英クイズ（#/osteology/english。docs/骨学の学習.md の「骨の名前の日英クイズ」）
describe("骨の名前の日英クイズ", () => {
  it("範囲は骨の説明の一覧と同じ骨（すべては一覧の全部、地域はその地域だけ）", () => {
    const all = quizBones(ALL_RANGE);
    expect(all.length).toBe(guideGroups.reduce((sum, group) => sum + group.bones.length, 0));
    expect(new Set(all).size).toBe(all.length);
    for (const group of guideGroups) expect(quizBones(group.id)).toEqual(group.bones);
    expect(quizBones("nothing")).toEqual([]);
  });

  it("どの骨も、どちらの向きでも、名前のちがう4つの選択肢（正解は1つ）が作れる", () => {
    const random = seeded(7);
    for (const id of quizBones(ALL_RANGE)) {
      for (const dir of DIRS) {
        const ids = choicesFor({ id, dir }, random);
        const names = ids.map((other) => shownName(termById.get(other)!, dir));
        expect(ids).toHaveLength(4);
        expect(ids.filter((other) => other === id)).toHaveLength(1);
        expect(new Set(names).size).toBe(4);
        // 正解の別名と同じ名前の骨は選ばない（どちらも正しく読めてしまう）
        const term = termById.get(id)!;
        const alts = (dir === "ja2en" ? term.enAlt ?? [] : term.jaAlt ?? []).map((alt) => alt.toLowerCase());
        expect(names.filter((name) => alts.includes(name.toLowerCase()))).toEqual([]);
      }
    }
  });

  it("名前の似た骨をまちがいの選択肢に先に出す（metacarpals と metatarsals、舟状骨（手）と舟状骨（足））", () => {
    const still = () => 0;
    expect(choicesFor({ id: "metacarpals", dir: "ja2en" }, still)).toContain("metatarsals");
    expect(choicesFor({ id: "scaphoid", dir: "en2ja" }, still)).toContain("navicular");
    expect(choicesFor({ id: "scaphoid", dir: "ja2en" }, still)).toContain("navicular");
    expect(choicesFor({ id: "trapezium", dir: "ja2en" }, still)).toContain("trapezoid");
    expect(likeness("metacarpals", "metatarsals")).toBeGreaterThan(likeness("metacarpals", "femur"));
    expect(likeness("", "femur")).toBe(0);
  });

  it("1回分は、まちがえたまま → まだ答えていない → 正解した（前に答えた順）の骨から選ぶ", () => {
    const ids = quizBones("hand");
    let record = emptyRecord();
    record = recordAnswer(record, { id: "lunate", dir: "ja2en" }, false, at(1));
    record = recordAnswer(record, { id: "capitate", dir: "ja2en" }, true, at(2));
    // 手の骨14のうち、正解した骨を全部（有頭骨だけ古い日）
    for (const id of ids.filter((other) => other !== "lunate" && other !== "capitate")) record = recordAnswer(record, { id, dir: "ja2en" }, true, at(5));
    const round = pickRound(record, ids, "ja2en", 2, seeded(3));
    expect(round.map((q) => q.id).sort()).toEqual(["capitate", "lunate"]);
    expect(round.every((q) => q.dir === "ja2en")).toBe(true);
    // 英→日はまだ答えていないので、どの骨も出る。数は10、骨は重ならない
    const en = pickRound(record, ids, "en2ja", 10, seeded(4));
    expect(en).toHaveLength(10);
    expect(new Set(en.map((q) => q.id)).size).toBe(10);
    expect(pickRound(record, ids, "ja2en", "all", seeded(5))).toHaveLength(ids.length);
  });

  it("まぜるは、骨ごとに弱い向きを出す", () => {
    let record = emptyRecord();
    record = recordAnswer(record, { id: "femur", dir: "ja2en" }, true, at(1));
    record = recordAnswer(record, { id: "tibia", dir: "en2ja" }, false, at(1));
    record = recordAnswer(record, { id: "tibia", dir: "ja2en" }, true, at(1));
    const round = pickRound(record, ["femur", "tibia"], "mix", "all", seeded(9));
    expect(round.find((q) => q.id === "femur")?.dir).toBe("en2ja");
    expect(round.find((q) => q.id === "tibia")?.dir).toBe("en2ja");
  });

  it("記録は向きごとに数え、元の記録は変えない。まちがえたままの問題と、正解できる骨の数", () => {
    const empty = emptyRecord();
    const one = recordAnswer(empty, { id: "femur", dir: "ja2en" }, false, at(1));
    const two = recordAnswer(one, { id: "femur", dir: "ja2en" }, true, at(2));
    expect(empty.terms).toEqual({});
    expect(one.terms.femur?.ja2en).toMatchObject({ right: 0, wrong: 1, last: "wrong" });
    expect(two.terms.femur?.ja2en).toMatchObject({ right: 1, wrong: 1, last: "correct", at: at(2).toISOString() });
    expect(missedQuestions(one, ["femur", "tibia"])).toEqual([{ id: "femur", dir: "ja2en" }]);
    expect(missedQuestions(one, ["femur"], "en2ja")).toEqual([]);
    expect(missedQuestions(two, ["femur"])).toEqual([]);
    expect(knownCount(two, ["femur", "tibia"], "ja2en")).toBe(1);
    expect(knownCount(two, ["femur", "tibia"], "en2ja")).toBe(0);
  });

  it("保存した記録を読む（形の崩れた所は捨て、正しい所と前回の選択は残す）", () => {
    const good: EnRecord = { v: 1, terms: { femur: { ja2en: { right: 2, wrong: 1, last: "correct", at: "2026-12-17T00:00:00.000Z" } } }, last: { range: "hand", mode: "mix", size: "all" } };
    expect(parseRecord(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseRecord(null)).toEqual(emptyRecord());
    expect(parseRecord("x")).toEqual(emptyRecord());
    const broken = parseRecord({ terms: { femur: { ja2en: { right: "2", wrong: 0, last: "correct", at: "" } , en2ja: { right: 1, wrong: 0, last: "correct", at: "a" } }, tibia: 3 }, last: { range: "moon", mode: "mix", size: 10 } });
    expect(broken.terms).toEqual({ femur: { en2ja: { right: 1, wrong: 0, last: "correct", at: "a" } } });
    expect(broken.last).toBeUndefined();
  });

  it("記録はこの端末だけの設定で、学んだ語・復習の予定・解いた記録には触れない", () => {
    expect(isDeviceSetting(ENGLISH_KEY)).toBe(true);
    const root = path.resolve(__dirname, "..");
    for (const file of ["src/ui/osteology-english.ts", "src/osteology/english.ts"]) {
      const text = fs.readFileSync(path.join(root, file), "utf8");
      expect(text).not.toMatch(/db\.(learned|schedules|reviewEvents)|putReview|recordReview|commitAnswer|osteology\/progress/);
    }
  });
});
