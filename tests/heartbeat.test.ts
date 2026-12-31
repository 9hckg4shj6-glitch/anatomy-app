import fs from "node:fs";
import { NodeIO, type Document } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { beatSeries, chamberVolume, excitement, MovingPoints, type BeatExtras } from "../src/motion-models/heartbeat";
import { HEARTBEAT_GLB } from "../src/motion-models/heartbeat-file";
import { CIRCULATION_ORGANS_GLB } from "../src/motion-models/circulation-organs-file";
import { ORGANS } from "../src/motion-models/body";
import { CONDUCTION, type CardiacCycle, type Chamber } from "../src/motions";

/** 拍動する心臓（docs/拍動する心臓.md）: 形のファイル・容積どおりの動き・興奮の順 */

const cycle = JSON.parse(fs.readFileSync("public/motions/cardiac-cycle.json", "utf8")) as CardiacCycle;
let doc: Document;
let extras: BeatExtras;
const read = async (file: string): Promise<Document> => {
  await MeshoptDecoder.ready;
  return new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.decoder": MeshoptDecoder }).read(`public/${file}`);
};
beforeAll(async () => {
  doc = await read(HEARTBEAT_GLB);
  extras = doc.getRoot().listScenes()[0].getExtras() as unknown as BeatExtras;
});
const part = (name: string) => doc.getRoot().listNodes().find((node) => node.getName() === name)!.getMesh()!.listPrimitives()[0];

describe("拍動する心臓の形", () => {
  it("心筋・4つの弁・腱索・大血管・刺激伝導系の部品と、動く量の値がある", () => {
    for (const name of ["myo", "ghost", "coronary", "cardiac-veins", "mitral-leaflets", "mitral-chordae", "tricuspid-leaflets", "tricuspid-chordae", "aortic-cusps", "pulmonary-cusps", "vessels", "conduction"]) {
      const primitive = part(name);
      for (const key of ["_MV", "_MA", "_MT", "_NV", "_INFO"]) expect(primitive.getAttribute(key), `${name} ${key}`).toBeTruthy();
      if (/leaflets|cusps|chordae/.test(name)) expect(primitive.getAttribute("_OPEN"), name).toBeTruthy();
    }
    expect(part("conduction").getAttribute("_COND")).toBeTruthy();
  });

  it("切り口は面の上にあり、心筋の三角形は縮みきっても裏返らない", () => {
    const primitive = part("myo");
    const position = primitive.getAttribute("POSITION")!;
    const matrix = doc.getRoot().listNodes().find((node) => node.getName() === "myo")!.getMatrix();
    const info = primitive.getAttribute("_INFO")!;
    const [v, p, i4] = [[0, 0, 0, 0], [0, 0, 0], [0, 0, 0, 0]];
    const { point, normal } = extras.plane;
    let cut = 0;
    let worst = 0;
    for (let i = 0; i < position.getCount(); i++) {
      info.getElement(i, i4);
      if (!i4[1]) continue;
      cut++;
      position.getElement(i, p);
      const q = [0, 1, 2].map((k) => matrix[k] * p[0] + matrix[4 + k] * p[1] + matrix[8 + k] * p[2] + matrix[12 + k]);
      worst = Math.max(worst, Math.abs(q.reduce((sum, x, k) => sum + (x - point[k]) * normal[k], 0)));
    }
    expect(cut).toBeGreaterThan(3000);
    expect(worst).toBeLessThan(0.02);
    // 興奮の時刻（_MA の4つめ）は 0〜1
    const time = primitive.getAttribute("_MA")!;
    for (let i = 0; i < time.getCount(); i += 97) {
      time.getElement(i, v);
      expect(v[3]).toBeGreaterThanOrEqual(0);
      expect(v[3]).toBeLessThanOrEqual(1.0001);
    }
  });

  it("容積の表: 心室の収縮で左心室は約 40% に、心房は心室が縮むと大きく・心房が縮むと小さくなる", () => {
    const lv = chamberVolume(extras, "lv", 1, 0) / chamberVolume(extras, "lv", 0, 0);
    expect(lv).toBeGreaterThan(0.34);
    expect(lv).toBeLessThan(0.46);
    for (const atrium of ["la", "ra"] as Chamber[]) {
      expect(chamberVolume(extras, atrium, 1, 0)).toBeGreaterThan(chamberVolume(extras, atrium, 0, 0));
      expect(chamberVolume(extras, atrium, 0, 1)).toBeLessThan(chamberVolume(extras, atrium, 0, 0) * 0.8);
    }
  });
});

describe("拍動する心臓の動き", () => {
  it("左心室の容積が心周期の曲線どおりに変わる", () => {
    const beat = beatSeries(cycle, extras);
    const list = cycle.volume.lv;
    const [min, max] = [Math.min(...list), Math.max(...list)];
    const [small, large] = [chamberVolume(extras, "lv", 1, 0), chamberVolume(extras, "lv", 0, 0)];
    for (let i = 0; i < list.length; i++) {
      const got = (chamberVolume(extras, "lv", beat(i / list.length).v, 0) - small) / (large - small);
      expect(got).toBeCloseTo((list[i] - min) / (max - min), 2);
    }
  });

  it("心房は心房収縮期に縮みきり、心室の収縮の終わりにはゆるんでいる。ねじれは収縮末期に最大", () => {
    const beat = beatSeries(cycle, extras);
    expect(beat(0.98).a).toBeGreaterThan(0.85);
    expect(beat(0.35).a).toBeLessThan(0.15);
    expect(beat(0.3).twist).toBeGreaterThan(0.95);
    expect(beat(0.45).twist).toBeLessThan(0.1);
    // 1コマ（¼ の速さで 60 コマ/秒＝1拍の 1/240）で跳ばない
    for (let i = 0; i < 240; i++) {
      const [p, q] = [beat(i / 240), beat((i + 1) / 240)];
      for (const key of ["v", "a", "twist"] as const) expect(Math.abs(p[key] - q[key]), `${key} ${i}`).toBeLessThan(0.12);
    }
  });

  it("粒の道の点は、動きの量が 0 なら動かず、縮むと動く", () => {
    const beat = { v: 0, a: 0, twist: 0 };
    const mv = new MovingPoints(extras.flow.mv, beat);
    const out: [number, number, number] = [0, 0, 0];
    mv.shift(4.5, out);
    expect(Math.hypot(...out)).toBe(0);
    beat.v = 1;
    mv.shift(4.5, out);
    expect(Math.hypot(...out)).toBeGreaterThan(0.3);
  });

  it("興奮は洞房結節 → 房室結節 → 房室束の順。PQ 間隔は 120〜200 ms", () => {
    const at = excitement(CONDUCTION.his + 0.001, cycle.period);
    expect(at.atria).toBeGreaterThan(at.node);
    expect(at.node).toBeGreaterThan(at.his);
    expect(at.his).toBeGreaterThan(0);
    const pq = (CONDUCTION.his + extras.ventMs[0] / 1000 / cycle.period - CONDUCTION.san) * cycle.period * 1000;
    expect(pq).toBeGreaterThan(120);
    expect(pq).toBeLessThan(200);
    expect(excitement(CONDUCTION.san - 0.05, cycle.period).atria).toBeLessThan(0);
  });
});

describe("循環の模型の臓器", () => {
  it("臓器ごとに実際の形がある", async () => {
    const organs = await read(CIRCULATION_ORGANS_GLB);
    const names = organs.getRoot().listNodes().map((node) => node.getName());
    for (const organ of ORGANS) expect(names, organ.id).toContain(organ.id);
  });
});
