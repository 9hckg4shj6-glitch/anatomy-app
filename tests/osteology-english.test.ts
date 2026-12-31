import fs from "node:fs";
import path from "node:path";
import englishJson from "../content/osteology/english.json";
import { termById } from "../src/content";
import { isDeviceSetting } from "../src/db";
import { catalog, loadLesson } from "../src/osteology/catalog";
import {
  addDays, allTerms, askAgain, choicesFor, dayKey, deckById, decks, dueTerms, emptyRecord, ENGLISH_KEY, freshTerms, glossOf, INTERVALS, isBuilt, itemOf, kindFor, KINDS, knownCount,
  lessonTerms, likeness, missedQuestions, parseRecord, pickPairs, pickRound, pieces, planSession, recordAnswer, shelves, shownName, STAGE_KNOWN, STAGE_MAX, stageOf, tilesFor,
  type Can, type EnRecord,
} from "../src/osteology/english";
import { guideGroups } from "../src/osteology/guide";
import { canLook, placeOf } from "../src/ui/osteology-places";

/** くり返し同じ並びになる乱数（テスト用） */
function seeded(seed: number): () => number {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

const at = (day: number) => new Date(2027, 0, day, 10);
const every: Can = { listen: true, look: () => true };
const nothing: Can = { listen: false, look: () => false };

// 日英クイズ（#/osteology/english。docs/骨学の学習.md の「日英クイズ」）
describe("日英クイズの単語帳", () => {
  it("どの語も1つの単語帳にだけあり、共通の語か名前の部品。骨の名前は骨の説明の一覧と同じ", () => {
    const all = decks.flatMap((deck) => deck.terms);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((id) => !itemOf(id))).toEqual([]);
    expect(allTerms()).toEqual(all);
    for (const group of guideGroups) expect(deckById(group.id)?.terms).toEqual(group.bones);
    for (const deck of decks) {
      expect(shelves.some((shelf) => shelf.id === deck.shelf), deck.id).toBe(true);
      expect(deck.terms.length, deck.id).toBeGreaterThanOrEqual(5);
      expect(deck.terms.length, deck.id).toBeLessThanOrEqual(18);
    }
    expect(new Set(decks.map((deck) => deck.id)).size).toBe(decks.length);
  });

  it("レッスンで名前を教える骨・部位・関節は、みな単語帳にある（筋と、番号で呼ぶ椎骨・肋骨は除く）", () => {
    const all = new Set(allTerms());
    const medical = JSON.parse(fs.readFileSync(path.resolve(__dirname, "osteology-medical-terms.json"), "utf8")) as string[];
    const taught = new Set([...catalog.flatMap((entry) => [...entry.targetIds, ...(entry.names ?? [])]), ...medical]);
    const numbered = /^第\d+(肋骨|頚椎|胸椎|腰椎|中手骨)$/;
    const missing = [...taught].filter((id) => {
      const term = termById.get(id);
      return term && ["skeletal", "joints"].includes(term.system) && !all.has(id) && !numbered.test(term.ja);
    });
    expect(missing).toEqual(["sesamoid-bones-of-foot"]);
  });

  it("英語の名前の単語には、みな意味がある。名前の部品は、例の名前に入っている", () => {
    for (const id of allTerms()) {
      const item = itemOf(id)!;
      const words = item.en.split(/\s+/).filter((word) => !["of", "for"].includes(word));
      if (item.en.includes(" ")) expect(glossOf(item).map(({ word }) => word), id).toEqual(words);
      if (!item.part) continue;
      expect(item.part.instances.length, id).toBeGreaterThan(0);
      for (const example of item.part.instances) {
        const other = itemOf(example)!;
        const names = [item.en, ...item.enAlt];
        expect(names.some((name) => other.en.toLowerCase().includes(name)), `${id} ${other.en}`).toBe(true);
        expect(other.ja, id).toContain(item.ja);
      }
    }
    expect(Object.values(englishJson.words).every((meaning) => meaning)).toBe(true);
  });

  it("レッスンで出た語だけの単語帳を開ける。語の無いレッスン・知らない ID は開かない", () => {
    expect(lessonTerms("scapula-basics").length).toBeGreaterThan(2);
    expect(deckById("lesson-scapula-basics")?.terms).toEqual(lessonTerms("scapula-basics"));
    expect(deckById("lesson-first-steps")).toBeUndefined();
    expect(deckById("lesson-nothing")).toBeUndefined();
    expect(deckById("nothing")).toBeUndefined();
  });

  it("部位と関節・靱帯は、どれも3Dで見せる所がある", async () => {
    const bad: string[] = [];
    for (const id of allTerms()) {
      const place = await placeOf(id);
      if (!place) { bad.push(id); continue; }
      const { state, exact } = place;
      if (exact && !state.glow.includes(itemOf(id)!.part?.instances[0] ?? id)) bad.push(`${id}: 光らない`);
      if (canLook(id) && !exact && itemOf(id) && termById.get(id)?.of) bad.push(`${id}: 1つだけ光らない`);
    }
    expect(bad).toEqual([]);
    for (const lessonId of Object.values(englishJson.lessons)) expect((await loadLesson(lessonId)).problems).toEqual([]);
  });
});

