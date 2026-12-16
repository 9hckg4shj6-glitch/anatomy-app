import "fake-indexeddb/auto";
import handJson from "../content/osteology/tour/hand.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { db } from "../src/db";
import { japaneseCheck, usesEnglish, wrongText } from "../src/osteology/answer";
import { checksOf } from "../src/osteology/catalog";
import { commitAnswer, loadProgress, progressKey } from "../src/osteology/progress";
import {
  allSamples, answer, answerNote, introducedNames, missedChecks, newProgress, parseProgress, practiceTitle, wrapCounts, type Attempt,
} from "../src/osteology/session";
import type { Lesson } from "../src/osteology/types";
import { preferences } from "../src/settings";

/**
 * 骨学の学習の追加改訂（docs/骨学の学習.md「答え合わせのあと」）。A＝答えの直後の案内と記録の一致・まとめの数・練習の名前、
 * B＝選んだ相手ごとの説明・指し直し・日本語で確かめる問題
 */

const hand = handJson as unknown as Lesson;
const scapula = scapulaJson as unknown as Lesson;
const byId = (lesson: Lesson, id: string) => lesson.checks.find((c) => c.id === id)!;
const at = "2026-12-17T01:00:00.000Z";
const attempt = (outcome: Attempt["outcome"], assisted = false, extra: Partial<Attempt> = {}): Attempt => ({ outcome, assisted, at, ...extra });

describe("A1 答えの直後の一言と選べる操作", () => {
  const base = { mode: "recall" as const, first: true, registered: false, saved: true };

  it("自力で正解: 通常の復習に入れたか・講座の中だけかを分け、「迷ったところ」へは案内しない", () => {
    const registered = answerNote(attempt("correct"), { ...base, registered: true });
    expect(registered).toMatchObject({ lead: "", record: "通常の復習に追加しました。", actions: ["review"] });
    const lessonOnly = answerNote(attempt("correct"), base);
    expect(lessonOnly).toMatchObject({ record: "この講座に記録しました。", actions: ["review"] });
    for (const note of [registered, lessonOnly]) expect(`${note.lead}${note.record}`).not.toContain("迷った");
  });

  it("すでに通常の復習にある語は「予定は変わりません」。理由が分からないときは言わない", () => {
    expect(answerNote(attempt("correct"), { ...base, inReview: true }).record).toBe("この講座に記録しました。通常の復習予定は変わりません。");
    expect(answerNote(attempt("correct"), base).record).not.toContain("予定");
  });

  it("まちがい・ヒントあり・見本は、それぞれの言葉で、もう一度自分で試せる", () => {
    expect(answerNote(attempt("wrong"), base)).toMatchObject({ lead: "もう一度、違いを確かめましょう。", actions: ["retry"], retryLabel: "自分で指し直す" });
    expect(answerNote(attempt("correct", true), base)).toMatchObject({ lead: "ヒントを使って正解しました。", actions: ["retry"], retryLabel: "ヒントなしで試す" });
    expect(answerNote(attempt("sample"), base)).toMatchObject({ lead: "見本で確認しました。", actions: ["retry"], retryLabel: "自分で試す" });
  });

  it("保存できなかったら、保存したとは言わず、再試行を先に出す", () => {
    const note = answerNote(attempt("correct"), { ...base, saved: false });
    expect(note.record).toBe("保存できませんでした。この答えは記録されていません。");
    expect(note.actions[0]).toBe("resave");
  });

  it("練習・指し直しは「練習として記録」。日本語で確かめる問題は記録しない", () => {
    expect(answerNote(attempt("correct"), { ...base, mode: "practice", first: false }).record).toContain("練習として記録しました");
    const ok = answerNote(attempt("correct"), { ...base, mode: "assist", first: false });
    expect(ok).toMatchObject({ retryLabel: "英語でもう一度", actions: ["retry"] });
    expect(ok.record).toContain("記録しません");
    expect(answerNote(attempt("wrong"), { ...base, mode: "assist", first: false }).lead).toContain("見くらべ");
  });
});

