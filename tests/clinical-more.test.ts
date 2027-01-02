import advancesJson from "../content/clinical-advances.json";
import refsJson from "../content/clinical-refs.json";
import sourcesJson from "../content/clinical-sources.json";
import clinicalJson from "../content/clinical.json";
import { clinicalKindById, clinicalKinds } from "../src/clinical";
import { advanceCount, advanceIdsOf, advanceStatusById, advanceStatuses, findAdvances, loadClinicalMore, sourcesOf, type ClinicalAdvance } from "../src/clinical-more";
import { systems, termById } from "../src/content";
import { clinicalHash, clinicalScreen, parseClinicalArg } from "../src/ui/clinical";
import type { AppContext } from "../src/ui/context";
import { termCard } from "../src/ui/term-card";

const advances = advancesJson as ClinicalAdvance[];
const refs = refsJson as Record<string, { title: string; journal: string; year: number; type: string }>;
const sources = sourcesJson as Record<string, string[]>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** 語のカードの「臨床項目」を開く（jsdom は toggle を出さないことがあるので、自分でも出す） */
const openClinical = async (termId: string) => {
  const box = termCard(termById.get(termId)!).querySelector<HTMLDetailsElement>("details.term-clinical")!;
  box.open = true;
  box.dispatchEvent(new Event("toggle"));
  await loadClinicalMore();
  await settle();
  return box;
};

describe("新しい医療と根拠の論文の内容", () => {
  it("1件ごとに、ある語・種類・状況・論文が付き、文は短い", () => {
    expect(advances.length).toBeGreaterThanOrEqual(90);
    expect(new Set(advances.map((item) => item.id)).size).toBe(advances.length);
    expect(new Set(advances.map((item) => item.title)).size).toBe(advances.length);
    for (const item of advances) {
      for (const id of item.terms) expect(termById.has(id), `${item.id}: ${id}`).toBe(true);
      expect(clinicalKindById.has(item.kind), item.id).toBe(true);
      expect(advanceStatusById.has(item.status), item.id).toBe(true);
      expect(item.text.endsWith("。") && item.jp.endsWith("。"), item.id).toBe(true);
      expect(item.text.length, item.id).toBeLessThan(170);
      expect(item.refs.length, item.id).toBeGreaterThan(0);
    }
  });

  it("使う論文はどれも書誌があり、使っていない書誌は無い", () => {
    const used = new Set([...advances.flatMap((item) => item.refs), ...Object.values(sources).flat()]);
    expect([...used].filter((id) => !refs[id])).toEqual([]);
    expect(Object.keys(refs).filter((id) => !used.has(id))).toEqual([]);
    for (const [id, ref] of Object.entries(refs)) {
      expect(ref.title && ref.journal && ref.type, id).toBeTruthy();
      expect(ref.year, id).toBeGreaterThan(1970);
      expect(ref.year, id).toBeLessThanOrEqual(2027);
    }
  });

  it("「海外で承認」「研究の段階」のものを、日本で使えるように書かない", () => {
    for (const item of advances.filter((entry) => entry.status === "abroad" || entry.status === "research")) {
      expect(/^(使われている|行われている|保険で使)/.test(item.jp), `${item.id}: ${item.jp}`).toBe(false);
    }
    // 承認の期限・海外の承認・定期接種のように変わりやすい話には、確かめた資料を付ける
    for (const item of advances.filter((entry) => /20\d\d年/.test(entry.jp))) {
      expect(item.jpRef, `${item.id}: ${item.jp}`).toBeTruthy();
    }
  });

  it("資料の付く語には臨床項目がある", () => {
    for (const id of Object.keys(sources)) expect((clinicalJson as Record<string, string>)[id], id).toBeTruthy();
  });
});

