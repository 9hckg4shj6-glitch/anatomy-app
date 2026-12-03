import { systems, termById } from "../src/content";
import clinicalJson from "../content/clinical.json";
import kindsJson from "../content/clinical-kinds.json";
import { clinicalCount, clinicalEntries, clinicalGroupOf, clinicalKindById, clinicalKinds, clinicalOf, findClinical } from "../src/clinical";
import { clinicalHash, clinicalScreen, parseClinicalArg } from "../src/ui/clinical";
import type { AppContext } from "../src/ui/context";
import { preferences } from "../src/settings";
import { termCard } from "../src/ui/term-card";

const clinical = clinicalJson as Record<string, string>;

const withMode = (mode: "beginner" | "standard" | "detail", run: () => void) => {
  const before = preferences.mode;
  preferences.mode = mode;
  try {
    run();
  } finally {
    preferences.mode = before;
  }
};

describe("臨床項目", () => {
  it("どれもある語に付き、なぜ大事かを1文で書く", () => {
    const entries = Object.entries(clinical);
    expect(entries.length).toBeGreaterThan(300);
    for (const [id, text] of entries) {
      expect(termById.has(id), id).toBe(true);
      expect(text.endsWith("。"), id).toBe(true);
      expect(text.split("。").length - 1, id).toBe(1);
      expect(text.length, id).toBeLessThan(110);
    }
    // 例に挙げた語（反回神経・腋窩神経・総腓骨神経・舟状骨の嗅ぎタバコ入れ・中硬膜動脈のプテリオン）
    for (const id of ["recurrent-laryngeal-nerve", "axillary-nerve", "common-fibular-nerve", "anatomical-snuffbox", "pterion"]) expect(clinicalOf(id)).toBeTruthy();
  });

  it("語のカードでは、どのコースでも閉じた欄で出す", () => {
    const term = termById.get("recurrent-laryngeal-nerve")!;
    for (const mode of ["beginner", "standard", "detail"] as const) {
      withMode(mode, () => {
        const box = termCard(term).querySelector<HTMLDetailsElement>("details.term-clinical");
        expect(box).not.toBeNull();
        expect(box!.open).toBe(false);
        expect(box!.querySelector("summary")!.textContent).toContain("臨床項目");
        expect(box!.textContent).toContain(clinical[term.id]);
      });
    }
    // 臨床項目の無い語には欄を出さない
    withMode("detail", () => expect(termCard(termById.get("superior")!).querySelector(".term-clinical")).toBeNull());
  });
});

describe("臨床知識（調べるの欄 #/clinical）", () => {
  it("臨床項目を全部、系統の順に並べる", () => {
    const entries = clinicalEntries();
    expect(entries.length).toBe(clinicalCount);
    const order = systems.map((system) => system.id);
    for (let i = 1; i < entries.length; i++) {
      expect(order.indexOf(entries[i].term.system)).toBeGreaterThanOrEqual(order.indexOf(entries[i - 1].term.system));
    }
  });

  it("語の名前と、文の中の病名・症状で探せる（名前で当たったものが先）", () => {
    const byName = findClinical("反回神経");
    expect(byName[0].term.id).toBe("recurrent-laryngeal-nerve");
    const byText = findClinical("心房細動");
    expect(byText.length).toBeGreaterThan(0);
    for (const entry of byText) expect(entry.text.includes("心房細動") || entry.term.ja.includes("心房細動")).toBe(true);
    expect(findClinical("")).toEqual([]);
    expect(findClinical("そんな語は無いぞ")).toEqual([]);
  });
});

