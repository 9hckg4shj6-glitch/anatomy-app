import fs from "node:fs";
import * as THREE from "three";
import { JOINT_MOTIONS, kindsOf, MIN_KIND_RUN, poseAt, type JointMotionData } from "../src/joint-motions";
import { REWIND } from "../src/motion-models/fetal";
import { swallowState } from "../src/motion-models/swallow";
import { buildSwallow } from "../src/motion-models/swallow";
import { buildBreathing } from "../src/motion-models/breathing";
import { catmullRom, heartState, smoothCyclic, type BreathingData, type CardiacCycle } from "../src/motions";
import { motionProgress } from "../src/viewer";
import { fetalModel, readModelsFromDisk } from "./schematic-models";

readModelsFromDisk();

/** 動きのなめらかさ（docs/動きの図鑑.md「動きのなめらかさの見直し」）: 1コマで跳ぶ・点ごとに止まりかける・一瞬で切り替わる所が無いこと */

const joints = new Map<string, JointMotionData>(JOINT_MOTIONS.map((info) => [info.id, JSON.parse(fs.readFileSync(`public/motions/joints/${info.id}.json`, "utf8"))]));
const cycle = JSON.parse(fs.readFileSync("public/motions/cardiac-cycle.json", "utf8")) as CardiacCycle;
const breathing = JSON.parse(fs.readFileSync("public/motions/breathing.json", "utf8")) as BreathingData;

/** f の u の間隔 du ごとの変化のいちばん大きい値 */
function maxStep(f: (u: number) => number, du: number, from = 0, to = 1): number {
  let max = 0;
  let last = f(from);
  for (let u = from + du; u <= to + 1e-9; u += du) {
    const v = f(u);
    max = Math.max(max, Math.abs(v - last));
    last = v;
  }
  return max;
}

describe("関節と筋の動き", () => {
  it("どの関節も1コマ（1周の 1/96）で 12° より大きく跳ばない（肩の外転 90° の近くで屈曲と回旋が ±70° 跳んでいた）", () => {
    for (const [id, d] of joints) {
      for (const [joint, values] of Object.entries(d.pose)) {
        const step = Math.max(...values.map((v, k) => Math.abs(v - values[(k - 1 + values.length) % values.length])));
        expect(step, `${id} ${joint}`).toBeLessThan(12);
      }
    }
  });

  it("点と点の間は曲線でつなぎ、点の上で速さが折れない（左右の傾きがそろう）", () => {
    const d = joints.get("elbow-flex")!;
    const n = d.frames;
    for (const k of [10, 20, 60]) {
      const u = k / n;
      const h = 1e-4;
      const left = (poseAt(d, u).elbow - poseAt(d, u - h).elbow) / h;
      const right = (poseAt(d, u + h).elbow - poseAt(d, u).elbow) / h;
      expect(Math.abs(left - right)).toBeLessThan(Math.max(1, Math.abs(left) * 0.02));
      expect(poseAt(d, u).elbow).toBeCloseTo(d.pose.elbow[k], 6);
    }
    expect(catmullRom(0, 1, 2, 3, 0.5)).toBeCloseTo(1.5, 9);
  });

  it("筋の働き方は MIN_KIND_RUN 点より短く切り替わらない（色・縞・札が点滅しない）", () => {
    for (const [id, d] of joints) {
      for (const m of d.muscles) {
        const kinds = kindsOf(d, m);
        const n = kinds.length;
        const starts = kinds.flatMap((k, i) => (k !== kinds[(i - 1 + n) % n] ? [i] : []));
        if (starts.length < 2) continue;
        for (let i = 0; i < starts.length; i++) {
          const length = (starts[(i + 1) % starts.length] - starts[i] + n) % n;
          expect(length, `${id} ${m.term} ${starts[i]}`).toBeGreaterThanOrEqual(MIN_KIND_RUN);
        }
      }
    }
  });
});

describe("筋の作用・運動の用語の骨の動き（viewer の playAction）", () => {
  it("初めの姿勢で止まる → 動く → 終わりで止まる → なめらかに戻る。1回の境目でも跳ばない", () => {
    expect(motionProgress(0.1)).toBe(0);
    expect(motionProgress(2.6)).toBe(1);
    const cycleSeconds = 4;
    expect(maxStep(motionProgress, 0.01, 0, cycleSeconds * 2)).toBeLessThan(0.02);
    // 戻る途中は 0 と 1 の間（前は終わりから初めへ一瞬で戻った）
    expect(motionProgress(3.5)).toBeGreaterThan(0.1);
    expect(motionProgress(3.5)).toBeLessThan(0.9);
  });
});

