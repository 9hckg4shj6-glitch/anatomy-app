import "fake-indexeddb/auto";
import handJson from "../content/osteology/tour/hand.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { db } from "../src/db";
import { lessonProblems } from "../src/osteology/catalog";
import { commitAnswer, commitBankAnswer, loadProgress, progressKey } from "../src/osteology/progress";
import { nearSphere, zoomNeeded } from "../src/osteology/scene";
import {
  answer, answerBank, bankConfirmed, bankRecord, bankView, finishBank, newProgress, parseProgress, pickBankChecks, pickRecheck, startBank, wrapCounts,
  type Attempt, type Progress,
} from "../src/osteology/session";
import type { Check, Lesson } from "../src/osteology/types";
import { preferences } from "../src/settings";

/** 骨学の学習の追加改訂 C（選んだ骨へ寄る）・D（手根骨の追加練習）。docs/骨学の学習.md「追加練習」 */

const hand = handJson as unknown as Lesson;
const bank = hand.practiceBank!;
const CARPALS = ["scaphoid", "lunate", "triquetrum", "pisiform", "trapezium", "trapezoid", "capitate", "hamate"];
const at = (minute: number) => new Date(Date.UTC(2026, 11, 17, 1, minute)).toISOString();
const attempt = (outcome: Attempt["outcome"], when: string, assisted = false): Attempt => ({ outcome, assisted, at: when });

/** 1回の練習を選んで、answerOf の答えで全部答え、終える */
function round(p: Progress, n: number, answerOf: (check: Check) => Attempt["outcome"] = () => "correct"): { p: Progress; checks: Check[] } {
  const started = startBank(hand, p, new Date(at(n * 10)));
  let next = started.progress;
  for (const [i, check] of started.checks.entries()) next = answerBank(hand, next, check, attempt(answerOf(check), at(n * 10 + i + 1)));
  return { p: finishBank(hand, next, new Date(at(n * 10 + 9))), checks: started.checks };
}

describe("D 手根骨の追加練習の教材", () => {
  it("初回の5問・目印・紹介する14語はそのまま。練習は手根骨8語で、語ごとに名前→模型と模型→名前", () => {
    expect(hand.checks.map((c) => c.id)).toEqual(["c-scaphoid", "c-hamate", "c-metacarpals", "c-capitate", "c-distal"]);
    expect(hand.revision).toBe(1);
    expect(wrapCounts(hand, newProgress(hand, new Date(at(0))))).toMatchObject({ checks: 5 });
    expect(bank.terms).toEqual(CARPALS);
    for (const term of CARPALS) expect(bank.checks.filter((c) => c.targetId === term).map((c) => c.kind).sort()).toEqual(["locate", "point"]);
    expect(bank.size).toBe(3);
    expect(lessonProblems(hand)).toEqual([]);
  });

  it("練習に英語の問題・教えていない語を入れると検査で落ちる", () => {
    const bad = { ...hand, practiceBank: { ...bank, terms: [...bank.terms, "radius"], checks: [...bank.checks, { ...bank.checks[0], id: "p-x", lang: "en" as const }] } };
    const problems = lessonProblems(bad).join("\n");
    expect(problems).toContain("練習に英語の問題は入れない");
    expect(problems).toContain("練習の語に名前→模型と模型→名前の両方が無い: radius");
  });
});

