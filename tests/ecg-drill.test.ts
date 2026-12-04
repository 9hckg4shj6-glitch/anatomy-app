import "fake-indexeddb/auto";
import {
  answerDrill, DRILL_COUNT, drillChoices, drillPool, DrillSession, emptyRecord, loadDrill, pickSpec, RETRY_AFTER, saveDrill, topConfusions, weightOf,
} from "../src/ecg-drill";
import { LIVE_SPECS, liveSpecById } from "../src/ecg-live";

/** 心電図モニターの「名前を当てる練習」（#/ecg/drill、docs/心電図の追加.md） */

/** 決まった並びの乱数（mulberry32） */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const spec = (id: string) => liveSpecById.get(id)!;

describe("出す見本", () => {
  it("やさしく は大事な 14（どのまとまりからも）、くわしく は全部", () => {
    const easy = drillPool(false);
    expect(easy).toHaveLength(14);
    expect(new Set(easy.map((s) => s.group))).toEqual(new Set(["rate", "conduction", "ischemia", "lethal"]));
    expect(drillPool(true)).toHaveLength(LIVE_SPECS.length);
  });

  it("4択の名前（sub）はどれも別で、見分ける決め手がある", () => {
    expect(new Set(LIVE_SPECS.map((s) => s.sub)).size).toBe(LIVE_SPECS.length);
    for (const s of LIVE_SPECS) expect(s.rule, s.id).toMatch(/ → .+/);
  });
});

describe("4択", () => {
  it("正しい名前が answer の所にあり、4つとも別。同じまとまりのものが入る", () => {
    for (const detail of [false, true]) {
      const pool = drillPool(detail);
      for (const [i, s] of pool.entries()) {
        const { choices, answer } = drillChoices(seeded(i + 1), s, pool, emptyRecord());
        expect(choices).toHaveLength(4);
        expect(choices[answer]).toBe(s);
        expect(new Set(choices.map((c) => c.id)).size).toBe(4);
        const near = pool.filter((x) => x.group === s.group && x !== s);
        if (near.length) expect(choices.some((c) => c !== s && c.group === s.group), s.id).toBe(true);
      }
    }
  });

  it("前に取りちがえた見本は、まとまりが別でも選択肢に入る", () => {
    const pool = drillPool(false);
    let record = emptyRecord();
    record = answerDrill(record, spec("vt"), spec("sinus-tachycardia"));
    for (let seed = 1; seed <= 20; seed++) {
      const { choices } = drillChoices(seeded(seed), spec("vt"), pool, record);
      expect(choices.map((c) => c.id)).toContain("sinus-tachycardia");
    }
  });
});

describe("出し方", () => {
  it("1回の中で、もう一度の分を除けば同じ見本を出さず、続けて同じまとまりも出さない", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const rng = seeded(seed);
      const session = new DrillSession(drillPool(false));
      const order: string[] = [];
      while (!session.done) {
        const { spec: s, retry } = session.next(rng, emptyRecord());
        expect(retry).toBe(false);
        order.push(s.id);
        session.answer(s, s, retry);
      }
      expect(order).toHaveLength(DRILL_COUNT);
      expect(new Set(order).size, order.join(",")).toBe(DRILL_COUNT);
      for (let i = 1; i < order.length; i++) expect(spec(order[i]).group, order.join(",")).not.toBe(spec(order[i - 1]).group);
    }
  });

  it("まちがえた見本は RETRY_AFTER 問あとに1回だけもう一度出る", () => {
    const rng = seeded(7);
    const session = new DrillSession(drillPool(false));
    const first = session.next(rng, emptyRecord());
    const wrong = drillPool(false).find((s) => s !== first.spec)!;
    expect(session.answer(first.spec, wrong, first.retry)).toBe(false);
    const later: { id: string; retry: boolean }[] = [];
    while (!session.done) {
      const q = session.next(rng, emptyRecord());
      later.push({ id: q.spec.id, retry: q.retry });
      // もう一度もまちがえる（それでも、もう一度は1回だけ）
      session.answer(q.spec, q.spec.id === first.spec.id ? wrong : q.spec, q.retry);
    }
    const again = later.findIndex((q) => q.id === first.spec.id);
    expect(again).toBe(RETRY_AFTER - 1);
    expect(later[again].retry).toBe(true);
    expect(later.filter((q) => q.id === first.spec.id)).toHaveLength(1);
    expect(session.results).toHaveLength(DRILL_COUNT);
    expect(session.right).toBe(DRILL_COUNT - 2);
  });

  it("まちがえやすい見本ほど出やすく、3回続けて当たっている見本は出にくい", () => {
    expect(weightOf(undefined)).toBe(3);
    const missed = { seen: 4, right: 1, streak: 0, last: null };
    const learned = { seen: 4, right: 4, streak: 4, last: null };
    expect(weightOf(missed)).toBeGreaterThan(weightOf(undefined));
    expect(weightOf(learned)).toBeLessThan(1);
    // 記録で出やすさが変わる（同じ乱数で数える）
    const pool = drillPool(false);
    let record = emptyRecord();
    for (const s of pool) record = answerDrill(record, s, s);
    for (let i = 0; i < 3; i++) record = answerDrill(record, spec("wenckebach"), spec("first-degree-av-block"));
    const rng = seeded(3);
    let hits = 0;
    for (let i = 0; i < 2000; i++) if (pickSpec(rng, pool, record, []).id === "wenckebach") hits++;
    expect(hits / 2000).toBeGreaterThan(2 / pool.length);
  });
});

describe("記録", () => {
  it("答えを数え、取りちがえの組を残す（続けて当たった数はまちがえると 0）", () => {
    let record = emptyRecord();
    record = answerDrill(record, spec("vf"), spec("vf"));
    record = answerDrill(record, spec("vf"), spec("vf"));
    expect(record.items.vf).toMatchObject({ seen: 2, right: 2, streak: 2 });
    record = answerDrill(record, spec("vf"), spec("asystole"));
    record = answerDrill(record, spec("vt"), spec("vf"));
    record = answerDrill(record, spec("vt"), spec("vf"));
    expect(record.items.vf).toMatchObject({ seen: 3, right: 2, streak: 0 });
    expect(record.confusions).toEqual({ "vf>asystole": 1, "vt>vf": 2 });
    const top = topConfusions(record);
    expect(top.map((x) => [x.spec.id, x.chosen.id, x.count])).toEqual([["vt", "vf", 2], ["vf", "asystole", 1]]);
  });

  it("この端末に保存して読み直せる（同期する settings に入る）", async () => {
    expect(await loadDrill()).toEqual(emptyRecord());
    const record = answerDrill(emptyRecord(), spec("psvt"), spec("sinus-tachycardia"));
    await saveDrill(record);
    expect(await loadDrill()).toEqual(record);
  });
});
