import { describe, expect, it } from "vitest";
import { joints, termById } from "../src/content";
import { HAND_REST, NERVE_CUTS } from "../src/nerve-cut";
import { nerveModel, siteModel } from "../src/nerve-model";

/** 神経を切るの筋骨格モデル（content/nerve-model.json。scripts/nerve-model/analyze.py） */
const left = (nerve: string, site: string, move: string) => siteModel(nerve, site)!.strength.find((row) => row.move === move)!.left;

describe("筋骨格モデルの結果", () => {
  it("手足の神経の切る所がすべてあり、頭と首の神経は無い", () => {
    for (const cut of NERVE_CUTS) {
      for (const site of cut.sites) expect(!!siteModel(cut.id, site.id), `${cut.id}/${site.id}`).toBe(cut.region !== "head");
    }
    const known = new Set(NERVE_CUTS.flatMap((cut) => cut.sites.map((site) => `${cut.id}/${site.id}`)));
    for (const key of Object.keys(nerveModel.sites)) expect(known.has(key), key).toBe(true);
  });

  it("運動・筋の語・関節・徴候がそろっている", () => {
    for (const cut of NERVE_CUTS) {
      for (const site of cut.sites) {
        const model = siteModel(cut.id, site.id);
        if (!model) continue;
        for (const row of model.strength) {
          expect(nerveModel.moves[row.move], row.move).toBeTruthy();
          expect(row.left).toBeGreaterThanOrEqual(0);
          expect(row.left).toBeLessThanOrEqual(1);
          for (const id of row.lost) expect(termById.has(id), id).toBe(true);
        }
        for (const id of model.missing) expect([...site.lost, ...(site.weak ?? [])], `${site.id}: ${id}`).toContain(id);
        for (const task of model.tasks) {
          for (const id of Object.keys({ ...task.from, ...task.to })) expect(joints[id], `${task.id}: 関節 ${id}`).toBeTruthy();
          if (task.sign) expect(site.signs.map((sign) => sign.ja), `${cut.id}/${site.id}: ${task.sign}`).toContain(task.sign);
        }
      }
    }
  });

  it("アプリの手の曲がり（HAND_REST）は、モデルの結果を作ったときと同じ", () => {
    for (const n of [2, 3, 4, 5] as const) expect(nerveModel.handRest[String(n)], `第${n}指`).toEqual(HAND_REST[n]);
  });

  it("教科書どおりの結果（作り直したときに崩れていないか）", () => {
    expect(left("radial-nerve", "axilla", "elbow-ext")).toBe(0);
    expect(left("radial-nerve", "groove", "wrist-ext")).toBe(0);
    // 後骨間神経: 長・短橈側手根伸筋が残るので手首はそらせる（橈屈しながら）が、指の付け根は伸ばせない
    expect(left("radial-nerve", "forearm", "wrist-ext")).toBeGreaterThan(0.2);
    expect(left("radial-nerve", "forearm", "mcp-ext")).toBe(0);
    expect(left("radial-nerve", "forearm", "wrist-uln")).toBeLessThan(left("radial-nerve", "forearm", "wrist-rad"));
    // 筋皮神経: 腕橈骨筋と上腕筋の一部が残るので、肘は半分ほどの力で曲げられる
    expect(left("musculocutaneous-nerve", "arm", "elbow-flex")).toBeGreaterThan(0.3);
    expect(left("musculocutaneous-nerve", "arm", "elbow-flex")).toBeLessThan(0.7);
    expect(left("median-nerve", "elbow", "dip-flex-23")).toBe(0);
    expect(left("median-nerve", "elbow", "dip-flex-45")).toBeGreaterThan(0.9);
    expect(left("median-nerve", "elbow", "thumb-ip-flex")).toBe(0);
    expect(left("ulnar-nerve", "elbow", "dip-flex-45")).toBe(0);
    expect(left("ulnar-nerve", "wrist", "dip-flex-45")).toBeGreaterThan(0.9);
    expect(left("femoral-nerve", "groin", "knee-ext")).toBe(0);
    expect(left("superior-gluteal-nerve", "notch", "hip-abd")).toBeLessThan(0.5);
    expect(left("obturator-nerve", "canal", "hip-add")).toBeLessThan(0.6);
    expect(left("common-fibular-nerve", "neck", "ankle-df")).toBe(0);
    expect(left("common-fibular-nerve", "neck", "eversion")).toBeLessThan(0.1);
    expect(left("tibial-nerve", "knee", "ankle-pf")).toBeLessThan(0.1);
  });

  it("動かしてみる: 下垂手・下垂指・祝福の手・下垂足・踵足の形", () => {
    const task = (nerve: string, site: string, id: string) => siteModel(nerve, site)!.tasks.find((item) => item.id === id)!;
    // 下垂手: ふつうは手首がそるのに、切ったあとは手首が垂れる
    const drop = task("radial-nerve", "groove", "extend");
    expect(drop.from["wrist-flex"]).toBeLessThan(-20);
    expect(drop.to["wrist-flex"]).toBeGreaterThan(10);
    // 下垂指: 手首は少しそるが橈屈し、指の付け根が曲がる
    const finger = task("radial-nerve", "forearm", "extend");
    expect(finger.to["wrist-flex"]).toBeLessThan(0);
    expect(finger.to["wrist-dev"]).toBeGreaterThan(10);
    expect(finger.to.mcp3).toBeGreaterThan(30);
    // 祝福の手: 握ろうとしても示指・中指の PIP が伸びたまま、環指は曲がる
    const bless = task("median-nerve", "elbow", "fist");
    // （上肢の模型〈Lee ら 2015 の手〉では、示指の PIP は関節の受動の固さの中立のあたりで止まる）
    expect(bless.to.pip2).toBeLessThan(10);
    expect(bless.to.pip2).toBeLessThan(bless.from.pip2 - 40);
    expect(bless.to.pip3).toBeLessThan(0);
    expect(bless.to.pip4).toBeGreaterThan(50);
    // 下垂足（内反尖足）と踵足（外反）
    const foot = task("common-fibular-nerve", "neck", "dorsiflex");
    expect(foot.from.ankle).toBeGreaterThan(0);
    expect(foot.to.ankle).toBeLessThan(-20);
    expect(foot.to.subtalar).toBeGreaterThan(5);
    const heel = task("tibial-nerve", "knee", "plantarflex");
    expect(heel.from.ankle).toBeLessThan(-20);
    expect(heel.to.ankle).toBeGreaterThan(-15);
    expect(heel.to.subtalar).toBeLessThan(-5);
  });
});