describe("D3 練習の問題の選び方", () => {
  it("1回は3問で同じ語は出さない。続けると8語みな出て、まだ出していない語があれば毎回1つは入る", () => {
    let p = newProgress(hand, new Date(at(0)));
    const seen = new Set<string>();
    for (let n = 0; n < 6; n++) {
      const before = new Set(seen);
      const result = round(p, n);
      p = result.p;
      const terms = result.checks.map((c) => c.targetId);
      expect(terms.length).toBeLessThanOrEqual(3);
      expect(new Set(terms).size).toBe(terms.length);
      if (CARPALS.some((t) => !before.has(t))) expect(terms.some((t) => !before.has(t))).toBe(true);
      for (const t of terms) seen.add(t);
    }
    expect([...seen].sort()).toEqual([...CARPALS].sort());
  });

  it("まちがえ続けても新しい語が出る（迷った語は1枠だけ）", () => {
    let p = newProgress(hand, new Date(at(0)));
    const seen = new Set<string>();
    for (let n = 0; n < 8; n++) {
      const result = round(p, n, () => "wrong");
      p = result.p;
      for (const c of result.checks) seen.add(c.targetId);
    }
    expect(seen.size).toBe(8);
  });

  it("初回に模型→名前で問うた舟状骨は、練習では名前→模型を先に。迷った問題は同じ向きで出し直す", () => {
    let p = newProgress(hand, new Date(at(0)));
    p = answer(p, hand.checks[0], { ...attempt("correct", at(0)) }, false).progress;
    const first = pickBankChecks(hand, p).checks.find((c) => c.targetId === "scaphoid");
    expect(first?.kind).toBe("point");
    const lunate = bank.checks.find((c) => c.id === "p-lunate-locate")!;
    p = answerBank(hand, p, lunate, attempt("wrong", at(1)));
    const again = pickBankChecks(hand, p).checks;
    expect(again[0].id).toBe("p-lunate-locate");
  });

  it("8語とも両方の向きを自力で確かめたら done（自由に練習）。候補はいつも3問", () => {
    let p = newProgress(hand, new Date(at(0)));
    for (const [i, check] of bank.checks.entries()) p = answerBank(hand, p, check, attempt("correct", at(i)));
    const picked = pickBankChecks(hand, p);
    expect(picked.done).toBe(true);
    expect(picked.checks).toHaveLength(3);
  });

  it("読み直しても同じ問題の続きから。答えた問題は done に1回だけ", () => {
    let p = newProgress(hand, new Date(at(0)));
    const started = startBank(hand, p, new Date(at(1)));
    p = answerBank(hand, started.progress, started.checks[0], attempt("correct", at(2)));
    p = answerBank(hand, p, started.checks[0], attempt("correct", at(3)));
    const back = parseProgress(JSON.parse(JSON.stringify(p)), hand, new Date(at(4)))!;
    const resumed = startBank(hand, back, new Date(at(5)));
    expect(resumed.checks.map((c) => c.id)).toEqual(started.checks.map((c) => c.id));
    expect(bankRecord(hand, back).current?.done).toEqual([started.checks[0].id]);
    expect(bankRecord(hand, back).results[started.checks[0].id].tries).toBe(2);
  });

  it("練習の向きは答えた回数で回し、直前と同じ向きは続けない", () => {
    const check = bank.checks.find((c) => c.id === "p-scaphoid-point")!;
    const views = [check.view, ...check.practiceViews];
    expect(bankView(check, undefined)).toBe(views[0]);
    const r = { ...attempt("correct", at(0)), view: views[1], tries: 1, everSelf: true };
    expect(bankView(check, r)).not.toBe(views[1]);
  });
});

describe("D 位置の確認の数（名前→模型の自力の正解だけ）", () => {
  it("英語・名前を選ぶ問題の正解では増えない。名前→模型の自力の正解で増える。ヒントありは数えない", () => {
    let p = newProgress(hand, new Date(at(0)));
    p = answer(p, hand.checks.find((c) => c.id === "c-hamate")!, attempt("correct", at(1)), false).progress;
    p = answer(p, hand.checks.find((c) => c.id === "c-capitate")!, attempt("correct", at(2)), false).progress;
    p = answerBank(hand, p, bank.checks.find((c) => c.id === "p-lunate-locate")!, attempt("correct", at(3)));
    p = answerBank(hand, p, bank.checks.find((c) => c.id === "p-pisiform-point")!, attempt("correct", at(4), true));
    expect(bankConfirmed(hand, p)).toEqual([]);
    p = answerBank(hand, p, bank.checks.find((c) => c.id === "p-hamate-point")!, attempt("correct", at(5)));
    expect(bankConfirmed(hand, p)).toEqual(["hamate"]);
  });
});