describe("日英クイズの問題", () => {
  it("どの語も、名前のちがう4つの選択肢（正解は1つ）が作れ、別名でも正しく読める語は入らない", { timeout: 20_000 }, () => {
    const random = seeded(7);
    for (const id of allTerms()) {
      const item = itemOf(id)!;
      for (const kind of ["en2ja", "ja2en"] as const) {
        const ids = choicesFor({ id, kind }, random);
        expect(ids, id).toHaveLength(4);
        expect(ids.filter((other) => other === id)).toHaveLength(1);
        expect(new Set(ids.map((other) => shownName(itemOf(other)!, kind))).size, id).toBe(4);
        const own = [item.ja, item.en, ...item.jaAlt, ...item.enAlt].map((name) => name.toLowerCase());
        for (const other of ids.filter((o) => o !== id).map((o) => itemOf(o)!)) {
          expect([other.ja, other.en, ...other.jaAlt, ...other.enAlt].filter((name) => own.includes(name.toLowerCase())), `${id} ${other.id}`).toEqual([]);
        }
      }
    }
  });

  it("名前の似た語をまちがいの選択肢に先に出す", () => {
    const still = () => 0;
    expect(choicesFor({ id: "metacarpals", kind: "ja2en" }, still)).toContain("metatarsals");
    expect(choicesFor({ id: "scaphoid", kind: "en2ja" }, still)).toContain("navicular");
    expect(choicesFor({ id: "trapezium", kind: "look" }, still)).toContain("trapezoid");
    expect(choicesFor({ id: "greater-tubercle", kind: "ja2en" }, still)).toContain("lesser-tubercle");
    expect(choicesFor({ id: "anterior-superior-iliac-spine", kind: "ja2en" }, still)).toContain("anterior-inferior-iliac-spine");
    expect(likeness("metacarpals", "metatarsals")).toBeGreaterThan(likeness("metacarpals", "femur"));
    expect(likeness("", "femur")).toBe(0);
  });

  it("組み立てる問題: 札をつなぐと正しい名前になり、まぎらわしい札が2枚以上。分けられない名前には出さない", () => {
    const random = seeded(11);
    let count = 0;
    for (const id of allTerms()) {
      const item = itemOf(id)!;
      const answer = pieces(item);
      if (!answer) { expect(item.en.includes(" "), id).toBe(false); continue; }
      count++;
      expect(isBuilt(item, answer), id).toBe(true);
      const tiles = tilesFor(item, random);
      const rest = [...tiles];
      for (const piece of answer) { expect(rest, id).toContain(piece); rest.splice(rest.indexOf(piece), 1); }
      expect(rest.length, id).toBeGreaterThanOrEqual(2);
      expect(tiles.length, id).toBeLessThanOrEqual(11);
      // まぎらわしい札は、正解の札とも、ほかの札とも同じ字にならない
      expect(new Set([...answer, ...rest].map((tile) => tile.toLowerCase())).size).toBe(new Set(answer.map((tile) => tile.toLowerCase())).size + rest.length);
    }
    expect(count).toBeGreaterThan(400);
    const spine = itemOf("anterior-superior-iliac-spine")!;
    expect(isBuilt(spine, ["superior", "anterior", "iliac", "spine"])).toBe(false);
    expect(isBuilt(spine, [])).toBe(false);
    expect(tilesFor(spine, random)).toEqual(expect.arrayContaining(["posterior", "inferior"]));
    expect(pieces(itemOf("femur")!)).toBeNull();
  });

  it("段が上がるほど手がかりの少ない問い方に。使えない問い方は 日→英 に替える", () => {
    const item = itemOf("mastoid-process")!;
    expect([0, 1, 2, 3, 4].map((stage) => kindFor(item, stage, every))).toEqual(["en2ja", "ja2en", "listen", "build", "look"]);
    expect([2, 4].map((stage) => kindFor(item, stage, nothing))).toEqual(["ja2en", "ja2en"]);
    expect(kindFor(itemOf("femur")!, 3, every)).toBe("ja2en");
  });
});

