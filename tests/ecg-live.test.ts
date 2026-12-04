import fs from "node:fs";
import type { EcgRecord } from "../src/ecg";
import { ECG_EXAMPLES } from "../src/ecg-examples";
import { buildLive, LIVE_GROUPS, LIVE_SPECS, liveCaption, liveMarks, liveSpecById, liveState, liveValue, signalAt, type LiveWave } from "../src/ecg-live";

/** 心電図モニター（docs/心電図の作り直し.md）: 実際の記録をつないで流す・その瞬間の心臓の状態 */

const record = (id: string) => JSON.parse(fs.readFileSync(`public/ecg/records/${id}.json`, "utf8")) as EcgRecord;
const live = (id: string) => buildLive(record(id), liveSpecById.get(id)!);

describe("モニターの見本", () => {
  it("どの見本にもモニターの説明と見分ける決め手と記録があり、やさしく は 14（どのまとまりにも1つ以上）", () => {
    // モニターだけの見本（12誘導の記録が無い。docs/心電図の追加.md）
    const monitorOnly = ["vt", "vf", "asystole"];
    expect(new Set(LIVE_SPECS.map((s) => s.id))).toEqual(new Set([...ECG_EXAMPLES.map((e) => e.id), ...monitorOnly]));
    expect(LIVE_SPECS.filter((s) => s.easy)).toHaveLength(14);
    for (const spec of LIVE_SPECS) {
      expect(spec.plain.length).toBeGreaterThan(10);
      expect(spec.watch.length).toBeGreaterThan(10);
      expect(spec.rule, spec.id).toMatch(/ → .+/);
      const r = record(spec.id);
      expect(!!r.monitor, spec.id).toBe(monitorOnly.includes(spec.id));
      if (r.monitor) {
        expect(spec.leadLabel, spec.id).toBeTruthy();
        expect(r.leads, spec.id).toHaveLength(1);
      }
    }
    for (const group of LIVE_GROUPS) expect(LIVE_SPECS.some((s) => s.group === group.id && s.easy), group.id).toBe(true);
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
      // 心室細動・心静止は拍が無く、心拍数は数えられない
      if (spec.ventricles === "vf" || spec.ventricles === "asystole") {
        expect(l.beats, spec.id).toHaveLength(0);
        expect(liveState(l, l.length / 2).hr, spec.id).toBeNull();
        expect(r.measures.hr, spec.id).toBeNull();
        continue;
      }
      // 2度房室ブロックは抜ける所を含めた1周期の拍の数から
      if (spec.atria === "blocked") {
        expect(Math.abs((l.beats.length / l.length) * 60 - r.measures.hr!) / r.measures.hr!, spec.id).toBeLessThan(0.05);
        continue;
      }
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

  it("2度房室ブロック（ウェンケバッハ型）: P 波は規則正しく、PQ がだんだん延びて1つ抜ける", () => {
    const l = live("wenckebach");
    const dropped = l.ps.filter((p) => !p.conducted);
    expect(dropped).toHaveLength(1);
    expect(l.ps.length).toBe(l.beats.length + 1);
    const pp = l.ps.slice(1).map((p, i) => p.on - l.ps[i].on);
    expect(Math.max(...pp) - Math.min(...pp)).toBeLessThan(0.15);
    const prs = l.beats.map((b) => b.qrs[0] - b.p![0]);
    for (let i = 1; i < prs.length; i++) expect(prs[i]).toBeGreaterThan(prs[i - 1]);
    expect(prs[prs.length - 1] - prs[0]).toBeGreaterThan(0.12);
    // 抜ける P 波の一言と、そのあと房室結節で止まる
    const d = dropped[0];
    const state = liveState(l, (d.on + d.off) / 2);
    expect(state.wave).toBe("p");
    expect(liveCaption(l.spec, state).title).toContain("抜ける");
    expect(liveState(l, d.off + 0.05).avn).toBe("block");
    // 伝わる P 波のあとは PQ（房室結節を通す）
    const b = l.beats[1];
    expect(liveState(l, (b.p![1] + b.qrs[0]) / 2).wave).toBe("pq");
    expect(liveMarks(l, 0, l.length).filter((m) => m.kind === "p")).toHaveLength(l.ps.length);
  });

  it("発作性上室頻拍: 細い QRS 波が 150/分以上で規則正しく、P 波は見えない", () => {
    const l = live("psvt");
    const hrs = l.beats.slice(1).map((b) => liveState(l, b.r + 0.001).hr!);
    expect(Math.min(...hrs)).toBeGreaterThan(150);
    expect(Math.max(...hrs) - Math.min(...hrs)).toBeLessThan(15);
    for (const b of l.beats) expect(b.qrs[1] - b.qrs[0]).toBeLessThan(0.12);
    expect(liveMarks(l, 0, l.length).some((m) => m.kind === "p")).toBe(false);
    expect(l.ps.every((p) => !p.visible)).toBe(true);
    // 房室結節のまわりを回り続ける
    const b = l.beats[2];
    expect(liveState(l, b.t[1] + 0.01).avn).toBe("pass");
  });

  it("心室頻拍: 幅の広い同じ形の拍が 100/分以上で続き、P 波は無い。波の名前は PVC ではなく QRS", () => {
    const l = live("vt");
    expect(l.beats.every((b) => b.kind === "ectopic" && b.p === null)).toBe(true);
    for (const b of l.beats) expect(b.qrs[1] - b.qrs[0]).toBeGreaterThanOrEqual(0.12);
    const hrs = l.beats.slice(1).map((b) => liveState(l, b.r + 0.001).hr!);
    expect(Math.min(...hrs)).toBeGreaterThan(100);
    const marks = liveMarks(l, 0, l.length);
    expect(marks.some((m) => m.kind === "pvc")).toBe(false);
    expect(marks.some((m) => m.kind === "qrs")).toBe(true);
    expect(liveCaption(l.spec, liveState(l, l.beats[1].r)).title).toContain("心室頻拍");
    expect(signalAt(l, l.beats[1].r)).toContain("ectopic");
  });

  it("心室細動はばらばらに大きく振れ、心静止はほぼ平ら", () => {
    const vf = live("vf");
    expect(vf.range[1] - vf.range[0]).toBeGreaterThan(1);
    expect(liveCaption(vf.spec, liveState(vf, 1)).title).toContain("心室細動");
    expect(signalAt(vf, 1)).toEqual(["rv", "lv"]);
    expect(liveState(vf, 1).ventricle).toBe(0);
    const flat = live("asystole");
    expect(flat.range[1] - flat.range[0]).toBeLessThan(0.2);
    expect(liveCaption(flat.spec, liveState(flat, 1)).title).toContain("心静止");
    expect(signalAt(flat, 1)).toBeNull();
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
