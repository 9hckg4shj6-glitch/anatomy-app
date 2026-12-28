import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { areaById, areaDepth, areaEntries, areaFiles, lineById, lineDistance, lineIds, registerAreas, shapeGap } from "../src/areas";
import { pins, termById, type Term } from "../src/content";
import { hitsPin, landmarkAt, pinCenter, type Vec3 } from "../src/landmarks";

const ids = Object.keys(areaEntries);
const area = (id: string) => areaById(id)!;

/** 範囲のまん中寄り（縁からいちばん遠い格子の点） */
function deepest(id: string): Vec3 {
  const a = area(id);
  let best = -Infinity;
  let at: Vec3 = [0, 0, 0];
  for (let i = 0; i < a.d[0]; i++) for (let j = 0; j < a.d[1]; j++) for (let k = 0; k < a.d[2]; k++) {
    const v = a.data[k + a.d[2] * (j + a.d[1] * i)];
    if (v > best) [best, at] = [v, [a.lo[0] + i * a.h, a.lo[1] + j * a.h, a.lo[2] + k * a.h]];
  }
  return at;
}

describe("線のピン（溝・稜・縁・縫合を1本の帯で示す）", () => {
  it("どの線も部位の語とピンがあり、もとのピンの点のそばを通る", () => {
    expect(lineIds.length).toBeGreaterThan(100);
    for (const id of lineIds) {
      expect(termById.get(id)?.of, id).toBeTruthy();
      const line = lineById(id)!;
      expect(line, id).toBeTruthy();
      expect(line.w, id).toBeLessThan(0.007);
      const count = line.points.length / 4;
      expect(Math.max(line.n ?? count, count - (line.n ?? 0)), id).toBeLessThanOrEqual(160); // シェーダーの繰り返しの上限（src/viewer.ts の areaEdge。左右は別々に読む）
      for (const p of pins[id].at) expect(lineDistance(line, p), id).toBeLessThan(pins[id].r + 0.006);
    }
  });

  it("点と点の間も当たり、線から離れた所は外れ（脛骨の前縁は、点の間が 4cm ある）", () => {
    const pin = pins["anterior-border-of-tibia"];
    const line = lineById("anterior-border-of-tibia")!;
    for (let i = 0; i < line.points.length; i += 4) {
      const p: Vec3 = [line.points[i], line.points[i + 1], line.points[i + 2]];
      // 後ろ半分は、左の骨の上の線を右へ折り返したもの
      const own = !line.n || i / 4 < line.n;
      if (own) expect(hitsPin(p, pin, 0)).toBe(true);
      if (own !== !!line.n) expect(hitsPin([-p[0], p[1], p[2]], pin, 0)).toBe(true);
      expect(hitsPin([p[0] - 0.03, p[1], p[2]], pin)).toBe(false);
    }
  });
});