describe("語のカードの「新しい医療」", () => {
  it("閉じているあいだは本文を出さず、開くと題・日本での状況・論文のリンクを出す", async () => {
    const card = termCard(termById.get("aortic-valve")!);
    const closed = card.querySelector<HTMLDetailsElement>("details.term-clinical")!;
    expect(closed.open).toBe(false);
    expect(closed.querySelector("summary")!.textContent).toContain("新しい医療");
    expect(closed.querySelector(".term-advance")).toBeNull();
    const box = await openClinical("aortic-valve");
    expect(box.textContent).toContain("TAVI");
    expect(box.textContent).toContain("日本では");
    expect(box.textContent).toContain("専門家の監修は受けていません");
    const links = [...box.querySelectorAll<HTMLAnchorElement>(".ref-link")];
    expect(links[0].href).toBe("https://pubmed.ncbi.nlm.nih.gov/37874020/");
    for (const link of links) expect(link.rel).toContain("noopener");
  });

  it("2つ以上ある語では、題だけを出して閉じておく", async () => {
    expect(advanceIdsOf("pancreatic-islets").length).toBeGreaterThan(1);
    const box = await openClinical("pancreatic-islets");
    expect([...box.querySelectorAll<HTMLDetailsElement>(".term-advance")].every((item) => !item.open)).toBe(true);
  });

  it("臨床項目の論文は、閉じた一覧で出す。どちらも無い語には出さない", async () => {
    expect(sourcesOf("ankle-joint")).toEqual(["12595378"]);
    const box = await openClinical("ankle-joint");
    expect(box.querySelector<HTMLDetailsElement>(".ref-box")!.open).toBe(false);
    expect(box.textContent).toContain("Ottawa");
    expect(box.querySelector(".term-advances-title")).toBeNull();
    expect(termCard(termById.get("recurrent-laryngeal-nerve")!).querySelector(".term-advances")).toBeNull();
  });
});

describe("新しい医療の画面（#/clinical/new）", () => {
  const systemIds = systems.map((system) => system.id);
  const kindIds = clinicalKinds.map((kind) => kind.id);
  beforeAll(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
  afterAll(() => vi.unstubAllGlobals());
  const render = async (arg: string) => {
    const panel = document.createElement("div");
    const viewer = { show: async () => {}, highlight: () => {}, overview: () => {} };
    const ctx = { panel, viewer, fold: () => {}, hint: () => {}, signal: new AbortController().signal } as unknown as AppContext;
    history.replaceState(null, "", `#/clinical/${arg}`);
    await clinicalScreen(ctx, arg);
    await loadClinicalMore();
    await settle();
    return panel;
  };

  it("アドレスと切り口を行き来できる", () => {
    for (const arg of ["new", "new/digestive", "new/research", "new/digestive/jp"]) {
      const { scope, query } = parseClinicalArg(arg, systemIds, kindIds);
      expect(scope.view).toBe("new");
      expect(clinicalHash(scope, query)).toBe(`#/clinical/${arg}`);
    }
    const found = parseClinicalArg("new/find/TAVI", systemIds, kindIds);
    expect(clinicalHash(found.scope, found.query)).toBe("#/clinical/new/find/TAVI");
  });

  it("全部を系統の見出しで出し、札でしぼれる", async () => {
    const panel = await render("new");
    expect(panel.querySelectorAll(".adv-card")).toHaveLength(advanceCount);
    expect(panel.querySelectorAll(".clin-group").length).toBeGreaterThan(5);
    expect(panel.querySelectorAll(".adv-status-chips .chip")).toHaveLength(advanceStatuses.length);
    // カードの中に外へのリンクがあるので、カードそのものはリンクにしない
    expect(panel.querySelector("a .ref-link")).toBeNull();
    const research = await render("new/research");
    expect(research.querySelectorAll(".adv-card")).toHaveLength(advances.filter((item) => item.status === "research").length);
  });

  it("探せる。入口に案内のカードを出し、臨床知識の検索からも行ける", async () => {
    expect(findAdvances(advances, "TAVI")[0].id).toBe("tavi");
    expect(findAdvances(advances, "ips").length).toBeGreaterThanOrEqual(3);
    expect(findAdvances(advances, "")).toEqual([]);
    expect((await render("")).querySelector('a.clin-new-card[href="#/clinical/new"]')).not.toBeNull();
    expect((await render("find/脳梗塞")).querySelector(".clin-new-link")).not.toBeNull();
    expect((await render("new/find/そんな治療は無いぞ")).textContent).toContain("見つかりませんでした");
  });
});