describe("D4 記録の境界と前からの記録", () => {
  beforeEach(async () => {
    await Promise.all([db.learned.clear(), db.schedules.clear(), db.reviewEvents.clear(), db.settings.clear()]);
    preferences.mode = "detail";
    preferences.course = "free";
    preferences.studyFacets = ["locate", "point", "ja2en", "en2ja"];
  });

  it("追加練習の答えは通常の記録・初回の答え・目印の記録に触れない", async () => {
    await commitAnswer(hand, hand.checks[0], attempt("wrong", at(0)));
    const events = await db.reviewEvents.count();
    const before = (await loadProgress(hand))!;
    for (const [i, check] of bank.checks.slice(0, 6).entries()) await commitBankAnswer(hand, check, attempt("correct", at(i + 1)));
    expect(await db.reviewEvents.count()).toBe(events);
    expect(await db.learned.count()).toBe(before ? await db.learned.count() : 0);
    const after = (await loadProgress(hand))!;
    expect(after.firstResults).toEqual(before.firstResults);
    expect(after.practiceResults).toEqual(before.practiceResults);
    expect(after.terms).toEqual(before.terms);
    expect(Object.keys(bankRecord(hand, after).results)).toHaveLength(6);
  });

  it("前からの記録（bank の無い記録）は、初回の結果・再開位置・見本・終えた日時をそのまま読み、練習は空", async () => {
    const old = {
      ...newProgress(hand, new Date(at(0))), currentStepId: "recall", currentCheckId: "c-hamate", visitedStepIds: ["hand", "proximal", "recall"],
      firstResults: { "c-scaphoid": { outcome: "sample", assisted: false, at: at(0), registered: false } }, completedAt: at(1),
    } as Record<string, unknown>;
    delete old.bank;
    await db.settings.put({ key: progressKey(hand.id), value: old, updatedAt: at(1) });
    const p = (await loadProgress(hand))!;
    expect(p).toMatchObject({ currentStepId: "recall", currentCheckId: "c-hamate", completedAt: at(1) });
    expect(p.firstResults["c-scaphoid"].outcome).toBe("sample");
    expect(bankRecord(hand, p)).toEqual({ results: {}, current: null });
  });

  it("形の合わない練習の記録・消えた問題は捨てる", () => {
    const value = { ...newProgress(hand, new Date(at(0))), bank: { carpals: { results: { gone: { outcome: "correct", at: at(0), tries: 1 }, "p-lunate-point": { outcome: "maybe", at: at(0), tries: 1 } }, current: { ids: ["gone"], done: [], startedAt: at(0) } } } };
    const p = parseProgress(value, hand, new Date(at(1)))!;
    expect(bankRecord(hand, p)).toEqual({ results: {}, current: null });
  });
});

describe("C1 選んだ骨へ寄る", () => {
  it("まわりを映す球は骨の 2.4 倍・4cm 以上", () => {
    expect(nearSphere({ center: [0, 0, 0], radius: 0.016 }).radius).toBeCloseTo(0.04);
    expect(nearSphere({ center: [0, 0, 0], radius: 0.042 }).radius).toBeCloseTo(0.1008);
  });

  it("全身を映しているときは寄る。手根骨に寄っているときは、有頭骨を選んでもカメラを動かさない", () => {
    const capitate = { center: [-0.256, 0.793, 0.119] as [number, number, number], radius: 0.016 };
    expect(zoomNeeded({ target: [0, 0.9, 0], radius: 0.9 }, capitate)).toBe(true);
    expect(zoomNeeded({ target: [-0.257, 0.796, 0.124], radius: 0.06 }, capitate)).toBe(false);
    // 映す範囲の外の骨には寄る
    expect(zoomNeeded({ target: [0, 1.5, 0.1], radius: 0.06 }, capitate)).toBe(true);
  });
});

describe("D3-5 入口の前回の見直しは、全授業の候補から選ぶ", () => {
  it("目次で先の授業より、迷ったまま・前に答えた日の古い授業を先に", () => {
    const scapula = scapulaJson as unknown as Lesson;
    const term = (lastSelf: boolean, day: string) => ({ firstCheckedAt: day, lastPracticedAt: day, lastSelf, confirmedLater: false });
    const first = { lesson: scapula, progress: { ...newProgress(scapula, new Date(at(0))), terms: { "spine-of-scapula": term(true, "2026-12-10T00:00:00Z") } }, checks: [scapula.checks[0]] };
    const later = { lesson: hand, progress: { ...newProgress(hand, new Date(at(0))), terms: { scaphoid: term(false, "2026-12-12T00:00:00Z") } }, checks: [hand.checks[0]] };
    expect(pickRecheck([first, later])?.lesson.id).toBe("hand");
    expect(pickRecheck([{ ...first, checks: [] }])).toBeNull();
  });
});
