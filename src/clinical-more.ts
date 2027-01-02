import advanceIndex from "../content/clinical-index.json";
import sourcesJson from "../content/clinical-sources.json";
import { termById } from "./content";
import { foldKeep } from "./search";

/**
 * 臨床項目の「新しい医療」（content/clinical-advances.json）と、根拠の論文（content/clinical-refs.json）。
 * どちらも大きいので、欄や画面を開いたときに読む（loadClinicalMore）。カードを開く前に要る
 * 「この語に新しい医療があるか」だけを、小さな表（content/clinical-index.json）で先に持つ。
 * 書き方と確かめ方は docs/臨床項目の根拠.md、論文の書誌は scripts/clinical-refs.mjs が PubMed から作る
 */
export type AdvanceStatus = "jp" | "limited" | "abroad" | "research";

export interface ClinicalAdvance {
  id: string;
  /** 関係する語（先頭が主の語） */
  terms: string[];
  /** 並べる系統。無ければ主の語の系統（細胞の語に付けた治療などで、病気のある系統に並べたいときに書く） */
  system?: string;
  title: string;
  text: string;
  /** 病気の種類（clinicalKinds の id） */
  kind: string;
  /** 日本での使われ方の段階 */
  status: AdvanceStatus;
  /** 日本での状況（1〜2文） */
  jp: string;
  /** 根拠の論文（PMID） */
  refs: string[];
  /** 日本での状況（または海外の承認）を確かめた資料 */
  jpRef?: { label: string; url: string };
}

export interface ClinicalRef { title: string; journal: string; year: number; type: string; doi?: string }

export const advanceStatuses: { id: AdvanceStatus; ja: string; color: string }[] = [
  { id: "jp", ja: "日本で行われている", color: "#2e8b6e" },
  { id: "limited", ja: "日本では条件つき・一部", color: "#b7791f" },
  { id: "abroad", ja: "海外で承認", color: "#3f7fb0" },
  { id: "research", ja: "研究の段階", color: "#7b5aa6" },
];
export const advanceStatusById = new Map(advanceStatuses.map((status) => [status.id, status]));

/** 日本での状況と論文を確かめた時期（直したら書きかえる） */
export const ADVANCES_CHECKED = "2027年1月";

const index = new Map(Object.entries(advanceIndex as Record<string, string[]>));
const sources = new Map(Object.entries(sourcesJson as Record<string, string[]>));

export const advanceCount = new Set([...index.values()].flat()).size;
/** その語のカードに出す「新しい医療」の id */
export const advanceIdsOf = (termId: string): string[] => index.get(termId) ?? [];
/** その語の臨床項目の根拠の論文（PMID） */
export const sourcesOf = (termId: string): string[] => sources.get(termId) ?? [];

export interface ClinicalMore { advances: ClinicalAdvance[]; byId: Map<string, ClinicalAdvance>; refs: Record<string, ClinicalRef> }

let more: Promise<ClinicalMore> | undefined;
/** 本文と書誌を読む（1回だけ。読めなかったときは、次に開いたときにもう一度） */
export function loadClinicalMore(): Promise<ClinicalMore> {
  more ??= Promise.all([import("../content/clinical-advances.json"), import("../content/clinical-refs.json")]).then(([advances, refs]) => {
    const list = advances.default as ClinicalAdvance[];
    return { advances: list, byId: new Map(list.map((item) => [item.id, item])), refs: refs.default as Record<string, ClinicalRef> };
  });
  more.catch(() => { more = undefined; });
  return more;
}

/** その1件を並べる系統 */
export const advanceSystem = (item: ClinicalAdvance): string => item.system ?? termById.get(item.terms[0])?.system ?? "";

/** 新しい医療を、題・文・日本での状況・関係する語の名前から探す（題に当たったものを先に） */
export function findAdvances(advances: ClinicalAdvance[], query: string): ClinicalAdvance[] {
  const squash = (text: string) => foldKeep(text).replace(/\s+/g, "");
  const key = squash(query);
  if (!key) return [];
  const byTitle = advances.filter((item) => squash(item.title).includes(key));
  const rest = advances.filter((item) => !byTitle.includes(item)
    && [item.text, item.jp, ...item.terms.map((id) => termById.get(id)?.ja ?? "")].some((text) => squash(text).includes(key)));
  return [...byTitle, ...rest];
}
