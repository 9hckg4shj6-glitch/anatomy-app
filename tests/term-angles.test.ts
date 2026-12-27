import { readFileSync } from "node:fs";
import path from "node:path";
import { isDrawn, termById, terms, type ModelIndex } from "../src/content";
import type { Vec3 } from "../src/landmarks";
import { orbitAngle, orbitBetween } from "../src/orbit-path";
import { termAngles, tourOrder } from "../src/term-angles";
import { growTransform, thumbTarget } from "../src/ui/figure-grow";

const index = JSON.parse(readFileSync(path.resolve(__dirname, "../public/models/index.json"), "utf8")) as ModelIndex;
const keys = (id: string) => termAngles(termById.get(id)!, index).map((angle) => angle.key);

/** docs/使えそうな素材とUI.md 組み合わせ2 */
describe("代表の向き", () => {
  it("前から・横からは必ずあり、前から見えにくい語と骨の部位には見やすい向きも", () => {
    expect(keys("femur")).toEqual(["front", "side"]);
    expect(keys("infraspinatus")).toEqual(["front", "side", "best"]);
    expect(keys("occipital-lobe")).toContain("side");
    const landmark = terms.find((term) => term.of && index.terms[term.id] && termAngles(term, index).some((angle) => angle.key === "best"))!;
    expect(termAngles(landmark, index).find((angle) => angle.key === "best")!.from).toBeUndefined();
  });

  it("横からは、その語のある側から（右の語は右、左の語は左）", () => {
    for (const term of terms) {
      const side = termAngles(term, index).find((angle) => angle.key === "side");
      if (!side) continue;
      const x = index.terms[term.id].center[0];
      expect(side.from![0]).toBe(x > 0.012 ? 1 : -1);
      expect(side.frame!.radius).toBeGreaterThan(0);
    }
  });

  it("図で示す語には出さない。順に見せる並びは、その語にある向きだけで、前から始まる", () => {
    for (const term of terms) {
      const angles = termAngles(term, index);
      if (isDrawn(term)) expect(angles).toEqual([]);
      const order = tourOrder(term, angles);
      if (!angles.length) expect(order).toEqual([]);
      else expect(order[0]).toBe("front");
      for (const key of order) expect(angles.some((angle) => angle.key === key)).toBe(true);
    }
  });
});

describe("カメラの回り込み", () => {
  it("前から後ろへ移るとき、体の中を通らず同じ距離のまま回る", () => {
    for (let i = 0; i <= 10; i++) expect(Math.hypot(...orbitBetween([0, 0, 2], [0, 0, -2], i / 10))).toBeCloseTo(2, 6);
    expect(Math.abs(orbitBetween([0, 0, 2], [0, 0, -2], 0.5)[0])).toBeCloseTo(2, 6);
  });

  it("始めと終わりは元の位置で、短い方へ回る", () => {
    const from: Vec3 = [-1, 0.4, -1], to: Vec3 = [1, -0.2, -2];
    orbitBetween(from, to, 0).forEach((v, k) => expect(v).toBeCloseTo(from[k], 6));
    orbitBetween(from, to, 1).forEach((v, k) => expect(v).toBeCloseTo(to[k], 6));
    // 後ろどうしなら後ろを通る（前を回らない）
    expect(orbitBetween(from, to, 0.5)[2]).toBeLessThan(0);
    expect(orbitAngle([0, 0, 1], [0, 0, -3])).toBeCloseTo(Math.PI, 6);
  });
});

describe("平面図の小さな絵が大きな図になる", () => {
  it("小さな絵（3:2・余白つき）の中身が、大きな図の枠に合う", () => {
    const wide = thumbTarget({ left: 100, top: 50, width: 300, height: 100 });
    expect(wide.width * (1 - 12 / 240)).toBeCloseTo(300, 6);
    expect(wide.left + wide.width / 2).toBeCloseTo(250, 6);
    const tall = thumbTarget({ left: 0, top: 0, width: 100, height: 300 });
    expect(tall.width * (1 - 12 / 240)).toBeCloseTo(450, 6);
    expect(tall.top + tall.height / 2).toBeCloseTo(150, 6);
    expect(growTransform({ left: 10, top: 20, width: 100, height: 50 }, { left: 30, top: 60, width: 200, height: 100 })).toBe("translate(20.0px, 40.0px) scale(2.0000, 2.0000)");
  });
});