describe("A2 まとめの数（紹介する名前・今回の確認・初回の自力・今見直したい問題）", () => {
  it("手の骨: 紹介する名前は14語で、目次の names と同じ。確認は5問", async () => {
    const index = (await import("../content/osteology/index.json")).default as { lessons: { id: string; names?: string[] }[] };
    const names = introducedNames(hand);
    expect(names).toHaveLength(14);
    expect([...names].sort()).toEqual([...new Set(index.lessons.find((l) => l.id === "hand")!.names)].sort());
    expect(wrapCounts(hand, newProgress(hand, new Date(at)))).toMatchObject({ checks: 5, answered: 0, firstSelf: [], missed: [] });
  });

  it("練習を何回しても確認の分母は5のまま。初回の自力と、最新の結果の迷った問題を分けて数える", () => {
    let p = newProgress(hand, new Date(at));
    p = answer(p, byId(hand, "c-scaphoid"), { ...attempt("wrong"), picked: "lunate" }, false).progress;
    p = answer(p, byId(hand, "c-hamate"), attempt("correct"), false).progress;
    p = answer(p, byId(hand, "c-metacarpals"), attempt("correct", true), false).progress;
    let counts = wrapCounts(hand, p);
    expect(counts).toMatchObject({ checks: 5, answered: 3 });
    expect(counts.firstSelf.map((c) => c.id)).toEqual(["c-hamate"]);
    expect(counts.missed.map((c) => c.id)).toEqual(["c-scaphoid", "c-metacarpals"]);
    // 指し直しで自力で正解すれば、迷った問題から外れる（初回の成績は変わらない）
    p = answer(p, byId(hand, "c-scaphoid"), attempt("correct", false, { retry: true }), false, "practice").progress;
    for (let i = 0; i < 3; i++) p = answer(p, byId(hand, "c-hamate"), attempt("correct"), false, "practice").progress;
    counts = wrapCounts(hand, p);
    expect(counts).toMatchObject({ checks: 5, answered: 3 });
    expect(counts.firstSelf.map((c) => c.id)).toEqual(["c-hamate"]);
    expect(counts.missed.map((c) => c.id)).toEqual(["c-metacarpals"]);
    expect(p.firstResults["c-scaphoid"].outcome).toBe("wrong");
  });

  it("全問正解なら迷った問題は残らない", () => {
    let p = newProgress(hand, new Date(at));
    for (const check of checksOf(hand)) p = answer(p, check, attempt("correct"), false).progress;
    expect(missedChecks(hand, p)).toEqual([]);
    expect(allSamples(hand, p)).toBe(false);
  });

  it("全部見本で進んだ人を見分ける（まとめで「1問だけ自分で試す」）", () => {
    let p = newProgress(hand, new Date(at));
    for (const check of checksOf(hand)) p = answer(p, check, attempt("sample"), false).progress;
    expect(allSamples(hand, p)).toBe(true);
  });
});

describe("A3 練習の名前", () => {
  it("名前を選ぶ・日英が混じる授業は「5問をもう一度」、迷った問題は「迷った問題を練習」", () => {
    expect(practiceTitle(hand, "all")).toBe("5問をもう一度");
    expect(practiceTitle(hand, "missed")).toBe("迷った問題を練習");
    expect(practiceTitle(hand, "try")).toBe("1問だけ自分で試す");
  });

  it("問題がみなタップなら「違う角度から探す」", () => {
    const allPoint = { ...scapula, checks: scapula.checks.map((c) => ({ ...c, kind: "point" as const })) };
    expect(practiceTitle(allPoint, "all")).toBe("違う角度から探す");
  });
});

describe("B2 手の骨の選んだ相手ごとの説明", () => {
  const pairs: [string, string, string][] = [
    ["c-scaphoid", "lunate", "月状骨のすぐ親指側"],
    ["c-scaphoid", "capitate", "有頭骨は指に近い列"],
    ["c-scaphoid", "trapezium", "大菱形骨から前腕の方へ"],
    ["c-hamate", "capitate", "小指側の端が hamate"],
    ["c-hamate", "trapezium", "親指側の端"],
    ["c-hamate", "pisiform", "近位列"],
    ["c-capitate", "hamate", "鈎のある骨"],
    ["c-capitate", "lunate", "近位列"],
    ["c-capitate", "triquetrum", "近位列の小指側"],
    ["c-distal", "proximal-phalanges-of-hand", "付け根側"],
    ["c-distal", "middle-phalanges-of-hand", "中節骨"],
    ["c-distal", "metacarpals", "中手骨"],
  ];

  it("12組のキーは実際の選択肢で、選んだ相手の一文が返る", () => {
    for (const [checkId, picked, text] of pairs) {
      const check = byId(hand, checkId);
      expect(check.choices).toContain(picked);
      expect(wrongText(check, picked)).toContain(text);
      expect(wrongText(check, picked)).not.toBe(check.generic);
    }
    const keys = hand.checks.flatMap((c) => (c.kind === "point" ? [] : Object.keys(c.confusions ?? {}).map((k) => `${c.id}:${k}`)));
    expect(keys.sort()).toEqual(pairs.map(([c, p]) => `${c}:${p}`).sort());
  });

  it("選択式の説明は「そこをタップした」と言わない。説明の無い相手は共通の説明", () => {
    for (const check of hand.checks.filter((c) => c.kind !== "point")) {
      for (const text of Object.values(check.confusions ?? {})) expect(text).not.toMatch(/そこ|タップ/);
    }
    const scaphoid = byId(hand, "c-scaphoid");
    expect(wrongText(scaphoid, "hamate")).toBe(scaphoid.generic);
    expect(wrongText(scaphoid, null)).toBe(scaphoid.generic);
    // タップの問題の説明は残す
    expect(Object.keys(byId(hand, "c-metacarpals").confusions ?? {})).toEqual(["carpal-bones", "phalanges-hand"]);
  });
});

