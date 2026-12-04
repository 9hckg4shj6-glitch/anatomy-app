import fs from "node:fs";
import type { EcgRecord } from "../src/ecg";
import { beatsAround, buildLive, LIVE_SPECS, liveSpecById, signalAt, SPREAD_RATE, spreadRate } from "../src/ecg-live";

/** 心電図モニターの「伝わる所でスロー」と、合図のある所の札（docs/心電図の見せ方.md ⑥） */

const record = (id: string) => JSON.parse(fs.readFileSync(`public/ecg/records/${id}.json`, "utf8")) as EcgRecord;
const live = (id: string) => buildLive(record(id), liveSpecById.get(id)!);

describe("伝わる所でスロー", () => {
  it("どの見本も、QRS 波の間はゆっくり、T 波の間はそのまま", () => {
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      const beats = beatsAround(l, 0, l.length).filter((b) => b.qrs[0] >= 0 && b.qrs[1] <= l.length);
      // 心室細動・心静止は拍が無いので、ずっとそのまま
      if (spec.ventricles === "vf" || spec.ventricles === "asystole") {
        for (let t = 0; t < l.length; t += 0.05) expect(spreadRate(l, t), spec.id).toBe(1);
        continue;
      }
      expect(beats.length, spec.id).toBeGreaterThan(1);
      // 速いこと自体が大事な見本（発作性上室頻拍・心室頻拍）はスローを弱く
      const slow = spec.atria === "svt" || spec.ventricles === "vt" ? SPREAD_RATE.fast : SPREAD_RATE.spread;
      for (const b of beats) {
        expect(spreadRate(l, (b.qrs[0] + b.qrs[1]) / 2), spec.id).toBeCloseTo(slow, 5);
        // 3度房室ブロックは T 波に P 波が重なることがある（そのときは心房に広がるのでゆっくり）
        if (spec.atria !== "dissociated") expect(spreadRate(l, b.t[0] + (b.t[1] - b.t[0]) / 2), spec.id).toBe(1);
      }
      for (const x of [0, 0.37, 1.9, 4.2, 7.7]) {
        const r = spreadRate(l, x);
        expect(r, spec.id).toBeGreaterThanOrEqual(SPREAD_RATE.spread - 1e-9);
        expect(r, spec.id).toBeLessThanOrEqual(1);
      }
    }
  });

  it("洞調律は、P 波の間もゆっくり、房室結節で待つ間はその中ほど", () => {
    const l = live("normal");
    const b = beatsAround(l, 1, l.length).find((x) => x.p && x.p[0] > 0.5)!;
    expect(spreadRate(l, (b.p![0] + b.p![1]) / 2)).toBeCloseTo(SPREAD_RATE.spread, 5);
    const pq = live("first-degree-av-block");
    const c = beatsAround(pq, 1, pq.length).find((x) => x.p && x.p[0] > 0.5)!;
    expect(spreadRate(pq, (c.p![1] + c.qrs[0] - 0.05) / 2)).toBeCloseTo(SPREAD_RATE.wait, 5);
  });

  it("時刻を少しずつ動かしても、急に変わらない（端はなめらか）", () => {
    const l = live("normal");
    let last = spreadRate(l, 0);
    for (let x = 0.001; x < l.length; x += 0.001) {
      const r = spreadRate(l, x);
      expect(Math.abs(r - last)).toBeLessThan(0.15);
      last = r;
    }
  });
});

describe("合図のある所", () => {
  it("洞調律は 洞房結節 → 心房 → 房室結節 → ヒス束 → 心室 の順", () => {
    const l = live("normal");
    const b = beatsAround(l, 1, l.length).find((x) => x.p && x.p[0] > 0.5)!;
    expect(signalAt(l, b.p![0] + 0.01)).toContain("san");
    expect(signalAt(l, (b.p![0] + b.p![1]) / 2)).toContain("ra");
    expect(signalAt(l, b.qrs[0] - 0.02)).toContain("his");
    expect(signalAt(l, b.qrs[0] + 0.01)).toContain("rv");
    expect(signalAt(l, b.t[0] + 0.05)).toBeNull();
  });

  it("脚ブロックは、先に興奮する側から遅れる側へ移る", () => {
    for (const [id, first, late] of [["rbbb", "lv", "rv"], ["lbbb", "rv", "lv"]] as const) {
      const l = live(id);
      const b = beatsAround(l, 1, l.length).find((x) => x.qrs[0] > 0.5)!;
      const w = b.qrs[1] - b.qrs[0];
      expect(signalAt(l, b.qrs[0] + w * 0.2), id).toContain(first);
      expect(signalAt(l, b.qrs[0] + w * 0.8), id).toEqual([late]);
    }
  });

  it("期外収縮の拍は、刺激伝導系ではなく出た所から", () => {
    const id = LIVE_SPECS.find((s) => s.pvc)!.id;
    const l = live(id);
    const pvc = beatsAround(l, 0, l.length).find((x) => x.kind === "ectopic")!;
    expect(signalAt(l, (pvc.qrs[0] + pvc.qrs[1]) / 2)?.[0]).toBe("ectopic");
  });
});
