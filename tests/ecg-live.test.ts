import fs from "node:fs";
import type { EcgRecord } from "../src/ecg";
import { ECG_EXAMPLES } from "../src/ecg-examples";
import { buildLive, LIVE_SPECS, liveCaption, liveMarks, liveSpecById, liveState, liveValue, type LiveWave } from "../src/ecg-live";

/** 心電図モニター（docs/心電図の作り直し.md）: 実際の記録をつないで流す・その瞬間の心臓の状態 */

const record = (id: string) => JSON.parse(fs.readFileSync(`public/ecg/records/${id}.json`, "utf8")) as EcgRecord;
const live = (id: string) => buildLive(record(id), liveSpecById.get(id)!);

describe("モニターの見本", () => {
  it("どの見本にもモニターの説明があり、やさしく は 9 つ", () => {
    expect(new Set(LIVE_SPECS.map((s) => s.id))).toEqual(new Set(ECG_EXAMPLES.map((e) => e.id)));
    expect(LIVE_SPECS.filter((s) => s.easy)).toHaveLength(9);
    for (const spec of LIVE_SPECS) {
      expect(spec.plain.length).toBeGreaterThan(10);
      expect(spec.watch.length).toBeGreaterThan(10);
    }
  });

  it("つなぎ目で波がとばない（前後の差が隣どうしの点の差と同じくらい）", () => {
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      const dt = 1 / l.fs;
      const jump = Math.abs(liveValue(l, l.length - dt / 2) - liveValue(l, l.length + dt / 2));
      expect(jump, spec.id).toBeLessThan(0.05);
      expect(l.length, spec.id).toBeGreaterThan(4);
    }
  });

  it("つなぎ目は平らな所（P・QRS・T 波の外）にある", () => {
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      for (const b of l.beats) {
        for (const w of [b.p, b.qrs, b.t]) if (w) expect(w[0] >= 0 && w[1] <= l.length, spec.id).toBe(true);
      }
      for (const p of l.ps) expect(p.on >= 0 && p.off <= l.length, spec.id).toBe(true);
    }
  });

  it("心拍数は記録の計測値とおよそ合う（心房細動はばらつく）", () => {
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      const r = record(spec.id);
      // 平均の RR から（2段脈では RR が短い・長いをくり返すので、心拍数の平均ではなく RR の平均で）
      const rrs = l.beats.slice(1).map((b) => 60 / liveState(l, b.r + 0.001).hr!);
      const mean = 60 / (rrs.reduce((a, b) => a + b, 0) / rrs.length);
      expect(Math.abs(mean - r.measures.hr!) / r.measures.hr!, spec.id).toBeLessThan(0.15);
    }
    const af = live("atrial-fibrillation").beats.slice(1).map((b) => liveState(live("atrial-fibrillation"), b.r + 0.001).hr!);
    expect(Math.max(...af) - Math.min(...af)).toBeGreaterThan(30);
  });

  it("正常: R 波の時刻は QRS、その前に P 波と PQ、あとに ST・T 波・休み", () => {
    const l = live("normal");
    const b = l.beats[2];
    const at = (t: number) => liveState(l, t).wave;
    expect(at(b.r)).toBe("qrs");
    expect(at((b.p![0] + b.p![1]) / 2)).toBe("p");
    expect(at((b.p![1] + b.qrs[0]) / 2)).toBe("pq");
    expect(liveState(l, (b.p![1] + b.qrs[0]) / 2).avn).toBe("pass");
    expect(at((b.qrs[1] + b.t[0]) / 2)).toBe("st");
    expect(at((b.t[0] + b.t[1]) / 2)).toBe("t");
    expect(at(b.t[1] + 0.05)).toBe("rest");
    // 心室は QRS のあとに縮み、T 波の終わりのあとにゆるむ
    expect(liveState(l, b.t[0]).ventricle).toBeGreaterThan(0.8);
    expect(liveState(l, b.qrs[0]).ventricle).toBeLessThan(0.05);
  });

  it("期外収縮の見本には P 波の無い形のちがう拍があり、波の名前は PVC", () => {
    const l = live("pvc");
    const odd = l.beats.filter((b) => b.kind === "ectopic");
    expect(odd.length).toBeGreaterThanOrEqual(3);
    for (const b of odd) expect(b.p).toBeNull();
    expect(liveMarks(l, 0, l.length).some((m) => m.kind === "pvc")).toBe(true);
    expect(liveCaption(l.spec, liveState(l, odd[0].r)).title).toContain("期外収縮");
  });

  it("3度房室ブロック: P 波は心室へ伝わらず、P 波と QRS の間の長さがばらばら", () => {
    const l = live("complete-av-block");
    expect(l.ps.length).toBeGreaterThan(l.beats.length);
    expect(l.ps.every((p) => !p.conducted)).toBe(true);
    const gaps = l.beats.map((b) => b.qrs[0] - Math.max(...l.ps.filter((p) => p.on < b.qrs[0]).map((p) => p.on)));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(0.15);
    const visible = l.ps.find((p) => p.visible)!;
    const state = liveState(l, (visible.on + visible.off) / 2);
    expect(state.wave).toBe("p");
    expect(liveCaption(l.spec, state).title).toContain("伝わらない");
    expect(liveState(l, visible.off + 0.05).avn).toBe("block");
  });

  it("心房細動・粗動には P 波が無く、休みの一言は f 波・F 波", () => {
    for (const id of ["atrial-fibrillation", "atrial-flutter"]) {
      const l = live(id);
      expect(l.ps).toHaveLength(0);
      expect(l.beats.every((b) => b.p === null)).toBe(true);
      const b = l.beats[1];
      expect(liveCaption(l.spec, liveState(l, b.qrs[0] - 0.02)).title).toMatch(/[fF] 波/);
    }
  });

  it("どの見本・どの瞬間にも一言がある", () => {
    const waves = new Set<LiveWave>();
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      for (let t = 0; t < l.length; t += 0.01) {
        const state = liveState(l, t);
        waves.add(state.wave);
        const caption = liveCaption(spec, state);
        expect(caption.title.length > 0 && caption.note.length > 0).toBe(true);
      }
    }
    expect(waves).toEqual(new Set(["p", "pq", "qrs", "st", "t", "rest"]));
  });

  it("モニターの誘導で、見本の特徴が見える（急性梗塞の ST 上昇・陳旧性梗塞の深い Q）", () => {
    const stAt = (id: string) => {
      const l = live(id);
      const values = l.beats.map((b) => liveValue(l, (b.qrs[1] + b.t[0]) / 2) - liveValue(l, b.qrs[0] - 0.02));
      return values.reduce((a, b) => a + b, 0) / values.length;
    };
    expect(stAt("anterior-stemi")).toBeGreaterThan(0.4);
    expect(stAt("inferior-stemi")).toBeGreaterThan(0.08);
    expect(stAt("normal")).toBeLessThan(0.1);
    const l = live("old-anterior-mi");
    const b = l.beats[1];
    let lowest = 0;
    let highest = 0;
    for (let t = b.qrs[0]; t < b.qrs[1]; t += 0.004) {
      lowest = Math.min(lowest, liveValue(l, t) - liveValue(l, b.qrs[0]));
      highest = Math.max(highest, liveValue(l, t) - liveValue(l, b.qrs[0]));
    }
    expect(lowest).toBeLessThan(-0.5);
    expect(highest).toBeLessThan(0.15);
  });
});
