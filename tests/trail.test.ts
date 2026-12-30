import { describe, expect, it } from "vitest";
import { settledHash, visit, type Place } from "../src/trail";

const ROOTS = new Set(["", "study", "look", "play", "model", "records"]);
const go = (...hashes: string[]) => hashes.reduce<Place[]>((trail, hash) => {
  const key = hash.split("/")[1] ?? "";
  return visit(trail, { key, hash, label: hash }, ROOTS.has(key));
}, []);
const back = (...hashes: string[]) => go(...hashes).at(-2)?.hash;

describe("来た所へ戻る道（src/trail.ts）", () => {
  it("調べるから開いた臓器の図は、調べるへ戻る（学ぶへ行かない）", () => {
    expect(back("#/look", "#/organs", "#/organs/heart")).toBe("#/look");
  });
  it("語 → 神経を切る は元の語へ、もう1つ戻れば調べるへ", () => {
    expect(back("#/look", "#/explore/biceps-brachii", "#/cut/musculocutaneous-nerve")).toBe("#/explore/biceps-brachii");
    expect(back("#/look", "#/explore/biceps-brachii", "#/cut/musculocutaneous-nerve", "#/explore/biceps-brachii")).toBe("#/look");
  });
  it("別の語へ進んだときは、間の画面へ戻れる", () => {
    expect(back("#/look", "#/explore/a", "#/cut/n", "#/explore/b")).toBe("#/cut/n");
  });
  it("タブの一番上では始めから", () => {
    expect(go("#/look", "#/explore/a", "#/study")).toHaveLength(1);
  });
  it("復習・レッスンの途中へは戻さない", () => {
    expect(back("#/", "#/review/now", "#/explore/a")).toBe("#/");
    expect(back("#/study", "#/lessons", "#/learn/x", "#/explore/a")).toBe("#/lessons");
    expect(back("#/study", "#/lessons", "#/learn/x", "#/lessons")).toBe("#/study");
  });
  it("問いの途中からは、その入口へ", () => {
    expect(settledHash("#/drill/terms/a,b")).toBe("#/drill");
    expect(settledHash("#/cut/quiz/upper")).toBe("#/cut");
    expect(settledHash("#/osteology/lesson/first-arm")).toBe("#/osteology");
    expect(settledHash("#/explore/femur")).toBe("#/explore/femur");
  });
  it("道は長くなりすぎない", () => {
    const long = go("#/look", ...Array.from({ length: 60 }, (_, i) => `#/${i % 2 ? "explore" : "cut"}/${i}`));
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long[0].hash).toBe("#/look");
  });
});
