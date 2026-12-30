import data from "../content/experiences.json";
import { foldKeep, romajiToKana } from "./search";

/**
 * 語から体験への道: 語のカード（図鑑など）と「調べる」から、その語が出てくる 動きの図鑑・からだの旅・心電図・骨学の学習・胚の育ち へ行けるようにする
 * （docs/精査-2026-12-27.md の2）。つながりは scripts/experiences.mjs が content/experiences.json に作る
 */
export interface Experience {
  id: string;
  href: string;
  /** 行き先の題（「腰かけて膝を伸ばす」） */
  title: string;
  /** どの学び方か（「動きの図鑑」） */
  kind: string;
  /** 小さな印 */
  mark: string;
  color: string;
}

interface Kind {
  ja: string;
  mark: string;
  color: string;
  href: (id: string) => string;
}

const KINDS: Record<string, Kind> = {
  m: { ja: "動きの図鑑", mark: "▶", color: "#c8573b", href: (id) => `#/motions/${id}` },
  j: { ja: "からだの旅", mark: "➜", color: "#c2493a", href: (id) => `#/journey/${id}` },
  e: { ja: "心電図", mark: "∿", color: "#d9a514", href: (id) => (id ? `#/ecg/${id}` : "#/ecg") },
  o: { ja: "骨学の学習", mark: "◇", color: "#9a6b3f", href: (id) => `#/osteology/lesson/${id}` },
  b: { ja: "胚の育ち", mark: "○", color: "#d0679a", href: () => "#/embryo" },
};

const { items, terms } = data as unknown as { items: Record<string, [title: string, words: string]>; terms: Record<string, string[]> };

function experienceOf(id: string): Experience | null {
  const kind = KINDS[id[0]];
  const key = id.slice(2);
  // からだの旅の「旅/目当て」は、旅の題で出す
  const item = items[id] ?? items[id.split("/")[0]];
  return kind && item ? { id, href: kind.href(key), title: item[0], kind: kind.ja, mark: kind.mark, color: kind.color } : null;
}

/** その語が出てくる体験（学び方ごとに1つずつ先に、残りをあとに。max まで） */
export function experiencesOf(termId: string, max = 3): Experience[] {
  const all = (terms[termId] ?? []).map(experienceOf).filter((item): item is Experience => !!item);
  const seen = new Set<string>();
  const first = all.filter((item) => !seen.has(item.kind) && !!seen.add(item.kind));
  return [...first, ...all.filter((item) => !first.includes(item))].slice(0, max);
}

/** 体験を、題と関係する言葉（関節の名前・英語・目当て）で探す。題の頭から当たるもの → 題の途中 → 言葉 の順 */
export function findExperiences(query: string): { item: Experience; strong: boolean }[] {
  const plain = foldKeep(query).replace(/\s+/g, "");
  if (plain.length < 2) return [];
  const kana = romajiToKana(plain);
  const keys = [plain, ...(kana && kana.length >= 3 ? [kana] : [])];
  const hits: { item: Experience; score: number }[] = [];
  for (const [id, [title, words]] of Object.entries(items)) {
    const name = foldKeep(title).replace(/\s+/g, "");
    const rest = foldKeep(words).replace(/\s+/g, "");
    const score = Math.max(...keys.map((key) => (name.startsWith(key) ? 3 : name.includes(key) ? 2 : rest.includes(key) ? 1 : 0)));
    const item = score ? experienceOf(id) : null;
    if (item) hits.push({ item, score });
  }
  return hits.sort((a, b) => b.score - a.score).map(({ item, score }) => ({ item, strong: score === 3 }));
}

/** その体験（"m:gait"・"j:blood"・"e:" など）に出てくる語。からだの旅は目当て（"j:blood/gut"）も合わせる。all なら頭が同じもの全部 */
export function termsOfExperience(id: string, all = false): string[] {
  return Object.entries(terms).filter(([, list]) => list.some((item) => item === id || item.startsWith(`${id}/`) || (all && item.startsWith(id)))).map(([term]) => term);
}

/** 体験の題（"m:gait" → 「歩く」） */
export const experienceTitle = (id: string): string | undefined => items[id]?.[0];

/** 体験へつながる語（確かめ用） */
export const experienceTerms = (): [string, string[]][] => Object.entries(terms);
