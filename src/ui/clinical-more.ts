import { clinicalKindById } from "../clinical";
import { ADVANCES_CHECKED, advanceIdsOf, advanceStatusById, loadClinicalMore, sourcesOf, type ClinicalAdvance, type ClinicalMore, type ClinicalRef } from "../clinical-more";
import { termById } from "../content";
import { h, type Child } from "../dom";

/** 読む人への断り（新しい医療の画面と、語のカードの欄の終わり） */
export const MEDICAL_NOTE = `学習のための内容で、専門家の監修は受けていません。診断や治療の判断には使わないでください。日本での状況は${ADVANCES_CHECKED}の時点で、変わることがあります。`;

/** 論文の一覧。押すと PubMed（英語）を別の画面で開く */
export function refList(pmids: string[], refs: Record<string, ClinicalRef>): HTMLElement {
  return h("ul", { class: "ref-list" }, ...pmids.flatMap((pmid) => {
    const ref = refs[pmid];
    return ref ? [h("li", {}, h("a", { class: "ref-link", href: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`, target: "_blank", rel: "noopener" },
      h("span", { class: "ref-meta" }, `${ref.type} ・ ${ref.journal} ${ref.year}`),
      h("span", { class: "ref-title", lang: "en" }, ref.title)))] : [];
  }));
}

/** 論文の一覧を閉じた欄に */
function refBox(label: string, pmids: string[], refs: Record<string, ClinicalRef>): HTMLElement {
  return h("details", { class: "ref-box" }, h("summary", {}, `${label}（${pmids.length}件）`), refList(pmids, refs));
}

export function statusTag(item: ClinicalAdvance): HTMLElement {
  const status = advanceStatusById.get(item.status)!;
  return h("span", { class: "clin-kind adv-status", style: `--swatch:${status.color}` }, status.ja);
}

/** 新しい医療の1件の中身: 文・日本での状況・資料と論文 */
export function advanceBody(item: ClinicalAdvance, refs: Record<string, ClinicalRef>, mark: (text: string) => Child[] = (text) => [text]): HTMLElement[] {
  return [
    h("p", { class: "adv-text" }, ...mark(item.text)),
    h("p", { class: "adv-jp" }, h("b", {}, "日本では"), ...mark(item.jp),
      item.jpRef ? h("a", { class: "adv-source", href: item.jpRef.url, target: "_blank", rel: "noopener" }, item.jpRef.label) : ""),
    refBox("根拠の論文", item.refs, refs),
  ];
}

/** 新しい医療の画面の1枚。カードの中に外へのリンクがあるので、図鑑へは語の名前の札で開く */
export function advanceCard(item: ClinicalAdvance, more: ClinicalMore, mark: (text: string) => Child[]): HTMLElement {
  const kind = clinicalKindById.get(item.kind);
  return h("article", { class: "clin-card adv-card" },
    h("h5", { class: "clin-ja adv-title" }, ...mark(item.title)),
    h("div", { class: "clin-meta" }, statusTag(item), kind ? h("span", { class: "clin-kind", style: `--swatch:${kind.color}` }, kind.ja) : ""),
    ...advanceBody(item, more.refs, mark),
    h("div", { class: "adv-terms" }, ...item.terms.map((id) => h("a", { class: "adv-term", href: `#/explore/${id}` }, termById.get(id)?.ja ?? id))),
  );
}

/**
 * 語のカードの「臨床項目」の中に足す所: 新しい医療と、臨床項目の根拠の論文。欄を開いたときに読む（box の toggle）。
 * 新しい医療は、1つなら開いて、2つからは題だけを出して閉じておく
 */
export function clinicalMorePart(termId: string, box: HTMLDetailsElement): HTMLElement | null {
  const ids = advanceIdsOf(termId);
  const pmids = sourcesOf(termId);
  if (!ids.length && !pmids.length) return null;
  const part = h("div", { class: "term-advances" });
  let filled = false;
  const fill = async () => {
    if (!box.open || filled) return;
    filled = true;
    part.replaceChildren(h("p", { class: "muted" }, "読みこんでいます…"));
    try {
      const more = await loadClinicalMore();
      const items = ids.flatMap((id) => more.byId.get(id) ?? []);
      part.replaceChildren(
        pmids.length ? refBox("この項目の資料（論文）", pmids, more.refs) : "",
        items.length ? h("h4", { class: "term-advances-title" }, "新しい医療") : "",
        ...items.map((item) => h("details", { class: "term-advance", open: items.length === 1 },
          h("summary", {}, h("span", { class: "term-advance-name" }, item.title), statusTag(item)),
          ...advanceBody(item, more.refs))),
        items.length ? h("p", { class: "adv-note" }, MEDICAL_NOTE) : "",
      );
    } catch {
      filled = false;
      part.replaceChildren(h("p", { class: "muted" }, "読みこめませんでした。電波の届く所で、この欄を開き直してください。"));
    }
  };
  box.addEventListener("toggle", () => void fill());
  return part;
}
