import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import { preferences } from "../src/settings";
import { dayPlan } from "../src/ui/review";
import { preferLesson } from "../src/ui/quiz";
import { playRows } from "../src/ui/study-hub";
import { termCard } from "../src/ui/term-card";
import { screenTerms } from "../src/ui/term-footer";
import { lookup } from "../src/search";

describe("今日の分（docs/整理-2026-12-30.md）", () => {
  it("決めた数を解いたら、残っていても終わり", () => {
    expect(dayPlan(62, 0, 20)).toMatchObject({ left: 20, done: false });
    expect(dayPlan(55, 7, 20)).toMatchObject({ left: 13, done: false });
    expect(dayPlan(42, 20, 20)).toMatchObject({ left: 0, done: true });
  });
  it("問題が少ない日は全部で終わり、何も解いていない日は「終わり」にしない", () => {
    expect(dayPlan(5, 0, 20)).toMatchObject({ left: 5, done: false });
    expect(dayPlan(0, 5, 20)).toMatchObject({ left: 0, done: true });
    expect(dayPlan(0, 0, 20)).toMatchObject({ left: 0, done: false });
  });
  it("「全部」なら、問題が無くなるまで", () => expect(dayPlan(42, 30, 0)).toMatchObject({ left: 42, done: false }));
});

describe("確認テストの選択肢", () => {
  it("同じレッスンの語が3つあれば、それだけを近い語にする", () => {
    const [near, pool] = preferLesson(["a", "b", "c", "d"], [["x", "y"], ["a", "b", "c", "x", "y"]]);
    expect([...near].sort()).toEqual(["a", "b", "c"]);
    expect(pool).toContain("x");
  });
  it("足りなければ3Dで近い語で埋める", () => expect(preferLesson(["a"], [["x", "y", "z", "w"], ["a", "x", "y", "z", "w"]])[0]).toEqual(["a", "x", "y", "z"]));
});

describe("つながり", () => {
  const term = termById.get("biceps-brachii")!;
  it("調べているときは、レッスン・動き・神経を切る・語源が1つの欄に同じ形で並ぶ", () => {
    preferences.mode = "detail";
    const links = termCard(term, { open: () => {} }).querySelectorAll(".term-links");
    expect(links).toHaveLength(1);
    const kinds = [...links[0].querySelectorAll(".link-go .link-label")].map((item) => item.textContent);
    for (const kind of ["レッスン", "動きの図鑑", "神経を切る", "語源で単語"]) expect(kinds).toContain(kind);
  });
  it("レッスンの途中では、レッスンと体験への道を出さない", () => {
    const kinds = [...termCard(term).querySelectorAll(".link-label")].map((item) => item.textContent);
    expect(kinds).not.toContain("レッスン");
    expect(kinds).not.toContain("動きの図鑑");
  });
  it("コースの外の語でも、覚えることが出る", () => {
    preferences.mode = "beginner";
    const text = termCard(termById.get("thoracic-vertebra-7") ?? termById.get("carpal-groove")!).querySelector(".term-point")!.textContent!;
    preferences.mode = "detail";
    expect(text).toContain("では学ばない語です");
    expect(text.length).toBeGreaterThan(40);
  });
  it("しくみの画面には、出てくる語がある（問いの途中は除く）", () => {
    for (const [name, arg] of [["journey", "blood"], ["journey", "blood/gut"], ["motions", "swallowing"], ["cut", "median-nerve"], ["ecg", ""], ["embryo", ""], ["pelvis", ""]]) {
      const ids = screenTerms(name, arg);
      expect(ids.length, `${name}/${arg}`).toBeGreaterThan(1);
      for (const id of ids) expect(termById.has(id), id).toBe(true);
    }
    for (const [name, arg] of [["cut", "quiz"], ["embryo", "quiz"], ["pelvis", "quiz"], ["motions", ""], ["study", ""]]) expect(screenTerms(name, arg)).toEqual([]);
  });
  it("遊ぶの一覧に心電図もある", () => expect(playRows().map((row) => row.querySelector("a")!.getAttribute("href"))).toEqual(["#/journey", "#/cut", "#/motions", "#/ecg", "#/embryo", "#/pelvis"]));
  it("「手首の骨」で手根骨が出る", () => expect(lookup("手首の骨", { all: true })[0]?.term.id).toBe("carpal-bones"));
});