describe("模型の動き", () => {
  it("心臓の弁は 1拍の 1/1000 で開きの 1割より大きく変わらない（数 ms で開ききっていた）", () => {
    for (const key of ["mi", "ao", "ti", "po"] as const) {
      expect(maxStep((u) => heartState(cycle, u).open[key], 0.001), key).toBeLessThan(0.1);
      // 開いている時と閉じている時はある
      const values = Array.from({ length: 200 }, (_, i) => heartState(cycle, i / 200).open[key]);
      expect(Math.max(...values)).toBeGreaterThan(0.95);
      expect(Math.min(...values)).toBeLessThan(0.02);
    }
  });

  it("呼吸の容積は 24 位相の点の上で速さが折れない", () => {
    const n = breathing.volume.length;
    for (let k = 0; k < n; k++) {
      const u = k / n;
      const h = 1e-5;
      const left = (smoothCyclic(breathing.volume, u) - smoothCyclic(breathing.volume, u - h)) / h;
      const right = (smoothCyclic(breathing.volume, u + h) - smoothCyclic(breathing.volume, u)) / h;
      expect(Math.abs(left - right), String(k)).toBeLessThan(5);
    }
  });

  it("呼吸の矢印は流れの向きが変わる所でなめらかにのび縮みし、出る・消えるで一瞬に入れかわらない", () => {
    const model = buildBreathing();
    const length = (group: THREE.Object3D) => (group.visible ? group.children[0].scale.x : 0);
    model.update(0.5, -0.3, 0.016);
    let last = [length(model.arrows.inhale[0]), length(model.arrows.exhale[0])];
    for (let f = -0.3; f <= 0.3; f += 0.01) {
      model.update(0.5, f, 0.016);
      const now = [length(model.arrows.inhale[0]), length(model.arrows.exhale[0])];
      expect(Math.abs(now[0] - last[0]), f.toFixed(2)).toBeLessThan(0.5);
      expect(Math.abs(now[1] - last[1]), f.toFixed(2)).toBeLessThan(0.5);
      // 吸う矢印と吐く矢印は同時に出ない
      expect(now[0] > 0 && now[1] > 0).toBe(false);
      last = now;
    }
  });

  it("嚥下: 食塊は口から胃まで止まりかけずに進み、息の流れは止まる所・再開する所・1周の境目で跳ばない", () => {
    const model = buildSwallow();
    let bolus: THREE.Object3D | null = null;
    model.root.traverse((o) => {
      if (o.userData.pick === "bolus") bolus = o;
    });
    const at = (u: number) => {
      model.update(u, 0.01, { dots: null, option: "normal", quiz: false });
      return bolus!.position.clone();
    };
    const du = 0.002;
    let prev = at(0.13);
    for (let u = 0.13 + du; u < 0.83; u += du) {
      const p = at(u);
      expect(p.distanceTo(prev) / du, u.toFixed(3)).toBeGreaterThan(1);
      prev = p;
    }
    expect(maxStep((u) => swallowState(u).breath, 0.001)).toBeLessThan(0.05);
    expect(Math.abs(swallowState(0.9999).breath - swallowState(0).breath)).toBeLessThan(0.05);
    // 断面の模型（約 13 万頂点）を 350 回動かすので、ほかのテストと並ぶと 5 秒を越えることがある
  }, 30000);

  it("胎児循環: 1周の終わりに、生まれた後の形から次の周の初めの形へゆっくり戻る", async () => {
    const model = await fetalModel();
    let lung: THREE.Object3D | null = null;
    model.root.traverse((o) => {
      if (!lung && o.userData.pick === "lung") lung = o;
    });
    const scale = (u: number) => {
      model.update(u, 0.01, { dots: null, option: "", quiz: false });
      return lung!.scale.x;
    };
    expect(scale(0.95)).toBeGreaterThan(scale(0.5) * 1.3);
    expect(Math.abs(scale(0.99999) - scale(0))).toBeLessThan(0.01);
    expect(maxStep(scale, 0.001, REWIND[0] - 0.01, 1)).toBeLessThan(0.15);
  });
});
