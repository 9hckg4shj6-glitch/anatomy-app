import { systems, termById } from "../src/content";
import clinicalJson from "../content/clinical.json";
import { clinicalCount, clinicalEntries, clinicalOf, findClinical } from "../src/clinical";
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

  it("語のカードでは閉じた欄で出し、はじめての解剖では出さない", () => {
    const term = termById.get("recurrent-laryngeal-nerve")!;
    for (const mode of ["standard", "detail"] as const) {
      withMode(mode, () => {
        const box = termCard(term).querySelector<HTMLDetailsElement>("details.term-clinical");
        expect(box).not.toBeNull();
        expect(box!.open).toBe(false);
        expect(box!.querySelector("summary")!.textContent).toContain("臨床項目");
        expect(box!.textContent).toContain(clinical[term.id]);
      });
    }
    withMode("beginner", () => expect(termCard(term).querySelector(".term-clinical")).toBeNull());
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
