import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins } from "../src/content";
import { closeUpSphere, osteologyStage, shownParts } from "../src/osteology/scene";
import { STEP_VIEWS, isStepOnlyView, type Lesson } from "../src/osteology/types";
import { VIEW_DIRECTIONS } from "../src/point-views";
import type { AppContext } from "../src/ui/context";

const lesson = scapulaJson as unknown as Lesson;

/** 共有の viewer の代わり（頼まれたことを記録するだけ） */
function fakeContext(options: { rightScapula?: boolean } = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const record = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
  const viewer = {
    onPick: (() => {}) as unknown,
    onViewMoved: (() => {}) as unknown,
    show: async (...args: unknown[]) => {
      calls.push({ name: "show", args });
      if (hold) await new Promise<void>((resolve) => (release = resolve));
    },
    sideOf: (element: string) => (element === "FJ3384" || element === "FJ3368" ? -1 : 1),
    partCenter: () => [-0.11, 1.27, 0.05],
    closeIn: record("closeIn"),
    setVisibleParts: record("setVisibleParts"),
    highlight: record("highlight"),
    reveal: record("reveal"),
    setLabel: record("setLabel"),
    hideCompass: record("hideCompass"),
    setPeel: record("setPeel"),
    select: record("select"),
    setFrameInset: record("setFrameInset"),
    setSection: record("setSection"),
  };
  const ctx = {
    viewer,
    signal: new AbortController().signal,
    index: {
      bounds: [[-0.9, -0.08, -0.2], [0.9, 1.64, 0.2]],
      terms: {
        scapula: { elements: options.rightScapula === false ? ["FJ3279"] : ["FJ3279", "FJ3384"], center: [-0.11, 1.27, 0.05], radius: 0.11 },
        humerus: { elements: ["FJ3262", "FJ3368"], center: [-0.17, 1.1, 0.03], radius: 0.17 },
        "spongy-substance": { elements: ["BI_spongy_bone_of_left_scapula", "FJ3368"], center: [-0.11, 1.27, 0.05], radius: 0.05 },
      },
    },
  } as unknown as AppContext;
  return { ctx, viewer, calls, holdShow: () => { hold = true; }, release: () => { hold = false; release?.(); } };
}

const last = (calls: { name: string; args: unknown[] }[], name: string) => calls.filter((c) => c.name === name).at(-1)?.args;