describe("臨床知識の分け方（系統と病気の種類）", () => {
  const kinds = kindsJson as Record<string, string>;

  it("どの臨床項目にも種類が1つ付き、「そのほか」は少ない", () => {
    expect(Object.keys(kinds).sort()).toEqual(Object.keys(clinical).sort());
    for (const [id, kind] of Object.entries(kinds)) expect(clinicalKindById.has(kind), `${id}: ${kind}`).toBe(true);
    const entries = clinicalEntries();
    const other = entries.filter((entry) => entry.kind === "other").length;
    expect(other / entries.length).toBeLessThan(0.03);
    // どの種類（そのほか以外）にも、ある程度の数が入る
    for (const kind of clinicalKinds.filter((kind) => kind.id !== "other")) {
      expect(entries.filter((entry) => entry.kind === kind.id).length, kind.id).toBeGreaterThanOrEqual(15);
    }
  });

  it("代表の項目は、その種類に入る", () => {
    const kindOf = (id: string) => clinicalEntries().find((entry) => entry.term.id === id)?.kind;
    expect(kindOf("middle-cerebral-artery")).toBe("vascular");
    expect(kindOf("neck-of-femur")).toBe("injury");
    expect(kindOf("radial-nerve")).toBe("nerve");
    expect(kindOf("stomach")).toBe("tumor");
    expect(kindOf("appendix")).toBe("infection");
    expect(kindOf("nucleus-pulposus")).toBe("structural");
    expect(kindOf("interventricular-septum")).toBe("congenital");
    expect(kindOf("patellar-ligament")).toBe("exam");
    expect(kindOf("internal-jugular-vein")).toBe("procedure");
    expect(kindOf("zona-fasciculata")).toBe("hormone");
  });

  it("系統の中は、レッスンのまとまり（心臓・大きな血管など）で分ける", () => {
    expect(clinicalGroupOf(termById.get("mitral-valve")!)).toBe("心臓");
    expect(clinicalGroupOf(termById.get("femur")!)).toBe("下肢");
  });

  it("アドレスと切り口を行き来できる", () => {
    const systemIds = systems.map((system) => system.id);
    const kindIds = clinicalKinds.map((kind) => kind.id);
    const cases: [string, string][] = [
      ["", "#/clinical"],
      ["cardiovascular", "#/clinical/cardiovascular"],
      ["cardiovascular/tumor", "#/clinical/cardiovascular/tumor"],
      ["kind/injury", "#/clinical/kind/injury"],
      ["kind/injury/skeletal", "#/clinical/kind/injury/skeletal"],
      ["all/exam", "#/clinical/all/exam"],
      ["find/心房細動", `#/clinical/find/${encodeURIComponent("心房細動")}`],
      ["nervous/find/麻痺", `#/clinical/nervous/find/${encodeURIComponent("麻痺")}`],
    ];
    for (const [arg, hash] of cases) {
      const { scope, query } = parseClinicalArg(arg, systemIds, kindIds);
      expect(clinicalHash(scope, query), arg).toBe(hash);
    }
    // 知らない系統・種類は入口へ
    expect(parseClinicalArg("nope", systemIds, kindIds).scope.view).toBe("home");
    expect(parseClinicalArg("kind/nope", systemIds, kindIds).scope.view).toBe("home");
  });
});

describe("臨床知識の画面", () => {
  const render = async (arg: string) => {
    const panel = document.createElement("div");
    const viewer = { show: async () => {}, highlight: () => {}, overview: () => {} };
    const ctx = { panel, viewer, fold: () => {}, hint: () => {} } as unknown as AppContext;
    history.replaceState(null, "", `#/clinical/${arg}`);
    await clinicalScreen(ctx, arg);
    return panel;
  };

  it("入口に、体の系統のカードと病気の種類のカードを出す", async () => {
    const panel = await render("");
    const tiles = [...panel.querySelectorAll<HTMLAnchorElement>(".clin-tile")];
    expect(tiles.some((tile) => tile.getAttribute("href") === "#/clinical/cardiovascular")).toBe(true);
    expect(tiles.filter((tile) => tile.classList.contains("is-kind"))).toHaveLength(clinicalKinds.length);
    expect(panel.querySelector(".clin-cards")).toBeNull();
  });

  it("系統のページはまとまりの見出しで分け、種類の札でしぼれる", async () => {
    const panel = await render("cardiovascular");
    const titles = [...panel.querySelectorAll(".clin-group-title")].map((title) => title.textContent ?? "");
    expect(titles.some((title) => title.startsWith("心臓"))).toBe(true);
    const all = panel.querySelectorAll(".clin-card").length;
    const tumor = [...panel.querySelectorAll<HTMLButtonElement>(".clin-chips .chip")].find((chip) => chip.textContent?.startsWith("がん・腫瘍"))!;
    tumor.click();
    const cards = [...panel.querySelectorAll(".clin-card")];
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThan(all);
    for (const card of cards) expect(card.querySelector(".clin-kind")?.textContent).toBe("がん・腫瘍");
    expect(location.hash).toBe("#/clinical/cardiovascular/tumor");
  });

  it("種類のページは系統の見出しで分け、その中を探せる", async () => {
    const panel = await render("kind/injury");
    expect(panel.querySelector(".clin-page-title")?.textContent).toContain("けが・骨折");
    expect(panel.querySelectorAll(".clin-group").length).toBeGreaterThan(1);
    const search = panel.querySelector<HTMLInputElement>(".clin-search")!;
    search.value = "脱臼";
    search.dispatchEvent(new Event("input"));
    const cards = [...panel.querySelectorAll<HTMLAnchorElement>(".clin-card")];
    const expected = findClinical("脱臼").filter((entry) => entry.kind === "injury").map((entry) => `#/explore/${entry.term.id}`);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(expected);
    // 種類のページなので、カードごとの種類の札は出さない
    expect(panel.querySelector(".clin-card .clin-kind")).toBeNull();
    expect(location.hash).toBe(`#/clinical/kind/injury/find/${encodeURIComponent("脱臼")}`);
  });
});
