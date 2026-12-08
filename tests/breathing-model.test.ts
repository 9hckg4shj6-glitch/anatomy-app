import { describe, expect, it } from "vitest";
import { BREATH_REAL, breathShift, buildBreathing, DEEP_SECTION, MAGNIFY, type BreathPlane } from "../src/motion-models/breathing";
import SECTION from "../src/motion-models/breathing-section.json";

/** 呼吸の断面の模型（docs/動きの図鑑.md「呼吸の模型の作り直し」「呼吸の模型を実測の動きに」） */
describe("呼吸の断面の模型", () => {
  const frame = (plane: BreathPlane) => (SECTION as unknown as Record<BreathPlane, { frame: number[] }>)[plane].frame;

  it("ずらしの場は実際の大きさ・2倍・深呼吸（胸郭の広がりつき）で、どこでも折れ返らない（ヤコビアンの行列式が正）", () => {
    for (const plane of ["coronal", "sagittal"] as const) {
      const [h0, h1, y0, y1] = frame(plane);
      for (const [T, R] of [[1, 0], [MAGNIFY, 0], [DEEP_SECTION, 1]]) {
        let worst = Infinity;
        let where = "";
        const e = 0.05;
        const a: [number, number] = [0, 0];
        const b: [number, number] = [0, 0];
        const c: [number, number] = [0, 0];
        for (let h = h0; h <= h1; h += 0.15) {
          for (let y = y0; y <= Math.min(y1, 19); y += 0.15) {
            breathShift(plane, h, y, T, a, R);
            breathShift(plane, h + e, y, T, b, R);
            breathShift(plane, h, y + e, T, c, R);
            const j11 = 1 + (b[0] - a[0]) / e;
            const j21 = (b[1] - a[1]) / e;
            const j12 = (c[0] - a[0]) / e;
            const j22 = 1 + (c[1] - a[1]) / e;
            const det = j11 * j22 - j12 * j21;
            if (det < worst) {
              worst = det;
              where = `${h.toFixed(2)},${y.toFixed(2)}`;
            }
          }
        }
        // 実際の大きさは 0.6 より大きく、2倍・深呼吸でも 0.2 より大きい（つぶれても裏返らない）
        expect(worst, `${plane} T=${T} ${where}`).toBeGreaterThan(T === 1 ? 0.6 : 0.2);
      }
    }
  });

  it("実測の動き: ドームは 1.5〜2.5cm 下がり腱中心は少し、肺尖と脊柱は動かず、胸壁はほとんど動かない。深呼吸で胸郭が横・前へ広がる", () => {
    const out: [number, number] = [0, 0];
    expect(BREATH_REAL.diaphragm).toBeGreaterThan(1.5);
    expect(BREATH_REAL.diaphragm).toBeLessThan(2.5);
    // 右のドームの下（肝臓の上の所）
    breathShift("coronal", -7.5, -3, 1, out);
    expect(out[1]).toBeLessThan(-1.4);
    const dome = out[1];
    // 腱中心（真ん中）はドームより少ない
    breathShift("coronal", 0, -2.5, 1, out);
    expect(out[1]).toBeGreaterThan(dome + 0.3);
    // 肺尖・椎体は動かない
    breathShift("coronal", -5, 15.8, 1, out);
    expect(Math.hypot(...out)).toBeLessThan(0.1);
    breathShift("coronal", 0, -12, 1, out);
    expect(Math.hypot(...out)).toBeLessThan(0.05);
    // 安静呼吸の胸壁（肋骨のあたり）は 2mm より小さい
    breathShift("coronal", -15.5, -3, 1, out);
    expect(Math.hypot(...out)).toBeLessThan(0.2);
    // 深呼吸の胸郭の広がり: 右の胸壁は右（-x）へ、胸の前の壁は前へ
    breathShift("coronal", -15.5, -3, 0, out, 1);
    expect(out[0]).toBeLessThan(-0.3);
    breathShift("sagittal", 14.5, 2, 0, out, 1);
    expect(out[0]).toBeGreaterThan(0.5);
    // 背中は動かない
    breathShift("sagittal", -9.5, 2, DEEP_SECTION, out, 1);
    expect(Math.abs(out[0])).toBeLessThan(0.1);
  });

  it("模型を組み立てて動かせる（断面を切り替え、札がついて行く）", () => {
    const model = buildBreathing();
    const trachea = model.tags.find((t) => t.text === "横隔膜" && t.plane === "coronal")!;
    const y0 = trachea.at[1];
    model.update(1, 0.5, 0.016);
    expect(trachea.at[1]).toBeLessThan(y0 - 0.3);
    model.setPlane("sagittal");
    model.update(0.3, -0.5, 0.016);
    expect(model.plane).toBe("sagittal");
  });
});