describe("面のピン（窩・関節面・器官の区分を実際の範囲で塗る）", () => {
  beforeAll(() => {
    for (const [system, file] of Object.entries(areaFiles)) {
      const packed = readFileSync(path.resolve(__dirname, "../public", file.url));
      expect(packed.length, file.url).toBe(file.bytes);
      registerAreas(system, new Uint8Array(gunzipSync(packed)));
    }
  });

  it("どの範囲も部位の語とピンがあり、系統が合い、塗る所がある", () => {
    expect(ids.length).toBeGreaterThan(190);
    for (const id of ids) {
      expect(termById.get(id)?.of, id).toBeTruthy();
      expect(termById.get(id)?.system, id).toBe(areaEntries[id].s);
      expect(pins[id], id).toBeTruthy();
      expect(area(id).data.length, id).toBe(area(id).d.reduce((a, b) => a * b, 1));
      expect(area(id).data.some((v) => v > 128), id).toBe(true);
    }
  });

  it("範囲は、もとのピンの近くにある（別の所を塗っていない）", () => {
    for (const id of ids) {
      const c = pinCenter(pins[id]);
      const a = areaEntries[id];
      expect(Math.hypot(...c.map((v, k) => v - a.c[k])), id).toBeLessThan(a.r + pins[id].r);
    }
  });

  it("まん中は当たり、遠い所は外れ。左右のある部位は左側も当たり、無い部位は折り返さない", () => {
    for (const id of ids) {
      const p = deepest(id);
      expect(hitsPin(p, pins[id], 0), id).toBe(true);
      expect(hitsPin([p[0], p[1] + 0.6, p[2]], pins[id]), id).toBe(false);
      if (areaEntries[id].m) expect(hitsPin([-p[0], p[1], p[2]], pins[id], 0), id).toBe(true);
    }
    expect(areaEntries["iliac-fossa"].m).toBe(1);
    expect(areaEntries["body-of-stomach"].m).toBeUndefined();
  });

  it("入れ子の部位は狭い方を選ぶ（寛骨臼と寛骨臼窩、幽門部と幽門管）", () => {
    const terms = (...list: string[]) => list.map((id) => termById.get(id)!) as Term[];
    expect(landmarkAt(deepest("acetabular-fossa"), terms("acetabulum", "acetabular-fossa"))?.id).toBe("acetabular-fossa");
    expect(landmarkAt(deepest("pyloric-canal"), terms("pyloric-part", "pyloric-canal"))?.id).toBe("pyloric-canal");
  });

  it("となり合う区分は重ならない（胃・膵臓・十二指腸・寛骨）", () => {
    for (const group of [
      ["cardia", "fundus-of-stomach", "body-of-stomach", "pyloric-antrum", "pyloric-canal", "pylorus"],
      ["head-of-pancreas", "neck-of-pancreas", "body-of-pancreas", "tail-of-pancreas"],
      ["superior-part-of-duodenum", "descending-part-of-duodenum", "horizontal-part-of-duodenum", "ascending-part-of-duodenum"],
      ["ilium", "ischium", "pubis"],
    ]) for (const id of group) {
      const p = deepest(id);
      expect(group.filter((other) => shapeGap(area(other), p) < -0.001), id).toEqual([id]);
    }
  });

  it("大脳皮質の野: ブローカ野とウェルニッケ野は左だけ、一次運動野と一次体性感覚野は中心溝をはさんで左右にある", () => {
    for (const id of ["broca-area", "wernicke-area"]) {
      expect(areaEntries[id].m, id).toBeUndefined();
      expect(areaEntries[id].c[0], id).toBeGreaterThan(0.03);
      expect(hitsPin(deepest(id), pins[id], 0), id).toBe(true);
    }
    const motor = areaEntries["primary-motor-cortex"], sensory = areaEntries["primary-somatosensory-cortex"], premotor = areaEntries["premotor-cortex"];
    expect([motor.m, sensory.m]).toEqual([1, 1]);
    expect(motor.c[2]).toBeGreaterThan(sensory.c[2]);
    expect(premotor.c[2]).toBeGreaterThan(motor.c[2]);
  });

  it("甲状腺: 右葉・左葉・峡部・錐体葉に分かれ、右葉は本人の右（x が負）", () => {
    expect(areaEntries["right-lobe-of-thyroid"].c[0]).toBeLessThan(-0.012);
    expect(areaEntries["left-lobe-of-thyroid"].c[0]).toBeGreaterThan(0.012);
    expect(Math.abs(areaEntries["isthmus-of-thyroid"].c[0])).toBeLessThan(0.004);
    expect(areaEntries["pyramidal-lobe"].c[1]).toBeGreaterThan(areaEntries["isthmus-of-thyroid"].c[1] + 0.01);
  });

  it("2026-12-28 の点検で直した丸のピンが、もとの誤った位置に戻っていない", () => {
    const at = (id: string) => pins[id].at[0];
    // 下前腸骨棘は、上前腸骨棘の 3cm 以上下で、寛骨臼より上
    expect(at("anterior-superior-iliac-spine")[1] - at("anterior-inferior-iliac-spine")[1]).toBeGreaterThan(0.03);
    expect(at("anterior-inferior-iliac-spine")[1]).toBeGreaterThan(at("acetabulum")[1] + 0.02);
    // 眼窩上孔は、眼窩の奥ではなく上縁
    expect(Math.abs(at("supra-orbital-foramen")[2] - at("frontal-notch")[2])).toBeLessThan(0.006);
    // 肩甲切痕は、烏口突起の内側・肩甲棘より前
    expect(at("suprascapular-notch")[0]).toBeGreaterThan(at("coracoid-process")[0] + 0.01);
    expect(at("suprascapular-notch")[2]).toBeGreaterThan(at("acromial-angle")[2] + 0.015);
    // 仙骨尖は正中、下顎頚は下顎頭より下
    expect(Math.abs(at("apex-of-sacrum")[0])).toBeLessThan(0.002);
    expect(at("head-of-mandible")[1] - at("neck-of-mandible")[1]).toBeGreaterThan(0.012);
  });

  it("格子の外は、縁から遠い外として扱う", () => {
    expect(areaDepth(area("acetabulum"), [0, 0, 0])).toBe(-Infinity);
    expect(shapeGap(area("acetabulum"), [0, 0, 0])).toBe(Infinity);
  });
});
