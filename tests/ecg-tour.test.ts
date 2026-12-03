import fs from "node:fs";
import type { EcgRecord } from "../src/ecg";
import { beatTour, buildLive, ladder, LIVE_SPECS, liveSpecById, stepAt, stepView, watchParts, watchText } from "../src/ecg-live";

/** 心電図モニターの「1拍ずつ説明」と「はしご図」（docs/心電図の見せ方.md の案 A・B） */

const record = (id: string) => JSON.parse(fs.readFileSync(`public/ecg/records/${id}.json`, "utf8")) as EcgRecord;
const live = (id: string) => buildLive(record(id), liveSpecById.get(id)!);

describe("1拍ずつ説明", () => {
  it("どの見本も、心室のコマ QRS → ST → T が順に並び、明るくする所は映す範囲の中", () => {
    for (const spec of LIVE_SPECS) {
      const l = live(spec.id);
      for (const near of [0, l.length / 2, l.length * 1.3]) {
        const tour = beatTour(l, near);
        const keys = tour.steps.map((s) => s.key);
        expect(keys.indexOf("qrs"), spec.id).toBeGreaterThanOrEqual(0);
        expect(keys.indexOf("st"), spec.id).toBe(keys.indexOf("qrs") + 1);
        expect(keys.indexOf("t"), spec.id).toBe(keys.indexOf("qrs") + 2);
        expect(tour.beat.kind, spec.id).not.toBe("ectopic");
        for (const step of tour.steps) {
          expect(step.spans.length, `${spec.id} ${step.key}`).toBeGreaterThan(0);
          for (const x of [...step.spans, ...step.brackets]) {
            expect(x.to, `${spec.id} ${step.key}`).toBeGreaterThan(x.from);
            expect(x.from >= tour.view[0] && x.to <= tour.view[1], `${spec.id} ${step.key}`).toBe(true);
          }
          expect(step.play[1], `${spec.id} ${step.key}`).toBeGreaterThan(step.play[0]);
        }
        // 前のコマより後ろの所から始まる（心室のコマまで）
        const order = tour.steps.slice(0, keys.indexOf("t") + 1).map((s) => s.spans[0].from);
        expect(order, spec.id).toEqual([...order].sort((a, b) => a - b));
        // 映す範囲は 1 画面に収まる長さ
        expect(tour.view[1] - tour.view[0], spec.id).toBeLessThan(5);
      }
    }
  });

  it("説明は吹き出しに収まる長さ（波の名前 16 字・説明 2 行・なぜ 2 行まで）", () => {
    for (const spec of LIVE_SPECS) {
      for (const step of beatTour(live(spec.id), 3).steps) {
        expect(step.title.length, `${spec.id} ${step.title}`).toBeLessThanOrEqual(16);
        expect(step.note.length, `${spec.id} ${step.note}`).toBeLessThanOrEqual(52);
        expect(step.why.length, `${spec.id} ${step.why}`).toBeLessThanOrEqual(56);
      }
    }
  });

  it("見本ごとのコマ: 洞調律は P と PQ、心房細動・粗動は f 波、期外収縮・房室解離・RR のコマ", () => {
    const keys = (id: string) => beatTour(live(id), 3).steps.map((s) => s.key).join(" ");
    expect(keys("normal")).toBe("p pq qrs st t rr");
    expect(keys("sinus-tachycardia")).toBe("p pq qrs st t rr");
    expect(keys("atrial-fibrillation")).toBe("f qrs st t rr");
    expect(keys("atrial-flutter")).toBe("f qrs st t");
    expect(keys("pvc")).toBe("p pq qrs st t pvc pause");
    expect(keys("complete-av-block")).toBe("p qrs st t dissociation");
    expect(keys("wpw")).toBe("p pq qrs st t");
  });

  it("1度房室ブロックの PQ は 0.20 秒より長く、WPW は 0.12 秒より短い", () => {
    const pr = (id: string) => {
      const b = beatTour(live(id), 3).steps.find((s) => s.key === "pq")!.brackets[0];
      return b.to - b.from;
    };
    expect(pr("first-degree-av-block")).toBeGreaterThan(0.2);
    expect(pr("wpw")).toBeLessThan(0.13);
    expect(pr("normal")).toBeGreaterThan(0.11);
    expect(pr("normal")).toBeLessThan(0.21);
  });

  it("波を押すと、その所のコマへ", () => {
    const tour = beatTour(live("normal"), 3);
    const b = tour.beat;
    expect(tour.steps[stepAt(tour, (b.qrs[0] + b.qrs[1]) / 2)].key).toBe("qrs");
    expect(tour.steps[stepAt(tour, (b.t[0] + b.t[1]) / 2)].key).toBe("t");
    expect(tour.steps[stepAt(tour, (b.p![0] + b.p![1]) / 2)].key).toBe("p");
  });
});

