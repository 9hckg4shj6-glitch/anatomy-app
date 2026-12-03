import fs from "node:fs";
import { termById } from "../src/content";
import {
  BEAT_SPANS, beatPeriod, beatSpans, CHEST_LEADS, cycleU, dot, electrodeQuestion, leadAxis, LEADS, LIMB_LEADS, markRange, medianLeadAt, rrIntervals, vectorAt,
  vectorQuestion, windowTime, type EcgRecord, type Electrodes, type Lead,
} from "../src/ecg";
import { ECG_EXAMPLES, ECG_GROUPS, exampleQuestion, fillMeasures, VECTOR_EXAMPLES } from "../src/ecg-examples";
import { spanAt } from "../src/motions";

/** 心電図（docs/心電図.md）: 実際の 12誘導のデータ・電極の位置・電気の向き・見本の説明 */

const record = (id: string) => JSON.parse(fs.readFileSync(`public/ecg/records/${id}.json`, "utf8")) as EcgRecord;
const electrodes = JSON.parse(fs.readFileSync("public/ecg/electrodes.json", "utf8")) as Electrodes;
const seeded = (seed = 11) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const deg = (r: number) => (r * 180) / Math.PI;
const corr = (a: number[], b: number[]) => {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
};

describe("見本のデータ（PTB-XL の実際の 12誘導）", () => {
  it("どの見本にも、10 秒の 12誘導・拍・代表の1拍・計測値と、一覧の小さい絵がある", () => {
    const thumbs = JSON.parse(fs.readFileSync("public/ecg/thumbs.json", "utf8")) as Record<string, number[]>;
    for (const example of ECG_EXAMPLES) {
      const r = record(example.id);
      expect(r.leads).toHaveLength(12);
      for (const lead of r.leads) expect(lead).toHaveLength(10 * r.fs);
      expect(r.beats.length).toBeGreaterThan(4);
      expect(r.median.xyz).toHaveLength(3);
      expect(r.median.leads).toHaveLength(12);
      expect(r.measures.hr).toBeGreaterThan(30);
      expect(thumbs[example.id]?.length).toBe(500);
    }
  });

  it("まとまりと名前がそろい、図鑑の語はみなある", () => {
    const groups = new Set(ECG_GROUPS.map((g) => g.id));
    expect(new Set(ECG_EXAMPLES.map((e) => e.id)).size).toBe(ECG_EXAMPLES.length);
    for (const example of ECG_EXAMPLES) {
      expect(groups.has(example.group)).toBe(true);
      for (const id of [...example.where.terms, ...example.where.highlight]) expect(termById.has(id), `${example.id} の ${id}`).toBe(true);
      expect(example.points.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("説明の {pr} などは、その記録の計測値で埋まる（測れない値を使っていない）", () => {
    for (const example of ECG_EXAMPLES) {
      const r = record(example.id);
      for (const text of [...example.look, ...example.marks.map((m) => m.label)]) {
        const filled = fillMeasures(text, r.measures as unknown as Record<string, number | null>);
        expect(filled, `${example.id}: ${text}`).not.toContain("—");
        expect(filled).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("計測値が見本の説明と合う（正常値の外れ方が教科書どおり）", () => {
    const m = (id: string) => record(id).measures;
    expect(m("normal").pr).toBeGreaterThanOrEqual(120);
    expect(m("normal").pr).toBeLessThanOrEqual(200);
    expect(m("normal").qrs).toBeLessThan(110);
    expect(m("sinus-tachycardia").hr).toBeGreaterThan(100);
    expect(m("sinus-bradycardia").hr).toBeLessThan(60);
    expect(m("first-degree-av-block").pr).toBeGreaterThan(200);
    expect(m("wpw").pr).toBeLessThan(120);
    for (const id of ["rbbb", "lbbb", "wpw"]) expect(m(id).qrs).toBeGreaterThanOrEqual(120);
    expect(m("lafb").axis).toBeLessThan(-45);
    expect(m("atrial-flutter").atrial).toBeGreaterThan(220);
    expect(m("atrial-flutter").atrial! / m("atrial-flutter").hr!).toBeCloseTo(4, 0);
    expect(m("complete-av-block").atrial).toBeGreaterThan(m("complete-av-block").hr! * 1.5);
    // 左室肥大: SV1＋RV5 ≥ 3.5 mV（説明の「約 6.4 mV」）
    const lvh = record("lvh");
    const v1 = Math.min(...lvh.median.leads[LEADS.indexOf("V1")]) * lvh.unit;
    const v5 = Math.max(...lvh.median.leads[LEADS.indexOf("V5")]) * lvh.unit;
    expect(-v1 + v5).toBeGreaterThan(3.5);
    expect(-v1 + v5).toBeCloseTo(6.4, 0);
  });

  it("心房細動は RR がばらばら、洞調律の見本はそろっている", () => {
    const spread = (id: string) => {
      const rr = rrIntervals(record(id));
      const mean = rr.reduce((s, v) => s + v, 0) / rr.length;
      return Math.sqrt(rr.reduce((s, v) => s + (v - mean) ** 2, 0) / rr.length) / mean;
    };
    expect(spread("atrial-fibrillation")).toBeGreaterThan(0.12);
    expect(spread("normal")).toBeLessThan(0.05);
  });

  it("心室期外収縮（2段脈）は、形のちがう拍が1拍おき。完全房室ブロックの P 波は心房の拍数の間隔で並ぶ", () => {
    const kinds = record("pvc").beats.map(([, k]) => k);
    for (let i = 1; i < kinds.length - 1; i++) expect(kinds[i]).not.toBe(kinds[i - 1]);
    const avb = record("complete-av-block");
    const pp = avb.p!.slice(1).map(([t], i) => t - avb.p![i][0]);
    for (const gap of pp) expect(gap).toBeCloseTo(60 / avb.measures.atrial!, 1);
    // P 波と QRS の間（PQ）がばらばら（房室解離）
    const pq = avb.beats.map(([r]) => r - Math.max(...avb.p!.map(([t]) => t).filter((t) => t < r - 0.02)));
    expect(Math.max(...pq) - Math.min(...pq)).toBeGreaterThan(0.2);
  });

  it("どの印も、その誘導の列（3段×4列の 2.5 秒・下の長い記録の 10 秒）の中に置ける", () => {
    for (const example of ECG_EXAMPLES) {
      const r = record(example.id);
      for (const mark of example.marks) {
        const column = mark.lead === "rhythm" ? -1 : [["I", "II", "III"], ["aVR", "aVL", "aVF"], ["V1", "V2", "V3"], ["V4", "V5", "V6"]].findIndex((c) => c.includes(mark.lead));
        const [from, to] = column < 0 ? [0, 10] : [column * 2.5, column * 2.5 + 2.5];
        const range = markRange(r, mark, from, to);
        expect(range, `${example.id} の ${mark.lead} ${mark.part}`).not.toBeNull();
        for (const [a, b] of range!) {
          expect(a).toBeGreaterThanOrEqual(from);
          expect(b).toBeLessThanOrEqual(to);
          expect(b).toBeGreaterThan(a);
        }
      }
    }
  });
});

describe("電極の位置（アプリの骨格から）", () => {
  const e = electrodes.electrodes;
  it("V1・V2 は第4肋間の胸骨の右縁・左縁、V4 は第5肋間（V1 より下）、V5・V6 は V4 と同じ高さ", () => {
    expect(Math.abs(e.V1[1] - electrodes.ics["4"][1])).toBeLessThan(0.002);
    expect(e.V1[0]).toBeLessThan(0);
    expect(e.V2[0]).toBeGreaterThan(0);
    expect(e.V4[1]).toBeLessThan(e.V2[1] - 0.02);
    expect(e.V4[0]).toBeCloseTo(electrodes.landmarks.midclavicular, 3);
    expect(e.V5[1]).toBeCloseTo(e.V4[1], 3);
    expect(e.V6[1]).toBeCloseTo(e.V4[1], 3);
    expect(e.V3[1]).toBeCloseTo((e.V2[1] + e.V4[1]) / 2, 2);
    // 肋間は上から順に下がり、胸骨角は第2肋間より上
    expect(electrodes.landmarks.sternalAngle[1]).toBeGreaterThan(electrodes.ics["2"][1]);
    for (const n of [2, 3, 4]) expect(electrodes.ics[String(n)][1]).toBeGreaterThan(electrodes.ics[String(n + 1)][1]);
  });

  it("胸の誘導の向き（心室の真ん中から電極へ）が、教科書の水平面の向き（V1 115°〜V6 0°）と 15° 以内で合う", () => {
    const textbook: Record<string, number> = { V1: 115, V2: 94, V3: 76, V4: 60, V5: 30, V6: 0 };
    for (const lead of CHEST_LEADS) {
      const a = leadAxis(lead, electrodes);
      expect(Math.abs(deg(Math.atan2(a[2], a[0])) - textbook[lead]), lead).toBeLessThan(15);
    }
  });

  it("電極の問題は、正解が選択肢に1つだけある", () => {
    const rng = seeded();
    for (let i = 0; i < 40; i++) {
      const q = electrodeQuestion(rng);
      expect(new Set(q.choices).size).toBe(q.choices.length);
      expect(q.choices[q.answer]).toBeTruthy();
    }
  });
});

describe("心臓の電気の向き（Kors の行列）", () => {
  it("正常: QRS のいちばん大きい矢印は左・下、T 波の矢印は左・前。aVR は QRS が下向き", () => {
    const r = record("normal");
    const spans = beatSpans(r);
    const peakIn = (key: string) => {
      const span = spans.find((s) => s.key === key)!;
      let best: [number, number, number] = [0, 0, 0];
      for (let i = 0; i <= 100; i++) {
        const v = vectorAt(r, span.from + ((span.to - span.from) * i) / 100);
        if (Math.hypot(...v) > Math.hypot(...best)) best = [...v];
      }
      return best;
    };
    const qrs = peakIn("qrs");
    expect(qrs[0]).toBeGreaterThan(0);
    expect(qrs[1]).toBeLessThan(0);
    const t = peakIn("t");
    expect(t[0]).toBeGreaterThan(0);
    expect(t[2]).toBeGreaterThan(0);
    const avr = r.median.leads[LEADS.indexOf("aVR")];
    expect(Math.min(...avr)).toBeLessThan(-Math.max(...avr));
  });

  it("矢印を誘導の向きに落とした影は、実際のその誘導の波とよく合う（正常の代表の1拍）", () => {
    const r = record("normal");
    const us = Array.from({ length: 200 }, (_, i) => i / 200);
    const scores = LEADS.map((lead) => corr(us.map((u) => dot(vectorAt(r, u), leadAxis(lead, electrodes))), us.map((u) => medianLeadAt(r, lead, u))));
    for (const [i, s] of scores.entries()) expect(s, LEADS[i]).toBeGreaterThan(0.85);
  });

  it("1周は1拍の RR（次の拍の P 波を含まない）で、区分は P → PQ → QRS → ST → T → 休み と隙間なく並ぶ", () => {
    const r = record("normal");
    expect(beatPeriod(r)).toBeCloseTo(60 / r.measures.hr!, 3);
    const spans = beatSpans(r);
    expect(spans.map((s) => s.key)).toEqual(["p", "pq", "qrs", "st", "t", "rest"]);
    expect(spans[0].from).toBe(0);
    for (let i = 1; i < spans.length; i++) expect(spans[i].from).toBeCloseTo(spans[i - 1].to, 6);
    expect(spans.at(-1)!.to).toBe(1);
    expect(cycleU(r, windowTime(r, 0.37))).toBeCloseTo(0.37, 6);
    // 休みの間は平ら（次の P 波が入っていない）
    const rest = spans.at(-1)!;
    for (let i = 1; i < 20; i++) expect(Math.abs(medianLeadAt(r, "II", rest.from + ((rest.to - rest.from) * i) / 20))).toBeLessThan(0.08);
  });

  it("P 波の無い心房細動は、QRS の前を「心房はばらばら」の区分にする", () => {
    expect(beatSpans(record("atrial-fibrillation"))[0].key).toBe("f");
  });

  it("問題の答えは、止めた時点の実際の波の向きと合う", () => {
    const rng = seeded(5);
    for (const example of VECTOR_EXAMPLES) {
      const r = record(example.id);
      const spans = beatSpans(r);
      for (let i = 0; i < 12; i++) {
        const q = vectorQuestion(rng, r, spans);
        expect(q.choices[q.answer]).toBeTruthy();
        const lead = /今、(\S+) 誘導/.exec(q.prompt)?.[1] as Lead | undefined;
        if (!lead) {
          expect(q.choices[q.answer]).toBe(BEAT_SPANS[spans[spanAt(spans, q.u!).index].key].ja);
          continue;
        }
        const v = medianLeadAt(r, lead, q.u!);
        if (q.answer === 0) expect(v).toBeGreaterThan(0);
        if (q.answer === 1) expect(v).toBeLessThan(0);
        if (q.answer === 2) expect(Math.abs(v)).toBeLessThan(0.05);
      }
    }
  });

  it("手足の誘導は前額面（z を含まない）の六軸", () => {
    for (const lead of LIMB_LEADS) expect(leadAxis(lead, electrodes)[2]).toBe(0);
    expect(deg(Math.atan2(-leadAxis("II", electrodes)[1], leadAxis("II", electrodes)[0]))).toBeCloseTo(60, 5);
  });
});

describe("読む練習", () => {
  it("名前の4択は重ならず、正解が1つ入り、同じまとまりの見本もまちがいに混ぜる", () => {
    const rng = seeded(3);
    const seen = new Set<string>();
    let near = 0;
    for (let i = 0; i < 60; i++) {
      const { example, question } = exampleQuestion(rng, seen);
      expect(question.choices).toHaveLength(4);
      expect(new Set(question.choices).size).toBe(4);
      expect(question.choices[question.answer]).toBe(example.ja);
      const sameGroup = ECG_EXAMPLES.filter((e) => e.group === example.group && e !== example).map((e) => e.ja);
      if (question.choices.some((c) => sameGroup.includes(c))) near++;
      seen.add(example.id);
      if (seen.size === ECG_EXAMPLES.length) seen.clear();
    }
    expect(near).toBeGreaterThan(40);
  });
});
