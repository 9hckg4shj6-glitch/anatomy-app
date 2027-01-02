import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import {
  CUT_LEVELS, History, PRESETS, STARTERS, initialState, isChanged, modelModeOf, nextLayer, partAt, partName, presetOf, readSaves, revealed, saveName,
  starterState, toSpec, toggleSystem, toggleThin, veilOf, withOffset, withPart, withPreset, withoutOffset, withoutPart,
} from "../src/model-state";

// 部品: kidneyR（右）・kidneyL（左）・aorta（正中）。語: 腎臓（左右）・大動脈・腹部（全部）
const SIDES: Record<string, -1 | 0 | 1> = { kidneyR: -1, kidneyL: 1, aorta: 0 };
const ELEMENTS: Record<string, string[]> = { kidney: ["kidneyR", "kidneyL"], aorta: ["aorta"], abdomen: ["kidneyR", "kidneyL", "aorta"] };
const sideOf = (id: string) => SIDES[id] ?? null;
const elementsOf = (term: string) => ELEMENTS[term] ?? [];
const names: Record<string, string> = { kidney: "腎臓", aorta: "大動脈", abdomen: "腹部" };

describe("3D模型の状態", () => {
  it("押した部品のまとまりは、左右のある語なら押した側だけ（右の腎臓）", () => {
    const part = partAt("kidneyR", 0, ["kidney", "abdomen"], elementsOf, sideOf);
    expect(part.elements).toEqual(["kidneyR"]);
    expect(partName(part, (id) => names[id])).toBe("右の腎臓");
    const left = partAt("kidneyL", 0, ["kidney", "abdomen"], elementsOf, sideOf);
    expect(partName(left, (id) => names[id])).toBe("左の腎臓");
    expect(left.key).not.toBe(part.key);
  });

  it("まとまりを大きくすると、押した側と正中の部品を集める。正中の部品からなら両側", () => {
    const part = partAt("kidneyR", 1, ["kidney", "abdomen"], elementsOf, sideOf);
    expect(part.elements.sort()).toEqual(["aorta", "kidneyR"]);
    const middle = partAt("aorta", 1, ["aorta", "abdomen"], elementsOf, sideOf);
    expect(middle.elements.sort()).toEqual(["aorta", "kidneyL", "kidneyR"]);
    expect(partName(middle, (id) => names[id])).toBe("腹部");
    // まとまりの大きさは語の数を超えない
    expect(partAt("kidneyR", 9, ["kidney", "abdomen"], elementsOf, sideOf).term).toBe("abdomen");
  });

  it("語の無い部品は、その部品だけ。語の部品の一覧は書きかえない", () => {
    const part = partAt("loose", 0, [], elementsOf, sideOf);
    expect(part).toEqual({ key: "@loose", term: null, elements: ["loose"] });
    partAt("kidneyR", 1, ["kidney", "abdomen"], elementsOf, () => null);
    expect(ELEMENTS.abdomen).toEqual(["kidneyR", "kidneyL", "aorta"]);
  });

  it("隠すと薄くするは片方だけ。押すとそのまとまりだけ戻り、全部戻すこともできる", () => {
    const kidney = partAt("kidneyR", 0, ["kidney"], elementsOf, sideOf);
    const aorta = partAt("aorta", 0, ["aorta"], elementsOf, sideOf);
    let state = withPart(initialState(), kidney, "hidden");
    state = withPart(state, kidney, "faded");
    expect(state.hidden).toEqual([]);
    expect(state.faded.map((part) => part.key)).toEqual([kidney.key]);
    state = withPart(state, aorta, "hidden");
    expect(toSpec(state, null)).toMatchObject({ hidden: ["aorta"], faded: ["kidneyR"] });
    expect(withoutPart(state, aorta.key).hidden).toEqual([]);
    expect(withoutPart(state)).toMatchObject({ hidden: [], faded: [] });
  });

  it("部品を動かすと量を足していき、元の位置へで消える", () => {
    let state = withOffset(initialState(), ["kidneyR"], [0.1, 0, 0]);
    state = withOffset(state, ["kidneyR", "aorta"], [0.05, 0.02, 0]);
    expect(state.offsets.kidneyR[0]).toBeCloseTo(0.15);
    expect(state.offsets.aorta).toEqual([0.05, 0.02, 0]);
    expect(isChanged(state)).toBe(true);
    expect(Object.keys(withoutOffset(state, ["aorta"]).offsets)).toEqual(["kidneyR"]);
    expect(isChanged(withoutOffset(state))).toBe(false);
  });

  it("系統の名前で出し入れすると、前の濃さに戻る", () => {
    let state = initialState();
    state.opacity.skeletal = 0.4;
    state = toggleSystem(state, "skeletal");
    expect(state.opacity.skeletal).toBe(0);
    state = toggleSystem(state, "skeletal");
    expect(state.opacity.skeletal).toBe(0.4);
    // はじめて出す系統は 1（皮膚はうっすら）
    expect(toggleSystem(state, "nervous").opacity.nervous).toBe(1);
    expect(toggleSystem({ ...state, opacity: { ...state.opacity, body: 0 } }, "body").opacity.body).toBe(0.25);
  });

  it("組み合わせの見本: はじめは「骨と内臓」で、見本を選ぶとその見本の印が付く", () => {
    expect(presetOf(initialState())).toBe("organs");
    const state = withPreset(initialState(), "muscles");
    expect(presetOf(state)).toBe("muscles");
    expect(state.opacity.digestive).toBeUndefined();
    state.opacity.skeletal = 0.5;
    expect(presetOf(state)).toBeNull();
    for (const preset of PRESETS) expect(Object.values(preset.opacity).every((value) => value >= 0 && value <= 1)).toBe(true);
  });

  it("元に戻すは新しい順で、写しなので後から変えても残した状態は変わらない", () => {
    const history = new History(2);
    const state = initialState();
    history.push(state);
    state.explode = 0.5;
    history.push(state);
    state.explode = 0.9;
    history.push(state);
    expect(history.size).toBe(2);
    expect(history.pop()?.explode).toBe(0.9);
    expect(history.pop()?.explode).toBe(0.5);
    expect(history.pop()).toBeUndefined();
  });

  it("3Dに渡す見せ方: 選んだ部品と、これだけ見る・片側・分解", () => {
    const part = partAt("kidneyR", 0, ["kidney"], elementsOf, sideOf);
    const spec = toSpec({ ...initialState(), solo: true, side: "right", explode: 0.3 }, part);
    expect(spec).toMatchObject({ selected: ["kidneyR"], solo: true, side: "right", explode: 0.3 });
  });
});