describe("はしご図", () => {
  const view = (id: string) => {
    const l = live(id);
    return { l, ...ladder(l, 2, 6) };
  };

  it("ふつうは、どの拍も心房 → 房室結節 → 心室と1本につながり、止まる所は無い", () => {
    const { lines, marks } = view("normal");
    expect(marks).toHaveLength(0);
    const node = lines.filter((x) => x.kind === "node");
    const vent = lines.filter((x) => x.kind === "ventricle");
    expect(node.length).toBeGreaterThan(2);
    for (const n of node) {
      expect(lines.some((a) => a.kind === "atrial" && Math.abs(a.t1 - n.t0) < 1e-9 && a.y1 === 1)).toBe(true);
      expect(vent.some((v) => Math.abs(v.t0 - n.t1) < 1e-9)).toBe(true);
    }
  });

  it("1度房室ブロックは房室結節の線が長い（ふつうより斜め）", () => {
    const span = (id: string) => Math.min(...view(id).lines.filter((x) => x.kind === "node").map((x) => x.t1 - x.t0));
    expect(span("first-degree-av-block")).toBeGreaterThan(span("normal") + 0.1);
  });

  it("3度房室ブロックは、どの P 波も房室結節で止まり、心室の拍は心室から出る", () => {
    const { lines, marks } = view("complete-av-block");
    const atrial = lines.filter((x) => x.kind === "atrial" && x.t0 >= 2 && x.t0 <= 6);
    expect(atrial.length).toBeGreaterThan(2);
    expect(marks.filter((m) => m.kind === "block").length).toBeGreaterThanOrEqual(atrial.length);
    expect(lines.some((x) => x.kind === "node" && x.y1 === 2)).toBe(false);
    expect(marks.some((m) => m.kind === "origin" && m.y > 2)).toBe(true);
  });

  it("期外収縮は心室から、WPW は近道、脚ブロックは遅れる側、心房粗動は止まる所がある", () => {
    expect(view("pvc").marks.some((m) => m.kind === "origin")).toBe(true);
    expect(view("wpw").lines.some((x) => x.kind === "accessory")).toBe(true);
    expect(view("rbbb").lines.some((x) => x.kind === "slow")).toBe(true);
    const flutter = view("atrial-flutter");
    expect(flutter.marks.filter((m) => m.kind === "block").length).toBeGreaterThan(flutter.lines.filter((x) => x.kind === "node" && x.y1 === 2).length);
  });
});

describe("説明の語を押すとその所へ（案 D）", () => {
  it("どの見本も「ここを見る」に押せる語があり、その語のコマが1拍ずつ説明にある", () => {
    for (const spec of LIVE_SPECS) {
      const parts = watchParts(spec.watch);
      const keys = parts.flatMap((p) => (p.key ? [p.key] : []));
      expect(keys.length, spec.id).toBeGreaterThan(0);
      expect(watchText(spec.watch), spec.id).not.toMatch(/[[\]()]{2}|\]\(/);
      const l = live(spec.id);
      for (const near of [0, l.length / 2, l.length * 1.3]) {
        const steps = beatTour(l, near).steps.map((s) => s.key);
        for (const key of keys) expect(steps, `${spec.id} ${key}`).toContain(key);
      }
    }
  });

  it("拡大の範囲はそのコマの所を含み、1拍全体より狭いか同じ。短い波も 0.6 秒は映す", () => {
    for (const spec of LIVE_SPECS) {
      const tour = beatTour(live(spec.id), 3);
      tour.steps.forEach((step, k) => {
        const [lo, hi] = stepView(tour, k);
        expect(hi - lo, `${spec.id} ${step.key}`).toBeLessThanOrEqual(tour.view[1] - tour.view[0] + 1e-9);
        expect(hi - lo, `${spec.id} ${step.key}`).toBeGreaterThanOrEqual(0.6 - 1e-9);
        for (const x of step.spans) expect(x.from >= lo && x.to <= hi, `${spec.id} ${step.key}`).toBe(true);
      });
      // P 波は 1拍全体より大きく映る
      const p = tour.steps.findIndex((s) => s.key === "p");
      if (p >= 0) expect(stepView(tour, p)[1] - stepView(tour, p)[0]).toBeLessThan((tour.view[1] - tour.view[0]) / 1.8);
    }
  });

  it("印の付いた語を分けて、元の文に戻せる", () => {
    expect(watchParts("[P 波](p)と QRS")).toEqual([{ text: "P 波", key: "p" }, { text: "と QRS" }]);
    expect(watchText("a[b](qrs)c")).toBe("abc");
  });
});