describe("日英クイズの記録と、出す日", () => {
  it("会った次の日から、正解するたびに間がのびる。別の日に3回思い出せたら「覚えた」", () => {
    const q = { id: "femur", kind: "ja2en" as const };
    let record = recordAnswer(emptyRecord(), q, true, at(1));
    expect(record.terms.femur).toMatchObject({ stage: 1, due: "2027-01-02" });
    // 同じ日・予定の前に何度正解しても上がらない
    expect(recordAnswer(record, q, true, at(1)).terms.femur).toMatchObject({ stage: 1, due: "2027-01-02" });
    let day = dayKey(at(1));
    for (let stage = 2; stage <= STAGE_MAX; stage++) {
      day = record.terms.femur.due!;
      record = recordAnswer(record, q, true, new Date(`${day}T09:00:00`));
      expect(record.terms.femur).toMatchObject({ stage, due: addDays(day, INTERVALS[stage]) });
      expect(knownCount(record, ["femur"])).toBe(stage >= STAGE_KNOWN ? 1 : 0);
    }
    day = record.terms.femur.due!;
    expect(recordAnswer(record, q, true, new Date(`${day}T09:00:00`)).terms.femur).toMatchObject({ stage: STAGE_MAX, due: addDays(day, INTERVALS[STAGE_MAX + 1]) });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("まちがえたら2つ下げて次の日に。同じ日に下げるのは1回だけ、会ったより下にはしない。元の記録は変えない", () => {
    const q = { id: "femur", kind: "build" as const };
    const start: EnRecord = { v: 1, terms: { femur: { build: { right: 3, wrong: 0, last: "correct", at: at(1).toISOString() }, stage: 5, due: "2027-01-05" } } };
    const once = recordAnswer(start, q, false, at(5));
    expect(once.terms.femur).toMatchObject({ stage: 3, due: "2027-01-06", build: { right: 3, wrong: 1, last: "wrong" } });
    expect(recordAnswer(once, q, false, at(5)).terms.femur.stage).toBe(3);
    expect(recordAnswer(once, q, true, at(5)).terms.femur).toMatchObject({ stage: 3, due: "2027-01-06" });
    expect(recordAnswer(recordAnswer(once, q, false, at(6)), q, false, at(7)).terms.femur.stage).toBe(1);
    expect(start.terms.femur.stage).toBe(5);
    expect(missedQuestions(once, ["femur", "tibia"])).toEqual([q]);
  });

  it("今日の分: 復習を先に10語まで、空きに新しい語を5語まで。新しい語は 英→日 のあとで 日→英", () => {
    const fresh = freshTerms(emptyRecord());
    expect(fresh.slice(0, 7)).toEqual(decks[0].terms);
    const first = planSession(emptyRecord(), [], fresh, every, seeded(2));
    expect(first.meet).toEqual(fresh.slice(0, 5));
    expect(first.questions).toHaveLength(10);
    for (const id of first.meet) {
      const mine = first.questions.flatMap((q, i) => (q.id === id ? [[q.kind, i] as const] : []));
      expect(mine.map(([kind]) => kind)).toEqual(["en2ja", "ja2en"]);
      expect(mine[1][1] - mine[0][1]).toBeGreaterThan(1);
    }
    let record = emptyRecord();
    for (const id of guideGroups[1].bones) record = recordAnswer(record, { id, kind: "en2ja" }, true, at(1));
    expect(dueTerms(record, allTerms(), "2027-01-01")).toEqual([]);
    const due = dueTerms(record, allTerms(), "2027-01-02");
    expect(due).toHaveLength(guideGroups[1].bones.length);
    const full = planSession(record, due, freshTerms(record), every, seeded(3));
    expect(full.meet).toEqual([]);
    expect(full.questions).toHaveLength(10);
    const some = planSession(record, due.slice(0, 7), freshTerms(record), every, seeded(3));
    expect(some.meet).toHaveLength(3);
    expect(some.questions).toHaveLength(13);
    expect(planSession(record, [], [], every)).toEqual({ meet: [], questions: [] });
  });

  it("新しい語は、選んだ単語帳から。終わっていれば次の単語帳、最後まで行ったら初めへ", () => {
    let record = emptyRecord();
    expect(freshTerms(record, "mark-arm")[0]).toBe("spine-of-scapula");
    for (const id of deckById("mark-arm")!.terms) record = recordAnswer(record, { id, kind: "en2ja" }, true, at(1));
    expect(freshTerms(record, "mark-arm")[0]).toBe(deckById("mark-pelvis")!.terms[0]);
    expect(freshTerms(record, "mark-arm").at(-1)).toBe(deckById("mark-trunk")!.terms.at(-1));
    expect(freshTerms(record, "nothing")[0]).toBe("skull");
  });

  it("まちがえた語は、同じ回の中で3問あとにもう一度（残りが少なければ最後に）。組み立てる・聞く・3Dは 日→英 で", () => {
    const rest = ["a", "b", "c", "d"].map((id) => ({ id, kind: "ja2en" as const }));
    expect(askAgain(rest, { id: "x", kind: "build" })[3]).toEqual({ id: "x", kind: "ja2en", again: true });
    expect(askAgain(rest.slice(0, 1), { id: "x", kind: "en2ja" })).toEqual([rest[0], { id: "x", kind: "en2ja", again: true }]);
  });

  it("自分で選ぶ練習: まちがえたまま → まだ答えていない → 正解した（前に答えた順）。使えない問い方の語は出さない", () => {
    const ids = deckById("hand")!.terms;
    let record = recordAnswer(emptyRecord(), { id: "lunate", kind: "ja2en" }, false, at(1));
    record = recordAnswer(record, { id: "capitate", kind: "ja2en" }, true, at(2));
    for (const id of ids.filter((other) => other !== "lunate" && other !== "capitate")) record = recordAnswer(record, { id, kind: "ja2en" }, true, at(5));
    expect(pickRound(record, ids, "ja2en", 2, every, seeded(3)).map((q) => q.id).sort()).toEqual(["capitate", "lunate"]);
    expect(new Set(pickRound(record, ids, "mix", 10, every, seeded(4)).map((q) => q.id)).size).toBe(10);
    expect(pickRound(record, ids, "mix", "all", nothing, seeded(5)).every((q) => q.kind !== "listen" && q.kind !== "look")).toBe(true);
    expect(pickRound(record, ["femur", "carpal-bones"], "build", "all", every).map((q) => q.id)).toEqual(["carpal-bones"]);
  });

  it("ペア合わせの1面は、日本語も英語も重ならない", () => {
    for (const deck of decks) {
      const ids = pickPairs(deck.terms, 5, seeded(1));
      expect(ids, deck.id).toHaveLength(5);
      expect(new Set(ids.map((id) => itemOf(id)!.ja)).size).toBe(5);
      expect(new Set(ids.map((id) => itemOf(id)!.en)).size).toBe(5);
    }
  });

  it("保存した記録を読む。前の形（4択だけのクイズ）の記録は「会った」から始める。崩れた所は捨てる", () => {
    const good = { ...recordAnswer(emptyRecord(), { id: "femur", kind: "listen" }, true, at(1)), deck: "hand", last: { mode: "mix", size: "all" }, quick: true };
    expect(parseRecord(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseRecord(null)).toEqual(emptyRecord());
    expect(parseRecord("x")).toEqual(emptyRecord());
    const old = parseRecord({ v: 1, terms: { femur: { ja2en: { right: 2, wrong: 1, last: "correct", at: new Date(2026, 11, 20, 12).toISOString() } } }, last: { range: "hand", mode: "mix", size: 10 } });
    expect(old.terms.femur).toMatchObject({ stage: 1, due: "2026-12-21", ja2en: { right: 2, wrong: 1 } });
    expect(old.last).toEqual({ mode: "mix", size: 10 });
    const broken = parseRecord({ terms: { femur: { ja2en: { right: "2", wrong: 0, last: "correct", at: "" }, en2ja: { right: 1, wrong: 0, last: "correct", at: "a" }, stage: 99, due: "x" }, tibia: 3, ulna: {} }, last: { mode: "moon", size: 10 }, deck: "moon" });
    expect(Object.keys(broken.terms)).toEqual(["femur"]);
    expect(broken.terms.femur.ja2en).toBeUndefined();
    expect(stageOf(broken, "femur")).toBe(1);
    expect(broken.last).toBeUndefined();
    expect(broken.deck).toBeUndefined();
    expect(KINDS).toHaveLength(5);
  });

  it("記録はこの端末だけの設定で、学んだ語・復習の予定・解いた記録には触れない", () => {
    expect(isDeviceSetting(ENGLISH_KEY)).toBe(true);
    const root = path.resolve(__dirname, "..");
    for (const file of ["src/ui/osteology-english.ts", "src/ui/osteology-places.ts", "src/osteology/english.ts"]) {
      const text = fs.readFileSync(path.join(root, file), "utf8");
      expect(text).not.toMatch(/db\.(learned|schedules|reviewEvents)|putReview|recordReview|commitAnswer|osteology\/progress/);
    }
  });
});
