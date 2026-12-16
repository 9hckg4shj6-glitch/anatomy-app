import wordsJson from "../../content/osteology/words.json";
import type { Term } from "../content";

/**
 * 骨のことば（content/osteology/words.json）。部位の名前の終わりの字（窩・切痕など）の意味・英語・実例。
 * 名前の行で字を押すと意味を開き（授業のどこでも）、ことばのレッスンの節で字の札を出す。docs/骨学の学習.md
 */
export interface BoneWord {
  char: string;
  yomi: string;
  meaning: string;
  en: string;
  note?: string;
  /** 実例（共通の語ID。その字で終わる名前） */
  instances: string[];
  /** この字を教えることばのレッスン（無ければ未公開） */
  lesson?: string;
}

export const boneWords: BoneWord[] = (wordsJson as { chars: BoneWord[] }).chars;

const byChar = new Map(boneWords.map((word) => [word.char, word]));
/** 長い字から当てる（「切痕」を「痕」より先に） */
const longestFirst = [...boneWords].sort((a, b) => b.char.length - a.char.length);

export const wordByChar = (char: string): BoneWord | undefined => byChar.get(char);

/** 「外側顆（大腿骨）」の区別の括弧を除いた名前 */
export const baseName = (ja: string): string => ja.replace(/（[^）]*）$/, "");

/** 名前の終わりの字（形を表す字）。名前が字そのものだけなら出さない */
export function charOf(term: Pick<Term, "ja">): BoneWord | undefined {
  const name = baseName(term.ja);
  return longestFirst.find((word) => name.length > word.char.length && name.endsWith(word.char));
}
