import { describe, expect, it } from "vitest";
import indexJson from "../public/models/index.json";
// @ts-expect-error 型定義の無いビルド用スクリプト
import { GROUPS, BONE_GROUPS, MUSCLE_GROUPS, LATE_GROUPS } from "../scripts/fit/rules.mjs";

/** 模型の点検（docs/模型の点検.md）で直した所が戻っていないか */
type Term = { elements: string[]; center: number[] };
const terms = (indexJson as unknown as { terms: Record<string, Term> }).terms;

describe("肝区域の重複した形", () => {
  it("重複していた BodyParts3D の形（VII の FJ2409・IX の FJ1858）はどの語にも使わない", () => {
    for (const [id, term] of Object.entries(terms)) {
      expect(term.elements.includes("FJ2409"), id).toBe(false);
      expect(term.elements.includes("FJ1858"), id).toBe(false);
    }
  });

  it("S7 は S6 の上、S8 の後ろ（右葉の後ろ上）。S8 は前上の形だけ", () => {
    const s5 = terms["liver-segment-5"], s6 = terms["liver-segment-6"], s7 = terms["liver-segment-7"], s8 = terms["liver-segment-8"];
    expect(s7.elements).toEqual(["FJ2823"]);
    expect(s8.elements).toEqual(["FJ2824"]);
    // y が上、z が前
    expect(s7.center[1]).toBeGreaterThan(s6.center[1] + 0.03);
    expect(s7.center[2]).toBeLessThan(s8.center[2] - 0.02);
    expect(s8.center[1]).toBeGreaterThan(s5.center[1] + 0.03);
    // 後区域は S6 と S7、前区域は S5 と S8
    expect(terms["posterior-segment-of-liver"].elements).toEqual(["FJ2822", "FJ2823"]);
    expect(terms["anterior-segment-of-liver"].elements).toEqual(["FJ2821", "FJ2824"]);
  });
});

describe("めり込みを押し出す組（scripts/fit/rules.mjs）", () => {
  it("組の ID は重ならず、動かす量・ならす広さは決まった範囲", () => {
    const all = [...GROUPS, ...BONE_GROUPS, ...MUSCLE_GROUPS, ...LATE_GROUPS] as { id: string; sigma: number; spacing: number; cap: number }[];
    expect(new Set(all.map((g) => g.id)).size).toBe(all.length);
    for (const g of all) {
      expect(g.cap, g.id).toBeLessThanOrEqual(0.04);
      expect(g.sigma, g.id).toBeGreaterThanOrEqual(g.spacing);
    }
  });
});

describe("頚部の器官の高さ（3回目）", () => {
  it("甲状腺は輪状軟骨より下に中心があり、甲状軟骨の中ほどより上へ出ない（峡部は気管の前）", () => {
    const gland = terms["thyroid-gland"], cricoid = terms["cricoid-cartilage"], thyroidCartilage = terms["thyroid-cartilage"];
    expect(gland.center[1]).toBeLessThan(cricoid.center[1]);
    expect(gland.center[1]).toBeLessThan(thyroidCartilage.center[1] - 0.015);
    // CT から作った形（scripts/thyroid/）を使い、Z-Anatomy の殻の形は使わない
    expect(gland.elements).toEqual(["ZT_thyroid_gland"]);
  });
});