describe("3D模型の2つの使い方", () => {
  it("アドレスで選んだ使い方、無ければ前に選んだ使い方、どちらも無ければ見る", () => {
    expect(modelModeOf("free", "look")).toBe("free");
    expect(modelModeOf("look", "free")).toBe("look");
    expect(modelModeOf("", "free")).toBe("free");
    expect(modelModeOf("", undefined)).toBe("look");
    expect(modelModeOf("xyz", "other")).toBe("look");
  });
});

describe("3D模型の使いやすさ（2027-01-02）", () => {
  const index = JSON.parse(readFileSync("public/models/index.json", "utf8")) as { terms: Record<string, { elements: string[] }>; systems: Record<string, unknown>; bounds: [number[], number[]] };

  it("戻したものをやり直せる。新しく変えたら、やり直しは消える", () => {
    const history = new History();
    const first = initialState();
    history.push(first);
    const second = { ...initialState(), explode: 0.5 };
    expect(history.undo(second)?.explode).toBe(0);
    expect(history.redoSize).toBe(1);
    expect(history.redo(first)?.explode).toBe(0.5);
    expect(history.redo(second)).toBeUndefined();
    history.undo(second);
    history.push(first);
    expect(history.redoSize).toBe(0);
    expect(new History().undo(first)).toBeUndefined();
  });

  it("系統は 出す・透かす・しまう。出していない系統を透かすと、透けて出る", () => {
    const state = initialState();
    expect(veilOf(state, "skeletal")).toBe("full");
    const thin = toggleThin(state, "skeletal");
    expect(veilOf(thin, "skeletal")).toBe("thin");
    expect(veilOf(toggleThin(thin, "skeletal"), "skeletal")).toBe("full");
    expect(veilOf(state, "muscular")).toBe("off");
    expect(veilOf(toggleThin(state, "muscular"), "muscular")).toBe("thin");
  });

  it("同じ所をもう一度タップすると1つ奥へ、一番奥の次は手前へ", () => {
    expect(nextLayer(["a", "b", "c"], "a")).toBe(1);
    expect(nextLayer(["a", "b", "c"], "c")).toBe(0);
    expect(nextLayer(["a", "b"], null)).toBe(0);
    expect(nextLayer([], null)).toBe(-1);
  });

  it("探した部位は、隠していても、片側だけで消えていても、系統が出ていなくても見えるように", () => {
    const kidney = partAt("kidneyR", 0, ["kidney"], elementsOf, sideOf);
    const aorta = partAt("aorta", 0, ["aorta"], elementsOf, sideOf);
    let state = withPart(withPart(initialState(), kidney, "hidden"), aorta, "faded");
    state = { ...state, side: "left", solo: true, opacity: { ...state.opacity, urogenital: 0 } };
    const next = revealed(state, ["kidneyR"], "urogenital");
    expect(next.hidden).toEqual([]);
    expect(next.faded.map((part) => part.key)).toEqual(["aorta"]);
    expect(next).toMatchObject({ side: "both", solo: false });
    expect(next.opacity.urogenital).toBe(1);
  });

  it("見本の場面の語・系統はみな3Dにあり、断面の高さは体の中", () => {
    for (const starter of STARTERS) {
      for (const id of [...(starter.hide ?? []), ...(starter.fade ?? []), ...(starter.focus ?? []), ...(starter.solo ? [starter.solo] : [])]) {
        expect(termById.has(id), `${starter.id}: ${id}`).toBe(true);
        expect(index.terms[id]?.elements.length, `${starter.id}: ${id}`).toBeGreaterThan(0);
      }
      for (const system of Object.keys(starter.opacity)) expect(index.systems[system], `${starter.id}: ${system}`).toBeTruthy();
      const { state, part } = starterState(starter, (id) => index.terms[id]?.elements ?? []);
      expect(state.hidden.length + state.faded.length).toBe((starter.hide?.length ?? 0) + (starter.fade?.length ?? 0));
      expect(!!part).toBe(!!starter.solo);
    }
    for (const [, at] of CUT_LEVELS) expect(at > index.bounds[0][1] && at < index.bounds[1][1]).toBe(true);
  });

  it("保存した模型は、書いて読んでも同じ。形の違うもの・無くなった部品は除く", () => {
    const kidney = partAt("kidneyR", 0, ["kidney"], elementsOf, sideOf);
    const state = withOffset(withPart(initialState(), kidney, "hidden"), ["aorta", "gone"], [0.1, 0, 0]);
    state.section = { axis: "y", at: 1.1, keep: 1 };
    const saved = { id: "a", name: "腎臓を外した所", state, view: [[0, 1, 0], [0, 1, 3]], savedAt: "2027-01-02T00:00:00Z" };
    const known = (id: string) => id in SIDES;
    const [read, ...rest] = readSaves(JSON.parse(JSON.stringify([saved, { id: 1 }, null, { id: "b", name: "x" }])), known);
    expect(rest).toEqual([]);
    expect(read.state.hidden).toEqual([kidney]);
    expect(Object.keys(read.state.offsets)).toEqual(["aorta"]);
    expect(read.state.section).toEqual({ axis: "y", at: 1.1, keep: 1 });
    expect(read.view).toEqual(saved.view);
    expect(readSaves("こわれた値", known)).toEqual([]);
  });

  it("保存の名前の案は、外した部品・断面・組み合わせから", () => {
    const kidney = partAt("kidneyR", 0, ["kidney"], elementsOf, sideOf);
    const name = (id: string) => names[id];
    expect(saveName(withPart(initialState(), kidney, "hidden"), name, 0)).toBe("右の腎臓を外した所");
    expect(saveName(withPart(initialState(), kidney, "faded"), name, 0)).toBe("右の腎臓を透かした所");
    expect(saveName({ ...initialState(), section: { axis: "x", at: 0, keep: -1 } }, name, 0)).toBe("矢状断");
    expect(saveName(initialState(), name, 0)).toBe("骨と内臓");
    expect(saveName({ ...initialState(), opacity: { nervous: 1 } }, name, 2)).toBe("模型 3");
  });
});