describe("B3 英語でまちがえたときの「日本語で確かめる」", () => {
  it("英語を使う問題だけ。日→英・英→日は光った所の名前を日本語で選ぶ問題、英語の位置→名前は日本語の位置→名前", () => {
    expect(usesEnglish(byId(hand, "c-scaphoid"))).toBe(false);
    expect(japaneseCheck(byId(hand, "c-scaphoid"))).toBeNull();
    expect(japaneseCheck(byId(hand, "c-metacarpals"))).toBeNull();
    const hamate = japaneseCheck(byId(hand, "c-hamate"))!;
    expect(hamate).toMatchObject({ kind: "locate", targetId: "hamate", id: "c-hamate" });
    expect(hamate.lang).toBeUndefined();
    for (const id of ["c-capitate", "c-distal"]) {
      const ja = japaneseCheck(byId(hand, id))!;
      expect(ja.kind).toBe("locate");
      expect(ja.choices).toEqual(byId(hand, id).choices);
      expect(ja.prompt).toContain("日本語");
    }
  });
});

describe("指し直し・練習と通常の記録の境界", () => {
  beforeEach(async () => {
    await Promise.all([db.learned.clear(), db.schedules.clear(), db.reviewEvents.clear(), db.settings.clear()]);
    preferences.mode = "detail";
    preferences.course = "free";
    preferences.studyFacets = ["locate", "point", "ja2en", "en2ja"];
  });

  it("初回の誤答のあとの指し直しは練習として残り、通常の復習の記録は増えない。初回の答えは誤答のまま", async () => {
    const check = byId(hand, "c-scaphoid");
    const first = await commitAnswer(hand, check, { ...attempt("wrong"), picked: "lunate" });
    expect(first.first).toBe(true);
    const events = await db.reviewEvents.count();
    const retry = await commitAnswer(hand, check, attempt("correct", false, { retry: true }), null, "practice");
    expect(retry).toMatchObject({ first: false, registered: false, inReview: false });
    expect(await db.reviewEvents.count()).toBe(events);
    const progress = (await loadProgress(hand))!;
    expect(progress.firstResults["c-scaphoid"].outcome).toBe("wrong");
    expect(progress.practiceResults["c-scaphoid"]).toMatchObject({ outcome: "correct", retry: true });
    expect(missedChecks(hand, progress).map((c) => c.id)).not.toContain("c-scaphoid");
  });

  it("すでに学んだ語の初めての答えは inReview（通常の予定は変えない）", async () => {
    await db.learned.put({ termId: "capitate", unitId: "x", learnedAt: "2026-11-01T00:00:00.000Z" });
    const result = await commitAnswer(hand, byId(hand, "c-capitate"), attempt("correct"));
    expect(result).toMatchObject({ first: true, registered: false, inReview: true });
    expect(await db.reviewEvents.count()).toBe(0);
  });

  it("前からの記録（retry の無い答え・新しい欄の無い記録）もそのまま読める", async () => {
    const old = { ...newProgress(hand, new Date(at)), firstResults: { "c-scaphoid": { outcome: "wrong", assisted: false, picked: "lunate", at, registered: false } }, completedAt: at, currentStepId: "wrap" };
    await db.settings.put({ key: progressKey(hand.id), value: old, updatedAt: at });
    const back = parseProgress(old, hand, new Date(at))!;
    expect(back.firstResults["c-scaphoid"].outcome).toBe("wrong");
    expect(back.completedAt).toBe(at);
    expect(back.currentStepId).toBe("wrap");
    expect((await loadProgress(hand))!.firstResults).toEqual(old.firstResults);
  });
});
