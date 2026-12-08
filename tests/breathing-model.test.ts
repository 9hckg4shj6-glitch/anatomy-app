import { describe, expect, it } from "vitest";
import { breathShift, buildBreathing, DEEP_SECTION, type BreathPlane } from "../src/motion-models/breathing";
import SECTION from "../src/motion-models/breathing-section.json";

/** 呼吸の断面の模型（docs/動きの図鑑.md「呼吸の模型の作り直し」） */
describe("呼吸の断面の模型", () => {
  const frame = (plane: BreathPlane) => (SECTION as unknown as Record<BreathPlane, { frame: number[] }>)[plane].frame;

  it("ずらしの場は深呼吸の大きさまで、どこでも折れ返らない（ヤコビアンの行列式が正）", () => {
    for (const plane of ["coronal", "sagittal"] as const) {
      const [h0, h1, y0, y1] = frame(plane);
      for (const T of [1, DEEP_SECTION]) {
        let worst = Infinity;
        let where = "";
        const e = 0.05;
        const a: [number, number] = [0, 0];
        const b: [number, number] = [0, 0];
        const c: [number, number] = [0, 0];
        for (let h = h0; h <= h1; h += 0.15) {
          for (let y = y0; y <= Math.min(y1, 19); y += 0.15) {
            breathShift(plane, h, y, T, a);
            breathShift(plane, h + e, y, T, b);
            breathShift(plane, h, y + e, T, c);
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
        // 安静は 0.3 より大きく、深呼吸（目安の大きな動き）でも 0.1 より大きい（つぶれても裏返らない）
        expect(worst, `${plane} T=${T} ${where}`).toBeGreaterThan(T === 1 ? 0.3 : 0.1);
      }
    }
  });

  it("吸うと横隔膜のドームと肺の底が下がり、肺尖と脊柱は動かず、胸壁は横・前へ広がる", () => {
    const out: [number, number] = [0, 0];
    breathShift("coronal", -7.5, -1, 1, out);
    expect(out[1]).toBeLessThan(-1.5);
    breathShift("coronal", -5, 15.8, 1, out);
    expect(Math.abs(out[1])).toBeLessThan(0.15);
    breathShift("coronal", 0, -12, 1, out);
    expect(Math.hypot(...out)).toBeLessThan(0.05);
    breathShift("coronal", -16.5, -3, 1, out);
    expect(out[0]).toBeLessThan(-0.8);
    expect(out[1]).toBeGreaterThan(0.3);
    breathShift("sagittal", 14.5, 2, 1, out);
    expect(out[0]).toBeGreaterThan(0.9);
    breathShift("sagittal", -9.5, 2, 1, out);
    expect(Math.abs(out[0])).toBeLessThan(0.05);
  });

  it("模型を組み立てて動かせる（断面を切り替え、札がついて行く）", () => {
    const model = buildBreathing();
    const trachea = model.tags.find((t) => t.text === "横隔膜" && t.plane === "coronal")!;
    const y0 = trachea.at[1];
    model.update(1, 0.5, 0.016);
    expect(trachea.at[1]).toBeLessThan(y0 - 0.5);
    model.setPlane("sagittal");
    model.update(0.3, -0.5, 0.016);
    expect(model.plane).toBe("sagittal");
  });
});
