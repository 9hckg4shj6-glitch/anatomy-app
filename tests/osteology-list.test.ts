import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog, isShelf, partsOf, regions, SHELF_IDS, shelfOf } from "../src/osteology/catalog";
import { countOf, inShelf, listHref, rememberList, SHELVES, stageHref, type Status } from "../src/ui/osteology-list";

const fresh: Status[] = catalog.map((entry) => ({ entry, lesson: null, progress: null }));

// 骨学の学習の入口と段の一覧（src/ui/osteology-list.ts。docs/骨学の学習.md「画面のまとまり」）
describe("骨学の学習の段と見出し", () => {
  it("どのレッスンも、段のページにちょうど1回出る", () => {
    expect(SHELF_IDS.flatMap((shelf) => inShelf(fresh, shelf)).length).toBe(catalog.length);
    const shown = regions.flatMap((region) => partsOf(region).flatMap((part) => part.entries.map((entry) => entry.id)));
    expect([...shown].sort()).toEqual(catalog.map((entry) => entry.id).sort());
  });

  it("小見出しは、その見出しのレッスンだけを1回ずつ入れる（12本より多い見出しは必ず分ける）", () => {
    for (const region of regions) {
      const mine = catalog.filter((entry) => entry.region === region.id).map((entry) => entry.id);
      if (mine.length > 12) expect(region.parts, region.id).toBeTruthy();
      if (region.parts) expect(region.parts.flatMap((part) => part.lessons).sort(), region.id).toEqual([...mine].sort());
    }
  });

  it("番号の順に進む「全身をめぐる」の小見出しは、目次の順のまま", () => {
    const tour = regions.find((region) => region.id === "tour")!;
    expect(partsOf(tour).flatMap((part) => part.entries.map((entry) => entry.id))).toEqual(catalog.filter((entry) => entry.region === "tour").map((entry) => entry.id));
  });

  it("段の名前は上の帯（src/main.ts）と同じ", () => {
    const main = readFileSync("src/main.ts", "utf8");
    for (const shelf of SHELF_IDS) expect(main).toContain(`${shelf}: "${SHELVES[shelf].title}"`);
  });

  it("知らない段は受けない・終えた数を数える", () => {
    expect(isShelf("medical")).toBe(true);
    expect(isShelf("constructor")).toBe(false);
    const main = inShelf(fresh, "main");
    expect(main.every((item) => shelfOf(item.entry) === "main")).toBe(true);
    expect(countOf(main)).toEqual({ done: 0, total: main.length });
  });
});

describe("レッスンを終えたあとの戻り先", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("段の一覧から開いたならその一覧、入口からなら入口", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
    expect(listHref()).toBe("#/osteology");
    rememberList("medical");
    expect(listHref()).toBe(stageHref("medical"));
    store.set("osteology.shelf", "constructor");
    expect(listHref()).toBe("#/osteology");
    rememberList(null);
    expect(listHref()).toBe("#/osteology");
  });
});