describe("骨学の学習の3D", () => {
  it("この骨だけ: 右の肩甲骨（と重ねる骨）だけを見せ、重ねる骨は半透明", async () => {
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", ["clavicle", "humerus"]);
    expect(await stage.apply({ scope: "single", view: "right", glow: ["glenoid-cavity"], overlay: "humerus" })).toBe("ok");
    expect(last(calls, "setVisibleParts")).toEqual([["FJ3384", "FJ3368"]]);
    const [glow, options] = last(calls, "highlight") as [string[], { keep: string[]; seeThrough: boolean; marks: unknown[] }];
    expect(glow).toEqual(["glenoid-cavity"]);
    expect(options.keep).toEqual(["scapula"]);
    expect(options.seeThrough).toBe(true);
    // 向きは右（本人の右＝ −X の側にカメラ）
    expect((last(calls, "closeIn") as unknown[])[3]).toEqual([...VIEW_DIRECTIONS.right]);
  });

  it("節ごとに見せる骨を替えられる（ことば・見分けるのレッスン）。カメラもその骨へ", async () => {
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", []);
    expect(await stage.apply({ bone: "humerus", scope: "single", view: "front", glow: ["head-of-humerus"] })).toBe("ok");
    expect(last(calls, "setVisibleParts")).toEqual([["FJ3368"]]);
    expect((last(calls, "highlight") as [string[], { keep: string[] }])[1].keep).toEqual(["humerus"]);
    // 書かなければ初めに渡した骨
    await stage.apply({ scope: "single", view: "back", glow: [] });
    expect(last(calls, "setVisibleParts")).toEqual([["FJ3384"]]);
  });

  it("この骨だけ: 右と正中の部品がある集まり（頭蓋）は左も見せる。左右1本ずつの骨は右だけ", () => {
    const side: Record<string, number | null> = { r: -1, l: 1, mid: 0 };
    const ctx = { viewer: { sideOf: (e: string) => side[e] ?? null }, index: { terms: { skull: { elements: ["r", "l", "mid"] }, femur: { elements: ["l", "r"] }, atlas: { elements: ["mid"] } } } } as unknown as AppContext;
    expect(shownParts(ctx, "skull")).toEqual(["r", "l", "mid"]);
    expect(shownParts(ctx, "femur")).toEqual(["r"]);
    expect(shownParts(ctx, "atlas")).toEqual(["mid"]);
    expect(shownParts(ctx, "nothing")).toEqual([]);
  });

  it("周囲の骨・全身: 部品は隠さず、周囲の骨はふだんの色、全身は皮膚も", async () => {
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", ["clavicle", "humerus"]);
    await stage.apply({ scope: "around", view: "back", glow: ["scapula"] });
    expect(last(calls, "setVisibleParts")).toEqual([null]);
    expect((last(calls, "highlight") as [string[], { isolate: boolean; keep: string[] }])[1]).toMatchObject({ isolate: true, keep: ["scapula", "clavicle", "humerus"] });
    await stage.apply({ scope: "whole", frame: "body", view: "back", glow: ["scapula"] });
    expect(last(calls, "show")).toEqual([{ systems: ["skeletal"], body: true }]);
    expect(last(calls, "highlight")).toEqual([["scapula"], {}]);
    // 本人の右の1本だけを光らせる（初めての骨学の「本人の右の上腕骨」）
    await stage.apply({ scope: "whole", frame: "upper", view: "front", glow: ["scapula"], side: "right" });
    expect(last(calls, "highlight")).toEqual([["scapula"], { side: -1 }]);
    await stage.apply({ scope: "around", view: "front", glow: ["scapula"], side: "right" });
    expect((last(calls, "highlight") as [string[], { side?: number }])[1].side).toBe(-1);
  });

  it("すばやく節を移ったら、前の頼みは後から上書きしない", async () => {
    const fake = fakeContext();
    const stage = osteologyStage(fake.ctx, "scapula", []);
    fake.holdShow();
    const first = stage.apply({ scope: "single", view: "back", glow: ["spine-of-scapula"] });
    fake.release();
    const second = stage.apply({ scope: "single", view: "right", glow: ["glenoid-cavity"] });
    expect(await first).toBe("stale");
    expect(await second).toBe("ok");
    expect(fake.calls.filter((c) => c.name === "highlight").map((c) => c.args[0])).toEqual([["glenoid-cavity"]]);
    expect(stage.current()?.view).toBe("right");
  });

  it("右の骨の部品が無ければ missing（左を右として見せない）", async () => {
    const { ctx } = fakeContext({ rightScapula: false });
    expect(await osteologyStage(ctx, "scapula", []).apply({ scope: "single", view: "back", glow: [] })).toBe("missing");
  });

  it("片付けで共有の viewer を元に戻す（ほかの画面に残さない）", async () => {
    const { ctx, viewer, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", []);
    await stage.apply({ scope: "single", view: "back", glow: ["scapula"], hideCompass: true, label: { termId: "scapula", text: "肩甲骨" } });
    stage.clear();
    expect(viewer.onPick).toBeNull();
    expect(viewer.onViewMoved).toBeNull();
    expect(last(calls, "setVisibleParts")).toEqual([null]);
    expect(last(calls, "highlight")).toEqual([[]]);
    expect(last(calls, "hideCompass")).toEqual([false]);
    expect(last(calls, "setFrameInset")).toEqual([0]);
    expect(last(calls, "setSection")).toEqual([null]);
    expect(stage.current()).toBeNull();
  });

  it("骨を切る（cut）: この骨だけの範囲で面で切り、切り口に中の語の右の部品を見せる。全身の範囲では切らない", async () => {
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", []);
    const cut = { normal: [0, 0, -1] as [number, number, number], at: -0.05, show: ["spongy-substance"] };
    await stage.apply({ scope: "single", view: "front", glow: [], cut });
    expect(last(calls, "setVisibleParts")).toEqual([["FJ3384", "FJ3368"]]);
    expect(last(calls, "setSection")).toEqual([{ axis: "z", at: -0.05, keep: 1, normal: [0, 0, -1] }]);
    await stage.apply({ scope: "whole", view: "front", glow: [], cut });
    expect(last(calls, "setSection")).toEqual([null]);
    await stage.apply({ scope: "single", view: "front", glow: [] });
    expect(last(calls, "setSection")).toEqual([null]);
  });

  it("寄せて映す（closeUp）: ピンがみな入る球の中心へ寄る。無ければ骨全体", async () => {
    const ids = ["acromion", "coracoid-process", "glenoid-cavity"];
    const sphere = closeUpSphere(ids)!;
    for (const id of ids) {
      const pin = pins[id];
      for (const at of pin.region ? [pin.region.c] : pin.at) {
        expect(Math.hypot(at[0] - sphere.center[0], at[1] - sphere.center[1], at[2] - sphere.center[2])).toBeLessThan(sphere.radius);
      }
    }
    expect(sphere.radius).toBeGreaterThanOrEqual(0.035);
    expect(closeUpSphere(["no-such-term"])).toBeNull();
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", []);
    await stage.apply({ scope: "single", view: "front", glow: [], closeUp: ids });
    const [point, radius] = last(calls, "closeIn") as [number[], number];
    expect(point[0]).toBeCloseTo(sphere.center[0], 5);
    expect(point[2]).toBeCloseTo(sphere.center[2], 5);
    expect(radius).toBeCloseTo(sphere.radius, 5);
    // 寄せなければ骨全体の半径（0.11 の 1.12倍）
    await stage.apply({ scope: "single", view: "front", glow: [] });
    expect((last(calls, "closeIn") as [number[], number])[1]).toBeCloseTo(0.11 * 1.12, 5);
  });

  it("レッスンで使う向きはすべて3Dの向きにある", () => {
    const views = lesson.steps.flatMap((step) => [step.view, ...("alt" in step ? (step.alt ?? []).flatMap((alt) => alt.view ?? []) : [])]);
    for (const view of views) expect(isStepOnlyView(view) ? STEP_VIEWS[view] : VIEW_DIRECTIONS[view]).toBeTruthy();
  });
  it("選んだ骨へ寄る（near）・薄くする骨（faded）は塗り分けから外して透かす・寄せる倍率（zoom）。片付けで薄くした骨を戻す", async () => {
    const { ctx, calls } = fakeContext();
    const stage = osteologyStage(ctx, "scapula", []);
    await stage.apply({ scope: "whole", view: "front", glow: [], focus: ["scapula"], side: "right", paint: [["scapula", "#111"], ["humerus", "#222"]], faded: ["humerus"] });
    expect((last(calls, "highlight") as [string[], { marks: unknown[] }])[1].marks).toEqual([["scapula", "#111"]]);
    expect(last(calls, "setPeel")).toEqual([[], ["humerus"]]);
    const wide = (last(calls, "closeIn") as [unknown, number])[1];
    await stage.apply({ scope: "whole", view: "front", glow: [], focus: ["scapula"], side: "right", zoom: 0.5 });
    expect((last(calls, "closeIn") as [unknown, number])[1]).toBeCloseTo(wide * 0.5);
    // 選んだ骨へ寄る: その骨を中心に（全身の寄せより先）、fade ならほかを薄く
    await stage.apply({ scope: "whole", view: "front", glow: ["humerus"], focus: ["scapula"], near: { id: "humerus", fade: true } });
    const [center, radius] = last(calls, "closeIn") as [number[], number];
    expect(radius).toBeCloseTo(0.17 * 2.4);
    expect(center[0]).toBeCloseTo(-0.17);
    expect((last(calls, "highlight") as [string[], { isolate: boolean }])[1].isolate).toBe(true);
    stage.clear();
    expect(last(calls, "setPeel")).toEqual([[], []]);
  });
});
