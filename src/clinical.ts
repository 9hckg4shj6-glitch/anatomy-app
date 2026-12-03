import clinicalJson from "../content/clinical.json";
import { systems, termById, terms, type Term } from "./content";
import { foldKeep } from "./search";

/**
 * 語の「臨床項目」（content/clinical.json。語ID → なぜ大事かの1文）。
 * 説明（note）とは別の欄で、語のカードでは折りたたんで出す。はじめての解剖（初心者コース）では出さない。
 * 説明に同じ話がすでにある語には書かず、書くときは説明の一歩先（症状・検査・処置）を書く
 */
const clinical = new Map(Object.entries(clinicalJson as Record<string, string>));

/** その語の臨床項目（無ければ undefined） */
export function clinicalOf(termId: string): string | undefined {
  return clinical.get(termId);
}

/** 臨床項目のある語の数（使い方ガイドなどで使う） */
export const clinicalCount = clinical.size;

/** 臨床知識の一覧の1項目（語と、その臨床項目の1文） */
export interface ClinicalEntry {
  term: Term;
  text: string;
}

let entriesCache: ClinicalEntry[] | undefined;

/** 臨床項目のある語を、系統の順・その中は語の順に（調べるの「臨床知識」#/clinical の一覧） */
export function clinicalEntries(): ClinicalEntry[] {
  if (entriesCache) return entriesCache;
  const order = new Map(systems.map((system, index) => [system.id, index]));
  const termOrder = new Map(terms.map((term, index) => [term.id, index]));
  entriesCache = [...clinical].flatMap(([id, text]) => {
    const term = termById.get(id);
    return term ? [{ term, text }] : [];
  }).sort((a, b) =>
    (order.get(a.term.system) ?? 99) - (order.get(b.term.system) ?? 99) || (termOrder.get(a.term.id) ?? 0) - (termOrder.get(b.term.id) ?? 0));
  return entriesCache;
}

/**
 * 臨床知識を探す: 語の名前（日本語・読み・英語・別名）と臨床項目の文から。
 * 語の名前に当たったものを先に、文の中に当たったものを後に（どちらも一覧の順）
 */
export function findClinical(query: string): ClinicalEntry[] {
  const key = foldKeep(query).replace(/\s+/g, "");
  if (!key) return [];
  const byName: ClinicalEntry[] = [];
  const byText: ClinicalEntry[] = [];
  for (const entry of clinicalEntries()) {
    const { term } = entry;
    const names = [term.ja, term.yomi, term.en, ...(term.jaAlt ?? []), ...(term.enAlt ?? [])];
    if (names.some((name) => foldKeep(name).replace(/\s+/g, "").includes(key))) byName.push(entry);
    else if (foldKeep(entry.text).includes(key)) byText.push(entry);
  }
  return [...byName, ...byText];
}
